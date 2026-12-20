import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import katex from "katex";
import hljs from "highlight.js/lib/common";
import DOMPurify from "dompurify";
import plantumlEncoder from "plantuml-encoder";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.js";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.js";
import PlantUMLRenderer from "../js/classes/PlantUMLRenderer.js";
import SourceFileRenderer from "../js/classes/SourceFileRenderer.js";
import { CONFIG } from "../js/config.js";
import { KATEX_OPTIONS, lazyMath } from "../js/lazyMath.js";

// Spec: CON-03, AT-ELN-05, AT-ELN-06, AT-ELN-07, AT-ELN-08, AT-ELN-09.
// Why: The libraries are the real ones, because the lines come from them; AT-FAST-63 checks the ones of the built file.

const METHODS = Object.keys(console).filter((key) => typeof console[key] === "function");

/**
 * Summary: The function shall silence every method of the console and return the calls made from now on.
 * @returns {unknown[][]}
 */
function watchConsole() {
  const lines = [];
  for (const method of METHODS) vi.spyOn(console, method).mockImplementation((...args) => void lines.push([method, ...args]));
  return lines;
}

/**
 * Summary: The code element as highlightElement alone leaves it (the page before CON-03 covered the libraries).
 * @param {string} html a pre with a code element
 * @returns {string}
 */
function coloredByLibrary(html) {
  const box = document.createElement("div");
  box.innerHTML = html;
  hljs.highlightElement(box.querySelector("code"));
  return box.querySelector("code").outerHTML;
}

describe("AT-ELN the libraries write no text of the document to the console (CON-03, RVF-52)", () => {
  let preview;
  let math;
  let renderer;
  let lexer;
  let lines;

  const setUp = (library) => {
    const marked = new Marked();
    math = lazyMath(markedKatex, KATEX_OPTIONS, library ? katex : null);
    marked.use(math.extension);
    lexer = (src) => marked.lexer(src);
    renderer = new MarkdownRenderer(preview, marked, library ? hljs : null, DOMPurify, undefined, math);
  };
  const show = (markdown) => renderer.renderBlocks(MarkdownBlockModel.fromBody(markdown, lexer, 1));

  beforeEach(() => {
    preview = document.createElement("div");
    document.body.appendChild(preview);
    lines = watchConsole();
  });

  afterEach(() => {
    preview.remove();
    vi.restoreAllMocks();
  });

  const CODE = [
    ["a fence of an unknown language", "```secretlang\nmy secret = 1\n```", '<pre><code class="language-secretlang">my secret = 1\n</code></pre>'],
    ["a fence named nohighlight", "```nohighlight\nmy secret = 1\n```", '<pre><code class="language-nohighlight">my secret = 1\n</code></pre>'],
    ["raw HTML with data-highlighted", '<pre><code class="language-js" data-highlighted="yes">let secret = 1;</code></pre>', null],
    ["raw HTML with elements, a known language", '<pre><code class="language-js">let <b>secret</b> = 1;</code></pre>', null],
    ["raw HTML with elements, an unknown language", '<pre><code class="language-secretlang">my <b>secret</b> = 1</code></pre>', null],
    ["raw HTML, the unknown language on the pre", '<pre class="lang-secretlang"><code>my secret = 1</code></pre>', null],
    ["a fence of a known language", "```js\nlet secret = 1;\n```", '<pre><code class="language-js">let secret = 1;\n</code></pre>'],
    ["a fence with no language", "```\nlet secret = 1;\n```", null],
  ];

  it.each(CODE)("AT-ELN-05 CON-03 %s: no console line, and the page is as highlight.js leaves it", (label, markdown, html) => {
    const expected = label.endsWith("no language") ? null : coloredByLibrary(html ?? markdown);
    lines.length = 0;
    setUp(true);
    show(markdown);
    expect(lines).toEqual([]);
    expect(preview.querySelector("code").textContent).toContain("secret");
    if (expected !== null) expect(preview.querySelector("code").outerHTML).toBe(expected);
  });

  it.each(CODE)("AT-ELN-06 CON-03 %s, colored when highlight.js arrives after the page was drawn: no console line", (_label, markdown) => {
    setUp(false);
    show(markdown);
    renderer.useLibrary("hljs", hljs);
    renderer.highlightPending();
    const late = preview.querySelector("code").outerHTML;
    setUp(true);
    show(markdown);
    expect(late).toBe(preview.querySelector("code").outerHTML);
    expect(lines).toEqual([]);
  });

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

  it.each(FORMULAS)("AT-ELN-07 CON-03 a formula with %s: no console line, and the HTML of KaTeX's default settings", (_label, tex) => {
    const expected = { inline: katex.renderToString(tex, { throwOnError: false, displayMode: false }), block: katex.renderToString(tex, { throwOnError: false, displayMode: true }) };
    lines.length = 0;
    for (const isLate of [false, true]) {
      setUp(!isLate);
      if (isLate) math.useKatex(katex);
      const [inline, block] = [...math.extension.extensions].sort((a) => (a.level === "inline" ? -1 : 1));
      expect(inline.renderer({ text: tex, raw: `$${tex}$`, displayMode: false })).toBe(expected.inline);
      expect(block.renderer({ text: tex, raw: `$$\n${tex}\n$$`, displayMode: true })).toBe(`${expected.block}\n`);
      show(`$${tex}$\n\n$$\n${tex}\n$$\n`);
    }
    expect(lines).toEqual([]);
  });

  it("AT-ELN-08 a \\gdef of one formula does not reach the next, and the shared options stay as they are", () => {
    setUp(true);
    const draw = (text) => math.extension.extensions[0].renderer({ text, raw: text, displayMode: false });
    const before = draw("\\secretmacro");
    draw("\\gdef\\secretmacro{x}\\secretmacro");
    expect(draw("\\secretmacro")).toBe(before);
    expect(Object.keys(KATEX_OPTIONS.macros)).toEqual(["\\message", "\\errmessage", "\\show"]);
  });

  it("AT-ELN-09 CON-03 the code view, its colors for the editor and the PlantUML encoder: no console line", async () => {
    const view = new SourceFileRenderer(CONFIG, preview, hljs, false);
    for (const name of ["a.js", "a.secret", "a.txt"]) {
      const file = new File(["let secret = 1; \u79d8"], name);
      await view.render(file, null, "light", undefined, "let secret = 1; \u79d8");
      expect(preview.textContent).toContain("secret");
    }
    expect(view.highlightText("let secret = 1;", "js")).toContain("hljs-");
    expect(view.highlightText("let secret = 1;", "secretlang")).toBeNull();
    const diagrams = new PlantUMLRenderer(preview, plantumlEncoder);
    expect(diagrams.createImage("@startuml\nsecret \u79d8\n@enduml")).toBeTruthy();
    expect(lines).toEqual([]);
  });
});
