import { vi } from "vitest";
import { Marked } from "marked";
import MarkedParser from "../../js/classes/MarkedParser.ts";
import TellFullPathLinks from "../../js/classes/TellFullPathLinks.ts";
import { CONFIG } from "../../js/config.ts";
import CheckFileChange from "../../js/classes/CheckFileChange.ts";
import ConfirmOverwrite from "../../js/classes/ConfirmOverwrite.ts";
import SaveMarkdownDocument from "../../js/classes/SaveMarkdownDocument.ts";
import WriteDocumentFile from "../../js/classes/WriteDocumentFile.ts";
import CheckUnsavedText from "../../js/classes/CheckUnsavedText.ts";
import type { TextPlaces } from "../../js/classes/CheckUnsavedText.ts";
import { createCodeEdit } from "../../js/codeEditWiring.ts";
import RunOneSave from "../../js/classes/RunOneSave.ts";
import SwitchDocument from "../../js/classes/SwitchDocument.ts";
import type { DocumentTexts } from "../../js/classes/SwitchDocument.ts";
import HoldMarkdownDocument from "../../js/classes/HoldMarkdownDocument.ts";
import TellFileChangedOnDisk from "../../js/classes/TellFileChangedOnDisk.ts";
import EventTurn from "../../js/classes/EventTurn.ts";
import { viewStateMachine } from "../../js/viewKindTransitions.ts";
import type { Press } from "../../js/classes/EventTurn.ts";
import type { SaveEnd } from "../../js/classes/RunOneSave.ts";
import type MarkdownBody from "../../js/classes/MarkdownBody.ts";
import type { ViewInputAction, ViewInputName } from "../../js/viewKindTransitions.ts";
import type { DrawingSide } from "../../js/drawingSide.ts";
import type { Transition } from "../../js/stateTable.ts";
import type BlockEditController from "../../js/classes/BlockEditController.ts";
import type CodeFileDialog from "../../js/classes/CodeFileDialog.ts";
import type EditPalette from "../../js/classes/EditPalette.ts";
import type LocalFileAccess from "../../js/classes/LocalFileAccess.ts";
import type SaveConflictDialog from "../../js/classes/SaveConflictDialog.ts";
import type { WriteOutcome, WrittenFile } from "../../js/savingPorts.ts";
import type { UIElements } from "../../js/classes/UIController.ts";

/** Summary: The type shall hold the elements UIController wires, with the bar the tests put the buttons in (attach). */
export type TestUiElements = UIElements & { _bar: HTMLElement };

// Why: This file does not import UIController, so a test may use vi.resetModules and vi.doMock before it imports it.
// Why: The document and its save read no config (createSavingDocuments gives them the default name), so a mocked config does not reach them.

/**
 * Summary: The function shall compose the Markdown document and its save as main.ts does.
 * @param fileAccess - LocalFileAccess or a fake
 * @param oneSave - given when the code document shares it
 * @param body - the text to save with the session it belongs to, or an empty text of the document that is open
 */
export function createSavingDocuments(fileAccess: Partial<LocalFileAccess>, oneSave: RunOneSave = new RunOneSave(), body?: Pick<MarkdownBody, "getBody" | "getDocumentId">) {
  const documents = new HoldMarkdownDocument(fileAccess as LocalFileAccess, { oneSave, defaultFileName: CONFIG.edit.defaultFileName });
  const writeDocumentFile = new WriteDocumentFile(fileAccess as LocalFileAccess, new ConfirmOverwrite(new CheckFileChange(fileAccess as LocalFileAccess)));
  const parser = new MarkedParser(new Marked());
  const tellFullPathLinks = new TellFullPathLinks((text) => parser.lexFull(text));
  const saveMarkdownDocument = new SaveMarkdownDocument(documents, {
    writeDocumentFile,
    oneSave,
    body: body ?? { getBody: () => "", getDocumentId: () => documents.session?.documentId ?? null },
    tellFullPathLinks,
  });
  return { documents, saveMarkdownDocument, writeDocumentFile, oneSave };
}

/** Summary: The function shall compose the check on the return to the tab as main.ts does, without the events of the browser. */
export function createDiskCheck(fileAccess: Partial<LocalFileAccess>, oneSave: RunOneSave, parts: Omit<ConstructorParameters<typeof TellFileChangedOnDisk>[0], "checkFileChange">) {
  const diskCheck = new TellFileChangedOnDisk({ ...parts, checkFileChange: new CheckFileChange(fileAccess as LocalFileAccess) });
  oneSave.listenToSaveState((state) => diskCheck.noteSaving(state !== "idle"));
  return diskCheck;
}

/** Summary: The function shall return a made-up end of a write. */
export function outcomeOf(event: SaveEnd, written: Partial<WrittenFile<{ data: string }>> = {}): WriteOutcome<{ data: string }> {
  if (event === "saveCanceled") return { event };
  if (event === "writeFailed") return { event, reason: "failed" };
  if (event === "downloadStarted") return { event, fileName: "x.md" };
  const file = { name: "x.md" } as FileSystemFileHandle;
  return { event, written: { fileHandle: file, fileName: "x.md", isRecognized: false, content: { data: "# X\n" }, lastModified: 2000, ...written } };
}

/** Why: A test that looks at the save and not at the window answers the question at window.confirm, which it spies on. */
export const conflictByConfirm = {
  ask: async ({ reason }) => {
    const m = CONFIG.messages.edit.saveConflict;
    return window.confirm(reason === "unreadable" ? `${m.unreadableTitle}\n${m.unreadableBody}` : `${m.changedTitle}\n${m.changedBody}`);
  },
} as Pick<SaveConflictDialog, "ask"> as SaveConflictDialog;

function modal() {
  const m = document.createElement("div");
  m.innerHTML = '<button class="close-btn"></button><button class="prompt-close"></button>';
  return m;
}

/**
 * Summary: The function shall make every element that UIController wires (5.1), with editBtn.
 * @param opts - attach: put them in the document (focus tests)
 */
export function createUiElements({ attach = false }: { attach?: boolean } = {}): TestUiElements {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, id: string): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), id ? { id } : {});
  const elements = {
    editor: make("textarea", "editor"),
    fileInfo: make("div", "fileInfo"),
    keyHint: make("div", "keyHint"),
    preview: make("div", "preview"),
    renderLightBtn: make("button", "renderLight"),
    renderDarkBtn: make("button", "renderDark"),
    reloadBtn: make("button", "reloadBtn"),
    newTabBtn: make("button", "newTabBtn"),
    editBtn: make("button", "editBtn"),
    saveBtn: make("button", "saveBtn"),
    clearBtn: make("button", "clearBtn"),
    helpBtn: make("button", "helpBtn"),
    helpModal: modal(),
    guideModal: modal(),
    promptModal: modal(),
    promptText: make("textarea", "promptText"),
    copyPromptBtn: make("button", "copyPromptBtn"),
  } as unknown as TestUiElements;
  if (attach) {
    const bar = make("div", "testTopBar");
    bar.append(elements.editor, elements.renderLightBtn, elements.renderDarkBtn, elements.reloadBtn, elements.editBtn, elements.saveBtn, elements.clearBtn);
    document.body.append(bar, elements.preview);
    elements._bar = bar;
  }
  return elements;
}

/**
 * Summary: The function shall make in-place editing services that do nothing, with plain spies for the palette and the block editor, and a code document whose dialog cancels.
 * @param opts - createCodeEditAgain: the function that a test loaded again (vi.resetModules), so that its errors are of the same classes as those of UIController
 */
export function fakeEditServices({ createCodeEditAgain = createCodeEdit }: { createCodeEditAgain?: typeof createCodeEdit } = {}) {
  const palette = {
    show: vi.fn(),
    hide: vi.fn(),
    toggle: vi.fn(),
    isShown: vi.fn(() => false),
    isPaletteNode: vi.fn(() => false),
    setStatusText: vi.fn(),
    setUnsaved: vi.fn(),
    setButtonStates: vi.fn(),
    followButtonStates: vi.fn(),
  };
  const blockEdit = {
    dispatch: vi.fn((_event: string, _target?: unknown, then?: () => void) => then?.()),
    isEditing: vi.fn(() => false),
    canDeleteOpenBlock: vi.fn(() => false),
    isHugeBlock: vi.fn(() => false),
    hasUncommittedChange: vi.fn(() => false),
    getSelectionRange: vi.fn(() => null),
    applyTextEdit: vi.fn(),
    isEditingTable: vi.fn(() => false),
    cellState: vi.fn(() => null),
    getLastOpenedBlockId: vi.fn(() => null),
    isEditorElement: vi.fn(() => false),
    isCellElement: vi.fn(() => false),
    readSelectedBlockRange: vi.fn(() => null),
    take: vi.fn((_event: string, _target?: unknown, _press?: Press) => false),
    takeOneKey: vi.fn(() => false),
  };
  const fileAccess = { readFile: vi.fn(), noteFile: vi.fn() };
  const oneSave = new RunOneSave();
  const { documents, saveMarkdownDocument } = createSavingDocuments(fileAccess, oneSave);
  const fileDialog = { askOpen: vi.fn(async () => null), closeOpen: vi.fn() };
  const turn = new EventTurn();
  return {
    turn,
    fileAccess,
    documents,
    saveMarkdownDocument,
    saveConflict: conflictByConfirm,
    createUnsavedCheck: (places: TextPlaces) => new CheckUnsavedText(documents, places),
    createSwitchDocument: (texts: DocumentTexts) => new SwitchDocument({ turn, documents, ...texts }),
    createCodeEdit: (host: Parameters<typeof createCodeEdit>[2]) => createCodeEditAgain(fileAccess as unknown as LocalFileAccess, fileDialog as unknown as CodeFileDialog, host, oneSave),
    fileDialog,
    createPalette: () => palette as unknown as EditPalette,
    createBlockEdit: () => blockEdit as unknown as BlockEditController,
    palette,
    blockEdit,
  };
}

/** Summary: The function shall return the input side of the view (11-i) with the table of the app, in the kind of view that the mock tells. */
function viewInputsOf(view: { isInitialState?: () => boolean; isCodeViewActive?: () => boolean }) {
  const stateNow = () => {
    if (view.isCodeViewActive?.()) return "code";
    return view.isInitialState?.() ? "unrendered" : "markdown";
  };
  return {
    createCodeViewCheck: vi.fn(() => () => stateNow() === "code"),
    takeInput: vi.fn((name: ViewInputName, press: Press, run: (action: ViewInputAction) => void) => {
      const next = viewStateMachine[name][stateNow()] as Transition | null;
      if (!next) return false;
      press.accept?.();
      if (!press.isHeld) run(next.actions[0] as ViewInputAction);
      return true;
    }),
  };
}

/** Summary: The function shall add the methods that UIController calls for editing to an drawing mock, and return the same object, so that the test's spies stay valid. */
export function withEditMethods<T extends object>(drawing: T): T {
  let documentId: number | null = null;
  const defaults = {
    prepareDocument: vi.fn((body: string, id: number | null) => ({ documentId: id, body, model: null, nextBlockId: 1 })),
    takeDocument: vi.fn((next: { documentId: number | null } | null) => {
      documentId = next?.documentId ?? null;
    }),
    getDocumentId: vi.fn(() => documentId),
    getBodyRevision: vi.fn(() => 0),
    setListener: vi.fn(),
    getBody: vi.fn(() => ""),
    getModel: vi.fn(() => null),
    canUndo: vi.fn(() => false),
    endConsent: vi.fn(),
    endConsentIfOtherText: vi.fn(),
    requestTheme: vi.fn(),
    ...viewInputsOf(drawing as { isInitialState?: () => boolean; isCodeViewActive?: () => boolean }),
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in drawing)) (drawing as Record<string, unknown>)[key] = value;
  return drawing;
}

/** Summary: The function shall make the drawing side of a mock with the methods of all parts: each part is that mock, so that a test spies in one place. */
export function drawingSideOf(mock: object): DrawingSide {
  const parts = ["theme", "body", "queue", "place", "diagrams", "rendering", "editing", "viewKind", "redrawing", "codeView", "images"];
  return Object.fromEntries(parts.map((part) => [part, mock])) as unknown as DrawingSide;
}

/**
 * Summary: The function shall run fn() and remember every listener that document and window get meanwhile, so that dispose() can remove them.
 * Why: jsdom keeps the listeners between tests.
 */
export function trackGlobalListeners<T>(fn: () => T): { result: T; dispose: () => void } {
  const added: [target: EventTarget, ...args: Parameters<EventTarget["addEventListener"]>][] = [];
  const original = EventTarget.prototype.addEventListener;
  const spy = vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (this: EventTarget, ...args) {
    if (this === document) added.push([this, ...args]);
    return original.apply(this, args);
  });
  // Why: jsdom gives window its own addEventListener, so the spy on the prototype misses it.
  const windowOriginal = window.addEventListener;
  const windowSpy = vi.spyOn(window, "addEventListener").mockImplementation(function (...args: Parameters<EventTarget["addEventListener"]>) {
    added.push([window, ...args]);
    return windowOriginal.apply(window, args as Parameters<typeof windowOriginal>);
  });
  const dispose = () => {
    for (const [target, type, listener, options] of added) target.removeEventListener(type, listener, options);
  };
  try {
    return { result: fn(), dispose };
  } catch (error) {
    dispose();
    throw error;
  } finally {
    spy.mockRestore();
    windowSpy.mockRestore();
  }
}
