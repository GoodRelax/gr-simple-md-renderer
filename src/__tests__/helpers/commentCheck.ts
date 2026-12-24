// Spec: 5.16.3, AT-CMT-01, AT-CMT-02, AT-CMT-03, AT-CMT-04, AT-CMT-05, AT-CMT-06, AT-CMT-07, AT-CMT-08, AT-CMT-10, AT-CMT-11, AT-CMT-12.
// Why: Other teams copy this core, so it imports nothing and takes an ESTree AST with acorn-style start and end offsets.

// Section: items and rule IDs

/** Spec: 5.16.3. */
export const COMMENT_ITEMS: { key: string; rule: string }[] = [
  { key: "kind", rule: "R3 Comments (Kinds)" },
  { key: "english", rule: "R3 Comments (Kinds)" },
  { key: "spec-id", rule: "R3 Comments (Spec)" },
  { key: "spec-text", rule: "R3 Comments (Spec)" },
  { key: "summary", rule: "R3 Comments (Summary)" },
  { key: "summary-form", rule: "R3 Comments (Summary)" },
  { key: "temporary", rule: "R3 Comments (Temporary)" },
  { key: "open-item", rule: "R3 Comments (Unimplemented and Provisional)" },
  { key: "closed-open-item", rule: "R3 Comments (Unimplemented and Provisional)" },
  { key: "purity", rule: "R7 `@purity` Tag" },
];

// Why: The upstream kinds end with a colon; the JSDoc tags are the GRSMD kinds of the 5.2 reading.
const WORD_KIND = /^(Why|Spec|Summary|Temporary|Unimplemented|Provisional|Section|Consistency):(?=\s|$)/;
const JSDOC_KINDS = ["purity", "param", "returns", "throws", "type", "property", "typedef", "template"];
const TAG_KIND = new RegExp(`^@(${JSDOC_KINDS.join("|")})(?![\\w-])`);
const INLINE_TAG = new RegExp(`\\s(?=@(?:${JSDOC_KINDS.join("|")})(?![\\w-]))`);

// Why: A tool reads these comments as settings, so the 5.2 reading puts them outside the kind rule; a diff that uses a new directive adds it here.
const TOOL_DIRECTIVES = [/^@vitest-environment(?![\w-])/];

// Why: The 5.2 reading of R3 Comments (Spec) names these prefixes; other hyphenated words such as UTF-8 are no spec IDs.
const ID_TOKEN = /\b(?:INV|CON|SC|FS|OS|AT|PRT)(?:-[A-Za-z0-9]+)+(?![\w-])/g;
const SECTION_TOKEN = /(?<![\w.-])(?:\d+(?:\.\d+)+|\d+-[a-z])(?![\w-])/g;
// Why: A clause mark names a part of the cited item, such as (2), (a), (iii), (b-1) or (step 6), and (1)-(5) is a range of them.
const CLAUSE_MARK = /-?\((?:\d{1,2}|[a-z]{1,3}|[a-z]-\d{1,2}|step \d{1,2})\)/g;
const SECTION_LINE = /^(?:#{1,6}\s+|\*\*)(\d+(?:\.\d+)*|\d+-[a-z])(?![\w.-])/;
const AT_FAMILY_ROW = /^\|\s*(AT-[A-Z0-9-]+?)\s*\|/;
const AT_ID = /^(AT(?:-[A-Z][A-Z0-9]*)+)-\d+[a-z]?$/;

// Why: The 5.2 reading of R3 Comments (Unimplemented and Provisional) numbers the open items OPI-1, OPI-2 and so on.
const OPEN_ITEM_TOKEN = /(?<![\w-])OPI-\d+(?![\w-])/g;
const OPEN_ITEM_KINDS = new Set(["Unimplemented", "Provisional"]);
// Why: The upstream template names the first two columns of the open item list; the files stay ASCII, so the Japanese column name is escaped.
const OPEN_ITEM_HEADER = /^\|\s*(?:\*\*)?ID(?:\*\*)?\s*\|\s*(?:\*\*)?(?:\u6c7a\u307e\u3063\u3066\u3044\u306a\u3044\u3053\u3068|Undecided point)(?:\*\*)?\s*\|/;
const OPEN_ITEM_ROW = /^\|\s*(?:\*\*)?(OPI-\d+)(?:\*\*)?\s*\|/;
// Why: The comment signs are /*, *, <!--, #, <# and //, and a mark may stand behind code; a "*" opens a comment line only at the start of a line, and a "#" only at the start or after a space.
const OPEN_ITEM_COMMENT = /(?:^\s*\*|(?<!\S)#|\/\*+|<!--|<#|\/\/)\s*(?:Unimplemented|Provisional):\s*(.*?)\s*(?=\*\/|-->|#>|$)/g;
// Why: A provisional sentence of a spec ends with this mark (upstream standard, appendix A.3); the Japanese form is escaped.
const OPEN_ITEM_SENTENCE_MARK = /[\uff08(](?:\u4eee|provisional)[:\uff1a]\s*([^\uff09)]*)[\uff09)]/g;
// Why: A revision history line of a spec records the marks of its day, which may be closed since; the escapes are the Japanese word for "revision".
const HISTORY_LINE = /^\*\*\u6539\u8a02:\*\*/;
const FENCE_LINE = /^\s*(?:`{3,}|~{3,})/;

// Section: comment text

/**
 * Summary: The function shall return the trimmed, non-empty body lines of one comment without its markers.
 * @param text - the comment source: one block comment, or "//" lines joined by "\n"
 */
export function commentLines(text: string): string[] {
  if (text.startsWith("/*")) {
    const body = text.replace(/^\/\*(?:\*(?!\/))?/, "").replace(/\*\/$/, "");
    return body
      .split("\n")
      .map((line) => line.trim().replace(/^\*(?!\/)\s?/, "").trim())
      .filter(Boolean);
  }
  return text
    .split("\n")
    .map((line) => line.trim().replace(/^\/\/+/, "").trim())
    .filter(Boolean);
}

/** @returns the kind that starts the piece */
function kindOf(piece: string): string | null {
  const word = WORD_KIND.exec(piece);
  if (word) return word[1];
  const tag = TAG_KIND.exec(piece);
  return tag ? `@${tag[1]}` : null;
}

/** Spec: 5.16.3. */
export function segmentsOf(lines: string[]): { lead: string; segments: { kind: string; text: string }[] } {
  let lead = "";
  const segments = [];
  for (const line of lines) {
    for (const piece of line.split(INLINE_TAG)) {
      const kind = kindOf(piece);
      if (kind) {
        segments.push({ kind, text: piece.slice(kind.length + (kind.startsWith("@") ? 0 : 1)).trim() });
      } else if (segments.length > 0) {
        const last = segments[segments.length - 1];
        last.text = `${last.text} ${piece}`.trim();
      } else {
        lead = `${lead} ${piece}`.trim();
      }
    }
  }
  return { lead, segments };
}

/** Summary: The function shall return the sentences of a text, with each code span and quoted text made "x". */
function sentencesOf(text: string): string[] {
  const plain = text
    .replace(/`[^`]*`/g, "x")
    .replace(/"[^"\n]*"/g, "x")
    .replace(/\b(?:e\.g|i\.e|etc|vs|cf)\./gi, "x");
  return plain.split(/[.!?]+(?=\s|$)/).map((part) => part.trim()).filter((part) => /[A-Za-z0-9]/.test(part));
}

/** Spec: 5.16.3. */
export function countSentences(text: string): number {
  return sentencesOf(text).length;
}

/**
 * Spec: 5.16.3.
 * Summary: The function shall return the sentences of a Summary that are not in an EARS form, which has a subject, exactly one "shall" and a verb after it, and "then" after an "If" at the start.
 */
function nonEarsSentences(text: string): string[] {
  return sentencesOf(text).filter((sentence) => {
    const halves = sentence.split(/\bshall\b/);
    if (halves.length !== 2 || !/[\w)\]}]/.test(halves[0]) || !/^\s+(?:not\s+)?(?:only\s+|never\s+)?[a-z]/.test(halves[1])) return true;
    return /^If\b/.test(sentence) && !/\bthen\b/.test(halves[0]);
  });
}

/**
 * Spec: 5.16.3.
 * Summary: The function shall return what a Spec segment holds besides spec IDs, section numbers, their clause marks and the words that join them.
 */
function textBesideIds(text: string): string {
  return text.replace(ID_TOKEN, " ").replace(SECTION_TOKEN, " ").replace(CLAUSE_MARK, " ").replace(/\b(?:and|to)\b/g, " ").replace(/[\s,.;]+/g, " ").trim();
}

// Section: spec IDs

/**
 * Summary: The function shall collect the spec IDs, the section numbers, the AT families, the open item IDs of the open item lists outside code fences and every open item ID that the spec texts mention.
 * @param texts - the three spec files
 */
export function collectSpecIds(
  texts: string[],
): { ids: Set<string>; sections: Set<string>; atFamilies: Set<string>; openItems: Set<string>; openItemMentions: Set<string> } {
  const known = {
    ids: new Set<string>(),
    sections: new Set<string>(),
    atFamilies: new Set<string>(),
    openItems: new Set<string>(),
    openItemMentions: new Set<string>(),
  };
  for (const text of texts) {
    for (const match of text.matchAll(ID_TOKEN)) known.ids.add(match[0]);
    for (const match of text.matchAll(OPEN_ITEM_TOKEN)) known.openItemMentions.add(match[0]);
    let inOpenItemList = false;
    let inFence = false;
    for (const line of text.split("\n")) {
      if (FENCE_LINE.test(line)) inFence = !inFence;
      const section = SECTION_LINE.exec(line);
      if (section) known.sections.add(section[1]);
      const family = AT_FAMILY_ROW.exec(line);
      if (family) known.atFamilies.add(family[1]);
      if (!inFence && OPEN_ITEM_HEADER.test(line)) inOpenItemList = true;
      else if (!line.trimStart().startsWith("|")) inOpenItemList = false;
      const row = inOpenItemList && !inFence ? OPEN_ITEM_ROW.exec(line) : null;
      if (row) known.openItems.add(row[1]);
    }
  }
  return known;
}

/** Summary: The function shall return the spec IDs and section numbers that a Spec segment cites outside code spans. */
export function citedIds(text: string): string[] {
  const plain = text.replace(/`[^`]*`/g, " ");
  return [...plain.matchAll(ID_TOKEN), ...plain.matchAll(SECTION_TOKEN)].map((match) => match[0]);
}

/** Spec: 5.16.3. */
export function specIdExists(id: string, known: { ids: Set<string>; sections: Set<string>; atFamilies: Set<string> }): boolean {
  if (known.ids.has(id) || known.sections.has(id)) return true;
  const at = AT_ID.exec(id);
  return at !== null && known.atFamilies.has(at[1]);
}

/**
 * Summary: The function shall return the violations of one Unimplemented or Provisional segment: exactly one open item ID, no other words, and the ID in the open item list.
 * @param text - the segment text after the kind
 * @param known - from collectSpecIds
 */
export function judgeOpenItemMark(
  text: string,
  known: { openItems?: Set<string>; openItemMentions?: Set<string> },
): { item: string; reason: string }[] {
  const ids = [...text.matchAll(OPEN_ITEM_TOKEN)].map((match) => match[0]);
  if (ids.length !== 1) return [{ item: "open-item", reason: `holds ${ids.length} open item IDs` }];
  if (!/^OPI-\d+\.?$/.test(text.trim())) return [{ item: "open-item", reason: `holds more than the ID and a final period: "${text.slice(0, 40)}"` }];
  const [id] = ids;
  if (known.openItems?.has(id)) return [];
  if (known.openItemMentions?.has(id)) return [{ item: "closed-open-item", reason: `${id} is gone from the open item list` }];
  return [{ item: "open-item", reason: `${id} is not in the open item list` }];
}

/**
 * Summary: The function shall return the marks of the open items in a text, each with its line and the text after the kind: a comment that starts with Unimplemented or Provisional, alone or behind code, and the mark at the end of a provisional sentence.
 * Why: Outside JavaScript (CSS, HTML, Markdown, PowerShell, Gherkin) only the marks are judged, whatever the comment sign is.
 * Why: In Markdown a mark in a code span is a quotation of the form, and a history line is a record.
 */
export function openItemMarksIn(source: string, { isMarkdown = false }: { isMarkdown?: boolean } = {}): { line: number; text: string }[] {
  return source.split("\n").flatMap((line, i) => {
    if (isMarkdown && HISTORY_LINE.test(line)) return [];
    const read = isMarkdown ? line.replace(/`[^`]*`/g, "``") : line;
    return [OPEN_ITEM_COMMENT, OPEN_ITEM_SENTENCE_MARK].flatMap((form) => [...read.matchAll(form)].map((mark) => ({ line: i + 1, text: mark[1].trim() })));
  });
}

/** Summary: The function shall return the src/ files that each row of the open item lists names, by the ID of the row. */
export function filesOfOpenItems(texts: string[]): { id: string; file: string }[] {
  return texts.flatMap((text) => text.split("\n")).flatMap((line) => {
    const row = OPEN_ITEM_ROW.exec(line);
    return row ? [...line.matchAll(/`(src\/[\w./-]+)`/g)].map((match) => ({ id: row[1], file: match[1] })) : [];
  });
}

// Section: judging one comment

/**
 * Summary: The function shall return one violation per failed item (kind, english, spec-id, spec-text, summary, summary-form, temporary, open-item, closed-open-item) of one comment.
 * @param text - the comment source
 * @param known - from collectSpecIds
 */
export function judgeComment(text: string, known: ReturnType<typeof collectSpecIds>): { item: string; reason: string }[] {
  const all = commentLines(text);
  const lines = all.length > 0 && TOOL_DIRECTIVES.some((directive) => directive.test(all[0])) ? all.slice(1) : all;
  if (lines.length === 0) return [];
  const out = [];
  const { lead, segments } = segmentsOf(lines);
  if (lead !== "") out.push({ item: "kind", reason: `starts without a kind: "${lead.slice(0, 40)}"` });
  if (/[^\x00-\x7f]/.test(lines.join("\n"))) out.push({ item: "english", reason: "holds a character outside ASCII" });
  const specs = segments.filter((segment) => segment.kind === "Spec");
  const missing = specs.flatMap((segment) => citedIds(segment.text).filter((id) => !specIdExists(id, known)));
  if (specs.some((segment) => citedIds(segment.text).length === 0)) out.push({ item: "spec-id", reason: "Spec cites no ID" });
  else if (missing.length > 0) out.push({ item: "spec-id", reason: `unknown ID: ${missing.join(", ")}` });
  const beside = specs.map((segment) => textBesideIds(segment.text)).find((rest) => rest !== "");
  const inside = segments.find((segment) => segment.kind !== "Spec" && /\bSpec:\s/.test(sentencesOf(segment.text).join(". ")));
  if (beside !== undefined) out.push({ item: "spec-text", reason: `Spec holds more than IDs: "${beside.slice(0, 40)}"` });
  else if (inside) out.push({ item: "spec-text", reason: `Spec: inside a ${inside.kind}` });
  const hasTemporary = segments.some((segment) => segment.kind === "Temporary");
  for (const segment of segments.filter((s) => s.kind === "Summary")) {
    const sentences = countSentences(segment.text);
    if (sentences > 3) out.push({ item: "summary", reason: `Summary has ${sentences} sentences` });
    else if (sentences >= 2 && !hasTemporary) out.push({ item: "summary", reason: `Summary has ${sentences} sentences and no Temporary` });
  }
  const wrongForm = segments.filter((s) => s.kind === "Summary").flatMap((segment) => nonEarsSentences(segment.text));
  if (wrongForm.length > 0) out.push({ item: "summary-form", reason: `Summary is not in an EARS form: "${wrongForm[0].slice(0, 40)}"` });
  if (segments.some((segment) => segment.kind === "Temporary" && !/\bUntil:\s*\S/.test(segment.text))) {
    out.push({ item: "temporary", reason: "Temporary has no Until:" });
  }
  for (const segment of segments.filter((s) => OPEN_ITEM_KINDS.has(s.kind))) out.push(...judgeOpenItemMark(segment.text, known));
  return dedupeByItem(out);
}

/** Summary: The function shall keep the first violation of each item, so one comment counts at most once per item. */
function dedupeByItem(violations: { item: string; reason: string }[]): { item: string; reason: string }[] {
  const seen = new Set();
  return violations.filter((v) => !seen.has(v.item) && seen.add(v.item));
}

// Section: extracting comments

/** Summary: The type shall be a node of the ESTree AST, with the fields that this core reads. */
type TreeNode = { type?: string; start: number; end: number; value?: unknown; regex?: unknown };

/** Summary: The function shall return the [start, end) ranges of the string literals, regex literals and template texts of an ESTree AST. */
export function literalRanges(ast: TreeNode): [number, number][] {
  const ranges: [number, number][] = [];
  const visit = (node: TreeNode | null) => {
    if (!node || typeof node.type !== "string") return;
    if ((node.type === "Literal" && (typeof node.value === "string" || node.regex)) || node.type === "TemplateElement") {
      ranges.push([node.start, node.end]);
    }
    for (const key of Object.keys(node)) {
      const value = (node as Record<string, unknown>)[key];
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") visit(value as TreeNode);
    }
  };
  visit(ast);
  return ranges;
}

/** Summary: The function shall blank every character inside the ranges except newlines, so offsets and line numbers stay true. */
export function maskRanges(src: string, ranges: [number, number][]): string {
  const chars = src.split("");
  for (const [start, end] of ranges) {
    for (let i = start; i < end; i++) if (chars[i] !== "\n") chars[i] = " ";
  }
  return chars.join("");
}

/**
 * Spec: 5.16.3.
 * @param masked - the source after maskRanges
 * @returns each comment with the line it starts on
 */
export function extractComments(masked: string): { line: number; text: string }[] {
  const raw = [];
  let line = 1;
  let lineStart = 0;
  const hashbangEnd = masked.startsWith("#!") ? masked.indexOf("\n") : 0;
  for (let i = hashbangEnd < 0 ? masked.length : hashbangEnd; i < masked.length; i++) {
    const c = masked[i];
    if (c === "\n") {
      line++;
      lineStart = i + 1;
    } else if (c === "/" && masked[i + 1] === "/") {
      const end = masked.indexOf("\n", i);
      const stop = end < 0 ? masked.length : end;
      raw.push({ line, text: masked.slice(i, stop).trimEnd(), ownLine: masked.slice(lineStart, i).trim() === "" });
      i = stop - 1;
    } else if (c === "/" && masked[i + 1] === "*") {
      const end = masked.indexOf("*/", i + 2);
      const stop = end < 0 ? masked.length : end + 2;
      const text = masked.slice(i, stop);
      raw.push({ line, text, block: true });
      for (const ch of text) if (ch === "\n") line++;
      if (text.includes("\n")) lineStart = i + text.lastIndexOf("\n") + 1;
      i = stop - 1;
    }
  }
  return groupLineComments(raw);
}

/** Spec: 5.16.3. */
function groupLineComments(
  raw: { line: number; text: string; ownLine?: boolean; block?: boolean }[],
): { line: number; text: string }[] {
  const out = [];
  let run: { line: number; text: string; lastLine: number; ownLine?: boolean } | null = null;
  for (const c of raw) {
    if (run && !c.block && c.ownLine && run.ownLine && c.line === run.lastLine + 1) {
      run.text += `\n${c.text}`;
      run.lastLine = c.line;
      continue;
    }
    if (run) out.push({ line: run.line, text: run.text });
    run = c.block ? null : { line: c.line, text: c.text, lastLine: c.line, ownLine: c.ownLine };
    if (c.block) out.push({ line: c.line, text: c.text });
  }
  if (run) out.push({ line: run.line, text: run.text });
  return out;
}

// Section: ratchet

/**
 * Spec: 5.16.3, 5.16.4.
 * @returns the count of each item per file
 */
export function countByFile(violations: { file: string; item: string }[]): Record<string, Record<string, number>> {
  const counts: Record<string, Record<string, number>> = {};
  for (const { file, item } of violations) {
    counts[file] ??= {};
    counts[file][item] = (counts[file][item] ?? 0) + 1;
  }
  return counts;
}

/** Spec: 5.16.3, 5.16.4. */
export function ratchetRises(
  baseline: Record<string, Record<string, number>>,
  current: Record<string, Record<string, number>>,
): { file: string; item: string; base: number; now: number }[] {
  const rises = [];
  for (const [file, items] of Object.entries(current)) {
    for (const [item, now] of Object.entries(items)) {
      const base = baseline[file]?.[item] ?? 0;
      if (now > base) rises.push({ file, item, base, now });
    }
  }
  return rises;
}

/** Spec: 5.16.3, 5.16.4. */
export function ratchetFalls(
  baseline: Record<string, Record<string, number>>,
  current: Record<string, Record<string, number>>,
): { file: string; item: string; base: number; now: number }[] {
  const falls = [];
  for (const [file, items] of Object.entries(baseline)) {
    for (const [item, base] of Object.entries(items)) {
      const now = current[file]?.[item] ?? 0;
      if (now < base) falls.push({ file, item, base, now });
    }
  }
  return falls;
}

/** Spec: 5.16.3, 5.16.4. */
export function lowerBaseline(
  baseline: Record<string, Record<string, number>>,
  current: Record<string, Record<string, number>>,
): Record<string, Record<string, number>> {
  const next: Record<string, Record<string, number>> = {};
  for (const file of Object.keys(current).sort()) {
    for (const item of Object.keys(current[file]).sort()) {
      const kept = Math.min(current[file][item], baseline[file]?.[item] ?? 0);
      if (kept > 0) (next[file] ??= {})[item] = kept;
    }
  }
  return next;
}

/**
 * Spec: 5.16.3, 5.16.4.
 * @param mode - the value of the variable envName: "update", "create" or none
 * @param baseline - null when the JSON is missing
 * @param envName - the environment variable that the error messages name
 */
export function planBaseline(
  mode: string | undefined,
  baseline: Record<string, Record<string, number>> | null,
  current: Record<string, Record<string, number>>,
  envName = "GRSMD_COMMENT_BASELINE",
): { write: Record<string, Record<string, number>> | null; error: string | null } {
  if (mode === "update") {
    return baseline === null ? { write: null, error: `update needs the baseline JSON; create it with ${envName}=create` } : { write: lowerBaseline(baseline, current), error: null };
  }
  if (mode === "create") {
    return baseline === null ? { write: lowerBaseline(current, current), error: null } : { write: null, error: `create refuses to replace the baseline JSON; lower it with ${envName}=update` };
  }
  return { write: null, error: mode ? `${envName} takes update or create, not "${mode}"` : null };
}
