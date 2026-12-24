// Summary: The module shall give the entries of the index panel for a source file (NE-9, NE-20) by line based heuristics per language, never a parser, with two levels for Python, JavaScript / TypeScript, JSON and YAML and one level (imports, types, functions) for C, C++, C#, Java and Go.

import { countBefore, endOfMarksIn, endOfRun, firstIndexIn, lastIndexIn, marksOf, nextMarkIn, startOfRun, walkWhile } from "./ranges.ts";

const OUTLINE_LANGUAGES = new Set(["python", "javascript", "typescript", "json", "yaml", "c", "cpp", "csharp", "java", "go"]);

// Summary: The constant shall hold words that start a statement, not a declaration.
const CONTROL_WORDS = new Set([
  "if", "for", "while", "switch", "return", "else", "do", "case", "new", "throw", "catch", "try",
  "finally", "goto", "delete", "await", "yield", "using", "typedef", "sizeof", "typeof", "nameof",
  "foreach", "lock", "fixed", "synchronized", "defined", "co_return", "co_await", "co_yield",
  "static_assert", "decltype", "alignof", "function",
]);

// Summary: The constant shall hold words before a JS / TS declaration at the start of a line.
const JS_PREFIXES = new Set(["export", "default", "async", "declare", "abstract"]);

// Summary: The constant shall hold words before a JS / TS method name in a class body (when a name follows).
const JS_METHOD_PREFIXES = new Set(["static", "async", "get", "set", "public", "private", "protected", "readonly", "override", "abstract", "declare", "accessor"]);

// Summary: The constant shall hold modifiers before a type declaration in C, C++, C# and Java.
const TYPE_MODIFIERS = new Set([
  "public", "private", "protected", "internal", "static", "abstract", "final", "sealed", "partial",
  "readonly", "unsafe", "new", "file", "strictfp", "export", "ref", "typedef",
]);

const TYPE_WORDS = new Set(["class", "struct", "interface", "enum", "record", "union"]);

/** @purity pure */
export function hasCodeOutline(language: string): boolean {
  return OUTLINE_LANGUAGES.has(language);
}

/** @purity pure */
function isNameChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const c = ch.charCodeAt(0);
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
}

/**
 * Summary: The function shall tell whether a character can be in a C++ name with its scope and the mark of a destructor (A::~A).
 * @purity pure
 */
function isQualifiedNameChar(ch: string): boolean {
  return isNameChar(ch) || ch === ":" || ch === "~";
}

/** @purity pure */
function nameAt(s: string, i: number): string {
  const c = s.charCodeAt(i);
  return c >= 48 && c <= 57 ? "" : s.slice(i, endOfRun(s, i, isNameChar));
}

const BLANKS = marksOf(" \t");

/** @purity pure */
function skipBlanks(s: string, i: number): number {
  return endOfMarksIn(s, i, BLANKS);
}

/**
 * @purity pure
 * @param i - where to start
 */
function wordAt(s: string, i: number): { word: string; end: number } {
  const at = skipBlanks(s, i);
  const word = nameAt(s, at);
  return { word, end: at + word.length };
}

/**
 * @purity pure
 * @param i - where to start
 * @returns the first word from i on that is none of the passed ones
 */
function wordPast(s: string, i: number, passed: Set<string>): { word: string; end: number } {
  /** @purity pure */
  const start = walkWhile(i, s.length, (at) => {
    const w = wordAt(s, at);
    return passed.has(w.word) ? w.end : at;
  });
  return wordAt(s, start);
}

// Summary: The marks shall be the characters that can start a string or a comment, and the braces.
const CODE_MARKS = marksOf("\"'`/{}");

/**
 * @purity pure
 * @param start - after the opening quote
 * @param hasEscapes - a backslash keeps the character after it in the text
 * @returns the index of the closing quote, or the line's length
 */
function quotedEnd(line: string, start: number, quote: string, hasEscapes: boolean): number {
  /** @purity pure */
  return walkWhile(start, line.length, (at) => {
    if (line[at] === quote) return at;
    return at + (hasEscapes && line[at] === "\\" ? 2 : 1);
  });
}

/**
 * Summary: The function shall return one line of C-like code without its comments (strings kept), its braces outside strings and comments in order, and whether a block comment is still open at its end.
 * @purity pure
 * @param inComment - a block comment is open at the line's start
 * @param quotes - the chars that open a string on one line
 */
function scanCodeLine(line: string, inComment: boolean, quotes: string): { code: string; braces: string; inComment: boolean } {
  const parts: string[] = [];
  const braces: string[] = [];
  let start = 0;
  if (inComment) {
    const end = line.indexOf("*/");
    if (end < 0) return { code: "", braces: "", inComment: true };
    start = end + 2;
    parts.push(" ".repeat(start));
  }
  let from = start;
  let open = false;
  /** @purity non-pure */
  const codeEnd = walkWhile(start, line.length, (at) => {
    const c = line[at];
    if (quotes.includes(c)) return quotedEnd(line, at + 1, c, true) + 1;
    if (c === "/" && line[at + 1] === "/") return at;
    if (c === "/" && line[at + 1] === "*") {
      parts.push(line.slice(from, at), " ");
      const end = line.indexOf("*/", at + 2);
      open = end < 0;
      from = open ? line.length : end + 2;
      return from;
    }
    if (c === "{" || c === "}") braces.push(c);
    return nextMarkIn(line, at + 1, CODE_MARKS);
  });
  parts.push(line.slice(from, codeEnd));
  return { code: parts.join(""), braces: braces.join(""), inComment: open };
}

// Section: Python

const TRIPLE_QUOTE = /"""|'''/g;

/**
 * @purity pure
 * @param quote - open at the line's start
 */
function tripleQuoteAfter(line: string, quote: string | null): string | null {
  let state = quote;
  for (const mark of line.match(TRIPLE_QUOTE) ?? []) {
    if (state === null) state = mark;
    else if (state === mark) state = null;
  }
  return state;
}

/**
 * @purity pure
 * @param s - the line after its indent
 */
function pythonDef(s: string): { label: string; isClass: boolean } | null {
  let w = wordAt(s, 0);
  let prefix = "";
  if (w.word === "async") {
    prefix = "async ";
    w = wordAt(s, w.end);
  }
  const isClass = w.word === "class" && !prefix;
  if (w.word !== "def" && !isClass) return null;
  const name = wordAt(s, w.end).word;
  if (!name) return null;
  return isClass ? { label: "class " + name, isClass: true } : { label: prefix + "def " + name + "()", isClass: false };
}

/**
 * Summary: The function shall list top-level class and def lines (level 1) and the defs at the indent of the first statement of a top-level class body (level 2), skipping lines in triple-quoted strings.
 * @purity pure
 */
function pythonOutline(lines: string[]): { line: number; level: 1 | 2; label: string }[] {
  const out: { line: number; level: 1 | 2; label: string }[] = [];
  let quote: string | null = null;
  let inClass = false;
  let bodyIndent = -1;
  /** @purity non-pure */
  lines.forEach((line, n) => {
    if (quote !== null) {
      quote = tripleQuoteAfter(line, quote);
      return;
    }
    const indent = skipBlanks(line, 0);
    const rest = line.slice(indent);
    if (rest === "" || rest[0] === "#") return;
    const def = pythonDef(rest);
    if (indent === 0) {
      inClass = def !== null && def.isClass;
      bodyIndent = -1;
      if (def) out.push({ line: n, level: 1, label: def.label });
    } else if (inClass) {
      if (bodyIndent < 0) bodyIndent = indent;
      const isMethod = def && !def.isClass && indent === bodyIndent;
      if (isMethod) out.push({ line: n, level: 2, label: def.label });
    }
    quote = tripleQuoteAfter(line, null);
  });
  return out;
}

// Section: JavaScript / TypeScript

/**
 * @purity pure
 * @returns the index of the first "=" from i on that is not a part of ==, =>, !=, <= or >=, or -1
 */
function assignmentAt(s: string, i: number): number {
  const isPart = (character: string | undefined, others: string) => character !== undefined && others.includes(character);
  const isAssignment = (index: number) => s[index] === "=" && !isPart(s[index + 1], "=>") && !isPart(s[index - 1], "=!<>");
  const at = firstIndexIn(i, s.length, isAssignment);
  return at < s.length ? at : -1;
}

/**
 * @purity pure
 * @param rhs - trimmed
 */
function isFunctionValue(rhs: string): boolean {
  const first = nameAt(rhs, 0);
  if (first === "function" || first === "async") return true;
  if (rhs[0] === "(" || rhs[0] === "<") return rhs.includes("=>");
  return first !== "" && rhs.slice(skipBlanks(rhs, first.length)).startsWith("=>");
}

/**
 * @purity pure
 * @param code - the line without comments, starting at column 0
 */
function jsDeclaration(code: string): { label: string; isClass: boolean } | null {
  const w = wordPast(code, 0, JS_PREFIXES);
  const kw = w.word;
  let at = w.end;
  if (kw === "function" && code[skipBlanks(code, at)] === "*") at = skipBlanks(code, at) + 1;
  let next = wordAt(code, at);
  if (kw === "const" && next.word === "enum") return named("enum ", wordAt(code, next.end).word, false);
  const name = next.word;
  if (kw === "function") return named("function ", name && name + "()", false);
  if (kw === "class") return named("class ", name === "extends" ? "" : name, true);
  if (kw === "interface" || kw === "enum") return named(kw + " ", name, false);
  if (kw === "type") return assignmentAt(code, next.end) >= 0 ? named("type ", name, false) : null;
  const isVariable = kw === "const" || kw === "let" || kw === "var";
  if (!isVariable) return null;
  const eq = assignmentAt(code, next.end);
  if (eq < 0 || !isFunctionValue(code.slice(eq + 1).trim())) return null;
  return named(kw + " ", name && name + "()", false);
}

/** @purity pure */
function named(prefix: string, name: string, isClass: boolean): { label: string; isClass: boolean } | null {
  return name ? { label: prefix + name, isClass } : null;
}

/**
 * @purity pure
 * @param code - trimmed, without comments
 */
function jsMethod(code: string): string | null {
  /** @purity pure */
  const afterPrefixes = walkWhile(0, code.length, (at) => {
    const w = wordAt(code, at);
    const after = skipBlanks(code, w.end);
    const isMethodName = !JS_METHOD_PREFIXES.has(w.word) || "(<".includes(code[after]) || code[after] === "?";
    return isMethodName ? at : after;
  });
  const i = code[afterPrefixes] === "*" ? skipBlanks(code, afterPrefixes + 1) : afterPrefixes;
  const hash = code[i] === "#" ? "#" : "";
  const name = nameAt(code, i + hash.length);
  if (!name || CONTROL_WORDS.has(name)) return null;
  let j = skipBlanks(code, i + hash.length + name.length);
  if (code[j] === "?") j = skipBlanks(code, j + 1);
  return code[j] === "(" || code[j] === "<" ? hash + name + "()" : null;
}

/** @purity pure */
function jsOutline(lines: string[]): { line: number; level: 1 | 2; label: string }[] {
  const out: { line: number; level: 1 | 2; label: string }[] = [];
  let inComment = false;
  let inClass = false;
  let bodyIndent = -1;
  /** @purity non-pure */
  lines.forEach((line, n) => {
    const startsInComment = inComment;
    const scan = scanCodeLine(line, inComment, "'\"`");
    inComment = scan.inComment;
    const code = scan.code;
    const indent = skipBlanks(code, 0);
    if (startsInComment || indent === code.length) return;
    if (indent === 0) {
      const decl = jsDeclaration(code);
      inClass = decl !== null && decl.isClass && !code.trimEnd().endsWith("}");
      bodyIndent = -1;
      if (decl) out.push({ line: n, level: 1, label: decl.label });
    } else if (inClass) {
      if (bodyIndent < 0) bodyIndent = indent;
      const label = indent === bodyIndent ? jsMethod(code.trim()) : null;
      if (label) out.push({ line: n, level: 2, label });
    }
  });
  return out;
}

// Section: JSON

/**
 * Summary: The function shall return the index of the quote that closes the string opening at i, or for an unclosed string the last index before its line break.
 * @purity pure
 */
function jsonStringEnd(text: string, i: number): number {
  const end = walkWhile(nextMarkIn(text, i + 1, JSON_STRING_MARKS), text.length, (at) => (text[at] === "\\" ? nextMarkIn(text, at + 2, JSON_STRING_MARKS) : at));
  return text[end] === '"' ? end : end - 1;
}

// Summary: The marks shall be the characters that end a line, can start a string or a comment, or structure a value.
const JSON_MARKS = marksOf("\"\n/{}[],");
const JSON_BLANKS = marksOf(" \t\r");
const JSON_STRING_MARKS = marksOf("\"\\\n");

/**
 * Summary: The function shall list the keys that start a line in an object at depth 1 or 2 (depth 1 = members of the root) and the array elements that start a line at those depths as "[i]", skipping comments (JSONC).
 * @purity pure
 */
function jsonOutline(text: string): { line: number; level: 1 | 2; label: string }[] {
  const out: { line: number; level: 1 | 2; label: string }[] = [];
  const stack: { isObject: boolean; index: number }[] = []; // Summary: The stack shall hold an item for each open bracket.
  let line = 0;
  let lineStart = true;
  /** @purity non-pure */
  walkWhile(endOfMarksIn(text, 0, JSON_BLANKS), text.length, (at) => {
    const c = text[at];
    if (c === "\n") {
      line++;
      lineStart = true;
      return endOfMarksIn(text, at + 1, JSON_BLANKS);
    }
    const atStart = lineStart;
    lineStart = false;
    const startsComment = c === "/" && (text[at + 1] === "/" || text[at + 1] === "*");
    if (startsComment) {
      const isLineComment = text[at + 1] === "/";
      const mark = isLineComment ? text.indexOf("\n", at) : text.indexOf("*/", at + 2);
      // Why: An open block comment at the very start is one being typed above the text, so it hides no key.
      if (mark < 0) return isLineComment || at > 0 ? at : at + 1;
      const end = isLineComment ? mark : mark + 2;
      line += countBefore(text.slice(at, end), "\n");
      return end;
    }
    const top = stack.at(-1);
    const listed = atStart && top !== undefined && stack.length <= 2;
    if (c === '"') {
      const end = jsonStringEnd(text, at);
      const isKey = listed && top.isObject && text[skipBlanks(text, end + 1)] === ":";
      if (isKey) {
        out.push({ line, level: stack.length as 1 | 2, label: text.slice(at + 1, end) });
      } else if (listed && !top.isObject) {
        out.push({ line, level: stack.length as 1 | 2, label: "[" + top.index + "]" });
      }
      return end + 1;
    }
    const isElement = listed && !top.isObject && c !== "]" && c !== ",";
    if (isElement) out.push({ line, level: stack.length as 1 | 2, label: "[" + top.index + "]" });
    if (c === "{" || c === "[") stack.push({ isObject: c === "{", index: 0 });
    else if (c === "}" || c === "]") stack.pop();
    else if (c === "," && top !== undefined) top.index++;
    return nextMarkIn(text, at + 1, JSON_MARKS);
  });
  return out;
}

// Section: YAML

const KEY_END_MARKS = marksOf(":#");

/**
 * Summary: The function shall return the key of a YAML mapping entry at pos (`key:` then a blank or the line's end; a quoted key too) with where its value starts, or null.
 * @purity pure
 */
function yamlKey(line: string, pos: number): { key: string; valueAt: number } | null {
  const c = line[pos];
  const isColon = (k: number) => line[k] === ":" && (k + 1 === line.length || line[k + 1] === " " || line[k + 1] === "\t");
  if (c === '"' || c === "'") {
    const end = quotedEnd(line, pos + 1, c, c === '"');
    const k = skipBlanks(line, end + 1);
    return end < line.length && isColon(k) ? { key: line.slice(pos + 1, end), valueAt: k + 1 } : null;
  }
  if (c === undefined || "[{|>!&*%@`#?,".includes(c)) return null;
  const isEnd = (index: number) => isColon(index) || (line[index] === "#" && line[index - 1] === " ");
  const end = walkWhile(nextMarkIn(line, pos, KEY_END_MARKS), line.length, (at) => (isEnd(at) ? at : nextMarkIn(line, at + 1, KEY_END_MARKS)));
  return line[end] === ":" ? { key: line.slice(pos, end).trimEnd(), valueAt: end + 1 } : null;
}

/**
 * Summary: The function shall list the keys with no indent (level 1) and the keys at the next indent under them (level 2), a list item "- key:" counting at its dash, and skipping comments, document markers, directives and block scalars (| >).
 * @purity pure
 */
function yamlOutline(lines: string[]): { line: number; level: 1 | 2; label: string }[] {
  const out: { line: number; level: 1 | 2; label: string }[] = [];
  let blockIndent = -1; // Summary: The variable shall hold the indent of the key whose block scalar is open, or -1 when none is.
  let hasLevel1 = false;
  let level2Indent = -1;
  /** @purity non-pure */
  lines.forEach((line, n) => {
    const indent = skipBlanks(line, 0);
    if (indent === line.length) return;
    if (blockIndent >= 0) {
      if (indent > blockIndent) return;
      blockIndent = -1;
    }
    const c = line[indent];
    const isMarkerOrDirective = indent === 0 && (line.startsWith("---") || line.startsWith("...") || c === "%");
    if (c === "#" || isMarkerOrDirective) return;
    let pos = indent;
    const isListItem = c === "-" && (line[pos + 1] === " " || line[pos + 1] === undefined);
    if (isListItem) pos = skipBlanks(line, pos + 1);
    const key = yamlKey(line, pos);
    if (!key) {
      if (indent === 0) hasLevel1 = false;
      return;
    }
    const value = line.slice(key.valueAt).trim();
    if (value[0] === "|" || value[0] === ">") blockIndent = indent;
    if (indent === 0) {
      hasLevel1 = true;
      level2Indent = -1;
      out.push({ line: n, level: 1, label: key.key });
    } else if (hasLevel1) {
      if (level2Indent < 0) level2Indent = indent;
      if (indent === level2Indent) out.push({ line: n, level: 2, label: key.key });
    }
  });
  return out;
}

// Section: C, C++, C#, Java, Go

/**
 * Summary: The function shall return how an import-like line counts: 1 (an import line), 0 (neutral) or -1 (not an import).
 * Why: Neutral lines do not break a run and are not counted: other preprocessor lines, C# directives such as #region / #if / #pragma, Java / Go "package" (not an import, NE-20) and a Go import block's parens.
 * @purity pure
 * @param code - trimmed, without comments
 */
function importWeight(code: string, language: string): number {
  if (language === "c" || language === "cpp") {
    if (code[0] === "#") return wordAt(code, 1).word === "include" ? 1 : 0;
    return language === "cpp" && nameAt(code, 0) === "import" ? 1 : -1;
  }
  let w = wordAt(code, 0);
  if (language === "csharp") {
    if (code[0] === "#") return 0;
    if (w.word === "global") w = wordAt(code, w.end);
    if (w.word !== "using") return -1;
    const next = skipBlanks(code, w.end);
    return code[next] === "(" || nameAt(code, next) === "var" ? -1 : 1;
  }
  if (w.word === "package") return 0;
  return w.word === "import" ? 1 : -1;
}

/** @purity pure */
function balancedEnd(s: string, i: number): number {
  const open = s[i];
  const close = open === "<" ? ">" : ")";
  let depth = 0;
  /** @purity non-pure */
  const end = firstIndexIn(i, s.length, (index) => {
    if (s[index] === open) depth++;
    return s[index] === close && --depth === 0;
  });
  return Math.min(end + 1, s.length);
}

/**
 * @purity pure
 * @param code - trimmed, without comments
 */
function typeDeclaration(code: string, language: string): string | null {
  const first = wordAt(code, 0);
  if (language === "go") {
    if (first.word !== "type") return null;
    const name = wordAt(code, first.end);
    const kind = wordAt(code, name.end).word;
    const isListedKind = kind === "struct" || kind === "interface";
    return name.word && isListedKind ? "type " + name.word : null;
  }
  const parameters = skipBlanks(code, first.end);
  const isTemplate = first.word === "template" && code[parameters] === "<";
  const w = wordPast(code, isTemplate ? balancedEnd(code, parameters) : 0, TYPE_MODIFIERS);
  if (!TYPE_WORDS.has(w.word)) return null;
  const kw = w.word;
  let name = wordAt(code, w.end);
  const hasSecondTypeWord = (kw === "enum" || kw === "record") && (name.word === "class" || name.word === "struct");
  if (hasSecondTypeWord) name = wordAt(code, name.end);
  if (!name.word) return null;
  const rest = code.slice(name.end).trim();
  const fits = rest === "" || "{:<(".includes(rest[0]) || ["extends", "implements", "where", "permits", "final"].includes(nameAt(rest, 0));
  return fits ? kw + " " + name.word : null;
}

/**
 * Summary: The function shall accept for Go func name( and func (r T) name(, and for the other languages words with a type (or a modifier) before name(, not a statement (control word first, an assignment, a call on an object).
 * @purity pure
 * @param code - trimmed, without comments
 */
function functionDeclaration(code: string, language: string): string | null {
  if (language === "go") {
    const w = wordAt(code, 0);
    if (w.word !== "func") return null;
    let at = skipBlanks(code, w.end);
    if (code[at] === "(") at = balancedEnd(code, at);
    const name = wordAt(code, at);
    const after = code[skipBlanks(code, name.end)];
    const hasParameters = after === "(" || after === "[";
    return name.word && hasParameters ? name.word + "()" : null;
  }
  const paren = code.indexOf("(");
  if (paren <= 0 || !isNameChar(code[0])) return null;
  let head = code.slice(0, paren).trimEnd();
  if (head.endsWith(">")) {
    let depth = 0;
    /** @purity non-pure */
    const start = lastIndexIn(0, head.length, (index) => {
      if (head[index] === ">") depth++;
      return head[index] === "<" && --depth === 0;
    });
    head = head.slice(0, Math.max(start, 0)).trimEnd();
  }
  const nameStart = startOfRun(head, head.length, isQualifiedNameChar);
  const name = head.slice(nameStart).replace(/^:+/, "");
  const before = head.slice(0, head.length - name.length).trim();
  const isStatement = CONTROL_WORDS.has(name) || CONTROL_WORDS.has(nameAt(code, 0));
  const isFunctionName = name !== "" && !name.split("::").join("").includes(":") && !isStatement;
  if (!isFunctionName) return null;
  if (before === "" && !name.includes("::")) return null;
  const isExpression = /[=;"'(){}+!|\/%^]/.test(before) || before.endsWith(".") || before.endsWith("->");
  if (isExpression) return null;
  return name + "()";
}

type OutlineEntry = { line: number; level: 1 | 2; label: string };

/** Summary: The type shall hold a run of import lines so far, with its first line (-1 for none), how many it imports, and whether it is inside a list of Go. */
type ImportRun = { firstLine: number; count: number; isInGoList: boolean };

const NO_IMPORTS: ImportRun = Object.freeze({ firstLine: -1, count: 0, isInGoList: false });

/**
 * Summary: The function shall return the run with the line in it, or null when the line is not of a run.
 * @purity pure
 * @param code - trimmed, without comments
 */
function withImportLine(run: ImportRun, code: string, line: number, isAtTop: boolean, language: string): ImportRun | null {
  if (run.isInGoList) return code === ")" ? { ...run, isInGoList: false } : { ...run, count: run.count + 1 };
  const weight = isAtTop ? importWeight(code, language) : -1;
  if (weight < 0) return null;
  if (weight === 0) return run;
  const isInGoList = language === "go" && wordAt(code, 0).word === "import" && code.endsWith("(");
  return { firstLine: run.firstLine < 0 ? line : run.firstLine, count: run.count + (isInGoList ? 0 : 1), isInGoList };
}

/**
 * Summary: The function shall return the one entry "import (N)" of a run, and none without a run.
 * @purity pure
 */
function importEntries({ firstLine, count }: ImportRun): OutlineEntry[] {
  return firstLine < 0 ? [] : [{ line: firstLine, level: 1, label: `import (${count})` }];
}

/**
 * Summary: The type shall hold the innermost open body with those around it, how many of them hide what is in them, and whether the next brace opens a type or a namespace.
 * Why: The bodies are linked and not listed, so that a line costs the same at any depth.
 */
type OpenBodies = { inner: { isContainer: boolean; outer: OpenBodies["inner"] } | null; hidden: number; isContainerDue: boolean };

const NO_BODIES: OpenBodies = Object.freeze({ inner: null, hidden: 0, isContainerDue: false });

/**
 * Summary: The function shall return the bodies that are open after a line.
 * @purity pure
 * @param code - trimmed, without comments
 * @param braces - the braces of the line in order
 * @param isContainer - the line declares a type or a namespace
 */
function bodiesAfter(before: OpenBodies, code: string, braces: string, isContainer: boolean): OpenBodies {
  const isAfterDeclaration = isContainer || before.isContainerDue;
  if (braces === "") return { ...before, isContainerDue: isAfterDeclaration && !code.endsWith(";") };
  let { inner, hidden, isContainerDue } = before;
  for (const [index, brace] of [...braces].entries()) {
    if (brace === "{") {
      const isDeclared = index === 0 && isAfterDeclaration;
      const isShown = isDeclared && hidden === 0;
      inner = { isContainer: isShown, outer: inner };
      hidden += isShown ? 0 : 1;
      isContainerDue = false;
    } else if (inner) {
      hidden -= inner.isContainer ? 0 : 1;
      inner = inner.outer;
    }
  }
  return { inner, hidden, isContainerDue };
}

/**
 * Summary: The function shall return the label of the type or the function that a line declares, or null, and whether the body that follows shows its content (a type, a namespace).
 * @purity pure
 * @param code - trimmed, without comments
 */
function declarationIn(code: string, language: string): { label: string | null; isContainer: boolean } {
  const type = typeDeclaration(code, language);
  const first = wordAt(code, 0);
  const isExportedNamespace = first.word === "export" && wordAt(code, first.end).word === "namespace";
  const isNamespace = first.word === "namespace" || code.startsWith('extern "C"') || isExportedNamespace;
  return { label: type ?? functionDeclaration(code, language), isContainer: type !== null || isNamespace };
}

/**
 * Summary: The function shall list runs of import lines as one entry "import (N)", type declarations, and function declarations outside function bodies (level 1).
 * Why: Braces are followed, because a body that is not a type's or a namespace's hides what is in it.
 * @purity pure
 */
function cFamilyOutline(lines: string[], language: string): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  const quotes = language === "go" ? "'\"`" : "'\"";
  let imports = NO_IMPORTS;
  let bodies = NO_BODIES;
  let inComment = false;
  for (const [n, line] of lines.entries()) {
    const scan = scanCodeLine(line, inComment, quotes);
    inComment = scan.inComment;
    const code = scan.code.trim();
    if (code === "") continue;
    const isAtTop = bodies.hidden === 0; // Why: A body that is not a type's or a namespace's hides what is in it.
    const run = withImportLine(imports, code, n, isAtTop, language);
    if (!run) entries.push(...importEntries(imports));
    imports = run ?? NO_IMPORTS;
    if (run) continue;
    const { label, isContainer } = isAtTop ? declarationIn(code, language) : { label: null, isContainer: false };
    if (label) entries.push({ line: n, level: 1, label });
    bodies = bodiesAfter(bodies, code, scan.braces, isContainer);
  }
  return [...entries, ...importEntries(imports)];
}

/**
 * Summary: The function shall return the outline entries of a code text in line order (0-based lines), [] for a language without an outline, and never throw.
 * @purity pure
 * @param text - LF text
 * @param language - hljs id
 */
export function buildCodeOutline(text: string, language: string): { line: number; level: 1 | 2; label: string }[] {
  try {
    if (language === "json") return jsonOutline(text);
    if (!hasCodeOutline(language)) return [];
    const lines = text.split("\n");
    if (language === "python") return pythonOutline(lines);
    if (language === "javascript" || language === "typescript") return jsOutline(lines);
    if (language === "yaml") return yamlOutline(lines);
    return cFamilyOutline(lines, language);
  } catch {
    return [];
  }
}
