// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { contrast } from "./helpers/contrast.ts";

// Spec: 5.8.1, 5.15.2.
// Why: The color table (GitHub / Primer colors, both themes) is read from style.css; the look itself is PRT-X16 / PRT-V10, and the effective colors in a real browser are checked by e2e/theme.e2e.js.

const here = dirname(fileURLToPath(import.meta.url));
const rawCss = readFileSync(resolve(here, "../css/style.css"), "utf8");
const mainJs = readFileSync(resolve(here, "../js/main.ts"), "utf8");

/** Summary: The function shall split style.css (comments removed) into the rules outside any @media block and the bodies of the "@media screen" blocks. */
function split(text: string) {
  let outside = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const screen = [];
  const other = []; // Why: These are the @media blocks other than screen and print (pointer, ...).
  for (let i = outside.indexOf("@media"); i >= 0; i = outside.indexOf("@media")) {
    const open = outside.indexOf("{", i);
    let depth = 0;
    let j = open;
    for (; j < outside.length; j++) {
      if (outside[j] === "{") depth++;
      if (outside[j] === "}" && --depth === 0) break;
    }
    const query = outside.slice(i, open + 1);
    if (/^@media screen\s*\{/.test(query)) screen.push(outside.slice(open + 1, j));
    else if (!/^@media print\s*\{/.test(query)) other.push(outside.slice(open + 1, j));
    outside = outside.slice(0, i) + outside.slice(j + 1);
  }
  return { outside, screen: screen.join("\n"), other: other.join("\n") };
}

const { outside: outsideCss, screen: screenCss, other: otherMediaCss } = split(rawCss);
// Why: What the screen shows is the rules outside @media plus the screen-only ones.
const css = `${outsideCss}\n${screenCss}`;

/** Summary: The function shall return the bodies of every "@media print { ... }" block, joined (comments removed). */
function printBlocks(text: string) {
  const plain = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  for (let i = plain.indexOf("@media print"); i >= 0; i = plain.indexOf("@media print", i + 1)) {
    const open = plain.indexOf("{", i);
    let depth = 0;
    let j = open;
    for (; j < plain.length; j++) {
      if (plain[j] === "{") depth++;
      if (plain[j] === "}" && --depth === 0) break;
    }
    out.push(plain.slice(open + 1, j));
  }
  return out.join("\n");
}

const printCss = printBlocks(rawCss);

/**
 * Summary: The function shall return the declarations for one exact selector, merged over every rule of `source` (top-level rules by default) whose selector list holds it.
 * Why: Later rules win, as in the cascade.
 */
function declarations(selector: string, source = css) {
  const out: Record<string, string> = {};
  for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(",").map((s) => s.trim());
    if (!selectors.includes(selector)) continue;
    for (const d of m[2].matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  }
  return out;
}

const value = (selector: string, property: string) => declarations(selector)[property];

// Spec: 5.8.1.
// Why: The dark column (Primer dark) is for the screen only (see AT-THM-18).
const DARK = [
  ["body.dark", "background", "#0d1117"],
  ["body.dark", "color", "#f0f6fc"],
  [".dark #preview", "background-color", "#0d1117"],
  [".dark #preview", "color", "#f0f6fc"],
  [".dark #topbar", "background", "#151b23"],
  [".dark #topbar", "border-bottom", "1px solid #3d444d"],
  [".dark #editor", "border-color", "#3d444d"],
  [".dark #editor", "color", "#f0f6fc"],
  [".dark pre", "background", "#151b23"],
  [".dark pre", "border", "1px solid #3d444d"],
  [".dark #preview a", "color", "#4493f8"],
  [".dark #copyright a", "color", "#4493f8"],
  [".dark #preview th", "border-color", "#3d444d"],
  [".dark #preview td", "border-color", "#3d444d"],
  [".dark blockquote", "color", "#9198a1"],
  [".dark blockquote", "border-left-color", "#3d444d"],
  [".dark .modal-content", "background-color", "#151b23"],
  [".dark .modal-content", "color", "#f0f6fc"],
  [".dark .modal-content", "border", "1px solid #3d444d"],
  [".dark .modal-section h3", "border-bottom-color", "#3d444d"],
  [".dark .close-btn", "color", "#9198a1"],
  [".dark .close-btn:hover", "color", "#f0f6fc"],
  [".dark #promptText", "background", "#0d1117"],
  [".dark #promptText", "border", "1px solid #3d444d"],
  [".dark #promptText", "color", "#f0f6fc"],
  [".dark .plantuml-error", "background-color", "#f851491a"],
  [".dark .plantuml-error", "color", "#f85149"],
  [".dark .plantuml-error", "border-color", "#da3633"],
  [".dark .external-image-placeholder", "background-color", "#151b23"],
  [".dark .external-image-placeholder", "color", "#9198a1"],
  [".dark .external-image-placeholder", "border-color", "#656c76"],
  [".dark .plantuml-pending", "background-color", "#151b23"],
  [".dark .plantuml-pending", "color", "#9198a1"],
  [".dark .plantuml-pending", "border-color", "#656c76"],
  [".dark #affordanceText", "color", "#9198a1"],
  [".dark #fileInfo", "background", "#151b23"],
  [".dark #fileInfo", "color", "#9198a1"],
  [".dark #fileInfo", "border-color", "#3d444d"],
  ["body.view-code.dark #fileInfo", "background", "#1A1E2E"],
  ["body.view-code.dark #fileInfo", "border-color", "#3d444d"],
  ["body.dark #keyHint", "background", "#3d444d"],
  ["body.dark #keyHint", "color", "#ffffff"],
  [".dark .toast", "background", "#3d444d"],
  [".dark .toast", "color", "#ffffff"],
  ["body.dark #codeViewBody", "background", "#0d1117"],
  ["body.dark #codeViewBody", "color", "#f0f6fc"],
  ["body.dark .code-line::before", "color", "#9198a1"],
  ["body.dark .code-line:hover", "background", "#151b23"],
  [".dark .diagram-copy-btn", "background", "#212830"],
  [".dark .diagram-copy-btn", "border-color", "#3d444d"],
  [".dark .diagram-copy-btn", "color", "#f0f6fc"],
  [".dark .md-block-editor", "color", "#f0f6fc"],
  [".dark .md-block-editor", "background", "#010409"],
  [".dark .md-block-editor", "outline-color", "#1f6feb"],
  // Spec: INV-77, INV-80.
  // Why: 15% of what is behind shows through (owner ruling 2026-10-27).
  ["body.dark #indexPanel", "background", "rgba(21, 27, 35, 0.85)"],
  ["body.dark #findPanel", "background", "rgba(21, 27, 35, 0.85)"],
  [".dark .md-block-editor:focus", "outline-color", "#1f6feb"],
  [".dark .md-invisible-overlay", "background", "#010409"],
  [".dark .grsmd-invisible", "background", "#bb800926"],
  ["body.dark.edit-mode #preview > .md-block:hover", "outline-color", "#656c76"],
  ["body.dark.edit-mode #preview > .md-block-hidden", "border-color", "#656c76"],
  ["body.dark.edit-mode #preview > .md-block-empty", "border-color", "#656c76"],
  [".dark #preview td.grsmd-cell-editing", "outline-color", "#1f6feb"],
  [".dark #preview th.grsmd-cell-editing", "outline-color", "#1f6feb"],
  [".dark #preview td.grsmd-cell-raw", "background", "#bb800926"],
  [".dark #preview th.grsmd-cell-raw", "background", "#bb800926"],
  // Why: These are the top bar's buttons, [?] aside (R6, owner rulings BI-14 to BI-16).
  [".dark #controls button", "background", "#212830"],
  [".dark #controls button", "border-color", "#3d444d"],
  [".dark #controls button", "color", "#f0f6fc"],
  [".dark #controls button:hover:not(:disabled)", "background", "#262c36"],
  [".dark #controls button:active:not(:disabled)", "background", "#2a313c"],
  [".dark #controls button:disabled", "color", "#656c76"],
  [".dark #controls button:focus-visible", "outline-color", "#1f6feb"],
  // Why: This is [Edit] while editing (R1, owner rulings BI-1, BI-2).
  ["body.dark.edit-mode #controls #editBtn", "background", "#238636"],
  ["body.dark.edit-mode #controls #editBtn", "border-color", "#2ea043"],
  ["body.dark.edit-mode #controls #editBtn", "color", "#fff"],
];

// Spec: 5.8.1.
// Why: The light column is by owner ruling 2026-10-21 (Primer light for the preview and the code view) and G6 (the editing blue).
const LIGHT = [
  ["#preview", "color", "#1f2328"],
  ["#preview a", "color", "#0969da"],
  ["pre", "background", "#f6f8fa"],
  ["blockquote", "color", "#59636e"],
  ["blockquote", "border-left", "4px solid #d1d9e0"],
  ["#preview th", "border", "1px solid #d1d9e0"],
  ["#preview td", "border", "1px solid #d1d9e0"],
  ["#codeViewBody", "background", "#ffffff"],
  ["#codeViewBody", "color", "#1f2328"],
  [".code-line::before", "color", "#59636e"],
  [".md-block-editor", "background", "#fffdf5"],
  [".md-block-editor", "outline", "1px solid #0969da"],
  // Spec: INV-77, INV-80.
  // Why: 15% of what is behind shows through (owner ruling 2026-10-27).
  ["#indexPanel", "background", "rgba(255, 255, 255, 0.85)"],
  ["#findPanel", "background", "rgba(255, 255, 255, 0.85)"],
  [".md-block-editor:focus", "outline", "2px solid #0969da"],
  [".md-invisible-overlay", "background", "#fffdf5"],
  [".grsmd-invisible", "background", "#fff8c5"],
  ["#preview td.grsmd-cell-editing", "outline", "2px solid #0969da"],
  ["#preview td.grsmd-cell-raw", "background", "#fff8c5"],
  // Why: These are the top bar's buttons, [?] aside (R6, owner rulings BI-14 to BI-16).
  ["#controls button", "background", "#f6f8fa"],
  ["#controls button", "border", "1px solid #d1d9e0"],
  ["#controls button", "color", "#1f2328"],
  ["#controls button:hover:not(:disabled)", "background", "#eff2f5"],
  ["#controls button:active:not(:disabled)", "background", "#e6eaef"],
  ["#controls button:disabled", "color", "#818b98"],
  ["#controls button:focus-visible", "outline", "2px solid #0969da"],
  ["#controls button:focus-visible", "outline-offset", "1px"],
  // Why: This is [Edit] while editing (R1, owner rulings BI-1, BI-2).
  ["body.edit-mode #controls #editBtn", "background", "#1f883d"],
  ["body.edit-mode #controls #editBtn", "border-color", "#1a7f37"],
  ["body.edit-mode #controls #editBtn", "color", "#fff"],
];

// Why: The light top bar and the #editor grounds (both themes, in style.css) do not change (owner ruling 2026-10-21).
const UNCHANGED = [
  ["#topbar", "background", "#f0f0f0"],
  ["#topbar", "border-bottom", "1px solid #ccc"],
  ["body.view-markdown #editor", "background", "#FFF8F0"],
  ["body.view-markdown.dark #editor", "background", "#2D2520"],
  ["body.view-code #editor", "background", "#F0F4FF"],
  ["body.view-code.dark #editor", "background", "#1A1E2E"],
  ["#copyright a", "color", "blue"],
  ["#keyHint", "background", "rgba(40, 40, 40, 0.8)"],
  ["#keyHint", "color", "#eeeeee"],
  [".toast", "background", "rgba(50, 50, 50, 0.92)"],
  [".code-line:hover", "background", "rgba(0, 0, 0, 0.03)"],
];

// Spec: 5.15.2.
const PRESSED = '.edit-palette-btn[aria-pressed="true"]';
const DISABLED = '.edit-palette-btn[aria-disabled="true"]';
const HOVER = '.edit-palette-btn:hover:not([aria-disabled="true"]):not([aria-pressed="true"])';
const UNSAVED_DOT = ".edit-palette.edit-palette-minimized.edit-palette-unsaved .edit-palette-grip::after";
const PALETTE = [
  [".dark .edit-palette", "background", "#151b23"],
  [".dark .edit-palette", "border-color", "#3d444d"],
  [".dark .edit-palette-popover", "background", "#151b23"],
  [".dark .edit-palette-popover", "border-color", "#3d444d"],
  [".dark .edit-palette-btn", "background", "#212830"],
  [".dark .edit-palette-btn", "border-color", "#3d444d"],
  [".dark .edit-palette-btn", "color", "#f0f6fc"],
  [`.dark ${HOVER}`, "background", "#262c36"],
  [`.dark ${PRESSED}`, "background", "#1f6feb"],
  [`.dark ${PRESSED}`, "color", "#ffffff"],
  [`.dark ${DISABLED}`, "color", "#656c76"],
  [`.dark ${DISABLED}`, "border-color", "#3d444db3"],
  [`.dark ${DISABLED}`, "background", "transparent"],
  [".dark .edit-palette-grip", "color", "#f0f6fc"],
  [".dark .edit-palette-status", "color", "#9198a1"],
  [PRESSED, "background", "#0969da"],
  [PRESSED, "color", "#ffffff"],
  [".edit-palette", "background", "#f6f7f8"],
  [".edit-palette-btn", "border", "1px solid #c4c7cb"],
  [".edit-palette-btn", "color", "#1f2328"],
  [HOVER, "background", "rgba(0, 0, 0, 0.06)"],
  [DISABLED, "color", "#b5b8bc"],
  [DISABLED, "border-color", "#e1e3e6"],
  [".edit-palette-btn", "background", "transparent"],
  [".edit-palette-status", "color", "#57606a"],
  [UNSAVED_DOT, "background", "#0969da"],
  [`.dark ${UNSAVED_DOT}`, "background", "#1f6feb"],
  // Why: The text color swatches are checked in staticChecks.test.ts (5.15.2).
];

// Spec: 5.8.1.
// Why: The highlight.js classes are grouped as in its github.css, with Primer 11.10.0 prettylights values [light, dark].
const SYNTAX: [group: string, selectors: string[], light: string, dark: string][] = [
  ["keyword", [".hljs-doctag", ".hljs-keyword", ".hljs-meta .hljs-keyword", ".hljs-template-tag", ".hljs-template-variable", ".hljs-type", ".hljs-variable.language_"], "#cf222e", "#ff7b72"],
  ["entity", [".hljs-title", ".hljs-title.class_", ".hljs-title.class_.inherited__", ".hljs-title.function_"], "#6639ba", "#d2a8ff"],
  ["constant", [".hljs-attr", ".hljs-attribute", ".hljs-literal", ".hljs-meta", ".hljs-number", ".hljs-operator", ".hljs-variable", ".hljs-selector-attr", ".hljs-selector-class", ".hljs-selector-id"], "#0550ae", "#79c0ff"],
  ["string", [".hljs-regexp", ".hljs-string", ".hljs-meta .hljs-string"], "#0a3069", "#a5d6ff"],
  ["variable", [".hljs-built_in", ".hljs-symbol"], "#953800", "#ffa657"],
  ["comment", [".hljs-comment", ".hljs-code", ".hljs-formula"], "#59636e", "#9198a1"],
  ["entity-tag", [".hljs-name", ".hljs-quote", ".hljs-selector-tag", ".hljs-selector-pseudo"], "#0550ae", "#7ee787"],
  ["storage-modifier-import", [".hljs-subst"], "#1f2328", "#f0f6fc"],
  ["markup-heading", [".hljs-section"], "#0550ae", "#1f6feb"],
  ["markup-list", [".hljs-bullet"], "#3b2300", "#f2cc60"],
  ["markup-italic", [".hljs-emphasis"], "#1f2328", "#f0f6fc"],
  ["markup-bold", [".hljs-strong"], "#1f2328", "#f0f6fc"],
  ["plain text", [".hljs"], "#1f2328", "#f0f6fc"],
];
// Why: Each row is [class, light color, light ground, dark color, dark ground].
const DIFF_MARKS = [
  [".hljs-addition", "#116329", "#dafbe1", "#aff5b4", "#033a16"],
  [".hljs-deletion", "#82071e", "#ffebe9", "#ffdcd7", "#67060c"],
];
// Why: The code text sits on the grounds of pre and the code view.
const CODE_GROUNDS = { light: ["#f6f8fa", "#ffffff"], dark: ["#151b23", "#0d1117"] };
// Spec: 5.8.1.
// Why: A known limitation is Primer's dark markup-heading on the dark grounds.
const LOW_CONTRAST: Record<string, Record<string, number>> = { "dark .hljs-section": { "#151b23": 3.74, "#0d1117": 4.08 } };

describe("theme colors in style.css (spec 5.8.1, 5.15.2)", () => {
  it.each(DARK)("AT-THM-01 should give in dark %s { %s: %s }", (selector, property, expected) => {
    expect(value(selector, property)).toBe(expected);
  });

  it.each(LIGHT)("AT-THM-02 should give in light %s { %s: %s }", (selector, property, expected) => {
    expect(value(selector, property)).toBe(expected);
  });

  it.each(UNCHANGED)("AT-THM-03 should keep unchanged %s { %s: %s }", (selector, property, expected) => {
    expect(value(selector, property)).toBe(expected);
  });

  it.each(PALETTE)("AT-THM-04 should give in the palette %s { %s: %s }", (selector, property, expected) => {
    expect(value(selector, property)).toBe(expected);
  });

  it("AT-THM-21 should give the top bar's buttons one shape in every browser (6px corners, a 1px frame, no browser look), and let [?] keep its own (R6)", () => {
    const buttons = declarations("#controls button");
    expect(buttons["border-radius"]).toBe("6px");
    expect(buttons.appearance).toBe("none");
    expect(buttons["-webkit-appearance"]).toBe("none");
    expect(buttons["font-family"]).toBe("inherit");
    const help = declarations("#helpBtn");
    for (const property of ["border-radius", "border", "appearance", "background"]) expect(help[property], property).toBeUndefined();
  });

  it("AT-THM-22 should align table cells to the top, and leave the side alignment to the delimiter row (owner ruling TVA1)", () => {
    for (const selector of ["#preview th", "#preview td"]) {
      expect(value(selector, "vertical-align"), selector).toBe("top");
      expect(value(selector, "text-align"), selector).toBeUndefined();
    }
  });

  it("AT-THM-24 should give the rendered document a fixed line height of 1.6, written once on #preview, and leave the font to the browser (owner ruling JGQA L1 = a)", () => {
    // Spec: 5.8.2
    expect(value("#preview", "line-height")).toBe("1.6");
    // Why: The line height is written once; a second rule for the lone selector #preview (screen or print) would let the two values drift apart.
    const written = [...rawCss.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector, body]) => selector.trim() === "#preview" && /(^|[;\s])line-height\s*:/.test(body));
    expect(written.map(([, selector]) => selector.trim())).toEqual(["#preview"]);
    expect(value("body", "line-height")).toBeUndefined();
    expect(value("body", "font-family")).toBe("sans-serif");
    expect(value("#preview", "font-family")).toBeUndefined();
    expect(value("#affordanceText", "line-height")).toBe("2");
  });

  it("AT-THM-27 (INV-85 (1-j)) should give the code view and the code editor one line height, a number that a browser cuts to a multiple of 1/4 px, and count lines by nothing else", () => {
    const heights = [...rawCss.matchAll(/--code-line-height:\s*([^;]+);/g)].map((m) => m[1]);
    expect(heights).toEqual(["1.5962"]);
    for (const body of ["#codeViewBody", "#codeEditBody"]) {
      expect(value(body, "line-height"), body).toBe("var(--code-line-height)");
      // Why: Chromium and WebKit lay lines out in steps of 1/64 px and cut the rest.
      const px = Math.floor(parseFloat(value(body, "font-size") as string) * Number(heights[0]) * 64) / 64;
      expect(px * 4, body).toBe(83);
    }
    for (const [property, count] of [["padding-bottom", "--code-extra-lines"], ["min-height", "--code-lines"]]) {
      const written = [...rawCss.matchAll(new RegExp(`${property}: calc\\(var\\(${count}, 0\\) \\* ([^;]+);`, "g"))].map((m) => m[1]);
      expect(written.map((rest) => rest.startsWith("var(--code-line-height) * 1em")), property).toEqual([true]);
    }
  });

  it("AT-THM-25 should drop the fade of the key hint with less motion asked for, and keep it without (INV-119)", () => {
    // Spec: INV-119
    const fade = declarations("#keyHint", css);
    expect(fade.transition).toBe("opacity 0.6s ease");
    const reduced = [...rawCss.matchAll(/@media \(prefers-reduced-motion: reduce\) \{\s*#keyHint \{([^}]*)\}\s*\}/g)].map((m) => m[1].trim());
    expect(reduced).toEqual(["transition: none;"]);
    // Why: No other rule of the screen fades, slides or scrolls smoothly; a new one needs its own answer to the setting.
    const moving = [...rawCss.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].filter(([, property, set]) => /^(transition|animation|scroll-behavior)/.test(property) && set.trim() !== "none");
    expect(moving.map(([, property, set]) => `${property}: ${set}`)).toEqual(["transition: opacity 0.6s ease"]);
  });

  it("AT-THM-05 should give inline code a ground in both themes, rounded with side padding, and give code inside pre none", () => {
    const light = declarations("#preview code:not(pre code)");
    expect(light.background).toBe("#818b981f");
    expect(light["border-radius"]).toBe("6px");
    expect(light.padding).toBe("0.2em 0.4em");
    expect(value(".dark #preview code:not(pre code)", "background")).toBe("#656c7633");
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = m[1].split(",").map((s) => s.trim());
      if (selectors.some((s) => /(^|[\s>])code\b/.test(s) && !/code:not\(pre code\)$/.test(s))) {
        expect(m[2], m[1]).not.toMatch(/background/);
      }
    }
  });

  it("AT-THM-06 should give highlighted code no ground or padding of its own (the pre's shows), with a ground for diff marks only", () => {
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/\.hljs/.test(m[1]) || /\.hljs-(addition|deletion)\b/.test(m[1])) continue;
      expect(m[2], m[1]).not.toMatch(/background|padding/);
    }
  });

  it("AT-THM-07 should give the Mermaid container a transparent ground", () => {
    expect(value(".mermaid", "background")).toBe("transparent");
  });

  it("AT-THM-08 should hold none of the replaced colors (old dark theme, the green editing color)", () => {
    for (const old of ["#1f7a3a", "#6fd08c", "#10301b", "#1b1d1f", "#5a5d62", "#2b2d30", "#45474b", "#66b3ff", "#5a5a5a", "#1e1e1e", "#d4d4d4", "#2b2b2b", "#2d1f1f"]) {
      expect(rawCss.toLowerCase(), old).not.toContain(old);
    }
  });

  it("AT-THM-09 should give the block editor and its marks layer the same ground in both themes (INV-70)", () => {
    expect(value(".dark .md-invisible-overlay", "background")).toBe(value(".dark .md-block-editor", "background"));
    expect(value(".md-invisible-overlay", "background")).toBe(value(".md-block-editor", "background"));
  });
});

describe("code block padding and print (spec 5.8.1, INV-53)", () => {
  it("AT-THM-16 should give a code block GitHub's 16px padding (owner ruling 2026-10-22)", () => {
    expect(value("pre", "padding")).toBe("16px");
  });

  it.each([".md-block-editor", ".md-block-editor:focus"])(
    "AT-THM-17 should show no ground, border or focus ring for %s in print (the dark rule is screen only)",
    (selector) => {
      const print = declarations(selector, printCss);
      expect(print.background, selector).toBe("none");
      expect(print.border, selector).toBe("none");
      expect(print.outline, selector).toBe("none");
    },
  );
});

describe("print keeps the light colors (spec 5.8.1, owner ruling 2026-10-22)", () => {
  // Why: These patterns are every dark rule for what can be printed: the document, the code view, the placeholders, the diagram copy buttons, the block editor and the table cells of unit E (grsmd-cell-*).
  const printable = /#preview|(^|\s)pre\b|blockquote|\.hljs|#codeViewBody|\.code-line|\.plantuml|\.external-image|#affordanceText|\.md-block-editor|\.katex|\.diagram-copy|\.grsmd-cell|^body\.dark$/;
  // Why: Edit-mode outlines and bands are hints on the screen, not printed content.
  const isPrintable = (selector: string) => printable.test(selector) && !/\.edit-mode\b/.test(selector);
  const darkPrintable = [
    ...DARK.map(([selector]) => selector),
    ...SYNTAX.flatMap(([, selectors]) => selectors.map((sel: string) => `body.dark ${sel}`)),
    ...DIFF_MARKS.map(([sel]) => `body.dark ${sel}`),
    ".dark .katex",
    ".dark .diagram-copy-btn",
    'body.dark #preview span[style*="#CF222E" i]',
  ].filter(isPrintable);

  it("AT-THM-18a should cover in the list the page, the preview, code, the code view and the editor (check of the check)", () => {
    for (const sel of ["body.dark", ".dark #preview", ".dark pre", "body.dark .hljs-keyword", "body.dark #codeViewBody", ".dark .md-block-editor"]) {
      expect(darkPrintable).toContain(sel);
    }
  });

  it.each([...new Set(darkPrintable)])("AT-THM-18b should keep %s inside @media screen only", (selector) => {
    expect(Object.keys(declarations(selector, outsideCss)), "outside @media").toEqual([]);
    expect(Object.keys(declarations(selector, screenCss)).length, "in @media screen").toBeGreaterThan(0);
  });

  it("AT-THM-18c should not use the dark theme for printable content in a rule outside @media screen (top level or another @media)", () => {
    for (const m of `${outsideCss}\n${otherMediaCss}`.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const selector of m[1].split(",").map((x) => x.trim())) {
        if (/\.dark\b/.test(selector)) expect(isPrintable(selector), selector).toBe(false);
      }
    }
  });
});

describe("print hides the transient screen messages (spec 5.8.1)", () => {
  it.each(["#keyHint", "#toastContainer"])("AT-THM-19 should hide %s in print (over the inline display)", (selector) => {
    expect(declarations(selector, printCss).display).toBe("none !important");
  });

  it.each(["::highlight(grsmd-find)", "::highlight(grsmd-find-current)"])("AT-THM-26 (INV-80 (8)) should give %s no ground and no color of its own in print", (selector) => {
    expect(declarations(selector, printCss)).toEqual({ "background-color": "transparent", color: "inherit" });
  });

  it("AT-THM-20 should drop the mark of .grsmd-invisible in print (no ground, no shadow; !important beats the dark rule) but keep the character in the layout (INV-70)", () => {
    const print = declarations(".grsmd-invisible", printCss);
    expect(print.background).toBe("none !important");
    expect(print["box-shadow"]).toBe("none !important");
    expect(print.display).toBeUndefined();
  });
});

describe("code highlighting colors (spec 5.8.1, owner ruling 2026-10-22: Primer prettylights)", () => {
  it("AT-THM-10 should import no highlight.js theme CSS in main.ts", () => {
    expect(mainJs).not.toMatch(/highlight\.js\/styles\//);
    expect(mainJs).not.toMatch(/vs2015|github(-dark)?\.css/);
  });

  const rows = SYNTAX.flatMap(([group, selectors, light, dark]) =>
    selectors.flatMap((sel: string) => [
      [group, sel, sel, light],
      [group, sel, `body.dark ${sel}`, dark],
    ]),
  );
  it.each(rows)("AT-THM-14a should give the %s class %s its color (as %s)", (_group, _class, selector, expected) => {
    expect(value(selector, "color")).toBe(expected);
  });

  it.each(DIFF_MARKS)("AT-THM-14b should give the diff mark %s its color and ground in both themes", (sel, lc, lb, dc, db) => {
    expect(declarations(sel)).toMatchObject({ color: lc, "background-color": lb });
    expect(declarations(`body.dark ${sel}`)).toMatchObject({ color: dc, "background-color": db });
  });

  it("AT-THM-14c should leave out the non-color declarations of github.css, with no italic and no bold (owner ruling JGQA M8)", () => {
    // Spec: 5.8.1
    expect(value(".hljs-emphasis", "font-style")).toBeUndefined();
    expect(value(".hljs-strong", "font-weight")).toBeUndefined();
    expect(value(".hljs-section", "font-weight")).toBeUndefined();
  });

  it("AT-THM-23 should set no bold and no italic in the rules of code colors, in every line and theme (owner ruling JGQA M8)", () => {
    // Spec: 5.8.1
    const codeRules = [...rawCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => selector.includes(".hljs") || selector.includes("::highlight(grsmd-code-"));
    expect(codeRules.length).toBeGreaterThan(30);
    const styled = codeRules.filter(([, , body]) => /font-weight:\s*(bold|[6-9]00)|font-style:\s*(italic|oblique)/.test(body)).map(([, selector]) => selector.trim());
    expect(styled).toEqual([]);
  });

  const pairs = [
    ...SYNTAX.flatMap(([, selectors, light, dark]) =>
      selectors.flatMap((sel: string) => [
        ...CODE_GROUNDS.light.map((g) => [`light ${sel}`, light, g]),
        ...CODE_GROUNDS.dark.map((g) => [`dark ${sel}`, dark, g]),
      ]),
    ),
    ...DIFF_MARKS.flatMap(([sel, lc, lb, dc, db]) => [
      [`light ${sel}`, lc, lb],
      [`dark ${sel}`, dc, db],
    ]),
  ];
  it.each(pairs)("AT-THM-15 should give a contrast of 4.5 or more for %s %s on %s (known limitation listed)", (name, color, ground) => {
    const known = LOW_CONTRAST[name]?.[ground];
    if (known !== undefined) {
      expect(contrast(color, ground)).toBeCloseTo(known, 2);
    } else {
      expect(contrast(color, ground)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
