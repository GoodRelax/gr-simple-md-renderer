import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures.js";

// Spec: INV-75.
// Why: The page itself must still load under its CSP, which the fixtures check.

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const installed = (name) => JSON.parse(readFileSync(`node_modules/${name}/package.json`, "utf8")).version;

async function builtHtml(page) {
  const response = await page.request.get("/");
  expect(response.ok()).toBe(true);
  return response.text();
}

test("PRT-AA01 should end the built file with the notices of every direct dependency", async ({ page }) => {
  const html = await builtHtml(page);
  const start = html.lastIndexOf("<!--\nGR Simple Markdown (GRSMD)\nCopyright 2026 GoodRelax\n");
  expect(start).toBeGreaterThan(0);
  const comment = html.slice(start, html.indexOf("-->", start) + 3);
  // Why: The comment is the last thing in <body>, and holds no other comment end.
  expect(html.slice(start + comment.length).replace(/\s+/g, " ").trim()).toBe("</body> </html>");
  // Why: GRSMD's own notice comes first (LIC-2) and then the third-party notices, with the Apache License 2.0 in full once, shared with the Apache-2.0 entries.
  expect(comment).toContain('\nLicensed under the Apache License, Version 2.0 (the "License");\n');
  expect(comment).toContain("\nThe full text of the License is below, in the section that starts with ");
  expect(comment.indexOf("\nTHIRD-PARTY SOFTWARE NOTICES\n")).toBeGreaterThan(comment.indexOf("limitations under the License."));
  expect(comment.split("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION")).toHaveLength(2);
  for (const name of Object.keys(pkg.dependencies)) {
    expect(comment, name).toContain(`\n  ${name} ${installed(name)} `);
  }
  // Why: These two are code bundled inside a dist, and the KaTeX fonts.
  expect(comment).toContain(" -- inside @mermaid-js/diagram-venn\n");
  expect(comment).toContain("with Reserved Font Name KaTeX_Main.");
  // Why: The OFL text is taken from another font package, so only the license may come from it, not its copyright lines.
  expect(comment).toContain("SIL OPEN FONT LICENSE Version 1.1");
  expect(comment).not.toContain("Inter Project");
  expect(comment).toContain("Copyright (c) 2013-2020 Khan Academy and other contributors");
  expect(comment).toContain("Apache License\n");
  // Why: The CSP must still be first in <head>, with the pointer right after it.
  const csp = html.indexOf('http-equiv="Content-Security-Policy"');
  const pointer = html.indexOf("<!-- Third-party notices: see the comment at the end of this file. -->");
  expect(csp).toBeGreaterThan(0);
  expect(pointer).toBeGreaterThan(csp);
  expect(pointer).toBeLessThan(html.indexOf("<script"));
});

for (const lang of ["en", "ja"]) {
  test(`PRT-AA02 should list the bundled software in the help's Licenses section (${lang})`, async ({ page }) => {
    await page.goto("/");
    await page.locator("#helpBtn").click();
    await page.locator(`#helpModal [data-help-lang="${lang}"]`).click();
    await page.locator(`#helpModal .help-body[lang="${lang}"] [data-open-guide]`).click();
    const section = page.locator(`#guideModal .help-body[lang="${lang}"] [data-help-section="licenses"]`);
    await expect(section).toBeVisible();
    await expect(section.locator("h3")).toHaveText(lang === "en" ? "Licenses" : "\u30e9\u30a4\u30bb\u30f3\u30b9");
    await section.locator("summary").click(); // Why: Licenses is folded (HT-1).
    // Why: GRSMD's own license comes first, before the third-party list (LIC-2).
    await expect(section.locator("p").first()).toBeVisible();
    await expect(section.locator("p").first()).toContainText("GRSMD");
    await expect(section.locator("p").first()).toContainText("Apache License 2.0");
    await expect(section.locator("p").first()).toContainText(lang === "en"
      ? "the end of the page source"
      : "\u30da\u30fc\u30b8\u306e\u30bd\u30fc\u30b9\u306e\u672b\u5c3e");
    await expect(page.locator("#copyright")).toHaveText("\u00a9 2026 GoodRelax. Apache-2.0.");
    const list = section.locator("[data-third-party-list]");
    await expect(list).toBeVisible();
    await expect(list).toContainText(`mermaid ${installed("mermaid")} (MIT)`);
    await expect(list).toContainText(`dompurify ${installed("dompurify")} (Apache-2.0)`);
    await expect(list).toContainText("KaTeX fonts");
    await expect(list.locator("*")).toHaveCount(0); // Why: The list is text only, escaped.
  });
}
