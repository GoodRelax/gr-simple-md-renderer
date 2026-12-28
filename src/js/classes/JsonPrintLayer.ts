// Spec: SC-44, INV-148, INV-85 (7), 5.31.
// Summary: The class shall make the paper copy from the current LF text during beforeprint.

import { CONFIG } from "../config.ts";
import { jsonHead, jsonTokenHtml, jsonTokens } from "../jsonTokens.ts";
import { escapeHtml } from "../textTransforms.ts";
import { occurrences } from "../ranges.ts";
import type { JsonState } from "../jsonTokens.ts";

/**
 * Spec: INV-148, INV-19.
 * Why: beforeprint cannot wait for a worker. Each line carries just the comment state of the line before.
 */
export default class JsonPrintLayer {
  /**
   * Spec: INV-148.
   * Summary: The method shall append a separate printable copy, leaving the screen's ranges and selection in place.
   * @purity non-pure
   */
  static append(root: HTMLElement, text: string): HTMLElement {
    const paper = document.createElement("pre");
    paper.className = "code-edit-json-paper";
    paper.setAttribute("aria-hidden", "true");
    let inside = false;
    let start = 0;
    /** Spec: INV-148. @purity non-pure */
    const appendLine = (end: number) => {
      const row = document.createElement("span");
      row.className = "code-edit-json-paper-line";
      inside = JsonPrintLayer._writeLine(row, text.slice(start, end), inside);
      paper.append(row);
      start = end + 1;
    };
    for (const end of occurrences(text, "\n")) appendLine(end);
    appendLine(text.length);
    root.append(paper);
    return paper;
  }

  /**
   * Spec: INV-148, INV-19.
   * Why: The input can be many MB on paper. A bounded string of escaped text avoids one large HTML string and one array of tokens for the entire file.
   * @purity non-pure
   */
  static _writeLine(row: HTMLElement, line: string, inside: boolean): boolean {
    const size = CONFIG.codeEdit.jsonPieceChars;
    let state: JsonState = jsonHead(inside);
    const html: string[] = [];
    let at = 0;
    const ends = line.matchAll(/[^\n]{1,512}/gu);
    for (const match of ends) {
      const end = match.index + match[0].length;
      const result = jsonTokens(line, at, end, state);
      for (const token of result.tokens) {
        if (at < token.start) html.push(escapeHtml(line.slice(at, token.start)));
        html.push(token.kind === "punctuation"
          ? escapeHtml(line.slice(token.start, token.end))
          : jsonTokenHtml(line, token));
        at = token.end;
      }
      if (at < end) html.push(escapeHtml(line.slice(at, end)));
      at = end;
      state = result.state;
      if (html.length > size) {
        row.insertAdjacentHTML("beforeend", html.join(""));
        html.length = 0;
      }
    }
    row.insertAdjacentHTML("beforeend", html.join("") + "\n");
    return state?.open === true;
  }
}
