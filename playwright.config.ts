import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  // Generous per-test budget: `next dev` compiles routes on first request under parallel workers.
  timeout: 75000,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: "http://localhost:3000",
    channel: "chrome",
  },
  webServer: {
    command: "npm run dev",
    port: 3000,
    reuseExistingServer: true,
    timeout: 120000,
  },
});
