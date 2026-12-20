import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const require = createRequire(import.meta.url);

/** Excalidraw の手描き用字体（日本語の手書き風も含む）。CDN に頼らず eni から配る */
const fontsDir = path.join(path.dirname(require.resolve("@excalidraw/excalidraw")), "fonts");

function excalidrawFonts(): Plugin {
  let outDir = "dist";
  return {
    name: "eni-excalidraw-fonts",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    // 開発中は node_modules から直接返す
    configureServer(server) {
      server.middlewares.use("/fonts", (req, res, next) => {
        const file = path.join(fontsDir, decodeURIComponent((req.url ?? "").split("?")[0]));
        if (!file.startsWith(fontsDir) || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader("Content-Type", "font/woff2");
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      cpSync(fontsDir, path.join(outDir, "fonts"), { recursive: true });
    },
  };
}

// 開発時は `eni serve`（既定 4000 番）の API に中継する
export default defineConfig({
  plugins: [react(), excalidrawFonts()],
  define: { "process.env.IS_PREACT": JSON.stringify("false") },
  server: {
    proxy: { "/api": `http://127.0.0.1:${process.env.ENI_PORT ?? 4000}` },
  },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
