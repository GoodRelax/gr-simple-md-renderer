import MarkdownTable from "./MarkdownTable.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import { gapText } from "../textTransforms.ts";
import type { DocumentToken } from "../documentTokens.ts";
import type { Lexer } from "./MarkdownTextOps.ts";

/** Summary: The type shall hold the lexers that a text is tidied with: blocks only, blocks and inline tokens, and the walk over them. */
type TidyLexers = { lexBlocks: Lexer; lexFull: Lexer; walkTokens: (tokens: DocumentToken[], fn: (token: DocumentToken) => void) => void };

/** Summary: The type shall hold what a block was when its editor opened; null stands for a new block (an empty document, a gap). */
export type OpenedBlockFacts = {
  readonly documentId: number | null;
  readonly blockId: number | null;
  readonly blockType: string | null;
  readonly original: string;
  readonly gap: { readonly afterBlockId: number | null } | null;
};

/**
 * Spec: INV-31, INV-49, INV-61, INV-71 (6), INV-73.
 * Summary: The class shall hold what a block was when it opened for editing, and answer which text a typed one is committed as.
 * Why: One is made at each opening and never changes, so two of them are the same edit only when they are the same object.
 */
export default class OpenedBlock {
  declare readonly documentId: number | null;
  declare readonly blockId: number | null;
  declare readonly blockType: string | null;
  declare readonly original: string;
  declare readonly gap: { readonly afterBlockId: number | null } | null;

  /** @purity pure */
  constructor({ documentId, blockId, blockType, original, gap }: OpenedBlockFacts) {
    this.documentId = documentId;
    this.blockId = blockId;
    this.blockType = blockType;
    this.original = original;
    this.gap = gap;
  }

  // Section: pure

  /**
   * Spec: INV-21.
   * @purity pure
   */
  isChangedBy(typed: string): boolean {
    return typed !== this.original;
  }

  /**
   * Spec: INV-31, INV-49, INV-61, INV-71 (6), INV-73 (5).
   * Summary: The method shall return the text that a typed one is committed as, or null when the commit changes nothing: a table is aligned, and in a paragraph, list or quote, or in a new block, line ends of spaces that make no line break go.
   * @purity pure
   */
  textToCommit(typed: string, lexers: TidyLexers): string | null {
    const raw = this.gap ? gapText(typed).text : typed;
    if (!this.isChangedBy(raw)) return null;
    const text = this._tidied(raw, lexers);
    const isNothingNew = text === this.original || (this.blockId === null && text.trim() === "");
    return isNothingNew ? null : text;
  }

  /**
   * Spec: INV-52, INV-73.
   * Summary: The method shall return the text and the caret that an insert is planned on.
   * Why: A gap editor commits its text without the leading blank lines, so the plan starts from that text.
   * @purity pure
   */
  textForInsertPlan({ text, selEnd }: { text: string; selEnd: number }): { text: string; selEnd: number } {
    if (!this.gap) return { text, selEnd };
    const kept = gapText(text);
    return { text: kept.text, selEnd: Math.min(Math.max(selEnd - kept.lead, 0), kept.text.length) };
  }

  /** @purity pure */
  commitPlace(start: number): number | { offset: number } | { afterBlockId: null } {
    return this.gap ? { offset: start } : this.blockId ?? { afterBlockId: null };
  }

  /** @purity pure */
  _tidied(text: string, { lexBlocks, lexFull, walkTokens }: TidyLexers): string {
    if (this.blockType === "table") return MarkdownTable.formatTablesIn(text, lexBlocks);
    if (!MarkdownTextOps.canHoldHardBreaks(this.blockType)) return text;
    return MarkdownTextOps.stripMeaninglessHardBreaks(text, lexFull, walkTokens, lexBlocks);
  }
}
