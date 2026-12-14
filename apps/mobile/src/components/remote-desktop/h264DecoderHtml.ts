/**
 * Extracts AVC codec string (e.g. `avc1.42c029`) from an Annex-B H.264 NAL bitstream.
 */
export function extractAvcCodecFromAnnexB(bytes: Uint8Array): string | null {
  for (let i = 0; i + 5 < bytes.byteLength; i += 1) {
    if (bytes[i] !== 0 || bytes[i + 1] !== 0) continue;
    let codeLen = 0;
    if (bytes[i + 2] === 1) {
      codeLen = 3;
    } else if (bytes[i + 2] === 0 && bytes[i + 3] === 1) {
      codeLen = 4;
    } else {
      continue;
    }
    const nalPos = i + codeLen;
    if (nalPos + 3 >= bytes.byteLength) break;
    const nalType = (bytes[nalPos] ?? 0) & 0x1f;
    if (nalType === 7) {
      const p = (bytes[nalPos + 1] ?? 0x42).toString(16).padStart(2, "0");
      const c = (bytes[nalPos + 2] ?? 0xc0).toString(16).padStart(2, "0");
      const l = (bytes[nalPos + 3] ?? 0x29).toString(16).padStart(2, "0");
      return `avc1.${p}${c}${l}`.toLowerCase();
    }
    i = nalPos;
  }
  return null;
}

/**
 * Self-contained HTML/JS WebCodecs H.264 Annex-B decoder page executed inside mobile WKWebView / Chromium WebView.
 */
export const REMOTE_DESKTOP_H264_PLAYER_HTML = `<!doctype html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #07080B;
    }
    canvas {
      width: 100%;
      height: 100%;
      display: block;
      object-fit: contain;
    }
  </style>
</head>
<body>
  <canvas id="rdCanvas"></canvas>
  <script>
    (function () {
      var canvas = document.getElementById('rdCanvas');
      var ctx = canvas.getContext('2d', { alpha: false });
      var supported = typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined';
      var post = function (msg) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(msg));
        }
      };

      if (!supported) {
        post({ type: 'unsupported', reason: 'WebCodecs VideoDecoder unavailable' });
        window.__sapbotH264Push = function () {};
        window.__sapbotH264Reset = function () {};
        return;
      }

      var decoder = null;
      var currentCodec = 'avc1.42c029';
      var currentWidth = 0;
      var currentHeight = 0;
      var waitingForKey = true;
      var firstFramePosted = false;
      var errCount = 0;

      function extractCodec(bytes) {
        for (var i = 0; i + 5 < bytes.length; i++) {
          if (bytes[i] !== 0 || bytes[i + 1] !== 0) continue;
          var codeLen = 0;
          if (bytes[i + 2] === 1) codeLen = 3;
          else if (bytes[i + 2] === 0 && bytes[i + 3] === 1) codeLen = 4;
          else continue;
          var nalPos = i + codeLen;
          if (nalPos + 3 >= bytes.length) break;
          if ((bytes[nalPos] & 0x1f) === 7) {
            var p = (bytes[nalPos + 1] || 0x42).toString(16).padStart(2, '0');
            var c = (bytes[nalPos + 2] || 0xc0).toString(16).padStart(2, '0');
            var l = (bytes[nalPos + 3] || 0x29).toString(16).padStart(2, '0');
            return ('avc1.' + p + c + l).toLowerCase();
          }
          i = nalPos;
        }
        return null;
      }

      function closeDecoder() {
        if (decoder) {
          try { if (decoder.state !== 'closed') decoder.close(); } catch (_) {}
          decoder = null;
        }
        waitingForKey = true;
      }

      window.__sapbotH264Reset = function () {
        closeDecoder();
        firstFramePosted = false;
        errCount = 0;
      };

      window.__sapbotH264Push = function (b64, isKey, width, height, timestamp) {
        try {
          var raw = atob(b64);
          var bytes = new Uint8Array(raw.length);
          for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
          var key = Boolean(isKey);
          if (!decoder && !key) return;
          var detected = key ? extractCodec(bytes) : null;
          var codec = detected || currentCodec;
          if (!decoder || decoder.state === 'closed' || currentWidth !== width || currentHeight !== height || (detected && detected !== currentCodec)) {
            if (!key) {
              closeDecoder();
              return;
            }
            closeDecoder();
            currentCodec = codec;
            currentWidth = width;
            currentHeight = height;
            decoder = new VideoDecoder({
              output: function (frame) {
                errCount = 0;
                try {
                  if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
                    canvas.width = frame.displayWidth;
                    canvas.height = frame.displayHeight;
                  }
                  if (ctx) ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
                  if (!firstFramePosted) {
                    firstFramePosted = true;
                    post({ type: 'firstFrame', width: frame.displayWidth, height: frame.displayHeight });
                  }
                } finally {
                  frame.close();
                }
              },
              error: function (e) {
                closeDecoder();
                errCount += 1;
                if (errCount >= 3) {
                  post({ type: 'unsupported', reason: e && e.message ? e.message : 'H264 decode error' });
                }
              }
            });
            decoder.configure({
              codec: codec,
              codedWidth: width,
              codedHeight: height,
              optimizeForLatency: true
            });
            waitingForKey = true;
          }
          if (waitingForKey && !key) return;
          waitingForKey = false;
          if (decoder.decodeQueueSize > 3) {
            if (!key) return;
            try { decoder.reset(); decoder.configure({ codec: currentCodec, codedWidth: currentWidth, codedHeight: currentHeight, optimizeForLatency: true }); } catch (_) {}
          }
          decoder.decode(new EncodedVideoChunk({
            type: key ? 'key' : 'delta',
            timestamp: Math.max(0, Math.round(timestamp || 0)),
            data: bytes
          }));
        } catch (err) {
          errCount += 1;
          if (errCount >= 3) {
            post({ type: 'unsupported', reason: err && err.message ? err.message : 'H264 failure' });
          }
        }
      };

      post({ type: 'ready', supported: true });
    })();
  </script>
</body>
</html>`;
