import { defineConfig } from "@playwright/test";
import baseConfig, { firefoxProject, junitReporter } from "./playwright.config.js";

// Opt-in Firefox run (npm run test:e2e:firefox). Same tests and server as the
// default config; only the browser differs. Needs `npx playwright install firefox`.
export default defineConfig({
  ...baseConfig,
  // Spec: 1.8.1. Its own JUnit file (e2e-firefox-junit.xml).
  reporter: [["list"], junitReporter("e2e-firefox")],
  projects: [firefoxProject],
});
