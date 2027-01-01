// Section: Vendored libraries
// Spec: INV-81.
// Summary: The core shall hold marked, DOMPurify and the math tokenizer, while mermaid, highlight.js, KaTeX and the PlantUML encoder sit in the file after the core and run on demand (LibraryLoader; src/js/lazy/), with no runtime CDN fetch.
import markedKatex from "marked-katex-extension";

// Spec: 5.8.1.
// Why: The CSS is inlined into the single file with the katex fonts as data URIs;
// no highlight.js theme is imported because style.css colors the code.
import "katex/dist/katex.min.css";

// Spec: INV-129.
import workerSource from "grsmd-worker-source";

// Section: Local imports
import { CONFIG } from "./config.ts";
import { keepLabelPressesInside } from "./documentConfine.ts";
import { applyTheme, setToastContainer, showToast, waitForDOMStability } from "./utils.ts";
import { FILE_SYSTEM_HANDLE_SUPPORTED } from "./earlyInput.ts";
import { katexFont } from "./katexFonts.ts";
import { KATEX_OPTIONS, formulaTree, lazyMath } from "./lazyMath.ts";
import { showEditorsOnPaper } from "./paperEditors.ts";
import { fitTablesToPaper } from "./paperTables.ts";
import { startScriptWorker } from "./scriptWorker.ts";
import LibraryLoader from "./classes/LibraryLoader.ts";
import BackgroundTask from "./classes/BackgroundTask.ts";
import ApplicationState from "./classes/ApplicationState.ts";
import ScrollMemento from "./classes/ScrollMemento.ts";
import DompurifyDiagramSanitizer from "./classes/DompurifyDiagramSanitizer.ts";
import DompurifyDocumentSanitizer from "./classes/DompurifyDocumentSanitizer.ts";
import ConsentDialog from "./classes/ConsentDialog.ts";
import AskToLoadImages from "./classes/AskToLoadImages.ts";
import DomImagePlaceholder from "./classes/DomImagePlaceholder.ts";
import MarkdownRenderer from "./classes/MarkdownRenderer.ts";
import MarkedParser from "./classes/MarkedParser.ts";
import PageBreakMarks from "./classes/PageBreakMarks.ts";
import MermaidDrawer from "./classes/MermaidDrawer.ts";
import MermaidRenderer from "./classes/MermaidRenderer.ts";
import PaperLayout from "./classes/PaperLayout.ts";
import PdfOutput from "./classes/PdfOutput.ts";
import PrintTitle from "./classes/PrintTitle.ts";
import NearView from "./classes/NearView.ts";
import PlantUMLRenderer from "./classes/PlantUMLRenderer.ts";
import SmoothScrollEngine from "./classes/SmoothScrollEngine.ts";
import SourceFileRenderer from "./classes/SourceFileRenderer.ts";
import { createDrawingSide } from "./drawingSide.ts";
import BlockCaretMap from "./classes/BlockCaretMap.ts";
import DiagramZoomController from "./classes/DiagramZoomController.ts";
import ImageZoomControls from "./classes/ImageZoomControls.ts";
import DiagramPanController from "./classes/DiagramPanController.ts";
import DiagramCopyController from "./classes/DiagramCopyController.ts";
import LocalFileAccess from "./classes/LocalFileAccess.ts";
import FolderAccess from "./classes/FolderAccess.ts";
import OpenLinkedDocument from "./classes/OpenLinkedDocument.ts";
import TabHandover from "./classes/TabHandover.ts";
import { alertLinkedDocument } from "./documentNotices.ts";
import { canCloseTab } from "./domLinkedFiles.ts";
import { errorNameForLog } from "./textTransforms.ts";
import RunOneSave from "./classes/RunOneSave.ts";
import SaveMarkdownDocument from "./classes/SaveMarkdownDocument.ts";
import TellFullPathLinks from "./classes/TellFullPathLinks.ts";
import SwitchDocument from "./classes/SwitchDocument.ts";
import WriteDocumentFile from "./classes/WriteDocumentFile.ts";
import HoldMarkdownDocument from "./classes/HoldMarkdownDocument.ts";
import CheckFileChange from "./classes/CheckFileChange.ts";
import CheckUnsavedText from "./classes/CheckUnsavedText.ts";
import ConfirmOverwrite from "./classes/ConfirmOverwrite.ts";
import SaveConflictDialog from "./classes/SaveConflictDialog.ts";
import TabReturnListener from "./classes/TabReturnListener.ts";
import TellFileChangedOnDisk from "./classes/TellFileChangedOnDisk.ts";
import EditPalette from "./classes/EditPalette.ts";
import BlockEditController from "./classes/BlockEditController.ts";
import UIController from "./classes/UIController.ts";
import HelpLanguageSwitch from "./classes/HelpLanguageSwitch.ts";
import ModalController from "./classes/ModalController.ts";
import DocumentIndex from "./classes/DocumentIndex.ts";
import DocumentFind from "./classes/DocumentFind.ts";
import MatchHighlight from "./classes/MatchHighlight.ts";
import SpellPanel from "./classes/SpellPanel.ts";
import { SpellDictionary } from "./spellCheck.ts";
import { unpackDictionary } from "./spellPack.ts";
import CodeFileDialog from "./classes/CodeFileDialog.ts";
import { createCodeEdit } from "./codeEditWiring.ts";
import { createLauncherLink } from "./launcherLinkWiring.ts";
import CodeEditor from "./classes/CodeEditor.ts";
import CodeCommandPalette from "./classes/CodeCommandPalette.ts";
import EventTurn from "./classes/EventTurn.ts";
import type { UIElements } from "./classes/UIController.ts";
import type { ViewPort } from "./renderingPorts.ts";
import type { KatexLike } from "./lazyMath.ts";
import type { CodeColorizerPort, FormulaPort, MermaidLibrary, PlantUmlEncoderPort } from "./libraryPorts.ts";
import { isApplePlatform } from "./keyInput.ts";
import { enabledDiagramControls } from "./pointerInput.ts";

// Section: Initialization

const elements = {
  editor: document.getElementById("editor"),
  fileInfo: document.getElementById("fileInfo"),
  keyHint: document.getElementById("keyHint"),
  preview: document.getElementById("preview"),
  indexBtn: document.getElementById("indexBtn"),
  indexPanel: document.getElementById("indexPanel"),
  sidePanels: document.getElementById("sidePanels"),
  findBtn: document.getElementById("findBtn"),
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
} as UIElements;

// Spec: INV-140 (2)(4).
const toastContainer = document.getElementById("toastContainer");
setToastContainer(toastContainer);
const appPartIds = new Set([...document.querySelectorAll("[id]")].map((part) => part.id)); // Why: No document is on the page yet, so each id is one of the app.
keepLabelPressesInside(elements.preview);

/**
 * Spec: 5.28.6.
 * Summary: The function shall give what the formulas of the diagrams are drawn with, when KaTeX has run and the file is read to its end.
 * Why: The fonts of KaTeX stand behind KaTeX in the file (INV-81).
 * @purity non-pure
 */
async function loadFormulaPort(): Promise<FormulaPort> {
  const katex = (await libraries.get("katex")) as KatexLike;
  /** @purity non-pure */
  const parsed = new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve));
  if (document.readyState === "loading") await parsed;
  return {
    treeOf: (tex, wrongColor, isDisplay) => formulaTree(katex, tex, wrongColor, isDisplay),
    fontOf: (face) => katexFont(document.styleSheets, face),
  };
}

// Summary: src/js/boot.ts shall make window.__grsmdBoot before the core runs.
const boot = window.__grsmdBoot;
const libraries = new LibraryLoader(boot, document, {
  adapters: {
    // Spec: 5.28.
    mermaid: (library) => new MermaidDrawer(library as MermaidLibrary, new DompurifyDiagramSanitizer(), placeholders, loadFormulaPort),
  },
});

const math = lazyMath(markedKatex, KATEX_OPTIONS);

const state = new ApplicationState();
const topbar = document.getElementById("topbar");
const scrollManager = new ScrollMemento(elements.preview, topbar);
const consentDialog = new ConsentDialog();
const images = new AskToLoadImages(consentDialog);
const placeholders = new DomImagePlaceholder(elements.preview, images);
const markdownParser = MarkedParser.create(math, CONFIG.nesting);
const markdownRenderer = new MarkdownRenderer(
  elements.preview,
  markdownParser,
  null,
  new DompurifyDocumentSanitizer(),
  { placeholders, images, appPartIds, pageBreakMarks: new PageBreakMarks() },
  math,
);
const nearView = NearView.create(scrollManager);
const mermaidRenderer = new MermaidRenderer(elements.preview, null, nearView);
// Spec: 11-g.
// Why: The built page hands the encoder over when it runs (handToRenderers), but the dev
// server provides it before the core, so it is read here too.
const plantumlRenderer = new PlantUMLRenderer(elements.preview, libraries.peek("plantuml") as PlantUmlEncoderPort | null);

// Spec: INV-127, INV-128.
// Why: The search needs no highlight.js, so it works before that library has arrived and starts faster.
/** @purity non-pure */
const coloring = new BackgroundTask(() => {
  const libraryText = libraries.workerLibraryText();
  if (libraryText === null) throw new Error("highlight.js has not arrived");
  return startScriptWorker([workerSource, libraryText]);
}, CONFIG.background.startLimitMs);
const regexSearch = new BackgroundTask(() => startScriptWorker([workerSource]), CONFIG.background.startLimitMs);

const sourceFileRenderer = new SourceFileRenderer(
  CONFIG,
  elements.preview,
  null,
  FILE_SYSTEM_HANDLE_SUPPORTED,
  showToast,
  () => libraries.get("hljs") as Promise<CodeColorizerPort | null>,
  coloring,
);

// Spec: 5.16.
const view: ViewPort = {
  applyTheme,
  waitForStable: () => waitForDOMStability(elements.preview),
  placeOfLine: (line, element, source, type) => BlockCaretMap.placeOfLine(line, element as Element, source, type),
  anchorMovedToCaretLine: (anchor, element, place) => BlockCaretMap.anchorMovedToCaretLine(anchor, element as Element, place),
};

// Spec: 3.3, INV-33, INV-69.
// Summary: The constant shall hold the one queue of events of the page, which each part enters by turn.entry() or turn.run().
const turn = new EventTurn();
const drawing = createDrawingSide(
  state,
  markdownRenderer,
  mermaidRenderer,
  plantumlRenderer,
  scrollManager,
  view,
  sourceFileRenderer,
  turn,
  { images, placeholders, question: consentDialog },
  libraries,
);

// Spec: INV-46.
/** @purity non-pure */
scrollManager.setJumpListener((target, blockTop) => drawing.place.keepJump(target, blockTop));

// Spec: INV-132.
nearView?.setListener(() => drawing.diagrams.drawNearDiagrams());
// Spec: INV-116.
const pdfOutput = new PdfOutput(window, elements.preview, CONFIG.plantuml.imageLoadTimeout, {
  takeEditsIn: () => ui.saving.takeEditsIn(),
  shownDocument: () => (drawing.viewKind.isCodeViewActive() ? null : drawing.body.getDocumentId()),
  rendered: () => drawing.queue.rendered(),
  drawAllDiagrams: () => drawing.diagrams.drawAllDiagrams(),
  showWaiting: (isWaiting) => ui.palette.showWaiting(isWaiting),
  tellFailure: () => showToast(CONFIG.failureMessages.makePdf, CONFIG.codeView.toastDurationMs),
});
// Spec: FS-14, INV-132 (6), INV-139.
// Why: Firefox lays out the paper right after the event, so each of these ends before it returns.
// Why: pdfOutput hears the start of a print first, so it knows then whether the paper is its own.
new PaperLayout(window, {
  "the diagrams": () => drawing.diagrams.showDiagramsForPaper(pdfOutput.textWidthPx()),
  "the tables": () => fitTablesToPaper(elements.preview),
  "the open editors": () => showEditorsOnPaper(elements.preview),
  "the page breaks": () => markdownRenderer.preparePageBreaksForPaper(),
});

// Spec: INV-119.
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const scrollEngine = new SmoothScrollEngine(CONFIG.scroll, elements.preview, () => reducedMotion.matches);

// Spec: INV-55, 11-e.
const fileAccess = new LocalFileAccess(window);
const oneSave = new RunOneSave(); // Spec: INV-54.
const documents = new HoldMarkdownDocument(fileAccess, { oneSave, defaultFileName: CONFIG.edit.defaultFileName });
// Spec: INV-149.
const folders = new FolderAccess();
const handover = new TabHandover(boot.isLaunchCopy ? boot.grsmdUrl : window.location.href, turn);
const linkedDocuments = new OpenLinkedDocument(documents, folders, handover, {
  askHigher: (name) => consentDialog.askHigher(name),
  tell: alertLinkedDocument,
}, turn, { hasFolderChoice: folders.isSupported, folderNames: () => launcherLink.folderNames(), requestCopy: (names) => launcherLink.requestCopy(names), openCopy: (url) => handover.openCopy(url) });
const canFollowLinks = folders.isSupported || (boot.early?.kind === "drop" && boot.early.launchLink?.folderNames !== undefined);
const checkFileChange = new CheckFileChange(fileAccess);
const writeDocumentFile = new WriteDocumentFile(fileAccess, new ConfirmOverwrite(checkFileChange)); // Spec: INV-111 (9).
const tellFullPathLinks = new TellFullPathLinks((body) => markdownParser.lexFull(body)); // Spec: INV-147.
const saveMarkdownDocument = new SaveMarkdownDocument(documents, { writeDocumentFile, oneSave, body: drawing.body, tellFullPathLinks });

// Spec: INV-14.
// Summary: UIController shall own the in-place editing parts and be their host (BlockEditHost, EditPaletteHost).
const isApple = isApplePlatform(navigator);
const documentIndex = new DocumentIndex(
  { button: elements.indexBtn, panel: elements.indexPanel, column: elements.sidePanels, preview: elements.preview },
  scrollManager,
  { emptyText: CONFIG.messages.index.empty, emptyCodeText: CONFIG.messages.index.emptyCode },
  () => sourceFileRenderer.readCodeLineElements(),
);
// Spec: SC-27, INV-89, INV-90.
// Summary: The code view shall write through the same file access as the Markdown saves.
const codeFileDialog = new CodeFileDialog(
  document.getElementById("codeOpenModal") as HTMLElement,
  document.getElementById("codeSaveModal") as HTMLElement,
  CONFIG.messages.codeEdit,
  CONFIG.codeEdit.sampleLines,
);
/** @purity semi-pure-mutable */
const byId = (id: string) => document.getElementById(id) as HTMLElement;
// Spec: INV-113 (3)(8), INV-115 (2).
// Summary: The window and the wavy lines shall share the ignored words and the dictionary, which is unpacked once.
let spellDictionary: SpellDictionary | null = null;
let spellDictionaryLoad: Promise<SpellDictionary> | null = null;
const ignoredWords = new Set<string>();
const spelling = {
  ignored: ignoredWords as ReadonlySet<string>,
  /** @purity non-pure */
  ignore: (key: string) => void ignoredWords.add(key),
  lex: (text: string) => markdownRenderer.lexFull(text),
  peek: () => spellDictionary,
  /** @purity non-pure */
  load: () =>
    (spellDictionaryLoad ??= (libraries.runDictionary() as Promise<{ packed: Parameters<typeof unpackDictionary>[0] }>).then(/** @purity non-pure */ ({ packed }) => {
      spellDictionary = new SpellDictionary(unpackDictionary(packed));
      return spellDictionary;
    })),
};

const launcherLink = createLauncherLink({ turn, fileAccess, documents, codeDocument: () => ui.codeEdit.currentCodeDocument, showSaveTitle: () => (elements.saveBtn.title = ui.saving.buttonTitle()) });

const ui = new UIController(drawing, state, elements, scrollEngine, {
  turn,
  spelling,
  documents,
  saveMarkdownDocument,
  fileDialog: codeFileDialog, // Spec: INV-89 (10).
  grsmdUrl: boot.grsmdUrl,
  createLauncherFile: (link, name) => launcherLink.openFile(link, name), // Spec: INV-150.
  openLink: canFollowLinks ? (href) => linkedDocuments.openLink(href, drawing.rendering.isCurrentDocumentShown()) : undefined,
  // Spec: INV-111.
  saveConflict: new SaveConflictDialog(byId("saveConflictModal"), CONFIG.messages.edit.saveConflict),
  isApple,
  /** @purity non-pure */
  printPdf: (size) => void pdfOutput.print(size),
  documentIndex,
  createUnsavedCheck: (places) => new CheckUnsavedText(documents, places), // Spec: INV-21, INV-22.
  createSwitchDocument: (texts) => new SwitchDocument({
    turn, documents, ...texts,
    onMarkdownTaken: () => linkedDocuments.documentChanged(),
    onDocumentTaken: () => launcherLink.noteDocumentTaken(),
  }), // Spec: 5.14.11, INV-149, INV-150.
  // Spec: INV-85.
  // Summary: The code view's highlight.js shall color the code editor.
  createCodeEdit: (host) =>
    createCodeEdit(fileAccess, codeFileDialog, {
      ...host,
      /** @purity non-pure */
      codeEditModeChanged: (isEditing: boolean) => {
        if (isEditing) sourceFileRenderer.editingStarted(); // Spec: INV-127 (3)(4).
        host.codeEditModeChanged(isEditing);
      },
    }, oneSave, {
      createEditor: (editorHost) => new CodeEditor(elements.preview, editorHost, { isApple, fileInfo: elements.fileInfo }),
      stopWholeColoring: () => sourceFileRenderer.stopColoring(),
      highlight: (text, language) => sourceFileRenderer.highlightText(text, language),
      isColoringOff: (text, language) => sourceFileRenderer.isColoringOff(text, language),
      isColoringGivenUp: () => sourceFileRenderer.isColoringGivenUp(),
      writeDocumentFile,
    }),
  createCodeCommands: (host) =>
    new CodeCommandPalette(
      { button: elements.commandsBtn, box: document.getElementById("codeCommandPalette") as HTMLElement },
      host,
      CONFIG.messages.codeCommands,
      { isApple },
    ),
  createFind: (host) =>
    new DocumentFind(
      {
        button: elements.findBtn,
        column: elements.sidePanels,
        panel: document.getElementById("findPanel") as HTMLElement,
        input: document.getElementById("findInput") as HTMLInputElement,
        matchCase: document.getElementById("findCase") as HTMLElement,
        regex: document.getElementById("findRegex") as HTMLElement,
        count: document.getElementById("findCount") as HTMLElement,
        prev: document.getElementById("findPrev") as HTMLElement,
        next: document.getElementById("findNext") as HTMLElement,
        close: document.getElementById("findClose") as HTMLElement,
        replaceRow: document.getElementById("replaceRow") as HTMLElement,
        replaceInput: document.getElementById("replaceInput") as HTMLInputElement,
        replaceOne: document.getElementById("replaceOneBtn") as HTMLButtonElement,
        replaceAll: document.getElementById("replaceAllBtn") as HTMLButtonElement,
      },
      scrollManager,
      new MatchHighlight(scrollManager, {
        getModel: () => drawing.body.getModel(),
        blockElement: (id: number | null) => markdownRenderer.getBlockElement(id),
        readCodeLineElements: () => sourceFileRenderer.readCodeLineElements(),
      }),
      {
        getBody: () => drawing.body.getBody(),
        readShownCode: () => sourceFileRenderer.readDrawnLinesText(),
        replaceBody: (body: string, offset: number, newOffset?: number) => drawing.editing.replaceBody(body, offset, newOffset),
        offsetsToHold: (offset: number) => drawing.place.offsetsToHold(offset),
        drawDiagramsIn: (element: Element) => drawing.diagrams.drawDiagramsIn(element),
      },
      host,
      CONFIG.messages.find,
      regexSearch,
    ),
  createSpell: (host) =>
    new SpellPanel(
      {
        button: elements.spellBtn,
        column: elements.sidePanels,
        panel: document.getElementById("spellPanel") as HTMLElement,
        close: document.getElementById("spellClose") as HTMLElement,
        status: document.getElementById("spellStatus") as HTMLElement,
        list: document.getElementById("spellList") as HTMLElement,
      },
      scrollManager,
      {
        getModel: () => drawing.body.getModel(),
        getBody: () => drawing.body.getBody(),
        blockElement: (id: number | null) => markdownRenderer.getBlockElement(id),
        replaceBody: (body: string, offset: number) => drawing.editing.replaceBody(body, offset),
      },
      host,
      CONFIG.messages.spell,
      CONFIG.spell,
    ),
  createPalette: (host) => new EditPalette(host, { isApple }),
  createBlockEdit: (host) =>
    new BlockEditController(elements.preview, drawing, markdownRenderer, scrollManager, host),
});

// Spec: INV-127 (1)(4).
sourceFileRenderer.setColoringListener({
  viewRecolored: turn.entry((metadata) => ui.onCodeViewRecolored(metadata)),
  /** @purity non-pure */
  editorColorsChanged: turn.entry((text) => {
    const editor = ui.codeEdit.openCodeEditor();
    if (editor?.text() !== text) return; // Why: Text typed since has its own pause to come, which colors it.
    editor.recolor();
    ui.documentFind?.refresh(); // Spec: INV-80 (4).
  }),
});

// Spec: INV-130 (5).
sourceFileRenderer.setEditorColorsOffTeller((message) => ui.codeEdit.tellColoringDisabled.tellOnce(() => showToast(message, CONFIG.codeView.toastDurationMs)));

// Spec: INV-116.
new PrintTitle(window, document, () => (drawing.viewKind.isCodeViewActive() ? ui.codeEdit.currentCodeDocument.fileName() : documents.location?.fileName) ?? null);

// Spec: INV-112.
const tellFileChangedOnDisk = new TellFileChangedOnDisk({
  currentCodeDocument: ui.codeEdit.currentCodeDocument,
  documents,
  checkFileChange,
  notice: { notifyDiskChanged: turn.entry((isStillTarget) => ui.saving.notifyDiskChanged(isStillTarget)) },
});
oneSave.listenToSaveState((state) => tellFileChangedOnDisk.noteSaving(state !== "idle"));
oneSave.listenToSaveState((state) => launcherLink.noteSaveState(state)); // Spec: INV-150, 11-z.
new TabReturnListener(window, document, () => void tellFileChangedOnDisk.checkFile());

// Spec: SC-16.
// Summary: The first help language shall follow the browser's, and the choice stays in memory only.
const helpLanguage = new HelpLanguageSwitch(elements.helpModal, navigator.language);
// Summary: The detailed text the short help leaves out (HT-3) shall open over the help in the help's language, everywhere.
const guideLanguage = new HelpLanguageSwitch(elements.guideModal, navigator.language);
for (const button of elements.helpModal.querySelectorAll("[data-open-guide]")) {
  /** @purity non-pure */
  button.addEventListener("click", () => {
    guideLanguage.setLanguage(helpLanguage.language);
    ModalController.show(elements.guideModal, button);
    elements.guideModal.scrollTop = 0; // Why: Focusing the switch may scroll the modal, so the top is restored.
  });
}

// Spec: INV-16, INV-16b, INV-117.
const diagramControllers = enabledDiagramControls({
  fine: window.matchMedia("(pointer: fine)").matches,
  anyCoarse: window.matchMedia("(any-pointer: coarse)").matches,
});
new ImageZoomControls(elements.preview, topbar);
if (diagramControllers.zoomAndCopy) {
  new DiagramZoomController(elements.preview);
  new DiagramCopyController(elements.preview, (diagram, format) => drawing.sending.refetchDiagram(diagram, format), (image) => placeholders.writtenUrlOf(image));
}
if (diagramControllers.pan) {
  new DiagramPanController(elements.preview);
}

// Spec: INV-81, 11-g.
// Why: The libraries run one by one when the page is idle (owner ruling 2026-10-25).
// Why: PlantUML asks and sends only after the four libraries are ready or failed (AQ7), so one
// dialog answers all the boxes held until then.
libraries.connect(drawing.redrawing, drawing.sending);
libraries.dispatchPage("coreStarted", { receiveEarlyInput: turn.entry((early) => ui.receiveEarlyInput(early).finally(() => launcherLink.noteOpeningEnded())) });
if (boot.linkedChannel) {
  // Spec: INV-149.
  // Why: The core takes the early drop or paste first, so it wins even if the linked file arrives at once.
  const channel = boot.linkedChannel;
  boot.linkedChannel = null;
  handover.receive(channel, folders, toastContainer, turn.entry((file, place, stopWaiting) =>
    ui.opening.openDroppedFile(file, place ? Promise.resolve(place.handle) : null, null, file.lastModified, {
      opened: () => linkedDocuments.acceptFolder(place, file.name),
      stopWaiting,
    }),
  ), () => canCloseTab(ui.opening.hasOpeningRequested, ui.checkUnsavedText.hasTextToLose()))
    .catch(/** @purity non-pure */ (error) => {
      console.error("Linked document receipt failed", errorNameForLog(error));
      alertLinkedDocument("receiptFailed", "");
    });
}
performance.mark("grsmd-core-ready");
