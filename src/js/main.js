// ========================================
// Vendored libraries (bundled at build time; no runtime CDN fetch)
// ========================================
// The core (INV-81): marked, DOMPurify and the math tokenizer. mermaid,
// highlight.js, KaTeX and the PlantUML encoder are in the file after the
// core, and run on demand (LibraryLoader; src/js/lazy/).
import { marked } from "marked";
import markedKatex from "marked-katex-extension";
import DOMPurify from "dompurify";

// Vendor CSS (inlined into the single file; katex fonts embedded as data URIs).
// No highlight.js theme: style.css colors the code (spec 5.8.1).
import "katex/dist/katex.min.css";

// ========================================
// Local Imports
// ========================================
import { CONFIG } from "./config.js";
import { isApplePlatform, diagramControllersFor } from "./utils.js";
import { lazyMath } from "./lazyMath.js";
import LibraryLoader from "./classes/LibraryLoader.js";
import ApplicationState from "./classes/ApplicationState.js";
import ScrollMemento from "./classes/ScrollMemento.js";
import MarkdownRenderer from "./classes/MarkdownRenderer.js";
import MermaidRenderer from "./classes/MermaidRenderer.js";
import PlantUMLRenderer from "./classes/PlantUMLRenderer.js";
import SmoothScrollEngine from "./classes/SmoothScrollEngine.js";
import SourceFileRenderer from "./classes/SourceFileRenderer.js";
import RendererOrchestrator from "./classes/RendererOrchestrator.js";
import DiagramZoomController from "./classes/DiagramZoomController.js";
import DiagramPanController from "./classes/DiagramPanController.js";
import DiagramCopyController from "./classes/DiagramCopyController.js";
import MarkdownFileAccess from "./classes/MarkdownFileAccess.js";
import SaveDocument from "./classes/SaveDocument.js";
import SaveDocumentAs from "./classes/SaveDocumentAs.js";
import DocumentLifecycle from "./classes/DocumentLifecycle.js";
import FileChangeCheck from "./classes/FileChangeCheck.js";
import SaveConflictDialog from "./classes/SaveConflictDialog.js";
import DiskChangeNotice from "./classes/DiskChangeNotice.js";
import EditPalette from "./classes/EditPalette.js";
import BlockEditController from "./classes/BlockEditController.js";
import UIController from "./classes/UIController.js";
import HelpLanguageSwitch from "./classes/HelpLanguageSwitch.js";
import ModalController from "./classes/ModalController.js";
import DocumentIndex from "./classes/DocumentIndex.js";
import DocumentSearch from "./classes/DocumentSearch.js";
import SpellPanel from "./classes/SpellPanel.js";
import { SpellDictionary } from "./spellCheck.js";
import { unpackDictionary } from "./spellPack.js";
import CodeFileDialog from "./classes/CodeFileDialog.js";
import CodeEditController from "./classes/CodeEditController.js";
import CodeEditor from "./classes/CodeEditor.js";
import CodeCommandPalette from "./classes/CodeCommandPalette.js";

// ========================================
// Initialization
// ========================================

const elements = /** @type {import("./classes/UIController.js").UIElements} */ ({
  editor: document.getElementById("editor"),
  fileInfo: document.getElementById("fileInfo"),
  keyHint: document.getElementById("keyHint"),
  preview: document.getElementById("preview"),
  indexBtn: document.getElementById("indexBtn"),
  indexPanel: document.getElementById("indexPanel"),
  sidePanels: document.getElementById("sidePanels"),
  searchBtn: document.getElementById("searchBtn"),
  spellBtn: document.getElementById("spellBtn"),
  commandsBtn: document.getElementById("commandsBtn"),
  renderLightBtn: document.getElementById("renderLight"),
  renderDarkBtn: document.getElementById("renderDark"),
  reloadBtn: document.getElementById("reloadBtn"),
  newTabBtn: document.getElementById("newTabBtn"),
  editBtn: document.getElementById("editBtn"),
  saveBtn: document.getElementById("saveBtn"),
  clearBtn: document.getElementById("clearBtn"),
  helpBtn: document.getElementById("helpBtn"),
  helpModal: document.getElementById("helpModal"),
  guideModal: document.getElementById("guideModal"),
  promptModal: document.getElementById("promptModal"),
  promptText: document.getElementById("promptText"),
  copyPromptBtn: document.getElementById("copyPromptBtn"),
});

// window.__grsmdBoot comes from src/js/boot.js, which runs before the core.
// mermaid sanitizes its labels with the core's DOMPurify (one copy in the file).
const boot = window.__grsmdBoot;
boot.shared.dompurify = DOMPurify;
const libraries = new LibraryLoader(boot);

const math = lazyMath(markedKatex, { throwOnError: false });
marked.use(math.extension);

const state = new ApplicationState();
const scrollManager = new ScrollMemento(elements.preview);
const markdownRenderer = new MarkdownRenderer(
  elements.preview,
  marked,
  null,
  DOMPurify,
  undefined,
  math,
);
const mermaidRenderer = new MermaidRenderer(elements.preview, null);
// The encoder is handed over when it runs (11-g handToRenderers); the dev
// server provides it from the start (ready), and nothing else asks for it.
const plantumlRenderer = new PlantUMLRenderer(elements.preview, /** @type {import("./classes/PlantUMLRenderer.js").PlantUmlEncoder|null} */ (libraries.peek("plantuml")));

// SourceFileRenderer is owned by RendererOrchestrator
const sourceFileRenderer = new SourceFileRenderer(
  CONFIG,
  elements.preview,
  null,
  undefined,
  () => /** @type {Promise<import("highlight.js").HLJSApi|null>} */ (libraries.get("hljs")),
);

const orchestrator = new RendererOrchestrator(
  state,
  markdownRenderer,
  mermaidRenderer,
  plantumlRenderer,
  scrollManager,
  elements.preview,
  sourceFileRenderer,
  libraries,
);

// SmoothScrollEngine: used by UIController keyboard handler
const scrollEngine = new SmoothScrollEngine(CONFIG.scroll, elements.preview);

// DocumentLifecycle: the session, the save target and the save state
// (INV-55, 11-e); the save use cases write through the file access.
const fileAccess = new MarkdownFileAccess(window);
const documents = new DocumentLifecycle(fileAccess, {
  saveDocument: new SaveDocument(fileAccess, CONFIG.messages.edit, CONFIG.edit.defaultFileName),
  saveDocumentAs: new SaveDocumentAs(fileAccess, CONFIG.messages.edit, CONFIG.edit.defaultFileName),
  messages: CONFIG.messages.edit,
  defaultFileName: CONFIG.edit.defaultFileName,
});

// UIController wires all events and initializes view. It owns the in-place
// editing parts and is their host (BlockEditHost, EditPaletteHost).
// INV-14: Cmd is the primary shortcut modifier on Apple platforms.
const isApple = isApplePlatform(navigator);
const documentIndex = new DocumentIndex(
  { button: elements.indexBtn, panel: elements.indexPanel, column: elements.sidePanels, preview: elements.preview },
  scrollManager,
  { emptyText: CONFIG.messages.index.empty, emptyCodeText: CONFIG.messages.index.emptyCode },
);
// The code document of the code view (SC-27): its dialogs (INV-89, INV-90)
// and its writes through the same file access as the Markdown saves.
const codeFileDialog = new CodeFileDialog(
  /** @type {HTMLElement} */ (document.getElementById("codeOpenModal")),
  /** @type {HTMLElement} */ (document.getElementById("codeSaveModal")),
  CONFIG.messages.codeEdit,
  CONFIG.codeEdit.sampleLines,
);
/**
 * @purity semi-pure-mutable
 * @param {string} id
 */
const byId = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
// Spec: INV-113 (3)(8), INV-115 (2). The spelling dictionary runs when first needed
// (the window or a block editor) and is unpacked once; the ignored words are
// kept in memory only, for this tab. The window and the wavy lines share both.
/** @type {SpellDictionary|null} */
let spellDictionary = null;
let spellDictionaryLoad = null;
const spelling = {
  ignored: new Set(),
  /** @param {string} text */
  lex: (text) => markdownRenderer.lexFull(text),
  peek: () => spellDictionary,
  /** @purity non-pure */
  load: () =>
    (spellDictionaryLoad ??= /** @type {Promise<{packed: Parameters<typeof unpackDictionary>[0]}>} */ (libraries.runDictionary()).then(/** @purity non-pure */ ({ packed }) => {
      spellDictionary = new SpellDictionary(unpackDictionary(packed));
      return spellDictionary;
    })),
};

const ui = new UIController(orchestrator, state, elements, scrollEngine, {
  spelling,
  documents,
  // Why: the save conflict modal asks before a save overwrites a file that changed on disk (INV-111).
  saveConflict: new SaveConflictDialog(byId("saveConflictModal"), CONFIG.messages.edit.saveConflict),
  isApple,
  documentIndex,
  // The code editor (INV-85): colored by the code view's highlight.js
  createCodeEdit: (host) =>
    new CodeEditController(fileAccess, codeFileDialog, host, {
      createEditor: (editorHost) => new CodeEditor(elements.preview, editorHost, { isApple }),
      highlight: (text, language) => sourceFileRenderer.highlightText(text, language),
    }),
  createCodeCommands: (host) =>
    new CodeCommandPalette(
      { button: elements.commandsBtn, box: /** @type {HTMLElement} */ (document.getElementById("codeCommandPalette")) },
      host,
      CONFIG.messages.codeCommands,
      { isApple },
    ),
  createSearch: (host) =>
    new DocumentSearch(
      {
        button: elements.searchBtn,
        column: elements.sidePanels,
        panel: /** @type {HTMLElement} */ (document.getElementById("searchPanel")),
        preview: elements.preview,
        input: /** @type {HTMLInputElement} */ (document.getElementById("searchInput")),
        matchCase: /** @type {HTMLElement} */ (document.getElementById("searchCase")),
        regex: /** @type {HTMLElement} */ (document.getElementById("searchRegex")),
        count: /** @type {HTMLElement} */ (document.getElementById("searchCount")),
        prev: /** @type {HTMLElement} */ (document.getElementById("searchPrev")),
        next: /** @type {HTMLElement} */ (document.getElementById("searchNext")),
        close: /** @type {HTMLElement} */ (document.getElementById("searchClose")),
        replaceRow: /** @type {HTMLElement} */ (document.getElementById("replaceRow")),
        replaceInput: /** @type {HTMLInputElement} */ (document.getElementById("replaceInput")),
        replaceOne: /** @type {HTMLButtonElement} */ (document.getElementById("replaceOneBtn")),
        replaceAll: /** @type {HTMLButtonElement} */ (document.getElementById("replaceAllBtn")),
      },
      scrollManager,
      {
        getModel: () => orchestrator.getModel(),
        /** @param {number|null} id */
        blockElement: (id) => markdownRenderer.getBlockElement(id),
        /** @param {string} body @param {number} offset */
        replaceBody: (body, offset) => orchestrator.replaceBody(body, offset),
      },
      host,
      CONFIG.messages.search,
    ),
  createSpell: (host) =>
    new SpellPanel(
      {
        button: elements.spellBtn,
        column: elements.sidePanels,
        panel: /** @type {HTMLElement} */ (document.getElementById("spellPanel")),
        close: /** @type {HTMLElement} */ (document.getElementById("spellClose")),
        status: /** @type {HTMLElement} */ (document.getElementById("spellStatus")),
        list: /** @type {HTMLElement} */ (document.getElementById("spellList")),
      },
      scrollManager,
      {
        getModel: () => orchestrator.getModel(),
        /** @param {number|null} id */
        blockElement: (id) => markdownRenderer.getBlockElement(id),
        /** @param {string} body @param {number} offset */
        replaceBody: (body, offset) => orchestrator.replaceBody(body, offset),
      },
      host,
      CONFIG.messages.spell,
      CONFIG.spell,
    ),
  createPalette: (host) => new EditPalette(host, { isApple }),
  createBlockEdit: (host) =>
    new BlockEditController(elements.preview, orchestrator, markdownRenderer, scrollManager, host),
});

// Why: a file changed by another app or tab is told when the user comes back to the tab (INV-112).
new DiskChangeNotice(window, document, {
  target: () => ui.diskTarget(),
  check: new FileChangeCheck(fileAccess),
  notify: (target) => ui.notifyDiskChanged(target),
});

// Help: English | Japanese. The first language follows the browser's; the
// choice is kept in memory only (SC-16).
const helpLanguage = new HelpLanguageSwitch(elements.helpModal, navigator.language);
// More details: the detailed text the short help leaves out (HT-3). It opens
// over the help in the help's language, everywhere.
const guideLanguage = new HelpLanguageSwitch(elements.guideModal, navigator.language);
for (const button of elements.helpModal.querySelectorAll("[data-open-guide]")) {
  /** @purity non-pure */
  button.addEventListener("click", () => {
    guideLanguage.setLanguage(helpLanguage.language);
    ModalController.show(elements.guideModal, button);
    elements.guideModal.scrollTop = 0; // focusing the switch may scroll
  });
}

// Diagram controllers: fine-pointer (mouse/trackpad) devices only; the pan
// also needs no coarse pointer (INV-16, INV-16b)
const diagramControllers = diagramControllersFor({
  fine: window.matchMedia("(pointer: fine)").matches,
  anyCoarse: window.matchMedia("(any-pointer: coarse)").matches,
});
if (diagramControllers.zoomAndCopy) {
  new DiagramZoomController(elements.preview);
  new DiagramCopyController(elements.preview);
}
if (diagramControllers.pan) {
  new DiagramPanController(elements.preview);
}

// The core runs (INV-81, spec 11-g coreStarted): a drop or paste made before
// it is taken now, and the libraries run one by one when the page is idle
// (owner ruling 2026-10-25). The page is loading until the four libraries are
// ready or failed; then it answers the held PlantUML boxes (answering, one
// dialog) and is settled. PlantUML asks and sends only from answering on (AQ7).
libraries.connect(orchestrator);
libraries.dispatchPage("coreStarted", { receiveEarlyInput: (early) => ui.receiveEarlyInput(early) });
performance.mark("grsmd-core-ready");
