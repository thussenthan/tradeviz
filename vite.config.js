import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: "client",
  server: {
    port: 5173,
    host: "127.0.0.1",
    proxy: {
      "/api": "http://localhost:4141"
    }
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true
  }
});
