import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function sarvaaiPrecachePlugin(): Plugin {
  return {
    name: "sarvaai-sw-precache",
    apply: "build",
    closeBundle() {
      const distDir = path.resolve(__dirname, "dist");
      const swPath = path.join(distDir, "sw.js");
      const assetsDir = path.join(distDir, "assets");
      if (!fs.existsSync(swPath)) return;

      const assetUrls: string[] = [];
      if (fs.existsSync(assetsDir)) {
        for (const entry of fs.readdirSync(assetsDir)) {
          if (/\.(js|css|woff2?|svg|png|webp)$/i.test(entry)) {
            assetUrls.push(`/assets/${entry}`);
          }
        }
      }

      const swSource = fs.readFileSync(swPath, "utf8");
      const updated = swSource.replace(
        "/* __PRECACHE_ASSETS__ */ []",
        JSON.stringify(assetUrls)
      );
      fs.writeFileSync(swPath, updated, "utf8");
    },
  };
}

export default defineConfig({
  plugins: [react(), sarvaaiPrecachePlugin()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
});
