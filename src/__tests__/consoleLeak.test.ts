import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import katex from "katex";
import hljs from "highlight.js/lib/common";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import PlantUmlTextEncoder from "../js/classes/PlantUmlTextEncoder.ts";
import SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import { CONFIG } from "../js/config.ts";
import { KATEX_OPTIONS, lazyMath } from "../js/lazyMath.ts";
import { markdownRendererOf } from "./helpers/markdownRendererOf.ts";
import { plantUmlRendererOf, sentBy } from "./helpers/consentParts.ts";
import type { BlockLexer } from "../js/classes/MarkdownBlockModel.ts";
import type { LazyMath } from "../js/lazyMath.ts";
import type { AutoHighlightResult } from "highlight.js";
import type { Tokens } from "marked";

// Spec: CON-03, AT-ELN-05, AT-ELN-06, AT-ELN-07, AT-ELN-08, AT-ELN-09, AT-ELN-10.
// Why: The libraries are the real ones, because the lines come from them; AT-FAST-63 checks the ones of the built file.

type ConsoleLine = [method: string, ...args: unknown[]];
type MathRenderer = { level: string; renderer: (token: Partial<Tokens.Generic>) => string };

const METHODS = (Object.keys(console) as (keyof Console)[]).filter((key) => typeof console[key] === "function") as "log"[];

/** Summary: The function shall silence every method of the console and return the calls made from now on. */
function watchConsole(): ConsoleLine[] {
  const lines: ConsoleLine[] = [];
  for (const method of METHODS) vi.spyOn(console, method).mockImplementation((...args) => void lines.push([method, ...args]));
  return lines;
}

/**
 * Summary: The function shall return the code element as highlightElement alone leaves it (the page before CON-03 covered the libraries).
 * @param html - a pre with a code element
 */
function coloredByLibrary(html: string): string {
  const box = document.createElement("div");
  box.innerHTML = html;
  hljs.highlightElement(codeOf(box));
  return codeOf(box).outerHTML;
}

const codeOf = (box: Element) => box.querySelector("code") as HTMLElement;

describe("AT-ELN the libraries write no text of the document to the console (CON-03, RVF-52)", () => {
  let preview: HTMLElement;
  let math: LazyMath;
  let renderer: MarkdownRenderer;
  let lexer: BlockLexer;
  let lines: ConsoleLine[];

  const mathRenderers = () => math.extension.extensions as unknown as MathRenderer[];
  const setUp = (library: boolean) => {
    const marked = new Marked();
    math = lazyMath(markedKatex, KATEX_OPTIONS, library ? katex : null);
    marked.use(math.extension);
    lexer = (src) => marked.lexer(src);
    renderer = markdownRendererOf(preview, new MarkedParser(marked), { colorizer: library ? new HljsColorizer() : null, math });
  };
  const show = (markdown: string) => renderer.renderBlocks(MarkdownBlockModel.fromBody(markdown, lexer, 1));

  beforeEach(() => {
    preview = document.createElement("div");
    document.body.appendChild(preview);
    lines = watchConsole();
  });

  afterEach(() => {
    preview.remove();
    vi.restoreAllMocks();
  });

  const CODE: [label: string, markdown: string, html: string | null][] = [
    ["a fence of an unknown language", "```secretlang\nmy secret = 1\n```", '<pre><code class="language-secretlang">my secret = 1\n</code></pre>'],
    ["a fence named nohighlight", "```nohighlight\nmy secret = 1\n```", '<pre><code class="language-nohighlight">my secret = 1\n</code></pre>'],
    ["raw HTML with data-highlighted", '<pre><code class="language-js" data-highlighted="yes">let secret = 1;</code></pre>', null],
    ["raw HTML with elements, a known language", '<pre><code class="language-js">let <b>secret</b> = 1;</code></pre>', null],
    ["raw HTML with elements, an unknown language", '<pre><code class="language-secretlang">my <b>secret</b> = 1</code></pre>', null],
    ["raw HTML, the unknown language on the pre", '<pre class="lang-secretlang"><code>my secret = 1</code></pre>', null],
    ["raw HTML with elements, nohighlight", '<pre><code class="nohighlight">my <b>secret</b> = <a href="#x">1</a></code></pre>', null],
    ["raw HTML with elements, no-highlight", '<pre><code class="no-highlight">my <b>secret</b> = 1</code></pre>', null],
    ["raw HTML with elements, nohighlight on the pre", '<pre class="nohighlight"><code>my <b>secret</b> = 1</code></pre>', null],
    ["a fence of a known language", "```js\nlet secret = 1;\n```", '<pre><code class="language-js">let secret = 1;\n</code></pre>'],
    ["a fence with no language", "```\nlet secret = 1;\n```", null],
  ];

  it.each(CODE)("AT-ELN-05 (CON-03) should leave no console line, and the page as highlight.js leaves it, for %s", (label, markdown, html) => {
    const expected = label.endsWith("no language") ? null : coloredByLibrary(html ?? markdown);
    lines.length = 0;
    setUp(true);
    show(markdown);
    expect(lines).toEqual([]);
    expect(codeOf(preview).textContent).toContain("secret");
    if (expected !== null) expect(codeOf(preview).outerHTML).toBe(expected);
  });

  it.each(CODE)("AT-ELN-06 (CON-03) should leave no console line for %s, colored when highlight.js arrives after the page was drawn", (_label, markdown) => {
    setUp(false);
    show(markdown);
    renderer.useLibrary("hljs", new HljsColorizer());
    renderer.highlightPending();
    const late = codeOf(preview).outerHTML;
    setUp(true);
    show(markdown);
    expect(late).toBe(codeOf(preview).outerHTML);
    expect(lines).toEqual([]);
  });

  // Why: Each form is compared with the code before CON-03 covered the libraries (the _highlight below, as of 49b873e), so a form that the page shows in another way cannot hide.
  it("AT-ELN-10 (CON-03) should show every form of a raw HTML code block (the class on the code and on the pre, data-highlighted, inner elements) as it did when highlightElement got every block, and leave no console line", () => {
    const classes = ["", "language-js", "lang-js", "js", "language-secretlang", "secretlang", "nohighlight", "no-highlight", "NoHighlight", "language-nohighlight", "language--", "js nohighlight", "nohighlight js", "language-js nohighlight", "hljs"];
    const marks = ["", ' data-highlighted=""', ' data-highlighted="yes"'];
    const texts = ["let secret = 1;", 'let <b>secret</b> = <a href="#x">1</a>;'];
    const attr = (name: string) => (name === "" ? "" : ` class="${name}"`);
    const forms = classes.flatMap((onCode) => classes.flatMap((onPre) => marks.flatMap((mark) => texts.map((text) => `<pre${attr(onPre)}><code${attr(onCode)}${mark}>${text}</code></pre>`))));
    const highlightAsBefore = (block: HTMLElement) => {
      const names = `${block.className} ${(block.parentNode as Element).className}`;
      const isNamed = /\blang(?:uage)?-([\w-]+)\b/i.test(names) || names.split(/\s+/).some((name) => /^no-?highlight$/i.test(name) || (name !== "" && Boolean(hljs.getLanguage(name))));
      if (!isNamed) block.classList.add(`language-${hljs.highlightAuto(block.textContent as string).language || "plaintext"}`);
      hljs.highlightElement(block);
    };
    // Why: The detection runs every language, and the forms hold two texts, so each text is detected once.
    const detect = hljs.highlightAuto.bind(hljs);
    const detected = new Map<string, AutoHighlightResult>();
    vi.spyOn(hljs, "highlightAuto").mockImplementation((text) => detected.get(text) ?? (detected.set(text, detect(text)).get(text) as AutoHighlightResult));
    const draw = (isBefore: boolean, isLate: boolean) => {
      setUp(!isLate);
      if (isBefore) renderer._highlight = highlightAsBefore;
      show(`<div>${forms.join("")}</div>`); // Why: One HTML block is sanitized once, so the test stays fast.
      if (isLate) {
        renderer.useLibrary("hljs", new HljsColorizer());
        renderer.highlightPending();
      }
      return [...preview.querySelectorAll("pre")].map((pre) => pre.outerHTML);
    };
    for (const isLate of [false, true]) {
      const before = draw(true, isLate);
      expect(lines.length).toBeGreaterThan(0);
      lines.length = 0;
      const now = draw(false, isLate);
      expect(now).toHaveLength(forms.length);
      expect(forms.filter((_form, i) => now[i] !== before[i])).toEqual([]);
      expect(lines).toEqual([]);
    }
  }, 60_000);

  const FORMULAS = [
    ["characters LaTeX does not take in math", "a \u79d8\u5bc6 b"],
    ["\\message", "a \\message{secret} b"],
    ["\\errmessage", "a \\errmessage{secret} b"],
    ["\\show with a command", "a \\show\\alpha b"],
    ["\\show with a letter", "a \\show s b"],
    ["\\show with a group", "a \\show{secret} b"],
    ["a line break LaTeX does not take", "a \\\\ b"],
    ["a command KaTeX does not trust", "\\href{https://secret.example}{b}"],
    ["an unknown command", "\\secret b"],
  ];

  it.each(FORMULAS)("AT-ELN-07 (CON-03) should leave no console line, and give the HTML of KaTeX's default settings, for a formula with %s", (_label, tex) => {
    const expected = { inline: katex.renderToString(tex, { throwOnError: false, displayMode: false }), block: katex.renderToString(tex, { throwOnError: false, displayMode: true }) };
    lines.length = 0;
    for (const isLate of [false, true]) {
      setUp(!isLate);
      if (isLate) math.useKatex(katex);
      const [inline, block] = [...mathRenderers()].sort((a) => (a.level === "inline" ? -1 : 1));
      expect(inline.renderer({ text: tex, raw: `$${tex}$`, displayMode: false })).toBe(expected.inline);
      expect(block.renderer({ text: tex, raw: `$$\n${tex}\n$$`, displayMode: true })).toBe(`${expected.block}\n`);
      show(`$${tex}$\n\n$$\n${tex}\n$$\n`);
    }
    expect(lines).toEqual([]);
  });

  it("AT-ELN-08 should not let a \\gdef of one formula reach the next, and leave the shared options as they are", () => {
    setUp(true);
    const draw = (text: string) => mathRenderers()[0].renderer({ text, raw: text, displayMode: false });
    const before = draw("\\secretmacro");
    draw("\\gdef\\secretmacro{x}\\secretmacro");
    expect(draw("\\secretmacro")).toBe(before);
    expect(Object.keys(KATEX_OPTIONS.macros as object)).toEqual(["\\message", "\\errmessage", "\\show"]);
  });

  it("AT-ELN-09 (CON-03) should leave no console line from the code view, its colors for the editor and the PlantUML encoder", async () => {
    const view = new SourceFileRenderer(CONFIG, preview, new HljsColorizer(), false, vi.fn());
    for (const name of ["a.js", "a.secret", "a.txt"]) {
      const file = new File(["let secret = 1; \u79d8"], name);
      await view.render(file, () => true, "let secret = 1; \u79d8", () => {});
      expect(preview.textContent).toContain("secret");
    }
    expect(view.highlightText("let secret = 1;", "js")).toContain("hljs-");
    expect(view.highlightText("let secret = 1;", "secretlang")).toBeNull();
    const diagrams = plantUmlRendererOf(preview, new PlantUmlTextEncoder());
    sentBy(diagrams);
    preview.replaceChildren(document.createElement("div"));
    expect(await diagrams.send(preview.firstElementChild as HTMLElement, "@startuml\nsecret \u79d8\n@enduml", "light").hasImage).toBe(true);
    expect(lines).toEqual([]);
  });
});
