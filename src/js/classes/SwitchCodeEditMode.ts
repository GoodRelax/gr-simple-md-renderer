import { attemptEach, throwFirst } from "../attemptEach.ts";
import { codeEditModeStateMachine, EDITING, VIEWING } from "../codeEditTransitions.ts";
import { runEditStep } from "../editSteps.ts";
import { selectCell } from "../stateTable.ts";
import EventDispatcher from "./EventDispatcher.ts";
import type EditCodeText from "./EditCodeText.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type ShowCodeText from "./ShowCodeText.ts";
import type { CodeEditModePort } from "../codeEditPorts.ts";
import type { CodeEditInputKind, CodeEditModeEventKind } from "../codeEditTransitions.ts";

type CodeEditModeParts = {
  turn: EventTurn;
  editCodeText: EditCodeText;
  showCodeText: ShowCodeText;
  screen: CodeEditModePort;
};

/**
 * Spec: 11-h, INV-85, INV-137.
 * Summary: The class shall lead the edit mode of the code view through its events as the table 11-h says.
 */
export default class SwitchCodeEditMode {
  declare _parts: CodeEditModeParts;
  declare _events: EventDispatcher<CodeEditModeEventKind>;

  /** @purity non-pure */
  constructor(parts: CodeEditModeParts) {
    this._parts = parts;
    this._events = new EventDispatcher(parts.turn, (event: CodeEditModeEventKind) => this._step(event));
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  _isGuardTrue(guard: string): boolean {
    if (guard === "canEdit") return this._parts.editCodeText.canStart();
    throw new Error("Unknown guard: " + guard);
  }

  // Section: non-pure

  /**
   * Spec: INV-85.
   * @purity non-pure
   */
  toggleEdit() {
    this._events.post("editToggled");
  }

  /**
   * Spec: 11-h, 11-f.
   * @purity non-pure
   */
  leaveWithoutPalette() {
    this._events.post("codePaletteShowFailed");
  }

  /**
   * Why: The reload, after its questions, draws the view (L5), so edit mode ends without drawing it; nothing happens when not editing.
   * @purity non-pure
   */
  stopEditing() {
    this._events.post("reloadStarted");
  }

  /**
   * Spec: 11-h, 5.14.11.
   * Summary: After the current document was replaced, the method shall end the editor of the document before.
   * @purity non-pure
   */
  letEditorGo() {
    this._events.post("codeDocumentReplaced");
  }

  /**
   * Spec: 11-h, 5.11.
   * Summary: The method shall take an input that means something in the state now.
   * @purity non-pure
   * @returns true when the input was taken
   */
  take(event: CodeEditInputKind, press: Press = {}): boolean {
    return this._parts.turn.take(() => this._workOf(event), press);
  }

  /**
   * Spec: 11-h.
   * Summary: The method shall handle one 11-h event, and change nothing for a "-" cell.
   * @purity non-pure
   */
  _step(event: CodeEditModeEventKind) {
    this._workOf(event)?.();
  }

  /**
   * Summary: The method shall return the work of the cell for the event, or null when the state now has none.
   * @purity non-pure
   */
  _workOf(event: CodeEditModeEventKind): (() => void) | null {
    const currentCodeEditModeState = this._parts.editCodeText.isShown() ? EDITING : VIEWING;
    const next = selectCell(codeEditModeStateMachine[event][currentCodeEditModeState], (guard) => this._isGuardTrue(guard));
    if (!next) return null;
    if (event === "codeDocumentReplaced") return () => this._runEach(next.actions);
    /** @purity non-pure */
    const act = () => this._runActions(next.actions);
    // Why: The button, the key and a palette that could not show take no error, so it is logged without its message, which can hold text of the document (CON-03). A Reload is stopped by it instead.
    const isErrorLogged = event === "editToggled" || event === "codePaletteShowFailed";
    return isErrorLogged ? () => void runEditStep("edit mode", act) : act;
  }

  /** @purity non-pure */
  _runActions(actions: readonly string[]) {
    for (const action of actions) {
      const isLast = this._runTransitionAction(action);
      if (isLast) break;
    }
  }

  /**
   * Spec: 5.14.11.
   * Summary: The method shall run each action, also after one that threw, and keep the editor for the next edit only when it could stop.
   * @purity non-pure
   */
  _runEach(actions: readonly string[]) {
    const errors = attemptEach(actions.map((action) => () => void this._runTransitionAction(action)));
    this._parts.editCodeText.forgetStuckEditor();
    throwFirst(errors, "the end of the code editor");
  }

  /**
   * Spec: 11-h.
   * @purity non-pure
   * @returns true: no action follows any more
   */
  _runTransitionAction(action: string): boolean {
    switch (action) {
      case "dropViewFolds": // Spec: INV-92.
        this._parts.showCodeText.dropFolds();
        break;
      case "startEditor":
        this._parts.editCodeText.start();
        break;
      case "showCodePalette":
        this._parts.screen.codeEditModeChanged(true);
        break;
      case "stopEditor":
        this._parts.editCodeText.stop();
        break;
      case "keepEditedText": // Why: Taken before the editor goes, so when the document cannot take the text, the editor stays with it (INV-137 (5)).
        this._parts.editCodeText.takeEditedText();
        break;
      case "drawView":
        if (runEditStep("view", () => this._parts.showCodeText.draw())) break;
        // Spec: INV-137 (6).
        this._parts.editCodeText.start();
        return true;
      case "hideCodePalette":
        this._parts.screen.codeEditModeChanged(false);
        break;
      case "undoStep":
        this._parts.editCodeText.undo();
        break;
      case "redoStep":
        this._parts.editCodeText.redo();
        break;
      case "openFind":
        this._parts.turn.add(() => this._parts.screen.openFind());
        break;
      default:
        throw new Error("Unknown action: " + action);
    }
    return false;
  }
}
