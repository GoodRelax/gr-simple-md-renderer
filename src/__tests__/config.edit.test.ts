import { describe, it, expect } from "vitest";
import mermaid from "mermaid";
import { CONFIG } from "../js/config.ts";
import { makeLexer } from "./helpers/samples.ts";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { Tokens } from "marked";

describe("CONFIG.edit (spec 5.2)", () => {
  it("AT-CFG-01 (5.2, INV-68, INV-57) should hold the agreed values, and no double-tap values for the preview (owner ruling AQ3)", () => {
    const e = CONFIG.edit;
    expect(e.paletteMarginPx).toBe(16);
    expect(e.paletteLongPressMs).toBe(500); // Spec: INV-68.
    // Why: The value is for the palette grip only, where a touch or pen double tap minimizes (INV-68, owner rulings PD1, PD2).
    expect(e.paletteDoubleTapMs).toBe(500);
    // Why: A touch double tap does not start editing in the preview (owner ruling AQ3), and a pen is as touch (owner ruling AQ13), so there is no double-tap timing for it.
    expect(e).not.toHaveProperty("doubleTapMaxIntervalMs");
    expect(e).not.toHaveProperty("doubleTapMaxDistancePx");
    expect(e.defaultFileName).toBe("untitled.md");
    expect(e.commitBudgetMs).toBe(300);
    expect(e.diffMaxCells).toBe(250000);
    expect(e.titleUnsavedPrefix).toBe("* ");
    expect(e.tableLineBreak).toBe("<br>");
    expect(Object.keys(e.mermaidSamples).sort()).toEqual(["class", "flowchart", "sequence", "state"]);
  });

  it("AT-CFG-02 should make the table template a 3-column table with 3 body rows", () => {
    const tokens = makeLexer()(CONFIG.edit.tableTemplate).filter((t) => t.type !== "space");
    expect(tokens).toHaveLength(1);
    expect(tokens[0].type).toBe("table");
    expect((tokens[0] as Tokens.Table).header).toHaveLength(3);
    expect((tokens[0] as Tokens.Table).rows).toHaveLength(3);
  });

  it.each(["flowchart", "sequence", "state", "class"])(
    "AT-CFG-03a should parse the content of the %s sample, which is a mermaid fence",
    async (key) => {
      const sample = CONFIG.edit.mermaidSamples[key as keyof typeof CONFIG.edit.mermaidSamples];
      const m = /^```mermaid\n([\s\S]*)\n```$/.exec(sample) as RegExpExecArray;
      expect(m).not.toBe(null);
      await expect(mermaid.parse(m[1])).resolves.toBeTruthy();
    },
  );

  it("AT-CFG-03b should reject broken syntax with mermaid.parse in this environment (check of the check)", async () => {
    await expect(mermaid.parse("flowchart TD\n    A -->|x B")).rejects.toThrow();
  });
});

/** Why: The formula is the WCAG 2 relative luminance of #rrggbb. */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("CONFIG.edit text colors and invisible marks (INV-66, INV-70, 5.14.14)", () => {
  it("AT-CFG-06 should hold the agreed values", () => {
    expect(CONFIG.edit.textColors).toEqual({
      red: { light: "#CF222E", dark: "#F85149" },
      blue: { light: "#0550AE", dark: "#58A6FF" },
      green: { light: "#1A7F37", dark: "#3FB950" },
    });
    expect(CONFIG.edit.invisibleMarkMaxChars).toBe(50000);
    expect(CONFIG.edit.invisibleMarkMaxMarks).toBe(2000);
    expect(CONFIG.edit.caretLineMaxChars).toBe(20000); // Spec: INV-84.
  });

  // Why: The text can be on the page, the block editor and the table header in light, and on the page, the block editor (inset) and muted in dark.
  const GROUNDS = { light: ["#ffffff", "#fffdf5", "#f6f8fa"], dark: ["#0d1117", "#010409", "#151b23"] };
  it.each(
    Object.entries(CONFIG.edit.textColors).flatMap(([name, c]) =>
      (["light", "dark"] as const).flatMap((theme) => GROUNDS[theme].map((ground: string) => [name, theme, c[theme], ground])),
    ),
  )("AT-CFG-07a should give a contrast of 4.5 or more for %s (%s) %s on %s", (_name, _theme, color, ground) => {
    expect(contrast(color, ground)).toBeGreaterThanOrEqual(4.5);
  });

  it("AT-CFG-07b should give 21 for black on white by the formula (check of the check)", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
  });
});

describe("AT-CFG-15 (INV-108) the toast of a save dialog that ended with AbortError", () => {
  it("should hold the agreed English ASCII text and a toast long enough to press", () => {
    expect(CONFIG.messages.edit.saveAborted).toBe("Not saved.");
    expect(CONFIG.messages.edit.saveAbortedDownload).toBe("Download");
    expect(CONFIG.edit.saveAbortedToastMs).toBe(10000);
    expect(CONFIG.edit.saveAbortedToastMs).toBeGreaterThan(CONFIG.codeView.toastDurationMs);
  });
});

describe("the dark text colors in style.css (INV-66, 5.14.14)", () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css/style.css"), "utf8");
  it.each(Object.entries(CONFIG.edit.textColors))("AT-CFG-08 should show the light value of %s as its dark pair", (_name, { light, dark }) => {
    const rule = new RegExp(`body\\.dark #preview span\\[style\\*="${light}" i\\] \\{\\s*color: ${dark} !important;\\s*\\}`);
    expect(css).toMatch(rule);
  });
});
