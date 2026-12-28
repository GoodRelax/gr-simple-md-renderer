// Spec: INV-148, INV-19.
// Summary: The module shall fill and patch the DOM of a JSON color layer row.

import { jsonHead, jsonHtml } from "./jsonTokens.ts";
import { CHUNK_CLASS, TOKENS_ATTRIBUTE, lineTokens, tokensJson } from "./longLineTokens.ts";
import { indexRange } from "./ranges.ts";
import type { CodeEditorHost } from "./codeEditPorts.ts";
import type { JsonPieces } from "./jsonTokens.ts";
import type LongLineSyntaxColors from "./classes/LongLineSyntaxColors.ts";

type RowContent = {
  draft: string | HTMLElement | null;
  pieces: JsonPieces | null;
  first: number;
  end: number;
  inside: boolean;
};

type RowColors = {
  host: CodeEditorHost;
  colors: LongLineSyntaxColors | null;
};

/**
 * Spec: INV-148, INV-19.
 * Summary: The function shall append one colored piece of a long JSON row.
 * @purity non-pure
 */
function appendJsonPiece(el: HTMLElement, line: string, pieces: JsonPieces, index: number, colors: LongLineSyntaxColors | null) {
  const start = pieces.cuts[index];
  const end = pieces.cuts[index + 1];
  const html = jsonHtml(line, start, end, pieces.states[index]);
  const span = document.createElement("span");
  if (colors) {
    span.className = CHUNK_CLASS;
    span.setAttribute(TOKENS_ATTRIBUTE, tokensJson(lineTokens(html).tokens));
    span.textContent = line.slice(start, end);
  } else span.innerHTML = html;
  el.append(span);
}

/**
 * Spec: INV-148, INV-19.
 * Summary: The function shall fill a row with its draft or the requested colored text.
 * @purity non-pure
 */
export function fillJsonRow(el: HTMLElement, value: string, { draft, pieces, first, end, inside }: RowContent, { host, colors }: RowColors) {
  if (draft !== null) {
    el.innerHTML = typeof draft === "string" ? draft : draft.innerHTML;
  } else if (pieces) {
    for (const index of indexRange(first, end)) appendJsonPiece(el, value, pieces, index, colors);
  } else {
    const html = inside ? jsonHtml(value, 0, value.length, jsonHead(true)) : host.highlight(value, "json") ?? jsonHtml(value);
    el.innerHTML = colors ? colors.makeLayerLine(html) : html;
  }
}

/**
 * Spec: INV-148.
 * Summary: The function shall apply a text change to a row in place and update its color ranges.
 * @purity non-pure
 */
export function patchJsonRow(el: HTMLElement, offset: number, change: { removed: string; inserted: string }, colors: LongLineSyntaxColors | null): boolean {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let at = 0;
  const removedEnd = offset + change.removed.length;
  let inserted = false;
  let next = walker.nextNode() as Text | null;
  while (next) {
    const node = next;
    // Why: Updating the colors can split this node at inserted line feeds.
    next = walker.nextNode() as Text | null;
    const length = node.data.length;
    if (at + length < offset) {
      at += length;
      continue;
    }
    const local = Math.max(0, offset - at);
    const remove = Math.min(removedEnd - at, length) - local;
    const add = inserted ? "" : change.inserted;
    node.data = node.data.slice(0, local) + add + node.data.slice(local + remove);
    colors?.noteEdit(node, local, remove, add.length);
    inserted = true;
    if (removedEnd <= at + length) return true;
    at += length;
  }
  if (!inserted && offset === 0) el.textContent = change.inserted;
  return change.removed.length === 0;
}
