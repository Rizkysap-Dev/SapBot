import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sanitizeAcpToolDisplayName } from "./providers/acp-driver.js";

describe("UI Audit Phase 1A — ACP Tool Display Label Sanitization", () => {
  it("collapses multi-line Python scripts to a concise label instead of raw code in chat pills", () => {
    const rawScript = `/data/sapbot/SapBot/Agents/content-creator-3689e47c/.venv/bin/python -c "
from pathlib import Path
from PIL import Image, ImageDraw
WORK = Path('/data/sapbot/SapBot/Agents/content-creator-3689e47c/affiliate/batch-1')
print('done')
"`;
    assert.equal(sanitizeAcpToolDisplayName(rawScript), "Run Python script");
  });

  it("condenses absolute-path ffmpeg, ffprobe, edge-tts, and Python file executions", () => {
    assert.equal(
      sanitizeAcpToolDisplayName(
        "/usr/bin/ffmpeg -y -i /data/sapbot/clip.mp4 -vf fps=1/9 /data/sapbot/out_%02d.jpg",
      ),
      "Run ffmpeg",
    );
    assert.equal(
      sanitizeAcpToolDisplayName(
        "/data/sapbot/SapBot/Agents/content-creator/.venv/bin/python /data/sapbot/scripts/build_affiliate_video.py --inputs a.mp4",
      ),
      "Run Python script",
    );
    assert.equal(
      sanitizeAcpToolDisplayName("edge-tts --voice id-ID-GadisNeural --text 'Halo' --write-media out.mp3"),
      "Run edge-tts",
    );
  });

  it("caps long single-line commands cleanly and preserves short tool names", () => {
    assert.equal(sanitizeAcpToolDisplayName("read_file"), "read_file");
    assert.equal(sanitizeAcpToolDisplayName("   "), "tool");
    const longSingleLine = "x".repeat(90);
    const sanitized = sanitizeAcpToolDisplayName(longSingleLine);
    assert.ok(sanitized.length <= 64);
    assert.ok(sanitized.endsWith("…"));
  });
});
