// Spec: INV-52 (64), 11-k.
// Summary: The module shall detect a focus transfer while an inserted editor waits to open.

import type EventTurn from "./classes/EventTurn.ts";

/** Spec: INV-52 (64). @purity non-pure */
export function watchInsertedEditorFocus(turn: Pick<EventTurn, "entry">): AbortController {
  const focus = new AbortController();
  document.addEventListener("focusin", turn.entry(() => focus.abort()), { capture: true, signal: focus.signal });
  return focus;
}
