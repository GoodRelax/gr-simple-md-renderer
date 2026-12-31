// Spec: AT-XFB, INV-110, INV-117, INV-120, INV-139.
// Summary: The tests shall check image height retention and the screen and print rules that affect it.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { applyMediaHeights } from "../js/domMediaHeights.ts";
import { dropEvent, settle, setupApp } from "./helpers/appStack.ts";
import { fakeFileHandle } from "./helpers/fakeFs.ts";

vi.mock("../js/utils.ts", async (original) => ({
  ...(await original<typeof import("../js/utils.ts")>()),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));
vi.mock("../js/earlyInput.ts", async (original) => ({
  ...(await original<typeof import("../js/earlyInput.ts")>()),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("AT-XFB-01 should suppress a late image retry after opening a code document and retain consent", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const app = await setupApp({ codeEditor: true });
  try {
    const url = "https://example.test/picture.png";
    const body = `![picture](${url})\n`;
    const handle = fakeFileHandle({ name: "pictures.md", content: [body] });
    document.dispatchEvent(dropEvent(new File([body], handle.name, { lastModified: 1000 }), handle));
    await settle();
    app.markdownRenderer.placeholders.placeholders()[0].click();
    app.preview.querySelector("img")!.dispatchEvent(new Event("load"));

    await app.ui.reloadDocument();
    await settle();
    const image = app.preview.querySelector("img")!;
    const marked = image.getAttribute("src");
    expect(marked).toMatch(/\?grsmd=\d+$/);

    document.dispatchEvent(dropEvent(new File(["{}\n"], "other.json")));
    await settle();
    expect(app.drawing.viewKind.isCodeViewActive()).toBe(true);
    expect(app.preview.contains(image)).toBe(false);
    image.dispatchEvent(new Event("error"));
    expect(image.getAttribute("src")).toBe(marked);
    expect(app.markdownRenderer.placeholders.addressOf(url)).not.toBeNull();
  } finally {
    app.teardown();
  }
});

/** Spec: INV-117, INV-120. @purity non-pure */
function readCss(name: string): string {
  return readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
}

type Rule = { selectors: string[]; declarations: string[] };

/**
 * Spec: INV-117, INV-120.
 * Why: The tested media blocks close at the left margin, and their selector lists put each top-level selector on its own line.
 * @purity pure
 */
function rulesFor(css: string, media: string): Rule[] {
  const opening = `@media ${media} {`;
  const start = css.indexOf(opening);
  if (start < 0) return [];
  const body = css.slice(start + opening.length);
  const end = body.search(/^\}/m);
  return Array.from(body.slice(0, end).matchAll(/([^{}]+)\{([^{}]*)\}/g), /** @purity pure */ ([, selectors, declarations]) => ({
    selectors: selectors.trim().split(/,\s*\r?\n\s*/),
    declarations: declarations.split(";").map(/** @purity pure */ (declaration) => declaration.trim()),
  }));
}

/** Spec: INV-117, INV-120. @purity pure */
function resetsMinimum(rule: Rule, property: string): boolean {
  const reset = new RegExp(`^${property}:\\s*0(?:px)?\\s*!important$`);
  return rule.declarations.some(/** @purity pure */ (declaration) => reset.test(declaration));
}

/**
 * Spec: INV-117, INV-120.
 * Why: Test the subject and exclusions separately so jsdom does not have to match a selector list nested in both :where() and :not().
 * @purity semi-pure-mutable
 */
function matchesImage(image: HTMLImageElement, selector: string): boolean {
  const withExclusions = /^(.*):where\(:not\(([^()]*)\)\)$/.exec(selector);
  if (!withExclusions) return image.matches(selector);
  const [, subject, exclusions] = withExclusions;
  return image.matches(subject) && exclusions.split(",").every((excluded) => !image.matches(excluded.trim()));
}

it("AT-XFB-02 should exempt a held image from the desktop minimum reset and keep the height cap", () => {
  const preview = document.createElement("div");
  preview.id = "preview";
  const image = preview.appendChild(document.createElement("img"));
  const rules = rulesFor(readCss("style.css"), "screen and (pointer: fine)");
  const resets = rules.filter(/** @purity pure */ (rule) => resetsMinimum(rule, "min-height"));

  /** @purity semi-pure-mutable */
  const applies = (rule: Rule) => rule.selectors.some(/** @purity semi-pure-mutable */ (selector) => matchesImage(image, selector));
  expect(resets.some(applies)).toBe(true);
  image.classList.add("grsmd-media-height");
  expect(resets.some(applies)).toBe(false);
  const capsImage = rules.some(/** @purity semi-pure-mutable */ (rule) => applies(rule) && rule.declarations.some(
    /** @purity pure */ (declaration) => declaration.startsWith("max-height:") && declaration.includes("--grsmd-image-screen-height"),
  ));
  expect(capsImage).toBe(true);
});

it("AT-XFB-03 should override both written minimum sizes on paper even while the image holds a reload height", () => {
  const preview = document.createElement("div");
  preview.id = "preview";
  preview.innerHTML = '<span class="grsmd-image-zoom-frame"><img style="min-width:1600px;min-height:1600px"></span>';
  const image = preview.querySelector("img")!;
  const resets = rulesFor(readCss("print.css"), "print").filter(/** @purity pure */ (rule) =>
    resetsMinimum(rule, "min-width") && resetsMinimum(rule, "min-height"),
  );

  const resetSelectors = resets.flatMap((rule) => rule.selectors);
  expect(resetSelectors.some((selector) => matchesImage(image, selector))).toBe(true);
  image.classList.add("grsmd-media-height");
  // Why: The added type selector gives the image rule priority over the generic retained-height rule.
  const heldSelector = "#preview img.grsmd-media-height";
  expect(resetSelectors).toContain(heldSelector);
  expect(image.matches(heldSelector)).toBe(true);
});

it("AT-XFB-04 should inspect adjacent images in linear work and read layout before reserving heights", () => {
  const root = document.createElement("div");
  const picture = '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">';
  root.innerHTML = `<pre><code class="language-plantuml"></code></pre><p><em>Text ${picture}</em><br>${picture.repeat(64)}<br><span>${picture}</span> more text</p>`;
  const diagram = root.querySelector("pre")!;
  const images = [...root.querySelectorAll("img")];
  const inlineStyle = document.createElement("span").style;
  inlineStyle.display = "inline";
  let readAfterWrite = false;
  const readStyle = vi.spyOn(globalThis, "getComputedStyle").mockImplementation(() => {
    readAfterWrite ||= Boolean(diagram.style.minHeight || images[1].style.minHeight);
    return inlineStyle;
  });

  applyMediaHeights(root, { diagrams: [90], images: images.map(() => 120) });

  expect(readStyle.mock.calls.length).toBeLessThanOrEqual(3 * images.length);
  expect(readAfterWrite).toBe(false);
  expect(diagram.style.minHeight).toBe("90px");
  expect(images.map((image) => image.style.minHeight)).toEqual(["", ...Array<string>(64).fill("120px"), ""]);
});

/** Spec: INV-120. @purity non-pure */
it("AT-XFB-05 should reserve height after a preserved newline and skip an image sharing a line with text", () => {
  const root = document.createElement("div");
  const picture = '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">';
  root.innerHTML = `<pre>Caption\n${picture}\n${picture} caption</pre>`;
  const readStyle = globalThis.getComputedStyle.bind(globalThis);
  const preStyle = {
    getPropertyValue: (property: string) => property === "white-space-collapse" ? "preserve" : "",
  } as CSSStyleDeclaration;
  vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element) =>
    element.tagName === "PRE" ? preStyle : readStyle(element));
  applyMediaHeights(root, { diagrams: [], images: [120, 120] });
  const [first, second] = root.querySelectorAll("img");
  expect(first.style.minHeight).toBe("120px");
  expect(second.style.minHeight).toBe("");
});
