import { vi } from "vitest";
import { codeViewOf } from "./codeViewOf.ts";
import { codeInTurn, leaveCode } from "./codeDocuments.ts";
import { fakeDrawer } from "./fakeDrawer.ts";
import type { Mock } from "vitest";
import { Marked } from "marked";
import { mathExtension } from "./math.ts";
import type MarkdownRenderer from "../../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../../js/classes/MarkedParser.ts";
import MermaidRenderer from "../../js/classes/MermaidRenderer.ts";
import ScrollMemento from "../../js/classes/ScrollMemento.ts";
import { connectedDrawing } from "./connectedDrawing.ts";
import type { DrawingSide } from "../../js/drawingSide.ts";
import ApplicationState from "../../js/classes/ApplicationState.ts";
import BlockEditController from "../../js/classes/BlockEditController.ts";
import EditPalette from "../../js/classes/EditPalette.ts";
import EventTurn from "../../js/classes/EventTurn.ts";
import LocalFileAccess from "../../js/classes/LocalFileAccess.ts";
import UIController from "../../js/classes/UIController.ts";
import DocumentIndex from "../../js/classes/DocumentIndex.ts";
import DocumentFind from "../../js/classes/DocumentFind.ts";
import MatchHighlight from "../../js/classes/MatchHighlight.ts";
import SpellPanel from "../../js/classes/SpellPanel.ts";
import type { CodeEditSide } from "../../js/classes/UIController.ts";
import CheckUnsavedText from "../../js/classes/CheckUnsavedText.ts";
import { createCodeEdit } from "../../js/codeEditWiring.ts";
import RunOneSave from "../../js/classes/RunOneSave.ts";
import SwitchDocument from "../../js/classes/SwitchDocument.ts";
import CodeEditor from "../../js/classes/CodeEditor.ts";
import CodeCommandPalette from "../../js/classes/CodeCommandPalette.ts";
import { escapeHtml } from "../../js/textTransforms.ts";
import { CONFIG } from "../../js/config.ts";
import { createNestingLimiter } from "../../js/nestingLimit.ts";
import { useLongTextRules } from "../../js/longTextRules.ts";
import { fakeBackground } from "./fakeWorker.ts";
import { inTurn } from "./inTurn.ts";
import { conflictByConfirm, createUiElements, trackGlobalListeners, createDiskCheck, createSavingDocuments } from "./uiMocks.ts";
import { viewPortOf } from "./viewPort.ts";
import { markdownRendererOf } from "./markdownRendererOf.ts";
import { plantUmlRendererOf } from "./consentParts.ts";
import type { TestUiElements } from "./uiMocks.ts";
import type { ShownBlock } from "./editStack.ts";
import type CodeFileDialog from "../../js/classes/CodeFileDialog.ts";
import type HoldMarkdownDocument from "../../js/classes/HoldMarkdownDocument.ts";
import type SaveMarkdownDocument from "../../js/classes/SaveMarkdownDocument.ts";
import type { MarkdownBlock } from "../../js/classes/MarkdownBlockModel.ts";
import type MarkdownBlockModel from "../../js/classes/MarkdownBlockModel.ts";
import type TellFileChangedOnDisk from "../../js/classes/TellFileChangedOnDisk.ts";
import type SaveConflictDialog from "../../js/classes/SaveConflictDialog.ts";
import type SmoothScrollEngine from "../../js/classes/SmoothScrollEngine.ts";
import type SourceFileRenderer from "../../js/classes/SourceFileRenderer.ts";
import type { CodeViewMeta, CodeViewShown } from "../../js/renderingPorts.ts";

export { createUiElements, trackGlobalListeners };

// Why: jsdom has no layout to wait for, so a test file that uses this helper mocks utils.ts partially (waitForDOMStability, showToast, applyTheme) and mocks ModalController.

export const BASE_TITLE = "GRSMD";

/** Summary: The type shall hold the fakes of the code view that setupApp gives the app. */
type FakeSourceFileRenderer = Record<"render" | "reload" | "destroy" | "showText" | "takeSavedFile" | "currentMeta", Mock>;
type FindElements = ConstructorParameters<typeof DocumentFind>[0];
type SpellElements = ConstructorParameters<typeof SpellPanel>[0];
type SpellHost = ConstructorParameters<typeof SpellPanel>[3];

/**
 * Summary: The type shall hold the composed app, where the parts of an option are there when setupApp gets that option.
 * Why: The types leave null out of the parts and of the finders, because a missing one fails the test at its first use.
 */
export interface TestApp {
  ui: UIController;
  drawing: DrawingSide;
  markdownRenderer: MarkdownRenderer;
  state: ApplicationState;
  elements: TestUiElements;
  preview: HTMLElement;
  sourceFileRenderer: FakeSourceFileRenderer;
  scrollEngine: Record<"startScroll" | "stopScroll" | "destroy", Mock>;
  fileAccess: LocalFileAccess;
  documents: HoldMarkdownDocument;
  saveMarkdownDocument: SaveMarkdownDocument;
  mermaidLib: ReturnType<typeof fakeDrawer>;
  codeEdit: CodeEditSide;
  diskCheck: TellFileChangedOnDisk;
  commandsBtn: HTMLButtonElement;
  commandsBox: HTMLElement;
  index: DocumentIndex;
  indexBtn: HTMLButtonElement;
  indexPanel: HTMLElement;
  search: DocumentFind;
  searchEl: FindElements;
  spellEl: SpellElements;
  paletteRoot: () => HTMLElement;
  blockEditor: () => HTMLTextAreaElement;
  block: (pred: (block: MarkdownBlock) => boolean) => ShownBlock;
  teardown: () => void;
}

/** Summary: The function shall make a drop event like the browser's, with items (the handle) and files. */
export function dropEvent(file: File, handle: FileSystemHandle | null = null): Event & { calls: string[] } {
  const event = new Event("drop", { bubbles: true, cancelable: true }) as Event & { calls: string[] };
  const calls: string[] = [];
  Object.defineProperty(event, "dataTransfer", {
    value: {
      files: [file],
      items: [
        {
          getAsFileSystemHandle: () => {
            calls.push("getAsFileSystemHandle");
            return Promise.resolve(handle);
          },
        },
      ],
    },
  });
  event.calls = calls;
  return event;
}

/** Summary: The function shall let the queued renders and the awaited reads finish. */
export async function settle() {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
}

/**
 * Summary: The function shall compose the whole app as main.ts does, on a real renderer stack, with a fake SourceFileRenderer and a fake scroll engine.
 * @param opts - fileAccess: a fake LocalFileAccess (save tests); isApple: Cmd is the primary modifier (INV-14); clipboard: a fake navigator.clipboard (INV-69; null: none); withIndex: the Index (INV-77) as main.ts composes it (app.index, app.indexBtn, app.indexPanel); withSearch: Find (INV-80) as main.ts composes it, with the panel of index.html (app.search, app.searchEl); codeDialog: a fake CodeFileDialog ({askOpen, askSaveEncoding}) for the code document (SC-27; app.codeEdit), without it one that cancels; codeEditor: the code editor and the command palette (SC-27) as main.ts composes them; the fake code view then draws the text's lines (#codeViewBody > .code-line); saveConflict: the save conflict modal service ({ask(facts)}; INV-111; without it window.confirm asks); grsmdUrl: the URL of the GRSMD.html that the launcher copied (INV-125); spelling: the spelling service; with it, the Spelling panel (INV-113) as main.ts composes it (app.spellEl); printPdf: what opens the print window (INV-116)
 */
export async function setupApp({ fileAccess: fakeAccess, isApple = false, clipboard, withIndex = false, withSearch = false, codeDialog = { askOpen: async () => null }, codeEditor = false, saveConflict = conflictByConfirm, grsmdUrl = null, openLink, onMarkdownTaken, spelling = null, printPdf }: {
  fileAccess?: Partial<LocalFileAccess>;
  isApple?: boolean;
  clipboard?: Partial<Clipboard> | null;
  withIndex?: boolean;
  withSearch?: boolean;
  codeDialog?: Partial<CodeFileDialog>;
  codeEditor?: boolean;
  saveConflict?: Partial<SaveConflictDialog>;
  grsmdUrl?: string | null;
  openLink?: (href: string) => Promise<void>;
  onMarkdownTaken?: ConstructorParameters<typeof SwitchDocument>[0]["onMarkdownTaken"];
  spelling?: SpellHost["spelling"] | null;
  printPdf?: (size: string) => void;
} = {}): Promise<TestApp> {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  document.title = BASE_TITLE;
  const elements = createUiElements({ attach: true });
  const preview = elements.preview;
  const marked = new Marked();
  marked.use(mathExtension());
  useLongTextRules();
  marked.use(createNestingLimiter(CONFIG.nesting));
  const mermaidLib = fakeDrawer();
  const markdownRenderer = markdownRendererOf(preview, new MarkedParser(marked));
  const scrollMemento = new ScrollMemento(preview);
  const meta = { fileName: "a.py", fileSize: 10, lineCount: 1, language: "python", lastModified: 0, updatedAtStr: "x" };
  const drawCode = (text: string) => {
    preview.innerHTML = `<div id="codeViewBody">${text
      .split("\n")
      .map((line) => `<span class="code-line">${escapeHtml(line)}</span>`)
      .join("")}</div>`;
  };
  let shownFile: File | null = null; // Why: Reload reads the shown file again.
  let shownMeta: CodeViewMeta = meta;
  const sourceFileRenderer = {
    render: vi.fn(async (file: File, _isCurrent: () => boolean, text: string, onShown: CodeViewShown) => {
      shownFile = file;
      shownMeta = meta;
      if (codeEditor) drawCode(text);
      onShown(meta);
    }),
    // Why: SourceFileRenderer.reload lets readText run the caller's checks and questions (INV-21 (2)-(4)), and null stops the reload.
    reload: vi.fn(async (_handle: FileSystemFileHandle | null, _isCurrent: () => boolean, readText: (file: File) => Promise<string | null>, onShown: CodeViewShown) => {
      if (shownFile && (await readText(shownFile)) === null) return;
      shownMeta = meta;
      onShown(meta);
    }),
    destroy: vi.fn(),
    showText: vi.fn((text: string) => {
      if (codeEditor) drawCode(text);
      shownMeta = codeEditor ? { ...meta, lineCount: text.split("\n").length } : meta;
    }),
    takeSavedFile: vi.fn((file: File) => {
      shownMeta = { ...meta, fileName: file.name, fileSize: file.size };
    }),
    currentMeta: vi.fn(() => shownMeta),
  };
  const state = new ApplicationState();
  const turn = new EventTurn();
  const drawing = connectedDrawing(
    state,
    markdownRenderer,
    new MermaidRenderer(preview, mermaidLib),
    plantUmlRendererOf(preview, { encode: () => "ENC" }),
    scrollMemento,
    viewPortOf(preview),
    sourceFileRenderer as unknown as SourceFileRenderer,
    turn,
  );
  scrollMemento.setJumpListener((target, blockTop) => drawing.place.keepJump(target, blockTop));
  const scrollEngine = { startScroll: vi.fn(), stopScroll: vi.fn(), destroy: vi.fn() };
  const fileAccess = (fakeAccess ?? new LocalFileAccess(window)) as LocalFileAccess;
  const oneSave = new RunOneSave();
  const { documents, saveMarkdownDocument } = createSavingDocuments(fileAccess, oneSave, drawing.body);
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, id: string): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), { id });
  const column = make("div", "sidePanels");
  document.body.append(column);
  let documentIndex: DocumentIndex | undefined;
  if (withIndex) {
    const button = make("button", "indexBtn");
    const panel = make("nav", "indexPanel");
    panel.hidden = true;
    column.append(panel);
    elements._bar.prepend(button);
    documentIndex = new DocumentIndex({ button, panel, column, preview }, scrollMemento, { emptyText: "none" }, () => codeViewOf(preview).readCodeLineElements());
  }
  const commandsBtn = make("button", "commandsBtn");
  const commandsBox = make("div", "codeCommandPalette");
  if (codeEditor) {
    elements._bar.append(commandsBtn);
    document.body.append(commandsBox);
  }
  let searchEl: FindElements | null = null;
  if (withSearch) {
    const button = make("button", "findBtn");
    const panel = make("div", "findPanel");
    panel.hidden = true;
    panel.innerHTML =
      '<input id="findInput" type="text" /><button id="findCase" aria-pressed="false">Aa</button>' +
      '<button id="findRegex" aria-pressed="false">.*</button><span id="findCount"></span>' +
      '<button id="findPrev"></button><button id="findNext"></button><button id="findClose"></button>' +
      '<div id="replaceRow"><input id="replaceInput" type="text" disabled /><button id="replaceOneBtn" disabled>Replace</button>' +
      '<button id="replaceAllBtn" disabled>All</button></div>';
    column.prepend(panel);
    elements._bar.prepend(button);
    const find = <T extends HTMLElement>(id: string) => panel.querySelector(`#${id}`) as T;
    searchEl = {
      button,
      column,
      panel,
      input: find("findInput"),
      matchCase: find("findCase"),
      regex: find("findRegex"),
      count: find("findCount"),
      prev: find("findPrev"),
      next: find("findNext"),
      close: find("findClose"),
      replaceRow: find("replaceRow"),
      replaceInput: find("replaceInput"),
      replaceOne: find("replaceOneBtn"),
      replaceAll: find("replaceAllBtn"),
    };
  }
  const spellEl: SpellElements = { button: make("button", "spellBtn"), column, panel: make("div", "spellPanel"), close: make("button", "spellClose"), status: make("p", "spellStatus"), list: make("ul", "spellList") };
  if (spelling) {
    spellEl.panel.hidden = true;
    spellEl.panel.append(spellEl.close, spellEl.status, spellEl.list);
    column.append(spellEl.panel);
    elements._bar.prepend(spellEl.button);
  }
  const { result, dispose } = trackGlobalListeners(
    () =>
      new UIController(drawing, state, elements, scrollEngine as unknown as SmoothScrollEngine, {
        turn,
        documents,
        saveMarkdownDocument,
        fileDialog: { askOpen: codeDialog?.askOpen ?? (async () => null), closeOpen: codeDialog?.closeOpen ?? (() => {}) },
        isApple,
        grsmdUrl,
        openLink,
        ...(printPdf ? { printPdf } : {}),
        saveConflict: saveConflict as SaveConflictDialog,
        ...(clipboard === undefined ? {} : { clipboard: clipboard as Clipboard | null }),
        ...(documentIndex ? { documentIndex } : {}),
        ...(searchEl
          ? {
              createFind: (host: ConstructorParameters<typeof DocumentFind>[4]) =>
                new DocumentFind(
                  searchEl as FindElements,
                  scrollMemento,
                  new MatchHighlight(scrollMemento, {
                    getModel: () => drawing.body.getModel(),
                    blockElement: (id) => markdownRenderer.getBlockElement(id),
                    readCodeLineElements: () => codeViewOf(preview).readCodeLineElements(),
                  }),
                  {
                    getBody: () => drawing.body.getBody(),
                    readShownCode: () => codeViewOf(preview).readDrawnLinesText(),
                    replaceBody: (body, offset, newOffset) => drawing.editing.replaceBody(body, offset, newOffset),
                    offsetsToHold: (offset) => drawing.place.offsetsToHold(offset),
                  },
                  host,
                  CONFIG.messages.find,
                  fakeBackground().task,
                ),
            }
          : {}),
        ...(spelling
          ? {
              spelling: spelling as ConstructorParameters<typeof UIController>[4]["spelling"],
              createSpell: (host: SpellHost) =>
                new SpellPanel(
                  spellEl,
                  scrollMemento,
                  {
                    getModel: () => drawing.body.getModel(),
                    getBody: () => drawing.body.getBody(),
                    blockElement: (id) => markdownRenderer.getBlockElement(id),
                    replaceBody: (body, offset) => drawing.editing.replaceBody(body, offset),
                  },
                  host,
                  CONFIG.messages.spell,
                  CONFIG.spell,
                ),
            }
          : {}),
        createUnsavedCheck: (places) => new CheckUnsavedText(documents, places),
        createSwitchDocument: (texts) => new SwitchDocument({ turn, documents, ...texts, onMarkdownTaken }),
        createCodeEdit: (host: Parameters<typeof createCodeEdit>[2]) =>
          createCodeEdit(
            fileAccess,
            codeDialog as CodeFileDialog,
            host,
            oneSave,
            codeEditor ? { createEditor: (editorHost) => new CodeEditor(preview, editorHost, { isApple }), highlight: () => null } : {},
          ),
        ...(codeEditor
          ? { createCodeCommands: (host: ConstructorParameters<typeof CodeCommandPalette>[1]) => new CodeCommandPalette({ button: commandsBtn, box: commandsBox }, host, CONFIG.messages.codeCommands, { isApple }) }
          : {}),
        createPalette: (host: ConstructorParameters<typeof EditPalette>[0]) => new EditPalette(host, { isApple }),
        createBlockEdit: (host: ConstructorParameters<typeof BlockEditController>[4]) => new BlockEditController(preview, drawing, markdownRenderer, scrollMemento, host),
      }),
  );
  const ui = inTurn(result, turn, ["palette", "blockEdit", "topEditor", "documentFind", "spellPanel", "unsavedMark", "paletteButtons", "paletteCommands", "saving", "opening"]);
  const diskCheck = createDiskCheck(fileAccess, oneSave, {
    currentCodeDocument: ui.codeEdit.currentCodeDocument,
    documents,
    notice: { notifyDiskChanged: turn.entry((isStillTarget) => ui.saving.notifyDiskChanged(isStillTarget)) },
  });
  const app = { ui, drawing, markdownRenderer, state, elements, preview, sourceFileRenderer, scrollEngine, fileAccess, documents, saveMarkdownDocument, mermaidLib, codeEdit: codeInTurn(result.codeEdit, turn), diskCheck, commandsBtn, commandsBox } as unknown as TestApp;
  if (documentIndex) Object.assign(app, { index: documentIndex, indexBtn: documentIndex.button, indexPanel: documentIndex.panel });
  if (searchEl) Object.assign(app, { search: ui.documentFind, searchEl });
  if (spelling) Object.assign(app, { spellEl });
  app.paletteRoot = () => document.body.querySelector(":scope > div.edit-palette") as HTMLElement;
  app.blockEditor = () => preview.querySelector(".md-block-editing > textarea.md-block-editor") as HTMLTextAreaElement;
  app.block = (pred) => {
    const block = (drawing.body.getModel() as MarkdownBlockModel).getBlocks().find(pred);
    return { block, el: block ? markdownRenderer.getBlockElement(block.id) : null } as ShownBlock;
  };
  app.teardown = () => {
    dispose();
    leaveCode(app.codeEdit); // Why: The code editor's typing pause must not fire into the next test.
    ui.blockEdit.dispatch("documentCleared");
    ui.palette.hide();
    app.paletteRoot()?.remove();
    for (const el of document.body.querySelectorAll(":scope > div.edit-palette-popover")) el.remove();
    documentIndex?.setAvailable(false);
    ui.documentFind?.hide();
    ui.spellPanel?.hide();
    column.remove();
    ui.codeCommands?.hide();
    commandsBox.remove();
    document.body.classList.remove("code-edit");
    elements._bar.remove();
    preview.remove();
    document.title = BASE_TITLE;
  };
  return app;
}
