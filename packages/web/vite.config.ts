import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 開発時は `eni serve`（既定 4000 番）の API に中継する
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { "/api": `http://127.0.0.1:${process.env.ENI_PORT ?? 4000}` },
  },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
