import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { KATEX_OPTIONS, lazyMath } from "../js/lazyMath.ts";
import type { Token, Tokens, TokensList } from "marked";
import type { DocumentToken, DocumentTokens, LinkToken } from "../js/documentTokens.ts";

// Spec: 5.16.7, AT-DTK.
// Summary: The tests shall hold the token shapes of the inner layers (documentTokens.ts) against what the real marked gives, with the math tokenizer of main.ts.
// Why: The inner layers import no library, so a new version of marked that renames a field or a type would fail nowhere else but on the screen.

// Why: The type check fails here when marked's own types no longer fit the shapes.
const asRead = (tokens: TokensList): DocumentTokens => tokens;
const asLink = (token: Tokens.Link): LinkToken => token;

const marked = new Marked();
marked.use(lazyMath(markedKatex, KATEX_OPTIONS).extension);

const TEXT = `# Heading

A paragraph with **strong**, *em*, ~~del~~, \`code\`, [a link](https://example.com "title"), [a reference][ref], <https://example.com>, ![image](a.png), \\*escaped\\*, <b>tag</b> and $x^2$ math,
a second line and a break  
after it.

- item one
- item two
  - nested
- [ ] a task
- [x] a task that is done

> a quote

| a | b |
| --- | --- |
| **c** | d |

\`\`\`js
code
\`\`\`

<div>html</div>

---

$$
x
$$

[ref]: https://example.com/ref "reference"
`;

// Why: The inner layers name these types (MarkdownBlockModel, MarkdownTextOps, InlineRuns, spellWords), so a renamed one must fail here.
const BLOCK_TYPES = ["blockKatex", "blockquote", "code", "def", "heading", "hr", "html", "list", "list_item", "paragraph", "space", "table"];
const INLINE_TYPES = ["br", "checkbox", "codespan", "del", "em", "escape", "image", "inlineKatex", "link", "strong", "text"];
// Why: The inner layers read the text of these (InlineRuns, MarkdownTextOps, spellWords), so it must be there.
const TYPES_WITH_TEXT = new Set(["codespan", "escape", "link", "paragraph", "text"]);

/** Summary: The function shall return a token and all the tokens inside it, by the fields that the shapes name. */
function withInner(token: DocumentToken): DocumentToken[] {
  const cells = [...(token.header ?? []), ...(token.rows ?? []).flat()];
  const inner = [...(token.tokens ?? []), ...(token.items ?? []), ...cells.flatMap((cell) => cell.tokens)];
  return [token, ...inner.flatMap(withInner)];
}

/** Summary: The function shall return the fields of a token whose value is not of the shape. */
function misfits(token: DocumentToken): string[] {
  const isText = (value: unknown) => typeof value === "string";
  const isList = (value: unknown) => Array.isArray(value);
  const fits: [keyof DocumentToken, (value: unknown) => boolean][] = [
    ["type", isText],
    ["raw", isText],
    ["text", (value) => (value === undefined && !TYPES_WITH_TEXT.has(token.type)) || isText(value)],
    ["tokens", (value) => value === undefined || isList(value)],
    ["items", (value) => (token.type === "list" ? isList(value) : value === undefined)],
    ["header", (value) => (token.type === "table" ? isList(value) : token.type === "list_item" || value === undefined)],
    ["rows", (value) => (token.type === "table" ? isList(value) && (value as unknown[]).every(isList) : value === undefined)],
    ["href", (value) => (token.type === "link" ? isText(value) : value === undefined || isText(value))],
    ["title", (value) => value === undefined || value === null || isText(value)],
  ];
  return fits.filter(([field, isFit]) => !isFit(token[field])).map(([field]) => `${token.type}.${field}`);
}

describe("AT-DTK the token shapes of the inner layers and the real marked (5.16.7)", () => {
  const tokens = asRead(marked.lexer(TEXT));
  const all = tokens.flatMap(withInner);

  it("AT-DTK-01 should still give every type that the inner layers name", () => {
    const types = new Set(all.map((token) => token.type));
    expect([...BLOCK_TYPES, ...INLINE_TYPES].filter((type) => !types.has(type))).toEqual([]);
  });

  it("AT-DTK-02 should give every field the shape", () => {
    expect(all.flatMap(misfits)).toEqual([]);
  });

  it("AT-DTK-03 should join the raws of the blocks, and of the parts of a paragraph and a list, to their source", () => {
    const joined = (parts: DocumentToken[] | undefined) => (parts ?? []).map((part) => part.raw).join("");
    expect(joined(tokens)).toBe(TEXT);
    for (const token of all.filter(({ type }) => type === "paragraph")) expect(joined(token.tokens)).toBe(token.text);
    for (const token of all.filter(({ type }) => type === "list")) expect(joined(token.items)).toBe(token.raw);
  });

  it("AT-DTK-04 should give a link its target, title and text, and the definitions by label", () => {
    const links = all.filter(({ type }) => type === "link").map((token) => asLink(token as Tokens.Link));
    expect(links.map(({ href, title, text }) => [href, title ?? null, text])).toEqual([
      ["https://example.com", "title", "a link"],
      ["https://example.com/ref", "reference", "a reference"],
      ["https://example.com", null, "https://example.com"],
    ]);
    expect(links.every((link) => link.tokens.length > 0)).toBe(true);
    expect({ ...tokens.links }).toEqual({ ref: { href: "https://example.com/ref", title: "reference" } });
  });

  it("AT-DTK-05 should give the same shapes from the inline lexer and the walk of the renderer", () => {
    const inline: Token[] = new marked.Lexer(marked.defaults).inlineTokens("a **b** [c](d)");
    expect((inline as DocumentToken[]).flatMap(withInner).flatMap(misfits)).toEqual([]);
    const walked: DocumentToken[] = [];
    marked.walkTokens(marked.lexer(TEXT), (token) => void walked.push(token));
    expect(walked.flatMap(misfits)).toEqual([]);
    expect(walked.length).toBeGreaterThanOrEqual(all.length);
  });
});
