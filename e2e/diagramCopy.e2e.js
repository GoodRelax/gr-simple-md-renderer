import { drawAllDiagrams, expect, renderMarkdown, test } from "./fixtures.js";

// Spec: 5.28 (7).
// Why: Only a browser turns the SVG of a diagram into a picture; the buttons themselves are AT-DCC.

test("5.28 (7) should copy a diagram as an SVG that needs nothing from the page, and as a PNG of twice its size with its picture", async ({ page }) => {
  // Why: A test may not write to the clipboard of every browser, so a stand-in keeps what the buttons write.
  await page.addInitScript(() => {
    window.__e2eCopied = {};
    window.ClipboardItem = class {
      constructor(parts) {
        Object.assign(window.__e2eCopied, parts);
      }
    };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async () => {} } });
  });
  await page.goto("/");
  await renderMarkdown(page, `# T\n\n${["flowchart LR\n  A[one] -- text --> B{two}\n  style A fill:#ff0000", "sequenceDiagram\n  A->>B: hi", "pie\n  \"a\": 1\n  \"b\": 2"].map((source) => `\`\`\`mermaid\n${source}\n\`\`\``).join("\n\n")}\n`);
  await drawAllDiagrams(page);
  const bars = page.locator("#preview .diagram-copy-bar");
  await expect(bars).toHaveCount(3);
  for (const bar of await bars.all()) {
    for (const [name, type] of [["Copy SVG", "image/svg+xml"], ["Copy PNG", "image/png"]]) {
      await bar.getByRole("button", { name }).click();
      await expect.poll(() => page.evaluate((key) => window.__e2eCopied[key]?.size ?? 0, type)).toBeGreaterThan(0);
    }
    const copied = await bar.evaluate(async (element) => {
      const shown = element.nextElementSibling.querySelector("svg");
      const { width, height } = shown.getBoundingClientRect();
      const text = await window.__e2eCopied["image/svg+xml"].text();
      const root = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
      const bitmap = await createImageBitmap(window.__e2eCopied["image/png"]);
      const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
      const paper = canvas.getContext("2d");
      paper.drawImage(bitmap, 0, 0);
      const { data } = paper.getImageData(0, 0, bitmap.width, bitmap.height);
      const colors = new Set();
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255) colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
      window.__e2eCopied = {};
      return {
        svg: [root.localName, root.textContent === shown.textContent, /var\(|<style/.test(text)],
        sizeOff: Math.max(Math.abs(Number(root.getAttribute("width")) - width), Math.abs(Number(root.getAttribute("height")) - height)),
        pngOff: Math.max(Math.abs(bitmap.width - 2 * width), Math.abs(bitmap.height - 2 * height)),
        colors: colors.size,
      };
    });
    expect(copied.svg).toEqual(["svg", true, false]);
    expect(copied.sizeOff).toBeLessThan(1);
    expect(copied.pngOff).toBeLessThan(2);
    expect(copied.colors).toBeGreaterThan(3);
  }
});

test.describe("a copy that fails", () => {
  test.use({ allowPageProblems: { texts: [/^console\.error: (?:SVG|PNG) copy of diagram \d+ in block \d+ failed: /] } });

  test("FS-09 should say so in both buttons, inside the view and in one line each", async ({ page }) => {
    await page.addInitScript(() => {
      window.ClipboardItem = class {};
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: () => Promise.reject(new Error("no")) } });
    });
    await page.setViewportSize({ width: 400, height: 700 });
    await page.goto("/");
    await renderMarkdown(page, "> - ```mermaid\n>   flowchart LR\n>     A --> B\n>   ```\n");
    await drawAllDiagrams(page);
    const buttons = page.locator("#preview .diagram-copy-btn");
    const before = await buttons.evaluateAll((all) => all.map((button) => button.getBoundingClientRect().height));
    for (const name of ["Copy SVG", "Copy PNG"]) await page.getByRole("button", { name }).click();
    await expect(buttons).toHaveText(["Copy failed", "Copy failed"]);
    const shown = await buttons.evaluateAll((all) =>
      all.map((button) => {
        const [box, bar] = [button, button.parentElement].map((element) => element.getBoundingClientRect());
        return { isCut: button.scrollWidth > button.clientWidth, isOutside: box.left < bar.left - 1 || box.right > bar.right + 1 || box.right > innerWidth, height: box.height };
      }),
    );
    expect(shown).toEqual(before.map((height) => ({ isCut: false, isOutside: false, height })));
  });
});
