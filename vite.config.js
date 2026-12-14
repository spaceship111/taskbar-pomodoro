import { defineConfig } from "vite";
import { handleIcal } from "./src/ical-http.js";

function health(_req, res) {
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ ok: true }));
}

export default defineConfig({
  plugins: [
    {
      name: "ical-proxy",
      configureServer(server) {
        server.middlewares.use("/api/health", health);
        server.middlewares.use("/api/ical", async (req, res) => {
          await handleIcal(req, res);
        });
      },
      configurePreviewServer(server) {
        server.middlewares.use("/api/health", health);
        server.middlewares.use("/api/ical", async (req, res) => {
          await handleIcal(req, res);
        });
      },
    },
  ],
});
