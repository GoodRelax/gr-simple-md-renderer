import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, relative } from "node:path";
import { parseAst } from "vite";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { describeNumbersInOtherFiles, duplicateTestIds, isDescribeCallee, testIdsOfRoot, testIdsOfSource } from "../../tools/testIds.mjs";
import { CONFIG } from "../js/config.ts";
import { handCountedLoops } from "./helpers/indexLoops.ts";
import { listFiles } from "./helpers/listFiles.ts";
import { read as readModule } from "./helpers/moduleReads.ts";
import { isAstNode, parseRuntimeAst } from "./helpers/runtimeAst.ts";
import type { AstNode } from "./helpers/runtimeAst.ts";
import type { ESTree } from "vite";

// Why: AT-STA holds static checks over src/js (test design 3.18) with no new dependency, as the AST comes from vite's parseAst, like the @purity checker, without the types (helpers/runtimeAst.ts).

const here = dirname(fileURLToPath(import.meta.url));
const jsDir = resolve(here, "../js");

const FILES = listFiles(jsDir, /\.ts$/);
const rel = (f: string) => relative(jsDir, f).replace(/\\/g, "/");
const read = (f: string) => readFileSync(f, "utf8");

/** Summary: The function shall give the source without comments (strings and regex literals stay). */
function stripComments(src: string) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

function walk(node: AstNode, visit: (node: AstNode) => void) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit));
    else if (isAstNode(value)) walk(value, visit);
  }
}

/** Summary: The function shall return the name of a member's property; a computed one has none. */
const propertyName = (node: ESTree.MemberExpression) => ("name" in node.property ? (node.property.name as string) : undefined);

/** Summary: The function shall give the identifier names, member expressions "a.b" and import sources of a file. */
function scan(file: string) {
  const ast = parseRuntimeAst(read(file));
  const identifiers = new Set();
  const members = new Set();
  const imports: string[] = [];
  walk(ast, (node: AstNode) => {
    if (node.type === "Identifier") identifiers.add(node.name);
    if (node.type === "ImportDeclaration") imports.push(node.source.value);
    if (node.type === "MemberExpression" && node.object.type === "Identifier" && node.property.type === "Identifier") {
      members.add(`${node.object.name}.${node.property.name}`);
    }
  });
  return { identifiers, members, imports };
}

/**
 * Summary: The function shall give the HTML without the Japanese help bodies.
 * Why: Each <div class="help-body" lang="ja"> and everything up to its own closing tag is Japanese by design.
 */
function withoutJapaneseHelp(html: string) {
  const open = '<div class="help-body" lang="ja"';
  if (!html.includes(open)) throw new Error("the Japanese help body was not found");
  for (let start = html.indexOf(open); start >= 0; start = html.indexOf(open)) {
    const tag = /<div\b|<\/div>/g;
    tag.lastIndex = start;
    let depth = 0;
    let end = -1;
    for (let m = tag.exec(html); m && end < 0; m = tag.exec(html)) {
      depth += m[0] === "</div>" ? -1 : 1;
      if (depth === 0) end = m.index + m[0].length;
    }
    if (end < 0) throw new Error("the Japanese help body is not closed");
    html = html.slice(0, start) + html.slice(end);
  }
  return html;
}

const NEW_FILES = [
  "classes/RedrawWithLibraries.ts",
  "classes/SwitchViewKind.ts",
  "classes/EditMarkdownBody.ts",
  "classes/DrawDiagrams.ts",
  "classes/RenderDocument.ts",
  "commitMeasure.ts",
  "classes/KeepReadingPlace.ts",
  "classes/ChangeTheme.ts",
  "viewKindTransitions.ts",
  "classes/DocumentSession.ts",
  "classes/DocumentLocation.ts",
  "classes/MarkdownBlockModel.ts",
  "classes/MarkdownBody.ts",
  "classes/RenderQueue.ts",
  "classes/BlockDiff.ts",
  "classes/MarkdownTextOps.ts",
  "classes/LocalFileAccess.ts",
  "classes/WriteDocumentFile.ts",
  "classes/SaveMarkdownDocument.ts",
  "classes/HoldMarkdownDocument.ts",
  "classes/RunOneSave.ts",
  "classes/BlockEditController.ts",
  "classes/EditPalette.ts",
  "classes/MarkdownTable.ts",
  "classes/InlineRuns.ts",
  "classes/InvisibleCharOverlay.ts",
  "classes/TableCellEditor.ts",
  "classes/ClipboardLink.ts",
  "classes/CodeDocument.ts",
  "classes/CodeFileDialog.ts",
  "classes/CodeEditController.ts",
  "classes/CodeEditor.ts",
  "classes/CodeCommandPalette.ts",
  "classes/CodeEditHistory.ts",
  "textTransforms.ts",
  "textWidth.ts",
  "textEncoding.ts",
  "indentText.ts",
  "jsonFold.ts",
  "codeOutline.ts",
  "hiddenChars.ts",
  "hiddenCharMarks.ts",
];

const ENTITY_FILES = [
  "classes/MarkdownBlockModel.ts",
  "classes/MarkdownBody.ts",
  "classes/RenderQueue.ts",
  "classes/BlockDiff.ts",
  "classes/MarkdownTextOps.ts",
  "classes/DocumentSession.ts",
  "classes/CodeDocument.ts",
  "classes/MarkdownTable.ts",
  "classes/InlineRuns.ts",
  "textTransforms.ts",
  "textWidth.ts",
  // Why: These are the pure modules of the code editor (5.19.1).
  "textEncoding.ts",
  "indentText.ts",
  "jsonFold.ts",
  "codeOutline.ts",
  // Why: The clock comes from CodeEditController (L21).
  "classes/CodeEditHistory.ts",
  // Why: This module holds the hidden characters (INV-101, spec 5.21.1).
  "hiddenChars.ts",
];

describe("AT-STA static checks of src/js and src/index.html", () => {
  it("should cover the new files", () => {
    const names = FILES.map(rel);
    for (const f of NEW_FILES) expect(names, f).toContain(f);
  });

  it("AT-STA-01 should use no storage API at all (CON-13, INV-04)", () => {
    const pattern = /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|document\.cookie|\bcaches\.|navigator\.storage/;
    for (const f of FILES) expect(stripComments(read(f)), rel(f)).not.toMatch(pattern);
  });

  it("AT-STA-02 should call fetch( only in DiagramCopyController.ts (2) and use no XMLHttpRequest / sendBeacon / WebSocket / EventSource (CON-14)", () => {
    const counts: Record<string, number> = {};
    for (const f of FILES) {
      const src = stripComments(read(f));
      const n = (src.match(/\bfetch\(/g) || []).length;
      if (n) counts[rel(f)] = n;
      expect(src, rel(f)).not.toMatch(/\bXMLHttpRequest\b|\bsendBeacon\b|\bWebSocket\b|\bEventSource\b/);
    }
    expect(counts).toEqual({ "classes/DiagramCopyController.ts": 2 });
  });

  it("AT-STA-03a should keep every file ASCII only (CON-06)", () => {
    for (const f of FILES) {
      const bytes = readFileSync(f);
      expect(bytes.some((b) => b > 0x7f), rel(f)).toBe(false);
    }
  });

  // Why: The test code is English and ASCII too (review standard G5, coordinator's ruling Q6, review L9), so a character outside ASCII is written as an escape (backslash, u and four hex digits) with its name in a comment.
  it("AT-STA-20 should keep every test file (src/__tests__ .ts and e2e .js) ASCII only (G5, CON-06)", () => {
    const repo = resolve(here, "../..");
    const testFiles = [...listFiles(here, /\.ts$/), ...listFiles(resolve(repo, "e2e"), /\.js$/)];
    expect(testFiles.length).toBeGreaterThan(100);
    for (const f of testFiles) {
      const bytes = readFileSync(f);
      expect(bytes.some((b) => b > 0x7f), relative(repo, f).replace(/\\/g, "/")).toBe(false);
    }
  });

  it("AT-STA-03b should keep src/index.html (with the help files put back) ASCII only outside the Japanese help (CON-06)", () => {
    const html = readExpandedIndexHtml(resolve(here, "../.."));
    const rest = withoutJapaneseHelp(html);
    expect(rest.length).toBeLessThan(html.length);
    const lines = rest.split("\n").filter((line) => /[^\x00-\x7f]/.test(line));
    expect(lines, "non-ASCII lines outside the Japanese help").toEqual([]);
  });

  it("AT-STA-22 should read Light and Dark on the top bar's theme buttons (SC-08, owner ruling 2026-11-01)", () => {
    const html = readExpandedIndexHtml(resolve(here, "../.."));
    expect(html).toContain('<button id="renderLight">Light</button>');
    expect(html).toContain('<button id="renderDark">Dark</button>');
    expect(html).not.toMatch(/Render(<br\s*\/?>|\s|&nbsp;)+(Light|Dark)/);
  });

  it("AT-STA-23 should give every text field of src/index.html spellcheck=false (CON-17, owner ruling JGQA S1)", () => {
    const html = readFileSync(resolve(here, "../index.html"), "utf8");
    const doc = new DOMParser().parseFromString(html, "text/html");
    const textTypes = ["", "text", "search", "url", "email", "tel", "password"];
    const fields = [...doc.querySelectorAll("textarea, input, [contenteditable]")].filter((el) => {
      if (el.hasAttribute("readonly")) return false;
      if (el.tagName !== "INPUT") return true;
      return textTypes.includes((el.getAttribute("type") ?? "").toLowerCase());
    });
    const ids = fields.map((el) => el.id);
    expect(ids).toEqual(expect.arrayContaining(["editor", "findInput", "replaceInput"]));
    const on = fields.filter((el) => el.getAttribute("spellcheck") !== "false").map((el) => el.id || el.outerHTML);
    expect(on, "text fields without spellcheck=false").toEqual([]);
  });

  it("AT-STA-04 should put no inline event handler in HTML strings and call no setAttribute('on...') (INV-20)", () => {
    for (const f of FILES) {
      const src = read(f);
      expect(src, rel(f)).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
      expect(src, rel(f)).not.toMatch(/setAttribute\(\s*["']on[a-z]/i);
    }
  });

  it("AT-STA-05 should import no config and use no window / document / Date.now / Math.random in the pure entities", () => {
    for (const name of ENTITY_FILES) {
      const { identifiers, members, imports } = scan(resolve(jsDir, name));
      expect(imports.filter((i) => i.includes("config")), name).toEqual([]);
      expect(identifiers.has("window"), name).toBe(false);
      expect(identifiers.has("document"), name).toBe(false);
      expect(members.has("Date.now"), name).toBe(false);
      expect(members.has("Math.random"), name).toBe(false);
    }
  });

  it("AT-STA-06 should name no _mdFileHandle / readMarkdownFile in src/js and no fileHandle in the entities (INV-55)", () => {
    for (const f of FILES) {
      const { identifiers } = scan(f);
      expect(identifiers.has("_mdFileHandle"), rel(f)).toBe(false);
      expect(identifiers.has("readMarkdownFile"), rel(f)).toBe(false);
    }
    for (const name of ENTITY_FILES) {
      expect(scan(resolve(jsDir, name)).identifiers.has("fileHandle"), name).toBe(false);
    }
  });

  it("AT-STA-17 should import no config and use no window / document in HoldMarkdownDocument and SaveMarkdownDocument (UseCase), and keep no file access in UIController and the opening of documents (INV-55)", () => {
    for (const file of ["HoldMarkdownDocument", "SaveMarkdownDocument"]) {
      const { identifiers, imports } = scan(resolve(jsDir, `classes/${file}.ts`));
      expect(imports.filter((i) => i.includes("config")), file).toEqual([]);
      expect([identifiers.has("window"), identifiers.has("document")], file).toEqual([false, false]);
    }
    for (const file of ["UIController", "DocumentOpening", "DocumentChange"]) {
      const page = scan(resolve(jsDir, `classes/${file}.ts`));
      for (const name of ["fileAccess", "DocumentSession", "DocumentLocation", "WriteDocumentFile"]) {
        expect(page.identifiers.has(name), `${name} in ${file}`).toBe(false);
      }
    }
  });

  it("AT-STA-07 should make rendered output editable only in TableCellEditor.ts, with plaintext-only or true (OS-13, INV-62)", () => {
    for (const f of FILES) {
      const src = stripComments(read(f));
      if (rel(f).endsWith("TableCellEditor.ts")) {
        const values = [...src.matchAll(/\bcontentEditable\s*=\s*([^;]+);/g)].map((m) => m[1].trim());
        expect(values.length).toBeGreaterThan(0);
        for (const v of values) expect(['"plaintext-only"', '"true"']).toContain(v);
        continue;
      }
      expect(src, rel(f)).not.toMatch(/\bcontentEditable\s*=/);
      expect(src, rel(f)).not.toMatch(/["']contenteditable["']/i);
    }
  });

  it("AT-STA-15a should find prose and skip code, console.* and errors in the check below", () => {
    const found = (src: string) => proseLiterals(src).map((p) => p.text);
    expect(found('el.title = "Copy SVG";')).toEqual(["Copy SVG"]);
    expect(found('t("This format cannot be applied here.");')).toEqual(["This format cannot be applied here."]);
    expect(found("const s = `${n} lines`;")).toEqual([]);
    expect(found("const s = `Updated: ${when}`;")).toEqual(["Updated: X"]);
    expect(found('x.label = `Bold (${mod}+B)`;')).toEqual(["Bold (X+B)"]);
    expect(found('btn.textContent = "Copied!";')).toEqual(["Copied!"]);
    expect(found('console.error("SVG copy failed:", err);')).toEqual([]);
    expect(found('throw new Error("Bad state.");')).toEqual([]);
    expect(found('reject(new TypeError("Not a file."));')).toEqual([]);
    expect(found('q("code.language-plantuml, code.language-puml");')).toEqual([]);
    expect(found('const a = \'fill="none" stroke="currentColor"\';')).toEqual([]);
    expect(found('const a = \'<svg viewBox="0 0 24 24"><path d="M4 6h16"/></svg>\';')).toEqual([]);
    expect(found('const h = `<pre style="color:red;">Parse Error: ${m}</pre>`;')).toEqual(['<pre style="color:red;">Parse Error: X</pre>']);
    expect(found('const d = "5.0,3.0,f.0,nw.1,3.";')).toEqual([]);
    expect(found('if (e.key === "ArrowUp") go(" ");')).toEqual([]);
    expect(found('import x from "./A b.js";')).toEqual([]);
    // Why: One word put where the user sees it counts too (strict review L3).
    expect(found('btn.textContent = "Failed";')).toEqual(["Failed"]);
    expect(found('tab.innerText = "Markdown";')).toEqual(["Markdown"]);
    expect(found('img.alt = "Diagram";')).toEqual(["Diagram"]);
    expect(found('b.setAttribute("aria-label", "Bold");')).toEqual(["Bold"]);
    expect(found('b.setAttribute("title", `${mod}+B`);')).toEqual(["X+B"]);
    expect(found('showToast("Saved", 3000);')).toEqual(["Saved"]);
    expect(found('window.confirm("Sure");')).toEqual(["Sure"]);
    expect(found('alert("Oops");')).toEqual(["Oops"]);
    expect(found('el.textContent = "";')).toEqual([]);
    expect(found('el.textContent = "\\u00a0";')).toEqual([]);
    expect(found('el.textContent = label;')).toEqual([]);
    expect(found('el.setAttribute("data-kind", "table");')).toEqual([]);
  });

  it("AT-STA-15b should keep user-visible English text out of src/js outside the generated uiTexts.ts, and hold in config.ts only the names in its math template (R15)", () => {
    // Why: proseLiterals reads a raw template with its backslash letters as escapes, so both sides leave them out.
    const plain = (text: string) => text.replace(/\\[bfnrtv]?|[\b\f\n\r\t\v]/g, "");
    const left = [];
    for (const f of FILES) {
      if (rel(f) === "uiTexts.ts") continue;
      const inserted = rel(f) === "config.ts" ? CONFIG.edit.mathBoxesTemplate.split("\n").map(plain) : []; // Why: The template goes into the document, so it is no text of the screen.
      for (const { text, line } of proseLiterals(read(f))) if (!inserted.includes(plain(text))) left.push(`${rel(f)}:${line} ${JSON.stringify(text)}`);
    }
    expect(left).toEqual([]);
  });
});

/**
 * Summary: The function shall give the string and template literals of a JS source that read like UI text.
 * Why: Such a text (HTML tags removed, a template's ${...} read as "X") ends a sentence (a word of 2+ letters, then . ? !, as in "Copied!" or "... here."), or holds a space and starts like a word (uppercase, then lowercase, as in "Copy SVG"), and code-like strings (selectors, attribute lists, SVG markup, key names, packed data) do neither.
 * Why: Whatever its form (one word too), a literal with a letter put where the user sees it counts: assigned to textContent / innerText / title / alt / placeholder / label, set as the aria-label / title / alt / placeholder attribute, or passed to showToast / alert / confirm (strict review L3).
 * Why: console.* calls, thrown or constructed errors (developer text) and import / export sources are skipped, and comments are not literals, so they never match.
 */
function proseLiterals(src: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  const lineOf = (pos: number) => src.slice(0, pos).split("\n").length;
  const isProse = (text: string) => {
    const t = text.replace(/<[^>]*>/g, " ").trim();
    if (/[A-Za-z]{2}[.?!]$/.test(t)) return true;
    return /\s/.test(t) && /^[A-Z][a-z]/.test(t);
  };
  const isErrorCtor = (node: ESTree.CallExpression | ESTree.NewExpression) => node.callee?.type === "Identifier" && /Error$/.test(node.callee.name);
  const textOf = (node: AstNode | undefined) => {
    if (node?.type === "Literal" && typeof node.value === "string") return node.value;
    if (node?.type === "TemplateLiteral") return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("X");
    return null;
  };
  const SHOWN_PROPS = new Set(["textContent", "innerText", "title", "alt", "placeholder", "label"]);
  const SHOWN_ATTRS = new Set(["aria-label", "title", "alt", "placeholder"]);
  const SHOWING_CALLS = new Set(["showToast", "alert", "confirm"]);
  const calleeName = (callee: AstNode) => (callee.type === "Identifier" ? callee.name : callee.type === "MemberExpression" ? propertyName(callee) : null);
  // Why: This gives the literal a node puts where the user sees it, or null.
  const shownLiteral = (node: AstNode): AstNode | null => {
    if (node.type === "AssignmentExpression" && node.left.type === "MemberExpression" && SHOWN_PROPS.has(propertyName(node.left) as string)) return node.right;
    if (node.type !== "CallExpression") return null;
    const name = calleeName(node.callee);
    if (name === "setAttribute" && SHOWN_ATTRS.has(textOf(node.arguments[0]) as string)) return node.arguments[1];
    return SHOWING_CALLS.has(name as string) ? node.arguments[0] : null;
  };
  const seen = new Set(); // Why: These literals are already reported by the sink rule.
  const visit = (node: AstNode) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration" || node.type === "ThrowStatement") return;
    if (node.type === "ExportNamedDeclaration" && node.source) return;
    if (node.type === "ImportExpression") return;
    if (node.type === "NewExpression" && isErrorCtor(node)) return;
    if (node.type === "CallExpression" && (isErrorCtor(node) || (node.callee.type === "MemberExpression" && node.callee.object.type === "Identifier" && node.callee.object.name === "console"))) return;
    const shown = shownLiteral(node);
    const shownText = shown ? textOf(shown) : null;
    if (shownText !== null && /[A-Za-z]/.test(shownText) && !isProse(shownText)) {
      out.push({ text: shownText, line: lineOf((shown as AstNode).start) });
      seen.add(shown);
    }
    if (node.type === "Literal" && typeof node.value === "string" && !seen.has(node) && isProse(node.value)) {
      out.push({ text: node.value, line: lineOf(node.start) });
    }
    if (node.type === "TemplateLiteral" && !seen.has(node)) {
      const text = node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("X");
      if (isProse(text)) out.push({ text, line: lineOf(node.start) });
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (isAstNode(value)) visit(value);
    }
  };
  visit(parseRuntimeAst(src));
  return out;
}

// Section: regular expressions (AT-STA-18)

/**
 * Summary: The function shall give the patterns of a JS source: regex literals, and the first argument of RegExp(...) / new RegExp(...) when it is built from string literals.
 * Why: A part that is not a literal is read as "0", e.g. a count in {n}.
 */
function regexPatterns(src: string): { pattern: string; line: number }[] {
  const out: { pattern: string; line: number }[] = [];
  const lineOf = (pos: number) => src.slice(0, pos).split("\n").length;
  const textOf = (node: AstNode | undefined): string | null => {
    if (node?.type === "Literal" && typeof node.value === "string") return node.value;
    if (node?.type === "TemplateLiteral") return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("0");
    if (node?.type === "BinaryExpression" && node.operator === "+") {
      const left = textOf(node.left);
      const right = textOf(node.right);
      return left === null && right === null ? null : (left ?? "0") + (right ?? "0");
    }
    return null;
  };
  walk(parseRuntimeAst(src), (node: AstNode) => {
    if (node.type === "Literal" && "regex" in node && node.regex) out.push({ pattern: node.regex.pattern, line: lineOf(node.start) });
    if ((node.type === "NewExpression" || node.type === "CallExpression") && node.callee.type === "Identifier" && node.callee.name === "RegExp") {
      const pattern = textOf(node.arguments[0]);
      if (pattern !== null) out.push({ pattern, line: lineOf(node.start) });
    }
  });
  return out;
}

// Why: Three tests judge every pattern of src/js, so the files are parsed one time, and while the test file loads, where no time limit of a test runs: how long it takes tells of the load of the machine and not of the patterns.
const PATTERNS = FILES.flatMap((f) => regexPatterns(read(f)).map((found) => ({ file: rel(f), ...found })));

/**
 * Summary: The function shall tell whether a pattern has a nested quantifier.
 * Why: That is a repeated group (*, +, or {n} / {n,} / {n,m} with an upper bound of 2 or more) that holds a variable part: a variable quantifier (*, +, ?, {n,}, or {n,m} with m > n) or an alternation (|), as in (?:\s*\n)*, (a+)+, (a+){2,8}, (?:a?a?)* and (?:\s|\n)*.
 * Why: Such a group may split one text in many ways and take exponential (or high polynomial) time on a text it does not match (ReDoS).
 * Why: Escapes and character classes are skipped, a lookaround counts as a group, and the ? of a lazy quantifier and of a group's (?:, (?=, (?<name> is not a quantifier.
 */
function hasNestedQuantifier(pattern: string): boolean {
  const stack = []; // Why: The stack holds per open group whether it holds a variable part.
  let last = null; // Why: last is the group that just closed, or null.
  let afterQuantifier = false; // Why: A ? here is a lazy mark.
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "?" && afterQuantifier) {
      afterQuantifier = false;
      continue;
    }
    afterQuantifier = false;
    const brace = ch === "{" ? /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(i)) : null;
    if (ch === "*" || ch === "+" || ch === "?" || brace) {
      const lower = brace ? Number(brace[1]) : ch === "+" ? 1 : 0;
      const upper = !brace ? (ch === "?" ? 1 : Infinity) : brace[2] === undefined ? lower : brace[3] === "" ? Infinity : Number(brace[3]);
      if (last && last.hasVariable && upper >= 2) return true;
      if (upper !== lower && stack.length > 0) stack[stack.length - 1].hasVariable = true;
      if (brace) i += brace[0].length - 1;
      afterQuantifier = true;
      last = null;
      continue;
    }
    if (ch === "\\") i++;
    else if (ch === "[") {
      for (i++; i < pattern.length && pattern[i] !== "]"; i++) if (pattern[i] === "\\") i++;
    } else if (ch === "(") {
      stack.push({ hasVariable: false });
      const kind = /^\(\?(?::|=|!|<=|<!|<[A-Za-z_$][\w$]*>)/.exec(pattern.slice(i));
      if (kind) i += kind[0].length - 1;
    } else if (ch === ")") {
      last = stack.pop() ?? null;
      if (last && stack.length > 0 && last.hasVariable) stack[stack.length - 1].hasVariable = true;
      continue;
    } else if (ch === "|" && stack.length > 0) stack[stack.length - 1].hasVariable = true;
    last = null;
  }
  return false;
}

// Why: These nested quantifiers were checked by hand to run in linear time, as the repeated group has a delimiter that its inner quantifier cannot match, so a text splits into repeats in exactly one way.
// Why: For blank lines it is white space that is not a newline, then the newline; for quote marks it is ">", then spaces and tabs (which are not ">").
const LINEAR_NESTED = new Map([
  ["textTransforms.ts", ["^(?:[^\\S\\n]*\\n)*(`{3,})markdown\\s*\\n", "^(?:[ \\t]*\\n)*"]], // Why: These are WRAPPER_OPEN_RE, rule 1 of 5.13, and gapText's pattern for leading blank lines.
  ["classes/MarkdownTextOps.ts", ["^[ \\t]*(?:>[ \\t]*)+", "^[ \\t]*(?:>[ \\t]*)*", "^[ \\t]*(?:>[ \\t]*)*$"]], // Why: These patterns read quote marks.
  ["diagramFormulaMarks.ts", ["\\$\\$((?:\\\\.|[^\\\\]){1,1000}?)\\$\\$", "^[ \\t]*mermaid\\b.*\\{\\s*(?:%%.*\\n\\s*)*(?:json|yaml)\\b"]], // Why: These are PAIR, whose two branches start with different characters and which repeats 1,000 times at most, and DATA_INSIDE, in which each note ends at the end of its line.
]);

describe("AT-STA-18 regular expressions in src/js have no nested quantifier (ReDoS)", () => {
  it("AT-STA-18a should find nested quantifiers and pass plain ones in the check below", () => {
    expect(hasNestedQuantifier("^(?:\\s*\\n)*(`{3,})markdown\\s*\\n")).toBe(true);
    expect(hasNestedQuantifier("(a+)+")).toBe(true);
    expect(hasNestedQuantifier("(?:a|b*)*c")).toBe(true);
    expect(hasNestedQuantifier("((?:ab)+)*")).toBe(true);
    expect(hasNestedQuantifier("(a{1,3}){2,}")).toBe(true);
    expect(hasNestedQuantifier("(x*?y)+?")).toBe(true);
    // Why: An outer quantifier with an upper bound of 2 or more counts too (review L1 (1)).
    expect(hasNestedQuantifier("(a+){2,8}b")).toBe(true);
    expect(hasNestedQuantifier("(a+){2}b")).toBe(true);
    // Why: An inner ? counts (review L1 (2)), not the ? of (?: or of a lazy quantifier.
    expect(hasNestedQuantifier("(?:a?a?)*b")).toBe(true);
    expect(hasNestedQuantifier("(?<name>a?)+")).toBe(true);
    // Why: An alternation counts, as its branches may overlap (review L1 (3)).
    expect(hasNestedQuantifier("(?:\\s|\\n)*x")).toBe(true);
    expect(hasNestedQuantifier("(?:a|a)*b")).toBe(true);
    expect(hasNestedQuantifier("((?:a|b)c)+")).toBe(true);
    expect(hasNestedQuantifier("(?:\\s*\\n)?")).toBe(false);
    expect(hasNestedQuantifier("(a+)?")).toBe(false);
    expect(hasNestedQuantifier("(a+){0,1}")).toBe(false);
    expect(hasNestedQuantifier("(a+){1}")).toBe(false);
    expect(hasNestedQuantifier("(?:ab)*")).toBe(false);
    expect(hasNestedQuantifier("(?:ab)*?c")).toBe(false);
    expect(hasNestedQuantifier("(?=ab)(?<n>cd)+")).toBe(false);
    expect(hasNestedQuantifier("a+?(b)*")).toBe(false);
    expect(hasNestedQuantifier("a|b*")).toBe(false);
    expect(hasNestedQuantifier("(ab)*c+")).toBe(false);
    expect(hasNestedQuantifier("a*(b)*")).toBe(false);
    expect(hasNestedQuantifier("[(a+)]*")).toBe(false);
    expect(hasNestedQuantifier("\\(a+\\)*")).toBe(false);
    expect(hasNestedQuantifier("(a{3})*")).toBe(false);
    expect(regexPatterns('const r = /(a+)+/g; new RegExp("\\\\n`{" + n + "}\\\\s*$");')).toEqual([
      { pattern: "(a+)+", line: 1 },
      { pattern: "\\n`{0}\\s*$", line: 1 },
    ]);
  });

  it("AT-STA-18b should find that every nested quantifier in src/js is one checked to be linear", () => {
    const isFound = ({ file, pattern }: { file: string; pattern: string }) => hasNestedQuantifier(pattern) && !(LINEAR_NESTED.get(file) ?? []).includes(pattern);
    expect(PATTERNS.length).toBeGreaterThan(0);
    expect(PATTERNS.filter(isFound)).toEqual([]);
    // Why: The list holds only patterns that are in src/js and that the check finds.
    for (const [file, patterns] of LINEAR_NESTED) {
      const inFile = PATTERNS.filter((p) => p.file === file).map((p) => p.pattern);
      for (const pattern of patterns) {
        expect(inFile, `${file} /${pattern}/`).toContain(pattern);
        expect(hasNestedQuantifier(pattern), pattern).toBe(true);
      }
    }
  });
});

/** Summary: The function shall give the end of the group that opens at i (the index of its ")"), or -1. */
function groupEnd(pattern: string, i: number) {
  let depth = 0;
  for (; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\") i++;
    else if (ch === "[") {
      for (i++; i < pattern.length && pattern[i] !== "]"; i++) if (pattern[i] === "\\") i++;
    } else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return i;
  }
  return -1;
}

/** Summary: The function shall give the top-level alternatives of a group's body. */
function alternatives(body: string) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "\\") i++;
    else if (ch === "[") {
      for (i++; i < body.length && body[i] !== "]"; i++) if (body[i] === "\\") i++;
    } else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "|" && depth === 0) {
      out.push(body.slice(from, i));
      from = i + 1;
    }
  }
  out.push(body.slice(from));
  return out;
}

/**
 * Summary: The function shall tell whether a pattern is not anchored at the start and begins with one atom repeated without bound (*, +, {n,}) with more pattern after it.
 * Why: In /[ \t]+$/, / {2,}$/ or /\n*$/ the engine tries a match from every position of a long run of that atom (a character, an escape or a class), and each try reads the rest of the run again before the part after it fails, so the time is quadratic in the run (ReDoS).
 * Why: A first group counts through its alternatives (/(?:^|[ \t]+)#+$/), a lookaround at the start is skipped, a repeated group is AT-STA-18's case, and a pattern that is the run alone (/\s+/) succeeds where it starts, so it is linear.
 * @param after - the pattern that follows (inside a group)
 */
function startsWithRunThenMore(pattern: string, after = ""): boolean {
  if (pattern === "" || pattern.startsWith("^")) return false;
  if (pattern[0] === "(") {
    const end = groupEnd(pattern, 0);
    const rest = pattern.slice(end + 1);
    if (/^\(\?(?:=|!|<=|<!)/.test(pattern)) return startsWithRunThenMore(rest, after);
    if (/^(?:[*+?]|\{\d+(?:,\d*)?\})/.test(rest)) return false;
    const head = (/^\((?:\?(?::|<[A-Za-z_$][\w$]*>))?/.exec(pattern) as RegExpExecArray)[0];
    return alternatives(pattern.slice(head.length, end)).some((alt) => startsWithRunThenMore(alt, rest + after));
  }
  let end = 0;
  if (pattern[0] === "\\") end = 1;
  else if (pattern[0] === "[") {
    for (end = 1; end < pattern.length && pattern[end] !== "]"; end++) if (pattern[end] === "\\") end++;
  }
  const rest = pattern.slice(end + 1);
  const quantifier = /^(?:[*+]|\{\d+,\})\??/.exec(rest);
  return quantifier !== null && rest.slice(quantifier[0].length) + after !== "";
}

describe("AT-STA-19 regular expressions in src/js do not start with a run that the rest may reject (ReDoS), and have no lookbehind", () => {
  it("AT-STA-19a should find a leading run with more after it and pass the others in the check below", () => {
    for (const p of ["[ \\t]+$", " {2,}$", " +$", "\\n+$", "\\n*$", "\\\\+$", "(?:^|[ \\t]+)#+[ \\t]*$", "(?<! ) +$", "a*?b", "(x+)y"]) {
      expect(startsWithRunThenMore(p), p).toBe(true);
    }
    for (const p of ["^[ \\t]+$", "\\s+", "[\\n\\r]+", "`+", "\\n`{0}\\s*$", "a+?", "(?:ab)+c", "(a+)*b", "a{3}$", "(?:^|x)y*$", "#{1,6}$"]) {
      expect(startsWithRunThenMore(p), p).toBe(false);
    }
  });

  it("AT-STA-19b should have no pattern in src/js that starts with a run that the rest may reject", () => {
    expect(PATTERNS.filter(({ pattern }) => startsWithRunThenMore(pattern))).toEqual([]);
  });

  // Why: A lookbehind is a syntax error in Safari before 16.4 (P-05: iOS 15+), and one regex literal with it stops the whole script there (marked tests for it with new RegExp in a try, and does without it).
  it("AT-STA-19c should have no lookbehind in src/js (Safari before 16.4, P-05)", () => {
    expect(PATTERNS.filter(({ pattern }) => /\(\?<[=!]/.test(pattern))).toEqual([]);
  });
});

// Section: style.css (AT-PAL-27 and the editing rules; the look itself is PRT-V)

const css = readFileSync(resolve(here, "../css/style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Summary: The function shall give the body of every "@media print { ... }" block, joined. */
function printBlocks(text: string) {
  const out = [];
  let i = text.indexOf("@media print");
  while (i >= 0) {
    const open = text.indexOf("{", i);
    let depth = 0;
    let j = open;
    for (; j < text.length; j++) {
      if (text[j] === "{") depth++;
      if (text[j] === "}" && --depth === 0) break;
    }
    out.push(text.slice(open + 1, j));
    i = text.indexOf("@media print", j);
  }
  return out.join("\n");
}

/** Summary: The function shall give the declarations of the first rule whose selector list has exactly this selector. */
function ruleBody(text: string, selector: string) {
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(",").map((s: string) => s.trim());
    if (selectors.includes(selector)) return m[2];
  }
  return null;
}

describe("style.css for in-place editing", () => {
  it("AT-PAL-27 should hide the palette, the popover, the hidden-block bands and the editor frame under @media print", () => {
    const print = printBlocks(css);
    for (const sel of [".edit-palette", ".edit-palette-popover", "#preview > .md-block-hidden"]) {
      expect(print, sel).toContain(sel);
    }
    expect(ruleBody(print, ".edit-palette")).toMatch(/display:\s*none/);
    expect(ruleBody(print, ".edit-palette-popover")).toMatch(/display:\s*none/);
    expect(ruleBody(print, "#preview > .md-block-hidden:not(.md-block-editing)")).toMatch(/display:\s*none/);
    expect(ruleBody(print, "#preview > .md-block-empty:not(.md-block-editing)")).toMatch(/display:\s*none/);
    // Why: The frame is an outline (INV-83), a thicker one while the editor has the focus.
    for (const sel of [".md-block-editor", ".md-block-editor:focus"]) expect(ruleBody(print, sel), sel).toMatch(/outline:\s*none/);
  });

  it("should make the block editor border-box and full width with no inner scroll bar (INV-40)", () => {
    const body = ruleBody(css, ".md-block-editor");
    expect(body).toMatch(/box-sizing:\s*border-box/);
    expect(body).toMatch(/width:\s*100%/);
    expect(body).toMatch(/overflow-y:\s*hidden/);
    expect(body).toMatch(/font-family:[^;]*monospace;/);
  });

  it("should show bands and the empty block only in edit mode (INV-41, INV-49)", () => {
    expect(ruleBody(css, "#preview > .md-block-hidden")).toMatch(/display:\s*none/);
    expect(ruleBody(css, "#preview > .md-block-empty")).toMatch(/display:\s*none/);
    expect(ruleBody(css, "body.edit-mode #preview > .md-block-hidden")).toMatch(/display:\s*block/);
    expect(ruleBody(css, "body.edit-mode #preview > .md-block-empty")).toMatch(/display:\s*block/);
  });

  it("AT-STA-14 should hide or style by the app's classes only the renderer's own elements (release test N2) and let the band's cursor win (N3)", () => {
    // Why: A document's own class="grsmd-table-tab" / "md-block-hidden" / "md-block-empty" sits inside a block wrapper, never as a child of #preview or of a table block, and is taken off as well (INV-140 (5)).
    for (const cls of ["grsmd-table-tab", "md-block-hidden", "md-block-empty"]) {
      for (const m of css.matchAll(/([^{}]+)\{/g)) {
        for (const selector of m[1].split(",").map((x) => x.trim())) {
          if (!selector.includes(`.${cls}`)) continue;
          const scoped = cls === "grsmd-table-tab" ? "#preview > .md-block-table > .grsmd-table-tab" : `#preview > .${cls}`;
          const hover = `#preview > .md-block.${cls}:not(.md-block-editing):hover`;
          expect(selector.includes(scoped) || selector.includes(hover), selector).toBe(true);
        }
      }
    }
    expect(ruleBody(css, "body.edit-mode #preview > .md-block.md-block-hidden:not(.md-block-editing):hover")).toMatch(/cursor:\s*pointer/);
  });

  // Spec: SC-23, 5.15.2.
  it("should have palette, popover and pending-box classes for light and dark (5.15.2)", () => {
    for (const sel of [".edit-palette", ".edit-palette-btn", ".edit-palette-popover", ".edit-palette-grip", ".edit-palette-status", ".plantuml-pending"]) {
      expect(css, sel).toContain(sel);
      expect(css, `.dark ${sel}`).toContain(`.dark ${sel}`);
    }
  });

  it("should make the palette a 7-column grid with no separators, with minimized and swatch rules (5.15.1, INV-68)", () => {
    expect(css).not.toContain("edit-palette-sep");
    expect(ruleBody(css, ".edit-palette-popover")).toMatch(/--grsmd-palette-button:\s*28px;/);
    expect(ruleBody(css, ".edit-palette-row")).toMatch(/grid-template-columns:\s*repeat\(7, var\(--grsmd-palette-button\)\)/);
    expect(css).toMatch(/\.edit-palette\.edit-palette-minimized\.edit-palette-unsaved \.edit-palette-grip::after/);
    // Why: Minimized, everything but the grip is hidden (the other buttons, the second row, the status).
    const hiding = ruleBody(css, ".edit-palette.edit-palette-minimized .edit-palette-row > :not(.edit-palette-grip)");
    expect(hiding).toMatch(/display:\s*none/);
    expect(ruleBody(css, ".edit-palette.edit-palette-minimized .edit-palette-row + .edit-palette-row")).toBe(hiding);
    expect(ruleBody(css, ".edit-palette.edit-palette-minimized .edit-palette-status")).toBe(hiding);
    expect(ruleBody(css, ".edit-palette-status")).toMatch(/max-width:\s*220px/);
    expect(css).toMatch(/\.edit-palette-btn\[aria-disabled="true"\]/);
    expect(css).not.toMatch(/edit-palette-btn:disabled|edit-palette-btn:focus-visible/);
    for (const [color, light, dark] of [["red", "#CF222E", "#F85149"], ["blue", "#0550AE", "#58A6FF"], ["green", "#1A7F37", "#3FB950"]]) {
      const sel = `.edit-palette-swatch-${color}:not([aria-disabled="true"])`;
      expect(ruleBody(css, sel), sel).toContain(`color: ${light};`);
      expect(ruleBody(css, `.dark ${sel}`), sel).toContain(`color: ${dark};`);
    }
  });

  it("should use the full-width monospace system fonts in the block editor and #editor with no @font-face (5.14.13, INV-61)", () => {
    const stack = /font-family:\s*"BIZ UDGothic", "MS Gothic", "Osaka-Mono", "Noto Sans Mono CJK JP", monospace;/;
    expect(ruleBody(css, "#editor")).toMatch(stack);
    expect(ruleBody(css, ".md-block-editor")).toMatch(stack);
    expect(css).not.toMatch(/@font-face/);
    // Why: A block editor takes a matched block's font from the rendered block (its computed style), so no font is named in the code (INV-83).
    const bec = readFileSync(resolve(jsDir, "classes/BlockEditController.ts"), "utf8");
    expect(bec).not.toMatch(/BIZ UDGothic|sans-serif|monospace["']/);
  });

  it("AT-STA-12 should use no url() in the editing rules, selectors and declarations both (CSP, no external fetch; review T-5)", () => {
    /** Summary: The function shall give the selectors of the rules (innermost, inside @media too) that name an editing class and have url() in the body. */
    const withUrl = (text: string) => {
      const out = [];
      for (const m of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = m[1].trim();
        if (/edit-palette|md-block|md-invisible|grsmd-|plantuml-pending/.test(selector) && /url\(/i.test(m[2])) out.push(selector);
      }
      return out;
    };
    // Why: The check sees a declaration on its own line and a rule inside @media.
    expect(withUrl(".grsmd-cell-raw {\n  background: url(x.png);\n}")).toEqual([".grsmd-cell-raw"]);
    expect(withUrl("@media screen {\n  .dark .edit-palette {\n    background-image: URL(x);\n  }\n}")).toEqual([".dark .edit-palette"]);
    expect(withUrl(".other {\n  background: url(x.png);\n}")).toEqual([]);
    expect(withUrl(css)).toEqual([]);
  });
});

describe("style.css: toasts (R11)", () => {
  it("AT-STA-16 should wrap a toast inside the screen and never make the container wider than the screen", () => {
    const toast = ruleBody(css, ".toast");
    expect(toast).not.toMatch(/white-space:\s*nowrap/);
    expect(toast).toMatch(/white-space:\s*normal/);
    expect(toast).toMatch(/max-width:\s*calc\(100vw - 32px\)/);
    expect(toast).toMatch(/text-align:\s*center/);
    // Why: This takes the screen rule, as the print rule only hides it.
    const container = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => m[1].trim() === "#toastContainer" && /position:\s*fixed/.test(m[2]))
      .map((m) => m[2]);
    expect(container).toHaveLength(1);
    expect(container[0]).toMatch(/max-width:\s*calc\(100vw - 32px\)/);
  });
});

describe("style.css: the marks layer has the block editor's text box (INV-70)", () => {
  /** Summary: The function shall give the declarations of a rule as {property: value}. */
  function declarations(selector: string) {
    const body = ruleBody(css, selector) as string;
    expect(body, selector).not.toBe(null);
    const out: Record<string, string> = {};
    for (const m of body.matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
    return out;
  }

  it("AT-STA-08 should give the layer the same font, size, line height, padding, border width and radius, box, wrapping and tab size as the block editor", () => {
    const editor = declarations(".md-block-editor");
    const layer = declarations(".md-invisible-overlay");
    for (const key of ["font-family", "font-size", "line-height", "padding", "border-radius", "box-sizing", "white-space", "overflow-wrap", "tab-size"]) {
      expect(layer[key], key).toBe(editor[key]);
    }
    // Why: Neither has a border, as the editor's frame is an outline (INV-83).
    expect(editor.border).toBe("0");
    expect(layer.border).toBe("0");
  });

  it("AT-STA-09 should give the layer the editor's ground (light and dark) and transparent text, and make the ground of the overlaid editor transparent", () => {
    expect(declarations(".md-invisible-overlay").background).toBe(declarations(".md-block-editor").background);
    expect(declarations(".dark .md-invisible-overlay").background).toBe(declarations(".dark .md-block-editor").background);
    expect(declarations(".md-invisible-overlay").color).toBe("transparent");
    expect(declarations(".md-block-editor.md-block-editor-overlaid").background).toBe("transparent");
    // Why: Firefox throws away a textarea's undo history when its position changes, so the layer coming or going must not change it (INV-59).
    expect(declarations(".md-block-editor").position).toBe("relative");
    expect(declarations(".md-block-editor.md-block-editor-overlaid").position).toBeUndefined();
  });

  it("AT-STA-10 should hide the layer in print (INV-53)", () => {
    expect(ruleBody(printBlocks(css), ".md-invisible-overlay")).toMatch(/display:\s*none/);
  });
});

describe("style.css: table cells (INV-62, INV-53)", () => {
  it("AT-STA-11 should keep the spaces of the open cell (pre-wrap) and hide the tab, the cell frame and the raw ground in print", () => {
    expect(ruleBody(css, "#preview td.grsmd-cell-editing")).toMatch(/white-space:\s*pre-wrap/);
    const print = printBlocks(css);
    expect(ruleBody(print, "#preview > .md-block-table > .grsmd-table-tab")).toMatch(/display:\s*none/);
    expect(ruleBody(print, "#preview td.grsmd-cell-editing")).toMatch(/outline:\s*none/);
    expect(ruleBody(print, "#preview td.grsmd-cell-raw")).toMatch(/background:\s*none/);
  });
});

describe("AT-STA-24 no two tests start their names with the same test ID, and the number of a describe stays in its file (AT.1)", () => {
  it("AT-STA-24a should read it, test, their modifiers, it.each and template names, skip describe, and find a shared ID in the check", () => {
    const src = [
      'describe("AT-X-01 a group", () => {});',
      'it("AT-X-01 one", () => {});',
      'it.each([1])("AT-X-01 %s", () => {});',
      "test.skip(`AT-X-02a two`, () => {});",
      'it.skipIf(true)("AT-X-02b three", () => {});',
      'test.describe("AT-X-02b a group", () => {});',
      'it("AT-X-03..06a a range", () => {});',
      'it("no ID", () => {});',
    ].join("\n");
    const tests = testIdsOfSource(src);
    expect(tests.map((t) => [t.id, t.line])).toEqual([["AT-X-01", 2], ["AT-X-01", 3], ["AT-X-02a", 4], ["AT-X-02b", 5], ["AT-X-03..06a", 7]]);
    expect(duplicateTestIds(tests).map(([id, list]) => [id, list.length])).toEqual([["AT-X-01", 2]]);
  });

  it("AT-STA-24b should find no ID that two tests of src/__tests__ and e2e share (the count stays 0)", () => {
    const shared = duplicateTestIds(testIdsOfRoot(resolve(here, "../.."))).map(([id, list]) => `${id}: ${list.map((t) => `${t.file}:${t.line}`).join(", ")}`);
    expect(shared).toEqual([]);
  });

  it("AT-STA-24c should find a number of a describe that a test or a describe of another file has, with any branch letter or in a range, and let the parts of one file share a number", () => {
    const placesOf = (file: string, lines: string[], isWanted?: typeof isDescribeCallee) => testIdsOfSource(lines.join("\n"), isWanted).map((place) => ({ file, ...place }));
    const one = ['describe("AT-X-01 a group", () => { it("AT-X-01a one", () => {}); });', 'describe.each([1])("AT-X-01 %s", () => {});', 'test.describe("AT-X-02..04 a range", () => {});', 'describe("AT-X-05 a group", () => {});'];
    const other = ['it("AT-X-01b one", () => {});', 'it.each([1])("AT-X-03 %s", () => {});', 'describe("AT-X-05 a group", () => {});', 'it("AT-X-06 one", () => {});', 'describe("AT-X a family", () => {});'];
    const tests = [...placesOf("a", one), ...placesOf("b", other), ...placesOf("c", ['it("AT-X-06a one", () => {});'])];
    const groups = [...placesOf("a", one, isDescribeCallee), ...placesOf("b", other, isDescribeCallee)];
    expect(describeNumbersInOtherFiles(tests, groups).map(([number, places]) => [number, places.map((place) => `${place.file}:${place.line}`)])).toEqual([
      ["AT-X-01", ["a:1", "a:2", "a:1", "b:1"]],
      ["AT-X-03", ["a:3", "b:2"]],
      ["AT-X-05", ["a:4", "b:3"]],
    ]);
  });

  it("AT-STA-24d should find no number of a describe of src/__tests__ and e2e in another file (the count stays 0)", () => {
    const root = resolve(here, "../..");
    const spread = describeNumbersInOtherFiles(testIdsOfRoot(root), testIdsOfRoot(root, isDescribeCallee)).map(([number, places]) => `${number}: ${places.map((place) => `${place.file}:${place.line}`).join(", ")}`);
    expect(spread).toEqual([]);
  });
});

/**
 * Summary: The function shall return the lines of the exported parts of a source, and of the types of the same file that they use, whose types name undefined, without the function bodies and the members that start with "_".
 * Why: "?: undefined" says that this form of a union leaves the field out, so it is no value that is undefined.
 */
function publicUndefinedLines(source: string): number[] {
  const { body } = parseAst(source, { lang: "ts" });
  const localTypes = new Map<string, AstNode>();
  for (const statement of body) if (statement.type === "TSTypeAliasDeclaration" || statement.type === "TSInterfaceDeclaration") localTypes.set(statement.id.name, statement as AstNode);
  const lines: number[] = [];
  const visit = (node: AstNode) => {
    const { key, optional, typeAnnotation, typeName } = node as { key?: { name?: string }; optional?: boolean; typeAnnotation?: { typeAnnotation?: { type?: string } }; typeName?: { name?: string } };
    if (node.type === "BlockStatement" || key?.name?.startsWith("_")) return;
    if (node.type === "TSPropertySignature" && optional && typeAnnotation?.typeAnnotation?.type === "TSUndefinedKeyword") return;
    if (node.type === "TSUndefinedKeyword") lines.push(source.slice(0, node.start).split("\n").length);
    const used = node.type === "TSTypeReference" && typeName?.name ? localTypes.get(typeName.name) : null;
    if (used) {
      localTypes.delete(typeName?.name as string); // Why: A type counts once, and a type that names itself must end.
      visit(used);
    }
    for (const child of Object.values(node).flat()) if (isAstNode(child)) visit(child);
  };
  for (const statement of body) if (statement.type.startsWith("Export")) visit(statement as AstNode);
  return lines.sort((a, b) => a - b);
}

describe("AT-STA-25 the public side never writes undefined for \"nothing\" (5.16.6)", () => {
  it("AT-STA-25a should read parameters, results, fields and types in the check, and skip bodies, inner members and left out fields", () => {
    const source = [
      "export function f(a: number | undefined): string { let b: string | undefined; return b ?? ''; }",
      "export class C { _p: number | undefined; q: number | undefined;",
      "  _m(a: undefined) {}",
      "  n(): string | undefined { return; } }",
      "function g(a: undefined) {}",
      "export type T = { a: string; b?: undefined } | { b: string | undefined };",
      "export const o = { h: (x: string | undefined) => x };",
    ].join("\n");
    expect(publicUndefinedLines(source)).toEqual([1, 2, 4, 6, 7]);
  });

  it("AT-STA-25c should follow in the check the types of the same file that a public part uses, through other types too, and skip a type used only inside", () => {
    const source = [
      "type Sizes = Map<string, number | undefined>;",
      "type Info = { sizes: Sizes; next: Info | null };",
      "type Inner = { a: string | undefined };",
      "interface Host { ask(b: string | undefined): void }",
      "export default class C { _inner: Inner; constructor(host: Host) {}",
      "  read(info: Info) { const a: Inner = { a: undefined }; } }",
    ].join("\n");
    expect(publicUndefinedLines(source)).toEqual([1, 4]);
  });

  it("AT-STA-25b should name no undefined in an exported function, class or type of src/js, so that a result, a field and a needed argument say null and what can be left out has a \"?\" or a default", () => {
    expect(FILES.flatMap((f) => publicUndefinedLines(read(f)).map((line) => `${rel(f)}:${line}`))).toEqual([]);
  });
});

describe("AT-STA-26 only ranges.ts moves an index by hand (review standard R3 \"Boundaries and Indexes\")", () => {
  const loopsOf = (source: string) => handCountedLoops(source).map(({ line, names }) => `${line} ${names.join(" ")}`);

  it("AT-STA-26a should find each form of a loop that counts, steps, halves or searches on by hand", () => {
    const counted = [
      "for (let i = 0; i < a.length; i++) use(a[i]);",
      "for (let i = a.length - 1; i >= 0; i--) use(a[i]);",
      "for (let i = 0; i < n; i += 2) use(i);",
      "while (end < a.length && a[end] === b) end++;",
      "while (start > 0 && holds(a[start - 1])) { use(start); start -= 1; }",
      "do { at = at + 1; } while (at < text.length);",
      "while (low < high) { const middle = (low + high) >> 1; if (holds(middle)) high = middle; else low = middle + 1; }",
      "for (let at = text.indexOf(x); at >= 0; at = text.indexOf(x, at + 1)) use(at);",
      "for (;;) { if (text[at] === x) break; at++; }",
      "while (true) { if (text.charCodeAt(at) === 10) break; at += 1; }",
      "function f(text: string) { let at = 0; while (at < (text as string).length) { if (use(at)) at++; else at += 2; } }",
    ];
    for (const source of counted) expect(loopsOf(source), source).toHaveLength(1);
    const indirect = [
      "while (s.at < text.length) { use(s); s.at++; }",
      "while (this.i < n) { use(this.i); this.i += 1; }",
      "while (i < n) { const next = i + 1; use(a[i]); i = next; }",
      "while (i < n) { let next; next = i + 1; const again = next; i = again; }",
      "while (i < n) { use(a[i]); i = after(i); }",
      "while (start < end) { const stop = pieceEnd(text, start); start = stop; }",
      "for (;;) { const code = codeBefore(text, end); if (code !== x) break; end -= code > y ? 2 : 1; }",
      "while (end - line > 1) { const middle = (line + end) >> 1; if (a[middle] <= x) line = middle; else end = middle; }",
      "while (i < n) { for (const item of items) { use(item); i++; } }",
      "while (i < n) items.forEach((item) => { use(item); i++; });",
      "while (i < n) { while (isMore()) i++; }",
      "while (at < end) { const range = nextRange(); at = range.start; }",
      "for (let first = 1; first <= line; first *= 10) use(line - first);",
      "while (isFree(i)) i <<= 1;",
      "while (go) { go = step(i); i++; }",
      "let i = 0; for (const part of parts) { use(part, ranks[i]); i++; }",
      "let i = 0; for (const part of parts) { use(part, text.charCodeAt(i)); i = i + 1; }",
      "for (const part of parts) { if (part) { use(order[this.next]); this.next += 1; } }",
      "let i = 0; parts.forEach((part) => { use(part, ranks[i]); i++; });",
    ];
    for (const source of indirect) expect(loopsOf(source).length, source).toBeGreaterThan(0);
    expect(loopsOf("for (let i = 0; i < n; i++) {\n  for (let j = 0; j < m; j++) use(i, j);\n}")).toEqual(["1 i", "2 j"]);
  });

  it("AT-STA-26b should pass iterators, array methods, walks over nodes, queues, and a count kept beside a walk", () => {
    const passed = [
      "for (const [i, item] of a.entries()) use(i, item);",
      "for (const i of indexRange(0, n)) use(a[i]);",
      "a.forEach((item, i) => { total += item; });",
      "for (let node = first; node; node = node.nextSibling) count++;",
      "for (let m = re.exec(text); m; m = re.exec(text)) use(m.index + 1);",
      "while (queue.length > 0) use(queue.shift());",
      "while (taken.has(name)) name = `${base}-${++count}`;",
      "while (url.endsWith(x)) url = url.slice(0, -1);",
      "walkWhile(0, text.length, (at) => { line++; return at + 1; });",
      "while (word.isPrefix) word = wordAt(code, word.end);",
      "let offset = 0; for (const part of parts) { use(text.slice(offset)); offset += part.length; }",
      "let size = 0; for (const code of codes) { bytes[size++] = code; }",
      "for (let isGrowing = true; isGrowing; ) { const grown = grownOnce(range); isGrowing = grown.to > range.to; range = grown; }",
      "import { endOfRun } from \"./ranges.ts\"; let next = 0; for (const part of parts) { next = endOfRun(items, next, holds); use(items[next]); }",
      "for (const line of lines) { let depth = 0; for (const c of line) if (c === open) depth++; use(depth); }",
    ];
    for (const source of passed) expect(loopsOf(source), source).toEqual([]);
  });

  it("AT-STA-26c should find such a loop in no file of src/js but ranges.ts", () => {
    const found = FILES.flatMap((f) => handCountedLoops(read(f)).map(({ line, names }) => ({ file: rel(f), line, names })));
    expect(found.filter(({ file }) => file === "ranges.ts").length).toBeGreaterThan(0);
    expect(found.filter(({ file }) => file !== "ranges.ts")).toEqual([]);
  });
});

// Section: the step that changes the document (AT-STA-27)

/** Why: A name outside this set can run code (a call, a getter's class, a template, a spread, a destructured array) or throw. */
const SAFE_NODES = new Set([
  "FunctionExpression", "BlockStatement", "ExpressionStatement", "AssignmentExpression", "UpdateExpression", "MemberExpression", "ThisExpression", "Identifier", "Literal",
  "LogicalExpression", "ConditionalExpression", "ChainExpression", "ObjectExpression", "Property", "BinaryExpression",
]);

const bodyOf = (source: string, method: string): AstNode | null => {
  let found: AstNode | null = null;
  walk(parseRuntimeAst(source), (node: AstNode) => {
    if (node.type === "MethodDefinition" && node.key.type === "Identifier" && node.key.name === method) found = node.value as AstNode;
  });
  return found;
};

/** Summary: The function shall give what in a method can run other code or throw: [] for a method that only assigns to plain fields of this. */
function riskyParts(source: string, method: string, setters: ReadonlySet<string>): string[] {
  const body = bodyOf(source, method);
  if (!body) return ["no such method"];
  const risky: string[] = [];
  walk(body, (node: AstNode) => {
    // Why: An empty list is the only array that an assignment needs, and [a, b] = ... reads an iterator.
    if (!SAFE_NODES.has(node.type) && !(node.type === "ArrayExpression" && node.elements.length === 0)) risky.push(node.type);
    if (node.type !== "AssignmentExpression") return;
    const { left } = node;
    const isOwnField = left.type === "MemberExpression" && left.object.type === "ThisExpression" && !left.computed;
    if (!isOwnField) risky.push(`assignment to ${left.type}`);
    else if (setters.has(propertyName(left) as string)) risky.push(`setter ${propertyName(left)}`);
  });
  return risky;
}

const settersOf = (source: string) => {
  const names = new Set<string>();
  walk(parseRuntimeAst(source), (node: AstNode) => {
    if (node.type === "MethodDefinition" && node.kind === "set" && node.key.type === "Identifier") names.add(node.key.name);
  });
  return names;
};

/** Summary: The function shall give the names of the calls in a tree, in the order of the source. */
const callsIn = (tree: AstNode | null) => {
  const names: string[] = [];
  if (tree) walk(tree, (node: AstNode) => {
    if (node.type === "CallExpression") names.push((node.callee.type === "MemberExpression" ? propertyName(node.callee) : node.callee.type === "Identifier" ? node.callee.name : undefined) ?? node.callee.type);
  });
  return names;
};

/** Summary: The function shall give the name of a node with what it is taken from, as this.part.method. */
const pathOf = (node: AstNode): string => (node.type === "ThisExpression" ? "this" : node.type === "MemberExpression" ? `${pathOf(node.object as AstNode)}.${propertyName(node)}` : node.type);

/** Summary: The function shall give what is risky in takeDocument() of a class, and whom it calls. */
function handOver(source: string) {
  const callees: string[] = [];
  walk(bodyOf(source, "takeDocument") as AstNode, (node: AstNode) => {
    if (node.type === "CallExpression") callees.push(pathOf(node.callee as AstNode));
  });
  return { risky: riskyParts(source, "takeDocument", settersOf(source)), callees };
}
const HAND_OVER = { risky: ["CallExpression"], callees: ["this.markdownBody.takeDocument"] };

describe("AT-STA-27 the step that changes the document runs nothing that can throw (5.14.11, INV-55)", () => {
  const CHANGE = read(resolve(jsDir, "classes/DocumentChange.ts"));

  it("AT-STA-27a should find a call, a setter, a destructured array, a getter's computed name and a field of another object in the check, and pass plain assignments", () => {
    const source = "class A { set text(v) {} bad() { this.text = 1; [this.a] = b; other.x = 1; this[k] = 1; this.y = f(); } good(next) { this._n++; this.a = next?.a ?? null; this.b = []; this.c = next && { next, d: this.d }; } }";
    expect(riskyParts(source, "bad", settersOf(source))).toEqual(["setter text", "assignment to ArrayPattern", "ArrayPattern", "assignment to MemberExpression", "assignment to MemberExpression", "CallExpression"]);
    expect(riskyParts(source, "good", settersOf(source))).toEqual([]);
  });

  it.each(["MarkdownBody", "HoldMarkdownDocument", "CodeEditController"])("AT-STA-27b should only assign to plain fields in takeDocument() of %s", (name) => {
    const source = read(resolve(jsDir, `classes/${name}.ts`));
    expect(riskyParts(source, "takeDocument", settersOf(source))).toEqual([]);
  });

  it("AT-STA-27e should only hand the document to MarkdownBody in takeDocument() of RendererOrchestrator", () => {
    expect(handOver(read(resolve(jsDir, "classes/RendererOrchestrator.ts")))).toEqual(HAND_OVER);
  });

  it.each([
    ["hands it to itself", "this.takeDocument(next);"],
    ["hands it to another part", "this.place.takeDocument(next);"],
    ["makes something first", "new Part(); this.markdownBody.takeDocument(next);"],
    ["calls something in the argument", "this.markdownBody.takeDocument(copy(next));"],
    ["writes into another object first", "other.next = next; this.markdownBody.takeDocument(next);"],
    ["does nothing", ""],
  ])("AT-STA-27f should refuse a takeDocument() that %s", (_what, code) => {
    expect(handOver("class A { takeDocument(next) { this.markdownBody.takeDocument(next); } }")).toEqual(HAND_OVER);
    expect(handOver(`class A { takeDocument(next) { ${code} } }`)).not.toEqual(HAND_OVER);
  });

  it("AT-STA-27c should call takeDocument() of those three and nothing else in the step of DocumentChange", () => {
    expect(callsIn(bodyOf(CHANGE, "_takeDocument"))).toEqual(["takeDocument", "takeDocument", "takeDocument"]);
  });

  it("AT-STA-27d should take the document right after it was prepared, with no call between the two", () => {
    const body = bodyOf(CHANGE, "changeDocument") as unknown as { body: ESTree.BlockStatement };
    const statements = body.body.body as AstNode[];
    const prepared = statements.findIndex((statement) => callsIn(statement)[0] === "prepare");
    const next = statements.slice(prepared + 1).map(callsIn).find((calls) => calls.length > 0);
    expect([prepared >= 0, next]).toEqual([true, ["_takeDocument"]]);
  });
});

// Section: promises that nobody reads (AT-STA-28)

/**
 * Summary: The function shall give "file method" of each call whose promise is dropped, by the names of the async functions and of those with a written result of Promise: a statement of its own, with void, or a constant that only void reads.
 * Why: A failure in such a promise reaches nobody, so the caller goes on as if the work were done (a Save wrote the old text, ledger RVF-100).
 * Why: The compiler of this project has no interface for a script, so the check goes by names; it does not see a promise of a function whose result type is not written.
 */
function droppedPromises(files: Record<string, string>): string[] {
  const givesPromise = (value: { async?: boolean | null; returnType?: unknown }) => value.async === true || /^\{"type":"TSTypeAnnotation"[^]*?"typeName":\{[^}]*"name":"Promise"/.test(JSON.stringify(value.returnType ?? null));
  const trees = Object.entries(files).map(([name, source]) => ({ name, ast: parseRuntimeAst(source), typed: parseAst(source, { lang: "ts" }) as AstNode, own: new Set<string>() }));
  const plain = new Set<string>(); // Why: A name that a class also has without a promise (dispatch, run) tells nothing about a call on another object.
  for (const { typed, own } of trees) {
    walk(typed, (node: AstNode) => {
      if (node.type === "MethodDefinition" && node.key.type === "Identifier") (givesPromise(node.value as { async?: boolean }) ? own : plain).add(node.key.name);
      if (node.type === "FunctionDeclaration" && node.id && givesPromise(node as { async?: boolean })) own.add(node.id.name);
    });
  }
  const all = new Set(trees.flatMap(({ own }) => [...own]).filter((name) => !plain.has(name)));
  const found: string[] = [];
  for (const { name, ast, own } of trees) {
    const calledName = (node: AstNode): string | null => {
      const call = node.type === "ChainExpression" ? node.expression : node;
      if (call.type !== "CallExpression") return null;
      const { callee } = call;
      const method = callee.type === "MemberExpression" ? propertyName(callee) : callee.type === "Identifier" ? callee.name : undefined;
      // Why: Another class can have a method of the same name without a promise, so a call on this looks in its own class only.
      const known = callee.type === "MemberExpression" && callee.object.type === "ThisExpression" ? own : all;
      return method && known.has(method) ? method : null;
    };
    const constants = new Map<string, string>();
    walk(ast, (node: AstNode) => {
      if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && node.init) {
        const called = calledName(node.init as AstNode);
        if (called) constants.set(node.id.name, called);
      }
    });
    walk(ast, (node: AstNode) => {
      const isVoid = node.type === "UnaryExpression" && node.operator === "void";
      if (!isVoid && node.type !== "ExpressionStatement") return;
      const read = (isVoid ? node.argument : (node as ESTree.ExpressionStatement).expression) as AstNode;
      const called = calledName(read) ?? (isVoid && read.type === "Identifier" ? (constants.get(read.name) ?? null) : null);
      if (called) found.push(`${name} ${called}`);
    });
  }
  return found.sort();
}

// Why: Each was read: the call throws at once when the document does not change (no async function), or it changes no document, and what is left in the promise is a drawing, a picture, a hint, a color or the print window (PdfOutput.ts print is window.print(), which gives no promise).
const EXPECTED_DROPPED: string[] = [
  "BlockEditController.ts commitBlock",
  "BlockEditController.ts deleteBlocks",
  "BlockEditController.ts redoLastCommit",
  "BlockEditController.ts undoLastCommit",
  "BlockEditController.ts undoLastCommit",
  "DiagramCopyController.ts copyAsPng",
  "DiagramCopyController.ts copyAsSvg",
  "DiskChangeNotice.ts checkNow",
  "DocumentFind.ts _goIntoDiagram",
  "DocumentFind.ts _searchDocument",
  "DocumentFind.ts _searchDocument",
  "DocumentFind.ts _searchDocument",
  "DocumentFind.ts _searchDocument",
  "DocumentOpening.ts _open",
  "DocumentOpening.ts _open",
  "DocumentSaving.ts reload",
  "DrawDiagrams.ts drawAllDiagrams",
  "EditMarkdownBody.ts _applyUnit",
  "KeyboardShortcuts.ts reload",
  "KeyboardShortcuts.ts requestSave",
  "KeyboardShortcuts.ts requestSaveAs",
  "KeyboardShortcuts.ts toggleEditPalette",
  "LibraryLoader.ts _callHost",
  "LibraryLoader.ts _callHost",
  "LibraryLoader.ts _callHost",
  "LibraryLoader.ts _callHost",
  "LibraryLoader.ts _callHost",
  "LibraryLoader.ts dispatch",
  "LibraryLoader.ts dispatch",
  "LibraryLoader.ts dispatch",
  "LibraryLoader.ts dispatch",
  "LibraryLoader.ts receiveEarlyInput",
  "MermaidRenderer.ts _drawShown",
  "PaletteCommands.ts save",
  "PaletteCommands.ts saveAs",
  "PdfOutput.ts print",
  "RedrawWithLibraries.ts dispatchPage",
  "RedrawWithLibraries.ts enqueue",
  "RedrawWithLibraries.ts enqueue",
  "RenderDocument.ts dispatchPage",
  "RenderDocument.ts enqueue",
  "SourceFileRenderer.ts _startColoring",
  "SourceFileRenderer.ts _startColoring",
  "SourceFileRenderer.ts _startColoring",
  "TableCellEditor.ts replaceTableBlock",
  "TableCellEditor.ts replaceTableBlock",
  "TopEditor.ts renderIntoDocument",
  "TopEditor.ts takeIntoModel",
  "UIController.ts _chooseTheme",
  "UIController.ts reloadDocument",
  "UIController.ts reloadDocument",
  "UIController.ts requestSave",
  "UIController.ts requestSaveAs",
  "UIController.ts toggleEditPalette",
  "UIController.ts toggleEditPalette",
  "main.ts dispatchPage",
  "main.ts print",
];

describe("AT-STA-28 no new call drops the promise of a function that is async or has a written result of Promise (INV-45 (7), 5.14.11)", () => {
  it("AT-STA-28a should find a dropped call with and without void, in an arrow and through a constant, and pass an awaited, a returned and a caught one and a call of another class's name", () => {
    const source = "class A { async load() {} save(): Promise<void> { return x; } run() { this.load(); void this.load(); b.load(); this.draw(); const unread = this.save(); void unread; on(() => void this.save()); return this.load(); } async all() { await this.load(); this.load().catch(log); } }";
    expect(droppedPromises({ "A.ts": source, "B.ts": "class B { async draw() {} }" })).toEqual(["A.ts load", "A.ts load", "A.ts load", "A.ts save", "A.ts save"]);
  });

  it("AT-STA-28b should find only the calls that were read one by one", () => {
    const files = Object.fromEntries(FILES.map((f) => [rel(f).split("/").at(-1) as string, read(f)]));
    expect(droppedPromises(files)).toEqual(EXPECTED_DROPPED);
  });
});

/** Summary: The table shall name, for each library, the files of src/js that may import it, as the table of the spec (5.16.7) does. */
const LIBRARY_FILES: Record<string, string[]> = {
  "@mermaid-js/core": ["countingMeasurer.ts", "lazy/diagramMath.ts", "lazy/markedLabels.ts", "lazy/mermaidLimits.ts", "lazy/mermaidSizes.ts", "mermaidRepairs.ts"],
  "@mermaid-js/diagram-flowchart": ["lazy/mermaidLimits.ts"],
  "@mermaid-js/diagram-json": ["lazy/mermaidLimits.ts", "lazy/mermaidSizes.ts"],
  "@mermaid-js/diagram-venn": ["lazy/mermaidLimits.ts"],
  "@mermaid-js/plugin-hand-drawn": ["lazy/mermaidLimits.ts"],
  dompurify: ["classes/DompurifyDiagramSanitizer.ts", "classes/DompurifyDocumentSanitizer.ts"],
  "highlight.js": ["classes/HljsColorizer.ts"],
  katex: ["lazy/dev.ts", "lazy/katex.ts", "lazyMath.ts", "main.ts"],
  marked: ["classes/MarkedParser.ts", "lazyMath.ts", "longTextRules.ts", "nestingLimit.ts"],
  "marked-katex-extension": ["lazyMath.ts", "main.ts"],
  mermaid: ["lazy/diagramMath.ts", "lazy/mermaidLimits.ts", "lazy/openMermaid.ts"],
  "plantuml-encoder": ["classes/PlantUmlTextEncoder.ts"],
};

/** Summary: The function shall return the npm packages that a source imports, by their name or by a path into node_modules, without the paths inside them and without the modules that the build makes. */
function librariesOf(source: string): string[] {
  const isLibrary = (specifier: string) => !/^(?:\.|grsmd-)/.test(specifier);
  const specifiers = readModule(source).imports.map((specifier) => specifier.replace(/^.*\/node_modules\//, ""));
  return [...new Set(specifiers.filter(isLibrary).map((specifier) => (/^(?:@[^/]+\/)?[^/]+/.exec(specifier) as RegExpExecArray)[0]))].sort();
}

describe("AT-STA-29 only the files that the spec names import a library (5.16.7)", () => {
  it("AT-STA-29a should find in the check the library of a value, a type, a run-time and a passed-on import and of a path into node_modules, and skip the app's own files and the modules of the build", () => {
    const source = [
      'import hljs from "highlight.js/lib/common";',
      'import type { Marked } from "marked";',
      'const load = () => import("mermaid");',
      'export { sanitize } from "@scope/dompurify/dist/a.js";',
      'type Katex = typeof import("katex");',
      'import d from "../../node_modules/plantuml-encoder/dist/plantuml-encoder.js";',
      'import a from "./a.ts"; import b from "../b.ts"; import c from "grsmd-worker-source";',
    ].join("\n");
    expect(librariesOf(source)).toEqual(["@scope/dompurify", "highlight.js", "katex", "marked", "mermaid", "plantuml-encoder"]);
  });

  it("AT-STA-29b should find each library in exactly the files of the table", () => {
    const found: Record<string, string[]> = {};
    for (const file of FILES) for (const library of librariesOf(read(file))) (found[library] ??= []).push(rel(file));
    for (const files of Object.values(found)) files.sort();
    expect(found).toEqual(LIBRARY_FILES);
  });

  /** Summary: The function shall return what in a source changes how marked reads: the import of a module with its rules, and a call of a method named use. */
  function markedSetupIn(source: string): string[] {
    const found = readModule(source).imports.filter((specifier) => /\/(?:longTextRules|nestingLimit)\.ts$/.test(specifier)).map((specifier) => specifier.replace(/^.*\//, ""));
    walk(parseRuntimeAst(source), (node: AstNode) => {
      if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && propertyName(node.callee) === "use") found.push("use()");
    });
    return [...new Set(found)].sort();
  }

  it("AT-STA-29c should set marked up in MarkedParser.ts only: no other file imports its rules or calls use()", () => {
    const planted = 'import { createNestingLimiter as limit } from "../nestingLimit.ts"; import { useLongTextRules } from "../longTextRules.ts"; library.use(limit(a)); useLongTextRules();';
    expect(markedSetupIn(planted)).toEqual(["longTextRules.ts", "nestingLimit.ts", "use()"]);
    const setups = FILES.map((file) => [rel(file), markedSetupIn(read(file))] as const).filter(([, found]) => found.length > 0);
    expect(setups).toEqual([["classes/MarkedParser.ts", ["longTextRules.ts", "nestingLimit.ts", "use()"]]]);
  });
});

// Section: imports that lead back (AT-STA-30)

/** Summary: The function shall return the files that an import, of a value or of a type, leads back to themselves. */
function filesInCircles(imports: ReadonlyMap<string, readonly string[]>): string[] {
  const reachedFrom = (file: string) => {
    const reached = new Set<string>();
    const queue = [...(imports.get(file) ?? [])];
    for (const next of queue) {
      if (reached.has(next)) continue;
      reached.add(next);
      queue.push(...(imports.get(next) ?? []));
    }
    return reached;
  };
  return [...imports.keys()].filter((file) => reachedFrom(file).has(file));
}

/** Summary: The function shall return the app's own files that a source of this file imports, in every form of an import, that of a type inside a type too. */
function ownImportsOf(source: string, file: string): string[] {
  return readModule(source).imports.filter((specifier) => specifier.startsWith(".")).map((specifier) => rel(resolve(dirname(file), specifier)));
}

describe("AT-STA-30 no import leads back to its own file, types included (R2 CA, 5.16)", () => {
  it("AT-STA-30a should find a circle of one, two and three files, and pass two ways to one file", () => {
    const graph = (edges: Record<string, string[]>) => new Map(Object.entries(edges));
    expect(filesInCircles(graph({ a: ["a"], b: ["a"] }))).toEqual(["a"]);
    expect(filesInCircles(graph({ a: ["b"], b: ["a"], c: ["a"] }))).toEqual(["a", "b"]);
    expect(filesInCircles(graph({ a: ["b"], b: ["c"], c: ["a"], d: [] }))).toEqual(["a", "b", "c"]);
    expect(filesInCircles(graph({ a: ["b", "c"], b: ["d"], c: ["d"], d: [] }))).toEqual([]);
  });

  it("AT-STA-30b should find no file of src/js in a circle", () => {
    const imports = new Map(FILES.map((file) => [rel(file), ownImportsOf(read(file), file)]));
    expect(imports.get("main.ts")).toContain("classes/UIController.ts");
    expect(filesInCircles(imports)).toEqual([]);
  });

  it("AT-STA-30c should read the imports of a value, a type, a passed-on name, a type inside a type and a run-time import, and skip the libraries", () => {
    const source = [
      'import a from "./a.ts";',
      'import type { B } from "../b.ts";',
      'export { c } from "./c.ts";',
      'export type D = import("./classes/D.ts").default;',
      'const load = () => import("./e.ts");',
      'import { marked } from "marked";',
    ].join("\n");
    expect(ownImportsOf(source, resolve(jsDir, "classes/X.ts"))).toEqual(["classes/a.ts", "b.ts", "classes/c.ts", "classes/classes/D.ts", "classes/e.ts"]);
  });
});

// Section: nested blocks (AT-STA-31)

const BLOCK_TYPES = new Set(["IfStatement", "ForStatement", "ForInStatement", "ForOfStatement", "WhileStatement", "DoWhileStatement", "TryStatement", "SwitchStatement"]);
const MAX_BLOCK_DEPTH = 3;

/** Summary: The function shall return the line of each block that is the first one deeper than the limit in its function; a function in a function counts from its own start, and an "else if" is no level of its own. */
function tooDeepBlocks(source: string): number[] {
  const lines: number[] = [];
  const visit = (node: AstNode, depthAround: number, isElseIf: boolean) => {
    const isLevel = BLOCK_TYPES.has(node.type) && !isElseIf;
    const isFunction = /Function/.test(node.type);
    const depth = isFunction ? 0 : depthAround + Number(isLevel);
    if (isLevel && depth === MAX_BLOCK_DEPTH + 1) lines.push(source.slice(0, node.start).split("\n").length);
    for (const [key, value] of Object.entries(node)) {
      for (const child of [value].flat()) if (isAstNode(child)) visit(child, depth, key === "alternate" && child.type === "IfStatement");
    }
  };
  visit(parseRuntimeAst(source), 0, false);
  return lines;
}

describe("AT-STA-31 no block stands in more than two others of its function (review standard R2 KISS, 5.16.11)", () => {
  it.each([
    ["if", "if (d) x();"],
    ["for", "for (;;) x();"],
    ["for...in", "for (const k in d) x();"],
    ["for...of", "for (const v of d) x();"],
    ["while", "while (d) x();"],
    ["do", "do x(); while (d);"],
    ["try", "try { x(); } catch {}"],
    ["switch", "switch (d) { default: x(); }"],
  ])("AT-STA-31a should find a block of %s as the fourth level, and pass it as the third", (_name, block) => {
    expect(tooDeepBlocks(`function f() {\n  if (a) for (const b of c) {\n    ${block}\n  }\n}`)).toEqual([]);
    expect(tooDeepBlocks(`function f() {\n  if (a) for (const b of c) while (b) {\n    ${block}\n  }\n}`)).toEqual([3]);
  });

  it("AT-STA-31b should count each kind of block as a level, an else as the level of its if, and a function in a function from its own start", () => {
    const inside = (head: string) => `class A { m() { ${head} { if (b) { if (c) { if (d) x(); } } } } }`;
    for (const head of ["if (a)", "if (z) y(); else", "if (z) y(); else if (a)", "for (;;)", "for (const k in a)", "for (const v of a)", "while (a)", "try", "switch (a)"]) {
      const source = head === "try" ? inside(head).replace("} } } } }", "} } } catch {} } }") : inside(head).replace(/^(.*switch \(a\) \{)/, "$1 default:");
      expect(tooDeepBlocks(source), head).toEqual([1]);
    }
    expect(tooDeepBlocks("function f() { if (a) { if (b) { if (c) { g(() => { if (d) x(); }); } } } }")).toEqual([]);
    expect(tooDeepBlocks("function f() { if (a) { if (b) { if (c) x(); else if (d) y(); else if (e) z(); } } }")).toEqual([]);
  });

  it("AT-STA-31c should find no such block in src/js", () => {
    const found = FILES.flatMap((file) => tooDeepBlocks(read(file)).map((line) => `${rel(file)}:${line}`));
    expect(found).toEqual([]);
  });
});

/**
 * Summary: The function shall return the lines of a source that look an element up by its id in the whole page.
 * Why: A lookup inside the preview or a dialog names the element it starts from, and that one was taken at the start.
 */
function pageLookupLines(source: string): number[] {
  const lines: number[] = [];
  const isPage = (node?: AstNode) => (node as { name?: string } | undefined)?.name === "document" || (node as { property?: { name?: string } } | undefined)?.property?.name === "document";
  const visit = (node: AstNode) => {
    const { callee } = node as { callee?: AstNode & { object?: AstNode; property?: { name?: string } } };
    const name = callee?.property?.name ?? "";
    if (name === "getElementById" || (/^(querySelector|getElementsBy)/.test(name) && isPage(callee?.object))) lines.push(source.slice(0, node.start).split("\n").length);
    for (const child of Object.values(node).flat()) if (isAstNode(child)) visit(child);
  };
  for (const statement of parseAst(source, { lang: "ts" }).body) visit(statement as AstNode);
  return lines;
}

describe("AT-STA-33 only the start of the page looks up the parts of the app (INV-140 (2))", () => {
  // Why: main.ts and boot.ts run before a document is shown; an element of a document can have the same id later.
  const START_FILES = ["main.ts", "boot.ts"];

  it("AT-STA-33a should find a lookup in the page, and none inside an element in hand", () => {
    const source = 'document.getElementById("a");\nwin.document.querySelector("#a");\ndocument.getElementsByClassName("a");\npreview.querySelector("#a");\ndialog.querySelectorAll("a");';
    expect(pageLookupLines(source)).toEqual([1, 2, 3]);
  });

  it("AT-STA-33b should find no lookup in the page in src/js outside the start", () => {
    const found = FILES.filter((f) => !START_FILES.includes(rel(f).split("/").at(-1) as string)).flatMap((f) => pageLookupLines(read(f)).map((line) => `${rel(f)}:${line}`));
    expect(found).toEqual([]);
  });

  // Why: An element of a document is never a direct child of the preview, and a dialog holds no element of a document (its lookups are made of a variable).
  // Why: A template that starts with a variable (`#${id}`) names no id here; the dialogs that use one hold no element of a document.
  const idLookups = (source: string) => [...source.matchAll(/querySelector(?:All)?(?:<[^>]*>)?\(\s*(["'`])([^"'`]*#[A-Za-z][^"'`]*)\1/g)].map((match) => match[2]);

  it("AT-STA-33c should look up an id that is written in the code only among the direct children of the element in hand", () => {
    expect(idLookups("a.querySelector('#b'); a.querySelectorAll<Element>(`#c`); a.querySelector(`#${id}`); a.querySelector(\".d\");")).toEqual(["#b", "#c"]);
    const written = FILES.filter((f) => !START_FILES.includes(rel(f).split("/").at(-1) as string)).flatMap((f) => idLookups(read(f)));
    expect(written.length).toBeGreaterThan(5);
    expect(written.filter((selector) => !/^:scope > #\w+$/.test(selector))).toEqual([]);
  });
});

describe("AT-STA-34 what a part of the app names by its id is a part of the app (INV-140 (2))", () => {
  const NAMING_RE = /\s(?:for|form|list|headers|commandfor|popovertarget|interestfor|aria-(?:actions|activedescendant|controls|describedby|details|errormessage|flowto|labelledby|owns))="([^"]+)"/g;

  it("AT-STA-34a should find every named part before the preview in the page, because the first element that has an id counts", () => {
    const [before, after] = read(resolve(here, "../index.html")).split('<div id="preview"></div>');
    const named = [...`${before}${after}`.matchAll(NAMING_RE)].flatMap((match) => match[1].split(/\s+/));
    expect([...' commandfor="a" popovertarget="b"'.matchAll(NAMING_RE)].map((match) => match[1])).toEqual(["a", "b"]);
    expect(named.length).toBeGreaterThan(5);
    expect(named.filter((id) => !before.includes(` id="${id}"`))).toEqual([]);
  });

  it("AT-STA-34b should find no such name given by the code, whose parts stand after the preview", () => {
    const naming = /htmlFor|commandFor|popoverTarget|commandfor|popovertarget|interestfor|\sfor=\\?["']|["'`\s]aria-(?:actions|activedescendant|controls|describedby|details|errormessage|flowto|labelledby|owns)\\?["'=]|\.aria(?:ActiveDescendant|Controls|DescribedBy|Details|ErrorMessage|FlowTo|LabelledBy|Owns)Elements?/;
    expect(naming.test('button.setAttribute("aria-controls", "a")') && naming.test('`<label for="a">`')).toBe(true);
    expect(FILES.filter((f) => !/(?:documentConfine|DompurifyDocumentSanitizer)\.ts$/.test(f) && naming.test(read(f))).map(rel)).toEqual([]);
  });
});

// Section: :has() on the whole page (AT-STA-32)

const CSS_FILES = listFiles(resolve(here, "../css"), /\.css$/);
const PAGE_HAS_RE = /(?:^|[\s,{}()>+~])(?:html|body|:root)(?:[.#:[][^\s,{}>+~]*)?:has\(/;

/** Summary: The function shall return the selector lists outside "@media print" that put :has() on the html or the body element. */
function pageHasSelectors(source: string): string[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const listsIn = (css: string) => [...css.matchAll(/([^{};]+)\{/g)].map(([, list]) => list.trim()).filter((list) => PAGE_HAS_RE.test(list));
  const onPaper = listsIn(printBlocks(text));
  return listsIn(text).filter((list) => !onPaper.includes(list));
}

describe("AT-STA-32 no rule of the screen puts :has() on the whole page (INV-86, 5.16.12)", () => {
  it.each([
    "body:has(.a) p { color: red }",
    "html:has(.a), p { color: red }",
    ":root:has(> .a) { color: red }",
    "p, body.dark:has(.a) * { color: red }",
    "body:not(.b):has(.a) { color: red }",
    "@media (min-width: 1px) { body:has(.a) { color: red } }",
  ])("AT-STA-32a should find %s", (source) => {
    expect(pageHasSelectors(source)).toHaveLength(1);
  });

  it.each([
    "body .a:has(.b) { color: red }",
    ".body:has(.a) { color: red }",
    "body.waits #preview * { color: red }",
    "/* body:has(.a) {} */ p { color: red }",
    "@media print { body:has(.a) p { color: red } }",
  ])("AT-STA-32b should pass %s", (source) => {
    expect(pageHasSelectors(source)).toEqual([]);
  });

  it("AT-STA-32c should find no such rule in src/css", () => {
    expect(CSS_FILES.length).toBeGreaterThan(1);
    expect(CSS_FILES.flatMap((file) => pageHasSelectors(read(file)))).toEqual([]);
  });
});
