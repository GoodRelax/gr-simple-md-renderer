import { defineConfig } from "@playwright/test";
import baseConfig, { ALONE, firefoxProject, junitReporter } from "./playwright.config.js";

// Why: Firefox runs by itself, and its report must not replace the one of the other two.
const REPORT = process.argv.includes("--project=firefox") ? "e2e-firefox-alone" : "e2e-alone";

// Spec: 1.8.1.
// Summary: The run shall take the tests with the tag @alone, which measure how long the page stands still, one after another.
// Why: Other tests beside them stretch these times over their limits, so the default run leaves them out.
export default defineConfig({
  ...baseConfig,
  grep: ALONE,
  grepInvert: undefined,
  workers: 1,
  reporter: [["list"], junitReporter(REPORT)],
  projects: [...(baseConfig.projects ?? []), firefoxProject],
});
