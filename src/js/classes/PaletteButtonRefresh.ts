import { nextFrame } from "../utils.ts";
import type EditPalette from "./EditPalette.ts";
import type { PaletteButtonStates } from "./EditPalette.ts";
import type EventTurn from "./EventTurn.ts";

/** Summary: The type shall hold what UIController hands to the refresh of the buttons; createStates works out the states of now. */
type RefreshParts = {
  turn: EventTurn;
  palette: Pick<EditPalette, "setButtonStates" | "followButtonStates">;
  createStates: () => PaletteButtonStates;
};

/**
 * Spec: INV-51, 5.15.5, 3.3.
 * Summary: The class shall make the palette's buttons follow the document once, at the end of an operation or in the next frame.
 */
export default class PaletteButtonRefresh {
  declare _parts: RefreshParts;
  declare _asked: "always" | "whenShown" | null;
  declare _isFrameAsked: boolean;

  /** @purity non-pure */
  constructor(parts: RefreshParts) {
    this._parts = parts;
    this._asked = null; // Summary: The field shall hold whether the button states are to show at the end of this operation, always or only in a palette that is shown, or null.
    this._isFrameAsked = false; // Summary: The field shall be true while a frame is asked for (INV-51).
  }

  // Section: non-pure

  /**
   * Spec: 5.15.5, INV-51.
   * Summary: Bold / Italic shall follow the editor's selection, once per frame.
   * Why: The listener uses capture, so it also sees the event when it is fired at the textarea.
   * @purity non-pure
   */
  listen() {
    /** @purity non-pure */
    document.addEventListener("selectionchange", this._parts.turn.entry(() => this.askNextFrame()), true);
  }

  /**
   * Spec: 5.15.5, 3.3.
   * Summary: The method shall ask for the button states, which show once at the end of the operation.
   * @purity non-pure
   */
  ask() {
    this._asked = "always";
  }

  /**
   * Spec: INV-51.
   * Summary: The method shall ask for the button states in the next frame; a hidden palette takes them when it shows.
   * Why: Several selection changes in one frame need only one update, and in the frame the states show at the end of its turn, after the unsaved mark as always.
   * @purity non-pure
   */
  askNextFrame() {
    if (this._isFrameAsked) return;
    this._isFrameAsked = true;
    /** @purity non-pure */
    nextFrame(this._parts.turn.entry(() => {
      this._isFrameAsked = false;
      this._asked ??= "whenShown";
    }));
  }

  /**
   * Spec: 3.3, 5.15.5, 11-f.
   * Summary: The method shall forget what was asked for the end of the operation, and return what shows it, or null when nothing was asked.
   * Why: Its caller, the end listener of the queue, shows the unsaved mark in between (UnsavedMark.showAsked).
   * @purity non-pure
   */
  takeAsked(): (() => void) | null {
    const asked = this._asked;
    this._asked = null;
    if (asked === null) return null;
    const { palette, createStates } = this._parts;
    return asked === "always" ? () => palette.setButtonStates(createStates()) : () => palette.followButtonStates(createStates);
  }
}
