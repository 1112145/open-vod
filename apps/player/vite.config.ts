import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    conditions: ["development", "browser", "import", "default"],
  },
  server: {
    host: true,
    port: 5174,
  },
});
