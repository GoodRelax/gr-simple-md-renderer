import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BUILT_FILE } from "./countedRequests.js";
import { dropFile, expect, test } from "./fixtures.js";

// Spec: INV-02 (7).
// Why: Neither the route nor a proxy shows the lookup of a host, and a proxy stops it, so the test reads the browser's own log of its lookups, which only Firefox writes with such a setting.
// Why: Nothing leaves this PC, because Firefox takes 127.0.0.1 for every name inside itself (network.dns.forceResolve).

const META = '<meta http-equiv="x-dns-prefetch-control" content="off" />';
const HOSTS = "lookup.invalid";
const LINKS = 4;
const DOCUMENT =
  `# Links\n\n[a](https://markdown.${HOSTS}/) <a href="https://html.${HOSTS}/">b</a> <https://bare.${HOSTS}/>\n\n` +
  // Why: A document must not turn the lookups on again.
  `<meta http-equiv="x-dns-prefetch-control" content="on"><link rel="dns-prefetch" href="https://hint.${HOSTS}/">\n\n[c](https://later.${HOSTS}/)\n`;

test.skip(({ browserName }) => browserName !== "firefox", "only Firefox logs its lookups");
test.setTimeout(60_000);

/**
 * Summary: The function shall open the page in a browser of its own, show the document there, and return how often the browser looked up a host by itself before the document and until the end.
 * Why: The log names each host as the 127.0.0.1 that stands for it, so the test counts the lookups; a file: page needs none for itself.
 */
async function lookups(playwright, folder, html, waitForEnd) {
  const logs = join(folder, "logs");
  mkdirSync(logs, { recursive: true });
  const file = join(folder, "index.html");
  writeFileSync(file, html);
  const browser = await playwright.firefox.launch({
    env: { ...process.env, MOZ_LOG: "timestamp,sync,nsHostResolver:5", MOZ_LOG_FILE: join(logs, "log") },
    firefoxUserPrefs: { "network.dns.forceResolve": "127.0.0.1", "network.proxy.type": 0, "network.trr.mode": 5 },
  });
  const count = () => readdirSync(logs).map((name) => readFileSync(join(logs, name), "latin1")).join("\n").split("Resolving host [").length - 1;
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(file).href);
    const before = count();
    await dropFile(page, { name: "links.md", text: DOCUMENT });
    await expect(page.locator("#preview a")).toHaveCount(LINKS);
    await waitForEnd(page, () => count() - before);
    const seen = count();
    // Why: A page of a host is a lookup that the log must show, or the count above says nothing.
    await page.goto(`http://control.${HOSTS}:59999/`).catch(() => {});
    await expect.poll(count).toBeGreaterThan(seen);
    return { before, byDocument: seen - before };
  } finally {
    await browser.close();
  }
}

test("INV-02 (7) should look up no host of a link that nobody pressed, whatever the document asks for", async ({ playwright }, testInfo) => {
  const html = readFileSync(BUILT_FILE, "utf8");
  expect(html.split(META)).toHaveLength(2);
  // Why: The same page without the meta shows that the log holds the lookups and how soon they come.
  const started = Date.now();
  let took = 0;
  const without = await lookups(playwright, testInfo.outputPath("without"), html.replace(META, ""), async (_page, byDocument) => {
    await expect.poll(byDocument, { timeout: 15_000 }).toBeGreaterThanOrEqual(LINKS);
    took = Date.now() - started;
  });
  expect(without.byDocument).toBeGreaterThanOrEqual(LINKS);
  const withMeta = await lookups(playwright, testInfo.outputPath("with"), html, (page) => page.waitForTimeout(Math.max(2000, took))); // Why: Nothing tells that no lookup comes.
  expect(withMeta).toEqual({ before: 0, byDocument: 0 });
});
