import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const IMS_ORIGIN = "https://ims.gov.il";
const IMS_HEADERS = { "user-agent": "TelAvivRainNowcast/1.0 (IMS Radar Analyzer)" };

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In development Vite stands in for the Cloudflare Pages Function (functions/api/[[path]].ts) and relays
    // the same two routes straight to ims.gov.il.
    proxy: {
      "/api/ims/manifest": {
        target: IMS_ORIGIN,
        changeOrigin: true,
        followRedirects: true,
        headers: { ...IMS_HEADERS, accept: "application/json" },
        rewrite: () => "/radar_satellite/0",
      },
      "/api/ims/file": {
        target: IMS_ORIGIN,
        changeOrigin: true,
        followRedirects: true,
        headers: IMS_HEADERS,
        rewrite: (path) => path.replace(/^\/api\/ims\/file/, ""),
      },
    },
  },
});
