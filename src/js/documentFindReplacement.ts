import { pictureTailStart } from "./embeddedImages.ts";
import type { PictureRange } from "./embeddedImages.ts";
import type { MarkedEditor } from "./classes/MatchHighlight.ts";

export type FindDocuments = {
  getBody: () => string;
  pictureRanges?: () => readonly PictureRange[];
  getBodyRevision?: () => number;
  /** Spec: INV-80 (1). */
  readShownCode: () => string;
  replaceBody: (text: string, offset: number, newOffset?: number) => Promise<void>;
  /** Spec: INV-46 (20). */
  offsetsToHold: (offset: number) => number[];
  /** Spec: INV-132 (5). */
  drawDiagramsIn?: (element: Element) => Promise<boolean>;
};
export type FindCodeEditor = MarkedEditor & {
  text: () => string;
  setText: (text: string, selStart: number, selEnd: number) => void;
};

/**
 * Spec: INV-80 (4), INV-128 (4).
 * Why: A search can finish while the user is typing elsewhere, where moving the selection would change what the next key edits.
 * @purity semi-pure-mutable
 */
export function isTypingElsewhere(panel: HTMLElement): boolean {
  const active = document.activeElement;
  return active !== null && active.matches("input, textarea, [contenteditable]") && !panel.contains(active);
}

/** Spec: INV-151, 11-x. @purity non-pure */
export function replaceFindText(documents: FindDocuments, editor: FindCodeEditor | null, text: string, offset: number, newOffset?: number): Promise<void> {
  if (!editor) {
    const body = documents.getBody();
    const end = pictureTailStart(documents.pictureRanges?.() ?? [], body.length);
    return documents.replaceBody(text + body.slice(end), offset, newOffset);
  }
  const caret = newOffset ?? offset;
  editor.setText(text, caret, caret);
  return Promise.resolve();
}
