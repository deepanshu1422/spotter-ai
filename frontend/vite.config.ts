import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  build: {
    chunkSizeWarningLimit: 1200, // maplibre-gl is ~1 MB on its own, split into its own cached chunk
    rollupOptions: {
      output: { manualChunks: { maplibre: ["maplibre-gl", "react-map-gl/maplibre"] } },
    },
  },
});
