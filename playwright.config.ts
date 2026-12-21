import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const localChrome = "/usr/bin/google-chrome";
const useLocalChrome = !process.env.CI && existsSync(localChrome);

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:4175",
    headless: true,
    launchOptions: useLocalChrome
      ? { executablePath: localChrome }
      : undefined,
  },
  webServer: {
    command: "npx vite preview --port 4175 --strictPort",
    url: "http://localhost:4175",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
