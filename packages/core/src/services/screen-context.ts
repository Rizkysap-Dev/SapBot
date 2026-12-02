import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  OcrTextBlock,
  ScreenContextCaptureResult,
  ScreenContextElementInfo,
  ScreenWindowInfo,
} from "@sapbot/contracts";

const execFileAsync = promisify(execFile);

const SWIFT_VISION_OCR_SOURCE = `
import Foundation
import Vision
import AppKit

struct BlockOut: Codable {
  let text: String
  let confidence: Double
  let box: [String: Double]
}

struct OcrOut: Codable {
  let text: String
  let blocks: [BlockOut]
}

let args = CommandLine.arguments
if args.count < 2 {
  fputs("Missing image path\\n", stderr)
  exit(2)
}

let imagePath = args[1]
let langs = args.count >= 3 && !args[2].isEmpty ? args[2].split(separator: ",").map { String($0) } : ["en-US", "id-ID"]

guard let image = NSImage(contentsOfFile: imagePath),
      let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  fputs("Failed to decode image\\n", stderr)
  exit(3)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
request.recognitionLanguages = langs

let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
try handler.perform([request])

let observations = request.results ?? []
var blocks: [BlockOut] = []
var lines: [String] = []

for obs in observations {
  guard let top = obs.topCandidates(1).first else { continue }
  let bbox = obs.boundingBox
  blocks.append(BlockOut(
    text: top.string,
    confidence: Double(top.confidence),
    box: [
      "x": Double(bbox.origin.x),
      "y": Double(1.0 - bbox.origin.y - bbox.size.height),
      "width": Double(bbox.size.width),
      "height": Double(bbox.size.height),
    ]
  ))
  lines.append(top.string)
}

let out = OcrOut(text: lines.joined(separator: "\\n"), blocks: blocks)
let encoder = JSONEncoder()
let data = try encoder.encode(out)
print(String(data: data, encoding: .utf8) ?? "{}")
`;

const SWIFT_WINDOW_LIST_SOURCE = `
import Foundation
import CoreGraphics

struct WindowOut: Codable {
  let windowId: Int
  let name: String
  let ownerName: String
  let bounds: [String: Double]
}

let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
guard let infoList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
  print("[]")
  exit(0)
}

var results: [WindowOut] = []
for info in infoList {
  let layer = info[kCGWindowLayer as String] as? Int ?? 0
  if layer != 0 { continue }
  let alpha = info[kCGWindowAlpha as String] as? Double ?? 1.0
  if alpha <= 0.01 { continue }
  let owner = info[kCGWindowOwnerName as String] as? String ?? ""
  let name = info[kCGWindowName as String] as? String ?? ""
  if owner == "Window Server" || owner == "Dock" || owner == "Control Center" { continue }
  let windowId = info[kCGWindowNumber as String] as? Int ?? 0
  if windowId <= 0 { continue }
  let boundsDict = info[kCGWindowBounds as String] as? [String: Any] ?? [:]
  let w = boundsDict["Width"] as? Double ?? 0
  let h = boundsDict["Height"] as? Double ?? 0
  if w < 80 || h < 60 { continue }
  let x = boundsDict["X"] as? Double ?? 0
  let y = boundsDict["Y"] as? Double ?? 0
  results.append(WindowOut(
    windowId: windowId,
    name: name.isEmpty ? owner : name,
    ownerName: owner,
    bounds: ["x": x, "y": y, "width": w, "height": h]
  ))
}

let encoder = JSONEncoder()
let data = try encoder.encode(results)
print(String(data: data, encoding: .utf8) ?? "[]")
`;

const SWIFT_AX_INSPECT_SOURCE = `
import Foundation
import AppKit
import ApplicationServices

struct ElementOut: Codable {
  let appName: String?
  let role: String?
  let title: String?
  let label: String?
  let value: String?
  let description: String?
  let bounds: [String: Double]?
}

func axString(_ el: AXUIElement, _ attr: CFString) -> String? {
  var ref: CFTypeRef?
  let err = AXUIElementCopyAttributeValue(el, attr, &ref)
  guard err == .success, let str = ref as? String else { return nil }
  let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
  return trimmed.isEmpty ? nil : String(trimmed.prefix(800))
}

let args = CommandLine.arguments
var pt: CGPoint
if args.count >= 3, let x = Double(args[1]), let y = Double(args[2]) {
  pt = CGPoint(x: x, y: y)
} else {
  let nsLoc = NSEvent.mouseLocation
  let mainHeight = NSScreen.screens.first?.frame.height ?? 0
  pt = CGPoint(x: nsLoc.x, y: mainHeight - nsLoc.y)
}

let sys = AXUIElementCreateSystemWide()
var elementRef: AXUIElement?
let copyErr = AXUIElementCopyElementAtPosition(sys, Float(pt.x), Float(pt.y), &elementRef)

var appName: String? = NSWorkspace.shared.frontmostApplication?.localizedName
var role: String?
var title: String?
var label: String?
var value: String?
var desc: String?
var boundsOut: [String: Double]?

if copyErr == .success, let el = elementRef {
  var pid: pid_t = 0
  if AXUIElementGetPid(el, &pid) == .success, pid > 0 {
    if let app = NSRunningApplication(processIdentifier: pid), let localized = app.localizedName {
      appName = localized
    }
  }
  role = axString(el, kAXRoleAttribute as CFString)
  title = axString(el, kAXTitleAttribute as CFString)
  label = axString(el, kAXTitleAttribute as CFString) ?? axString(el, kAXDescriptionAttribute as CFString)
  value = axString(el, kAXValueAttribute as CFString)
  desc = axString(el, kAXDescriptionAttribute as CFString)

  var posRef: CFTypeRef?
  var sizeRef: CFTypeRef?
  var pos = CGPoint.zero
  var size = CGSize.zero
  if AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &posRef) == .success,
     AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sizeRef) == .success,
     let pVal = posRef, let sVal = sizeRef,
     AXValueGetValue(pVal as! AXValue, .cgPoint, &pos),
     AXValueGetValue(sVal as! AXValue, .cgSize, &size) {
    boundsOut = [
      "x": Double(pos.x),
      "y": Double(pos.y),
      "width": Double(size.width),
      "height": Double(size.height),
    ]
  }
}

let out = ElementOut(
  appName: appName,
  role: role,
  title: title,
  label: label,
  value: value,
  description: desc,
  bounds: boundsOut
)
let encoder = JSONEncoder()
let data = try encoder.encode(out)
print(String(data: data, encoding: .utf8) ?? "{}")
`;

function resolveNativeCacheDir(explicitCacheDir?: string): string {
  const base =
    explicitCacheDir?.trim() ||
    process.env.SAPBOT_DATA_DIR?.trim() ||
    path.join(os.tmpdir(), "sapbot-native-helpers");
  const dir = path.join(base, "native-helpers");
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function runSwiftScriptOrCachedBinary(params: {
  key: string;
  source: string;
  args: string[];
  cacheDir?: string;
  timeoutMs?: number;
}): Promise<string> {
  if (process.platform !== "darwin") {
    throw new Error("Native Apple Vision & Accessibility helpers are only available on macOS.");
  }

  const hash = createHash("sha256").update(params.source).digest("hex").slice(0, 12);
  const cacheDir = resolveNativeCacheDir(params.cacheDir);
  const srcPath = path.join(cacheDir, `${params.key}-${hash}.swift`);
  const binPath = path.join(cacheDir, `${params.key}-${hash}`);

  if (!existsSync(srcPath)) {
    writeFileSync(srcPath, params.source, "utf8");
  }

  if (!existsSync(binPath) && existsSync("/usr/bin/swiftc")) {
    try {
      await execFileAsync("/usr/bin/swiftc", ["-O", srcPath, "-o", binPath], {
        timeout: 45_000,
      });
    } catch {
      // Fallback to interpreted swift execution below
    }
  }

  const timeoutMs = Math.max(2_000, params.timeoutMs ?? 25_000);
  if (existsSync(binPath)) {
    const { stdout } = await execFileAsync(binPath, params.args, {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
    });
    return stdout;
  }

  // Fallback to swift CLI interpreting from file
  return await new Promise<string>((resolveOut, rejectOut) => {
    const child = spawn("/usr/bin/swift", [srcPath, ...params.args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      rejectOut(new Error(`Swift helper "${params.key}" timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
    timer.unref();
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      rejectOut(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolveOut(stdout);
      } else {
        rejectOut(new Error(stderr.trim() || `Swift helper exited with code ${code ?? -1}.`));
      }
    });
  });
}

/**
 * Parses Apple Vision OCR JSON stdout into normalized blocks and plain text.
 */
export function parseAppleVisionOcrJson(rawJson: string): {
  text: string;
  blocks: OcrTextBlock[];
} {
  const trimmed = rawJson.trim();
  if (!trimmed) return { text: "", blocks: [] };
  try {
    const parsed = JSON.parse(trimmed) as {
      text?: unknown;
      blocks?: Array<{
        text?: unknown;
        confidence?: unknown;
        box?: { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
      }>;
    };
    const blocks: OcrTextBlock[] = Array.isArray(parsed.blocks)
      ? parsed.blocks
          .filter((b) => typeof b?.text === "string" && b.text.trim().length > 0)
          .map((b) => ({
            text: String(b.text),
            confidence:
              typeof b.confidence === "number" && Number.isFinite(b.confidence)
                ? Math.max(0, Math.min(1, b.confidence))
                : 1,
            ...(b.box &&
            typeof b.box.x === "number" &&
            typeof b.box.y === "number" &&
            typeof b.box.width === "number" &&
            typeof b.box.height === "number"
              ? {
                  box: {
                    x: b.box.x,
                    y: b.box.y,
                    width: b.box.width,
                    height: b.box.height,
                  },
                }
              : {}),
          }))
      : [];
    const text =
      typeof parsed.text === "string" && parsed.text.trim()
        ? parsed.text.trim()
        : blocks.map((b) => b.text).join("\n");
    return { text, blocks };
  } catch {
    return { text: "", blocks: [] };
  }
}

/**
 * Formats captured window/region/element metadata + OCR text into a clean
 * context block ready to inject into a SapBot user prompt.
 */
export function formatScreenContextPromptBlock(result: ScreenContextCaptureResult): string {
  const lines: string[] = [];
  const headerParts = [
    result.appName ? `App: ${result.appName}` : "",
    result.windowTitle ? `Window: ${result.windowTitle}` : "",
    `Source: ${result.sourceKind}`,
    `Engine: ${result.engine}`,
  ].filter(Boolean);
  lines.push(`[Screen Context — ${headerParts.join(" | ")}]`);

  if (result.elementInfo) {
    const elParts = [
      result.elementInfo.role ? `role=${result.elementInfo.role}` : "",
      result.elementInfo.title ? `title="${result.elementInfo.title}"` : "",
      result.elementInfo.label && result.elementInfo.label !== result.elementInfo.title
        ? `label="${result.elementInfo.label}"`
        : "",
      result.elementInfo.value ? `value="${result.elementInfo.value}"` : "",
      result.elementInfo.description ? `desc="${result.elementInfo.description}"` : "",
    ].filter(Boolean);
    if (elParts.length > 0) {
      lines.push(`Element: ${elParts.join(" · ")}`);
    }
  }

  if (result.ocrText.trim()) {
    lines.push("Extracted OCR Text:");
    lines.push("```text");
    lines.push(result.ocrText.trim().slice(0, 8_000));
    lines.push("```");
  }

  return lines.join("\n");
}

/**
 * Runs on-device Apple Vision text recognition (`VNRecognizeTextRequest`) on an image file.
 */
export async function runAppleVisionOcr(
  imagePath: string,
  options?: { cacheDir?: string; timeoutMs?: number; recognitionLanguages?: string[] },
): Promise<{ text: string; blocks: OcrTextBlock[]; engine: "apple-vision" | "electron-capture" }> {
  if (process.platform !== "darwin" || !existsSync(imagePath)) {
    return { text: "", blocks: [], engine: "electron-capture" };
  }
  const langsArg = (options?.recognitionLanguages ?? ["en-US", "id-ID"]).join(",");
  const stdout = await runSwiftScriptOrCachedBinary({
    key: "sapbot-vision-ocr",
    source: SWIFT_VISION_OCR_SOURCE,
    args: [imagePath, langsArg],
    cacheDir: options?.cacheDir,
    timeoutMs: options?.timeoutMs ?? 20_000,
  });
  const parsed = parseAppleVisionOcrJson(stdout);
  return {
    ...parsed,
    engine: "apple-vision",
  };
}

/**
 * Lists visible desktop windows on macOS via CoreGraphics `CGWindowListCopyWindowInfo`.
 */
export async function listMacWindowsViaCoreGraphics(options?: {
  cacheDir?: string;
}): Promise<ScreenWindowInfo[]> {
  if (process.platform !== "darwin") return [];
  try {
    const stdout = await runSwiftScriptOrCachedBinary({
      key: "sapbot-window-list",
      source: SWIFT_WINDOW_LIST_SOURCE,
      args: [],
      cacheDir: options?.cacheDir,
      timeoutMs: 12_000,
    });
    const parsed = JSON.parse(stdout.trim() || "[]") as Array<{
      windowId?: number;
      name?: string;
      ownerName?: string;
      bounds?: { x: number; y: number; width: number; height: number };
    }>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((w) => typeof w.windowId === "number" && w.windowId > 0)
      .map((w) => ({
        id: `cg:${w.windowId}`,
        windowId: w.windowId ?? 0,
        name: w.name?.trim() || w.ownerName?.trim() || "Window",
        ownerName: w.ownerName?.trim() || "",
        bounds: w.bounds,
      }));
  } catch {
    return [];
  }
}

/**
 * Captures a specific macOS window ID via non-intrusive `screencapture -x -l <windowId>`.
 */
export async function captureMacWindowToFile(windowId: number, outputPath: string): Promise<boolean> {
  if (process.platform !== "darwin" || !Number.isInteger(windowId) || windowId <= 0) {
    return false;
  }
  mkdirSync(path.dirname(outputPath), { recursive: true });
  try {
    await execFileAsync("/usr/sbin/screencapture", ["-x", "-l", String(windowId), outputPath], {
      timeout: 15_000,
    });
    return existsSync(outputPath) && statSync(outputPath).size > 0;
  } catch {
    return false;
  }
}

/**
 * Launches the interactive macOS area/window picker (`screencapture -i -s -x`),
 * allowing the user to select a region or click a window (Space toggles window mode).
 */
export async function captureMacInteractiveAreaToFile(
  outputPath: string,
  timeoutMs = 120_000,
): Promise<{ captured: boolean; cancelled: boolean }> {
  if (process.platform !== "darwin") {
    return { captured: false, cancelled: false };
  }
  mkdirSync(path.dirname(outputPath), { recursive: true });
  try {
    await execFileAsync("/usr/sbin/screencapture", ["-i", "-s", "-x", outputPath], {
      timeout: timeoutMs,
    });
    const captured = existsSync(outputPath) && statSync(outputPath).size > 0;
    return { captured, cancelled: !captured };
  } catch {
    return { captured: false, cancelled: true };
  }
}

/**
 * Inspects the macOS Accessibility element under the specified coordinate (or current pointer).
 */
export async function inspectMacElementUnderCursor(options?: {
  x?: number;
  y?: number;
  cacheDir?: string;
}): Promise<ScreenContextElementInfo | null> {
  if (process.platform !== "darwin") return null;
  try {
    const args =
      typeof options?.x === "number" && typeof options?.y === "number"
        ? [String(Math.round(options.x)), String(Math.round(options.y))]
        : [];
    const stdout = await runSwiftScriptOrCachedBinary({
      key: "sapbot-ax-inspect",
      source: SWIFT_AX_INSPECT_SOURCE,
      args,
      cacheDir: options?.cacheDir,
      timeoutMs: 12_000,
    });
    const parsed = JSON.parse(stdout.trim() || "{}") as ScreenContextElementInfo;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Reads an image file and encodes a bounded PNG/JPEG data URL preview for UI display.
 */
export function readImageFileAsDataUrl(filePath: string, maxBytes = 6 * 1024 * 1024): string | undefined {
  try {
    if (!existsSync(filePath)) return undefined;
    const stats = statSync(filePath);
    if (stats.size <= 0 || stats.size > maxBytes) return undefined;
    const ext = path.extname(filePath).toLowerCase();
    const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png";
    return `data:${mime};base64,${readFileSync(filePath).toString("base64")}`;
  } catch {
    return undefined;
  }
}
