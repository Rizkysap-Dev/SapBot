import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ["@sapbot/core", "@sapbot/contracts"],
      }),
    ],
    build: {
      license: { fileName: "third-party-licenses.json" },
      outDir: "out/main",
      rollupOptions: {
        external: ["node:sqlite", "electron"],
      },
    },
  },
  preload: {
    // Never externalize third-party packages here: BrowserWindow runs with sandbox: true.
    build: {
      license: { fileName: "third-party-licenses.json" },
      outDir: "out/preload",
      externalizeDeps: false,
      rollupOptions: {
        external: ["electron"],
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    // Use the same math renderer for markdown, diagrams and styles.
    resolve: { dedupe: ["katex"] },
    root: path.resolve(__dirname, "src/renderer"),
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "sapbot:prod-csp",
        apply: "build",
        transformIndexHtml(html) {
          const csp =
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: file: sapbot-media:; media-src 'self' data: blob: file: sapbot-media:; font-src 'self' data:; frame-src 'self' data: blob:; connect-src 'self'";
          return html.replace(
            "<head>",
            `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
          );
        },
      },
    ],
    build: {
      license: { fileName: "third-party-licenses.json" },
      outDir: path.resolve(__dirname, "out/renderer"),
    },
  },
});
