// Spec: INV-14 (6), INV-146.
// Summary: The module shall tell whether the focus and the key target allow the block deletion shortcut.

import type BlockEditController from "./classes/BlockEditController.ts";
import { isTypingTarget } from "./utils.ts";

type OpenEditors = Pick<BlockEditController, "isEditorElement" | "isCellElement">;

/** Spec: INV-146. @purity semi-pure-mutable */
function isOtherTextEntry(target: EventTarget | null, editors: OpenEditors): boolean {
  if (!(target instanceof Element) || !isTypingTarget(target, false)) return false;
  return !editors.isEditorElement(target) && !editors.isCellElement(target);
}

/** Spec: INV-14 (6), INV-146. @purity semi-pure-mutable */
export function isBlockDeleteFocusAllowed(e: KeyboardEvent, editors: OpenEditors): boolean {
  return !isOtherTextEntry(document.activeElement, editors) && !isOtherTextEntry(e.target, editors);
}
