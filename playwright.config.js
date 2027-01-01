import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against the built single file (same build as
// docs/index.html, written to the gitignored output/e2e/ so docs/ is never
// touched). `vite preview` serves it on the loopback interface only; the tests
// themselves block every request that leaves that origin.
//
// Default projects: Chromium and WebKit. Firefox runs only on request through
// playwright.firefox.config.js (npm run test:e2e:firefox).

// The port is derived from this checkout's path so that two git worktrees
// running e2e at the same time never collide. GRSMD_E2E_PORT overrides it.
function portForThisCheckout() {
  const named = Number(process.env.GRSMD_E2E_PORT);
  if (Number.isInteger(named) && named > 0) return named;
  let hash = 0;
  for (const ch of process.cwd()) hash = (hash * 31 + ch.charCodeAt(0)) % 10000;
  return 4200 + (hash % 700);
}

const PORT = portForThisCheckout();
const BASE_URL = `http://127.0.0.1:${PORT}`;

// Spec: 1.8.1, 1.8.2. The built-in JUnit reporter writes the XML report to the
// gitignored output/test-results/; a release test run copies it into
// test-records/<version>/.
// Why: Playwright fills the hostname attribute with the project name, not the
// machine name, and writes attachment paths relative to the XML file.
// Why: The timing run (GRSMD_PERF=1) and the Firefox run write their own files,
// so they never replace the report of the default full run.
/**
 * @param {string} fileStem the start of the XML file name, e.g. "e2e"
 * @returns {[string, object]} the junit reporter entry of a Playwright config
 */
export function junitReporter(fileStem) {
  const stem = process.env.GRSMD_PERF ? `${fileStem}-perf` : fileStem;
  return ["junit", { outputFile: `output/test-results/${stem}-junit.xml`, stripANSIControlSequences: true, includeProjectInTestName: true }];
}

/** Why: These tests run in playwright.alone.config.js, one after another. */
export const ALONE = /@alone/;

export const firefoxProject = { name: "firefox", use: { ...devices["Desktop Firefox"] } };

export default defineConfig({
  testDir: "e2e",
  // *.e2e.js keeps these files out of vitest's default *.test.js / *.spec.js glob.
  testMatch: "**/*.e2e.js",
  outputDir: "output/e2e-results",
  fullyParallel: true,
  grepInvert: ALONE,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"], junitReporter("e2e")],
  use: {
    baseURL: BASE_URL,
    headless: true,
    // Keep the page's own CSP in force (Playwright can bypass it; we must not).
    bypassCSP: false,
    acceptDownloads: true,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"], trace: "off" } }, // Why: The trace copies the page at each step, which takes WebKit over a minute for a file of 100,000 lines.
  ],
  webServer: {
    command: `npx --no-install vite preview --outDir ../output/e2e --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: BASE_URL,
    // Never attach to some other server that happens to hold the port.
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
