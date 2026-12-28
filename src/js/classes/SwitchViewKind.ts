import { CONFIG } from "../config.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { CODE, MARKDOWN, UNRENDERED, viewStateMachine } from "../viewKindTransitions.ts";
import type { Transition } from "../stateTable.ts";
import type { ViewInputAction, ViewInputName } from "../viewKindTransitions.ts";
import type ApplicationState from "./ApplicationState.ts";
import type AskToLoadImages from "./AskToLoadImages.ts";
import type ChangeTheme from "./ChangeTheme.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type KeepReadingPlace from "./KeepReadingPlace.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type RenderDocument from "./RenderDocument.ts";
import type { ImageReloadMarkPort } from "../consentPorts.ts";
import type { CodeDrawingPort, CodeViewShown, LibraryPort, Theme } from "../renderingPorts.ts";
import type { FileReference } from "../fileReference.ts";

/** Summary: The type shall hold what the events of 11-i carry (a Markdown text or a code file). */
type ViewInput = { text?: string; theme?: Theme; isReload?: boolean; file?: File; onShown?: CodeViewShown; onMarkdownShown?: () => void };

/** Summary: The type shall hold the outer parts that a change of the view uses. */
type ViewKindPorts = {
  placeholders: ImageReloadMarkPort;
  sourceFileRenderer: Pick<CodeDrawingPort, "render" | "reload" | "missingLibraries" | "forgetMissingLibraries" | "destroy">;
  libraries: Pick<LibraryPort, "dispatch"> | null;
};

/** Summary: The type shall hold the parts of the drawing side that a change of the view uses. */
type ViewKindParts = { theme: ChangeTheme; body: MarkdownBody; place: KeepReadingPlace; rendering: RenderDocument; images: Pick<AskToLoadImages, "endConsent"> };

/**
 * Spec: 11-i, 5.11.
 * Summary: The class shall hold which kind of view the page shows (none, Markdown or code), change it by the table of 11-i, and tell what an input means in it.
 */
export default class SwitchViewKind {
  declare state: ApplicationState;
  declare theme: ChangeTheme;
  declare placeholders: ImageReloadMarkPort;
  declare sourceFileRenderer: ViewKindPorts["sourceFileRenderer"];
  declare libraries: ViewKindPorts["libraries"];
  declare _turn: Pick<EventTurn, "transit" | "take">;
  declare _body: MarkdownBody;
  declare _place: KeepReadingPlace;
  declare _rendering: RenderDocument;
  declare _images: ViewKindParts["images"];
  declare _currentViewState: string;
  declare _lastImageReloadMark: number;

  /**
   * @param turn - the page's queue of events
   * @purity non-pure
   */
  constructor(state: ApplicationState, turn: Pick<EventTurn, "transit" | "take">, ports: ViewKindPorts, parts: ViewKindParts) {
    this.state = state;
    this.theme = parts.theme;
    this.placeholders = ports.placeholders;
    this.sourceFileRenderer = ports.sourceFileRenderer;
    this.libraries = ports.libraries;
    this._turn = turn;
    this._body = parts.body;
    this._place = parts.place;
    this._rendering = parts.rendering;
    this._images = parts.images;
    this._currentViewState = UNRENDERED; // Spec: 11-i.
    this._lastImageReloadMark = 0; // Spec: INV-110 (2).
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  isInitialState(): boolean {
    return this._currentViewState === UNRENDERED;
  }

  /** @purity semi-pure-mutable */
  isCodeViewActive(): boolean {
    return this._currentViewState === CODE;
  }

  /**
   * Spec: INV-81 (3).
   * Why: Another file or a Markdown document opened while it read or waited makes the view stale, so it must not be shown (M1).
   * @returns whether the code view is still the current document
   * @purity semi-pure-mutable
   */
  createCodeViewCheck(): () => boolean {
    const generation = this._body.getGeneration();
    return () => generation === this._body.getGeneration() && this.isCodeViewActive();
  }

  // Section: non-pure

  /**
   * Spec: 11-i, 5.11.
   * Summary: The method shall take an input when it means something in the kind of view shown now, and run what it means after the transition.
   * Why: What it means starts transitions of other parts, and of this one (a new document).
   * @purity non-pure
   * @param run - does what the input means
   * @returns true when the input was taken
   */
  takeInput(name: ViewInputName, press: Press, run: (action: ViewInputAction) => void): boolean {
    let meant: string | null = null;
    /** @purity non-pure */
    const find = () => {
      const next = viewStateMachine[name][this._currentViewState] as Transition | null;
      /** @purity non-pure */
      return next && (() => ([meant] = next.actions));
    };
    const isTaken = this._turn.take(find, press);
    if (meant) run(meant as ViewInputAction);
    return isTaken;
  }

  /**
   * Spec: INV-110 (1)(5).
   * Summary: The method shall show a body in the Markdown view: the document just taken when it has this body, else a new model of it.
   * @param text - markdown body
   * @param theme - 'light' | 'dark'
   * @param options - isReload: [Reload] read the text again
   * @purity non-pure
   */
  async loadMarkdown(text: string, theme: string, { isReload = false, onShown }: { isReload?: boolean; onShown?: () => void } = {}) {
    await this._dispatchView("markdownLoadRequested", { text, theme: theme as Theme, isReload, onMarkdownShown: onShown });
  }

  /**
   * Spec: INV-55, 3.3.
   * Summary: When the document just taken has this body and is not drawn yet, the method shall show it without the guard of the transitions.
   * Why: loadMarkdown was refused, but Save writes the new document already, so the screen must not keep the one before.
   * Why: A transition ends before the browser runs a promise, so the caller asks after an await, where none is running.
   * @returns settles when the full render is done, or null when the document is drawn already or is another one
   * @purity non-pure
   */
  showUndrawnMarkdown(text: string, theme: Theme, isReload: boolean, onMarkdownShown?: () => void): Promise<void> | null {
    if (this._body.takenBody() !== text) return null;
    return this._changeView("markdownLoadRequested", { text, theme, isReload, onMarkdownShown }) as Promise<void>;
  }

  /**
   * Spec: INV-31.
   * @returns settles when the full render is done
   * @purity non-pure
   */
  startEmptyDocument(): Promise<void> {
    return this._dispatchView("emptyDocumentRequested") as Promise<void>;
  }

  /**
   * Summary: The method shall load a non-.md file into code view, and force the dark theme on first load.
   * @param text - the decoded LF text (INV-89)
   * @param onShown - told as CodeViewShown says
   * @purity non-pure
   */
  async renderCodeView(file: File, text: string, onShown: CodeViewShown): Promise<void> {
    await (this._dispatchView("codeViewRequested", { file, text, onShown }) as Promise<void>);
  }

  /**
   * Spec: 5.8.
   * Summary: The method shall reload the current code view.
   * @param fileHandle - the file that the document is saved to, or null for none
   * @param readText - (file) => Promise of the decoded LF text (INV-89)
   * @param canReplace - whether the text read may still take the place of the text shown, asked right before it is drawn (INV-21 (14-d))
   * @param onShown - told as CodeViewShown says
   * @purity non-pure
   */
  async reloadCodeView(fileHandle: FileReference | null, readText: (file: File) => Promise<string | null>, canReplace: () => boolean, onShown: CodeViewShown): Promise<void> {
    const isCurrent = this.createCodeViewCheck();
    await this.sourceFileRenderer.reload(
      fileHandle,
      () => isCurrent() && canReplace(),
      readText,
      onShown,
    );
    this._requestCodeViewLibraries();
  }

  /**
   * Summary: The method shall destroy the code or markdown view and return to the initial state.
   * Why: The caller clears the editor textarea, restores the system theme and calls setViewMode('unrendered'), so this method does none of them.
   * @purity non-pure
   */
  clear() {
    this._dispatchView("viewClearRequested");
  }

  /**
   * Spec: INV-55, 3.3.
   * Summary: When clear was refused, the method shall do it without the guard of the transitions.
   * Why: No document is there, so the page must not keep the one before, nor take text for it.
   * Why: A transition ends before the browser runs a promise, so the work waits for one, and none is running then.
   * @param isStillGone - whether no document came meanwhile, asked right before the work
   * @returns settles when the view is the initial one, or null when clear was not refused
   * @purity non-pure
   */
  finishRefusedClear(isStillGone: () => boolean): Promise<void> | null {
    if (this.isInitialState()) return null;
    /** @purity non-pure */
    const finish = () => {
      if (!this.isInitialState() && isStillGone()) this._changeView("viewClearRequested", {});
    };
    return Promise.resolve().then(finish);
  }

  /**
   * Spec: 5.1, INV-46.
   * Summary: The method shall hold what the reader is looking at over a change of the page, only in the markdown view, and return the function that puts it back.
   * @purity non-pure
   */
  holdReadingPosition(): () => void {
    /** @purity pure */
    const stay = () => {};
    return this._currentViewState === MARKDOWN ? this._place.holdReadingPosition() : stay;
  }

  // Section: non-pure: internals

  /**
   * Spec: 11-i, 3.3.
   * Summary: The method shall run the transition at once, and throw when it is called in the middle of another one (EventTurn.transit).
   * Why: The callers need the promise of the drawing, so each calls it in a piece of work of its own, where nothing else is in the middle.
   * Why: The state moves before the actions, with no await between, so that all they start belongs to the new kind of view.
   * Why: An action that throws stops none of the rest, because the document is the new one by then and must be drawn; while the drawing goes on, the errors are only logged, or the caller would take it as failed.
   * @returns what the last action returned
   * @purity non-pure
   */
  _dispatchView(event: string, input: ViewInput = {}): unknown {
    let result: unknown;
    /** @purity non-pure */
    this._turn.transit(() => {
      result = this._changeView(event, input);
    });
    return result;
  }

  /**
   * Spec: 11-i.
   * Summary: The method shall move the state and run the actions of the cell, as _dispatchView says.
   * @returns what the last action returned
   * @purity non-pure
   */
  _changeView(event: string, input: ViewInput): unknown {
    const next = viewStateMachine[event][this._currentViewState] as Transition;
    let result: unknown;
    this._currentViewState = next.to;
    /** @purity non-pure */
    const steps = next.actions.map((action) => () => {
      result = this._runViewAction(action, input, result);
    });
    const errors = attemptEach(steps);
    if (result === undefined) throwFirst(errors, "a change of the view");
    this._rendering.logBesideDrawing(errors);
    return result;
  }

  /**
   * Spec: 11-i.
   * @param before - what the action before it returned
   * @returns the promise of the drawing, from an action that draws
   * @purity non-pure
   */
  _runViewAction(action: string, input: ViewInput, before: unknown): unknown {
    const { text, isReload, file } = input;
    switch (action) {
      case "setReloadMark": // Spec: INV-110 (1).
        this.placeholders.setReloadMark(isReload ? this._nextImageReloadMark() : null);
        break;
      case "clearReloadMark": // Spec: INV-110 (5).
        this.placeholders.setReloadMark(null);
        break;
      case "keepTextAndTheme":
        this.state.setMarkdownText(text as string);
        this.theme.requestTheme(input.theme as Theme);
        if (!isReload) this._rendering.noteFromElsewhere();
        break;
      case "keepEmptyText":
        this.state.setMarkdownText("");
        break;
      case "renderAll":
        return this._rendering.renderAll(text ?? "", input.onMarkdownShown);
      case "clearDocument":
        this._clearDocument();
        break;
      case "applyCodeTheme":
        this.theme.requestTheme(CONFIG.codeView.defaultTheme as Theme);
        break;
      case "renderCodeFile":
        return this.sourceFileRenderer.render(
          file as File,
          this.createCodeViewCheck(),
          text as string,
          input.onShown as CodeViewShown,
        );
      case "settleCodeView":
        /** @purity non-pure */
        return (before as Promise<void> | undefined)?.then(() => this._requestCodeViewLibraries());
      case "resetImageConsent":
        this._images.endConsent();
        break;
      case "destroyCodeView":
        this.sourceFileRenderer.destroy();
        break;
      default:
        throw new Error(`Unknown view action: ${action}`);
    }
    return undefined;
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall drop the Markdown document: no model, no undo or redo record, and queued partial renders and anchors are discarded, and no full render is queued.
   * @purity non-pure
   */
  _clearDocument() {
    this._body.takeDocument(null);
    this._rendering.forgetRendered();
    this.state.setMarkdownText("");
  }

  /**
   * Spec: INV-110 (2).
   * Why: Two reloads in the same millisecond would share one mark, and the second one would show the cached image
   * @purity non-pure
   */
  _nextImageReloadMark(): string {
    this._lastImageReloadMark = Math.max(Date.now(), this._lastImageReloadMark + 1);
    return String(this._lastImageReloadMark);
  }

  /**
   * Spec: 11-g.
   * Summary: When the code view was shown plain (highlight.js did not come within its wait), the method shall send libraryRequested and color the view when highlight.js is ready (redrawShownWithout, in the render queue).
   * @purity non-pure
   */
  _requestCodeViewLibraries() {
    if (!this.libraries) return;
    const names = this.sourceFileRenderer.missingLibraries();
    this.sourceFileRenderer.forgetMissingLibraries();
    for (const name of names) this.libraries.dispatch(name, "libraryRequested");
  }
}
