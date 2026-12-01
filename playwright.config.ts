import { defineConfig } from "@playwright/test";

const baseURL = "http://localhost:5173";
const reuseExistingServer = !process.env.CI;

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  use: { baseURL, browserName: "chromium", trace: "retain-on-failure" },
  webServer: [
    {
      command: "node apps/api/dist/index.js",
      env: { HOST: "127.0.0.1" },
      url: "http://127.0.0.1:3001/health",
      reuseExistingServer,
    },
    {
      command: "pnpm --filter @acme/web exec vite preview --host localhost --port 5173 --strictPort",
      url: baseURL,
      reuseExistingServer,
    },
  ],
});
