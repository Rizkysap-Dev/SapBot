import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { buildRemoteMediaResponseHeaders, serveLocalMediaRequest } from "./media-protocol.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Desktop sapbot-media protocol CORS and remote encoding normalization", () => {
  it("registers sapbot-media with corsEnabled and supportFetchAPI in Desktop main entrypoint", () => {
    const indexSrc = readFileSync(path.resolve(import.meta.dirname, "index.ts"), "utf8");
    const schemeBlockStart = indexSrc.indexOf('scheme: "sapbot-media"');
    assert.ok(schemeBlockStart >= 0, "Expected sapbot-media scheme registration");
    const schemeBlock = indexSrc.slice(schemeBlockStart, schemeBlockStart + 260);
    assert.match(schemeBlock, /supportFetchAPI:\s*true/);
    assert.match(schemeBlock, /corsEnabled:\s*true/);
  });

  it("sets Access-Control-Allow-Origin on local media responses across 200, 206, HEAD, 404, 405, and 416", async () => {
    const dir = makeTempDir("sapbot-media-cors-");
    const mdFile = path.join(dir, "Prompt.md");
    writeFileSync(mdFile, "# Sample Prompt\nHello world!\n", "utf8");

    const okRes = serveLocalMediaRequest(
      mdFile,
      { method: "GET", headers: new Headers() },
      { isDownload: true },
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("access-control-allow-origin"), "*");
    assert.equal(await okRes.text(), "# Sample Prompt\nHello world!\n");

    const rangeRes = serveLocalMediaRequest(mdFile, {
      method: "GET",
      headers: new Headers({ Range: "bytes=0-6" }),
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get("access-control-allow-origin"), "*");
    assert.equal(await rangeRes.text(), "# Sampl");

    const headRes = serveLocalMediaRequest(mdFile, { method: "HEAD", headers: new Headers() });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("access-control-allow-origin"), "*");

    const invalidRangeRes = serveLocalMediaRequest(mdFile, {
      method: "GET",
      headers: new Headers({ Range: "bytes=9999-" }),
    });
    assert.equal(invalidRangeRes.status, 416);
    assert.equal(invalidRangeRes.headers.get("access-control-allow-origin"), "*");

    const methodRes = serveLocalMediaRequest(mdFile, { method: "POST", headers: new Headers() });
    assert.equal(methodRes.status, 405);
    assert.equal(methodRes.headers.get("access-control-allow-origin"), "*");

    const missingRes = serveLocalMediaRequest(path.join(dir, "missing.md"), {
      method: "GET",
      headers: new Headers(),
    });
    assert.equal(missingRes.status, 404);
    assert.equal(missingRes.headers.get("access-control-allow-origin"), "*");
  });

  it("strips content-encoding, stale compressed content-length, and hop-by-hop headers while preserving uncompressed byte ranges", () => {
    // 1. Compressed upstream response (e.g., Cloudflare br/gzip already decompressed by Node fetch)
    const compressedUpstream = new Headers({
      "content-type": "application/octet-stream",
      "content-encoding": "br",
      "content-length": "1234",
      "transfer-encoding": "chunked",
      connection: "keep-alive",
      "content-disposition": 'attachment; filename="Prompt.md"',
    });
    const normalized = buildRemoteMediaResponseHeaders(compressedUpstream, "/data/sapbot/Prompt.md");
    assert.equal(normalized.has("content-encoding"), false);
    assert.equal(normalized.has("content-length"), false);
    assert.equal(normalized.has("transfer-encoding"), false);
    assert.equal(normalized.has("connection"), false);
    assert.equal(normalized.get("access-control-allow-origin"), "*");
    assert.equal(normalized.get("x-content-type-options"), "nosniff");
    assert.equal(normalized.get("content-disposition"), 'attachment; filename="Prompt.md"');

    // 2. Uncompressed 206 Partial Content binary media preserves content-length and content-range
    const rangeUpstream = new Headers({
      "content-type": "video/mp4",
      "content-length": "65536",
      "content-range": "bytes 0-65535/1048576",
      "accept-ranges": "bytes",
    });
    const normalizedRange = buildRemoteMediaResponseHeaders(rangeUpstream, "/data/sapbot/demo.mp4");
    assert.equal(normalizedRange.get("content-length"), "65536");
    assert.equal(normalizedRange.get("content-range"), "bytes 0-65535/1048576");
    assert.equal(normalizedRange.get("access-control-allow-origin"), "*");

    // 3. SVG still receives strict sandbox CSP
    const svgHeaders = buildRemoteMediaResponseHeaders(
      new Headers({ "content-type": "image/svg+xml" }),
      "/data/sapbot/diagram.svg",
    );
    assert.equal(svgHeaders.get("content-security-policy"), "sandbox");
    assert.equal(svgHeaders.get("access-control-allow-origin"), "*");
  });
});
