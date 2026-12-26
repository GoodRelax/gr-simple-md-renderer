import { CONFIG } from "../config.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import ChangeTheme from "./ChangeTheme.ts";
import DrawDiagrams from "./DrawDiagrams.ts";
import EditMarkdownBody from "./EditMarkdownBody.ts";
import KeepReadingPlace from "./KeepReadingPlace.ts";
import MarkdownBody from "./MarkdownBody.ts";
import RedrawWithLibraries from "./RedrawWithLibraries.ts";
import RenderDocument from "./RenderDocument.ts";
import RenderQueue from "./RenderQueue.ts";
import SwitchViewKind from "./SwitchViewKind.ts";
import type { ViewInputAction, ViewInputName } from "../viewKindTransitions.ts";
import type ApplicationState from "./ApplicationState.ts";
import type { InsertPlace, TablePlan } from "./EditMarkdownBody.ts";
import type { CapturedAnchor } from "./KeepReadingPlace.ts";
import type { NewDocument } from "./MarkdownBody.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type { BlockChange } from "./MarkdownBlockModel.ts";
import type {
  CodeDrawingPort,
  CodeViewMeta,
  DrawnBlock,
  LibraryHost,
  LibraryPort,
  MarkdownDrawingPort,
  MarkdownLexers,
  MermaidDrawingPort,
  OpaqueLibrary,
  PlantUmlDrawingPort,
  PlantUmlStepInput,
  ScrollPort,
  Theme,
  ViewPort,
} from "../renderingPorts.ts";

type ModelChangedPort = {
  onModelChanged: (change: BlockChange) => void;
  onBlockSplitFailed: () => void;
  onDrawFailed: () => void;
  onCodeViewRecolored?: (metadata: CodeViewMeta) => void;
};

/**
 * Spec: 5.14.3, INV-47.
 * Summary: The class shall make the parts of the drawing side and hand each call on to the part that does it.
 * Why: ViewModeChrome owns the UI chrome and the DOM classList changes, so this class does not touch them.
 * Why: The class knows the outer parts by their ports only (renderingPorts.ts), and what is on screen as values it never looks into.
 */
export default class RendererOrchestrator implements LibraryHost {
  declare state: ApplicationState;
  declare theme: ChangeTheme;
  declare markdownBody: MarkdownBody;
  declare renderQueue: RenderQueue;
  declare place: KeepReadingPlace;
  declare diagrams: DrawDiagrams;
  declare rendering: RenderDocument;
  declare editing: EditMarkdownBody;
  declare viewKind: SwitchViewKind;
  declare redrawing: RedrawWithLibraries;
  declare markdownRenderer: MarkdownDrawingPort;
  declare sourceFileRenderer: CodeDrawingPort;

  /**
   * @param turn - the page's queue of events
   * @param libraries - the libraries that run on demand (INV-81); null: the renderers have them
   * @purity non-pure
   */
  constructor(
    state: ApplicationState,
    markdownRenderer: MarkdownDrawingPort,
    mermaidRenderer: MermaidDrawingPort,
    plantumlRenderer: PlantUmlDrawingPort,
    scrollManager: ScrollPort,
    view: ViewPort,
    sourceFileRenderer: CodeDrawingPort,
    turn: Pick<EventTurn, "transit" | "take">,
    libraries: LibraryPort | null = null,
  ) {
    this.state = state;
    this.theme = new ChangeTheme(state, view);
    this.markdownBody = new MarkdownBody((src) => this.markdownRenderer.lex(src), CONFIG.edit.undoMaxSteps);
    this.renderQueue = new RenderQueue(this.markdownBody);
    this.place = new KeepReadingPlace(scrollManager, markdownRenderer, view, this.markdownBody);
    this.diagrams = new DrawDiagrams(state, markdownRenderer, mermaidRenderer, plantumlRenderer, libraries, this.markdownBody);
    const { theme, markdownBody, renderQueue, place, diagrams } = this;
    this.rendering = new RenderDocument(
      state,
      { markdownRenderer, mermaidRenderer, scrollManager, view, sourceFileRenderer, libraries },
      { theme, body: markdownBody, queue: renderQueue, place, diagrams },
    );
    this.editing = new EditMarkdownBody(state, markdownRenderer, markdownBody, place, this.rendering);
    const { rendering } = this;
    this.viewKind = new SwitchViewKind(state, turn, { markdownRenderer, sourceFileRenderer, libraries }, { theme, body: markdownBody, place, rendering });
    this.redrawing = new RedrawWithLibraries(
      state,
      { markdownRenderer, mermaidRenderer, plantumlRenderer, sourceFileRenderer, libraries },
      { queue: renderQueue, place, diagrams, rendering, viewKind: this.viewKind },
    );
    this.markdownRenderer = markdownRenderer;
    this.sourceFileRenderer = sourceFileRenderer;
  }

  // Section: semi-pure-mutable

  /**
   * Spec: 11-g.
   * @purity semi-pure-mutable
   */
  isShownWithout(name: string): boolean {
    return this.redrawing.isShownWithout(name);
  }

  /**
   * Spec: 11-i.
   * @purity semi-pure-mutable
   */
  isInitialState(): boolean {
    return this.viewKind.isInitialState();
  }

  /**
   * Spec: 11-i.
   * @purity semi-pure-mutable
   */
  isCodeViewActive(): boolean {
    return this.viewKind.isCodeViewActive();
  }

  /**
   * Spec: INV-81 (3).
   * @purity semi-pure-mutable
   */
  createCodeViewCheck(): () => boolean {
    return this.viewKind.createCodeViewCheck();
  }

  /**
   * Spec: 5.14.3.
   * @purity semi-pure-mutable
   */
  getModel(): MarkdownBlockModel | null {
    return this.markdownBody.getModel();
  }

  /**
   * Spec: 5.14.3.
   * @purity semi-pure-mutable
   */
  getBody(): string {
    return this.markdownBody.getBody();
  }

  /**
   * Spec: INV-47.
   * @purity semi-pure-mutable
   */
  getBodyRevision(): number {
    return this.markdownBody.getBodyRevision();
  }

  /**
   * Spec: INV-55.
   * @purity semi-pure-mutable
   */
  getDocumentId(): number | null {
    return this.markdownBody.getDocumentId();
  }

  /**
   * Spec: INV-48.
   * @purity semi-pure-mutable
   */
  canUndo(): boolean {
    return this.markdownBody.canUndo();
  }

  /**
   * Spec: INV-48.
   * @purity semi-pure-mutable
   */
  canRedo(): boolean {
    return this.markdownBody.canRedo();
  }

  /**
   * Spec: INV-55, 5.14.11.
   * @purity semi-pure-mutable
   */
  prepareDocument(body: string, documentId: number | null): NewDocument {
    return this.markdownBody.prepareDocument(body, documentId);
  }

  /**
   * Spec: INV-47, INV-116.
   * @purity semi-pure-mutable
   */
  rendered(): Promise<void> {
    return this.renderQueue.rendered();
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall return what the file info shows of the code file, or null when there is none.
   * @purity semi-pure-mutable
   */
  codeFileMeta(): CodeViewMeta | null {
    return this.sourceFileRenderer.currentMeta();
  }

  /**
   * Spec: INV-46 (20), INV-80 (5).
   * @purity semi-pure-mutable
   */
  offsetsToHold(offset: number): number[] {
    return this.place.offsetsToHold(offset);
  }

  /**
   * Spec: INV-42, INV-62.
   * @purity semi-pure-mutable
   */
  planTableReplace(blockId: number, newRaw: string, base?: MarkdownBlockModel | null): TablePlan | null {
    return this.editing.planTableReplace(blockId, newRaw, base);
  }

  /**
   * Spec: INV-67, INV-71.
   * @purity semi-pure-mutable
   */
  textLexers(): MarkdownLexers {
    return this.editing.textLexers();
  }

  /**
   * Spec: INV-61.
   * @purity semi-pure-mutable
   */
  formatTableText(text: string): string {
    return this.editing.formatTableText(text);
  }

  /**
   * Spec: INV-74.
   * @purity semi-pure-mutable
   */
  readBlocksSource(firstId: number, lastId: number): string | null {
    return this.markdownBody.getModel()?.rangeSource(firstId, lastId) ?? null;
  }

  // Section: non-pure

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  handToRenderers(name: string, library: OpaqueLibrary | null) {
    this.redrawing.handToRenderers(name, library);
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  redrawShownWithout(name: string, step: "full" | "partial" | null): Promise<boolean> | null {
    return this.redrawing.redrawShownWithout(name, step);
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  showFailure(name: string) {
    this.redrawing.showFailure(name);
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  holdPlantUml(input: PlantUmlStepInput) {
    this.redrawing.holdPlantUml(input);
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  runPlantUmlStep(input: PlantUmlStepInput): Promise<void> {
    return this.redrawing.runPlantUmlStep(input);
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  runWaitingPlantUml() {
    this.redrawing.runWaitingPlantUml();
  }

  /**
   * Spec: 11-g, INV-23.
   * @purity non-pure
   */
  turnHeldPlantUmlToRender() {
    this.redrawing.turnHeldPlantUmlToRender();
  }

  /**
   * Spec: 11-i, 5.11.
   * @purity non-pure
   */
  takeInput(name: ViewInputName, press: Press, run: (action: ViewInputAction) => void): boolean {
    return this.viewKind.takeInput(name, press, run);
  }

  /**
   * Spec: INV-110 (1)(5).
   * @purity non-pure
   */
  loadMarkdown(text: string, theme: string, options: { isReload?: boolean } = {}): Promise<void> {
    return this.viewKind.loadMarkdown(text, theme, options);
  }

  /**
   * Spec: INV-31.
   * @purity non-pure
   */
  startEmptyDocument(): Promise<void> {
    return this.viewKind.startEmptyDocument();
  }

  /**
   * Spec: 5.17.3.
   * @purity non-pure
   */
  renderCodeView(file: File, text: string): Promise<CodeViewMeta | null> {
    return this.viewKind.renderCodeView(file, text);
  }

  /**
   * Spec: 5.8.
   * @purity non-pure
   */
  reloadCodeView(fileHandle: FileSystemFileHandle | null, readText: (file: File) => Promise<string | null>, canReplace: () => boolean): Promise<CodeViewMeta | null> {
    return this.viewKind.reloadCodeView(fileHandle, readText, canReplace);
  }

  /**
   * Spec: 11-i.
   * @purity non-pure
   */
  clear() {
    this.viewKind.clear();
  }

  /**
   * Spec: 5.1, INV-46.
   * @purity non-pure
   */
  holdReadingPosition(): () => void {
    return this.viewKind.holdReadingPosition();
  }

  /**
   * Spec: 11-m.
   * @purity non-pure
   */
  requestTheme(theme: Theme) {
    this.theme.requestTheme(theme);
  }

  /**
   * @param listener - ModelChangedPort
   * @purity non-pure
   */
  setModelChangedListener(listener: ModelChangedPort | null) {
    this.rendering.setListener(listener);
    this.editing.setListener(listener);
    this.redrawing.setListener(listener);
  }

  /**
   * Spec: INV-55, INV-47, 5.14.11.
   * @purity non-pure
   */
  takeDocument(next: NewDocument | null) {
    this.markdownBody.takeDocument(next);
  }

  /**
   * Spec: INV-43.
   * Summary: For a new document from another source, the method shall make GRSMD ask again before contacting the image hosts it names, while a reload and theme switches keep the consent.
   * @purity non-pure
   */
  resetExternalImageConsent() {
    this.markdownRenderer.resetExternalImageConsent();
  }

  /**
   * Spec: SC-27.
   * Summary: The method shall show another text of the code file where the view is (the edited text when edit mode ends).
   * @param text - LF text
   * @purity non-pure
   */
  showCodeText(text: string): CodeViewMeta | null {
    return this.sourceFileRenderer.showText(text);
  }

  /**
   * Spec: INV-90.
   * Summary: When the code file was saved, the method shall take the name of the written file for the view, and return its name, size and date for the file info.
   * @purity non-pure
   */
  showSavedCodeFile(file: File): CodeViewMeta | null {
    return this.sourceFileRenderer.takeSavedFile(file);
  }

  /**
   * Spec: 5.14.4.
   * @param body - left out: that of the document just taken, else state.markdownText
   * @purity non-pure
   */
  renderAll(body?: string): Promise<void> {
    return this.rendering.renderAll(body);
  }

  /**
   * Spec: 5.8.
   * @purity non-pure
   */
  reRender(theme: Theme): Promise<void> {
    return this.rendering.reRender(theme);
  }

  /**
   * Spec: 5.14.3.
   * @purity non-pure
   */
  holdBlock(blockId: number) {
    this.rendering.holdBlock(blockId);
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  releaseBlock() {
    this.rendering.releaseBlock();
  }

  /**
   * Spec: INV-47.
   * @purity non-pure
   */
  writeHeldInterior(blockId: number, write: () => void): boolean {
    return this.rendering.writeHeldInterior(blockId, write);
  }

  /**
   * Spec: INV-132.
   * @purity non-pure
   */
  drawNearDiagrams() {
    this.diagrams.drawNearDiagrams();
  }

  /**
   * Spec: INV-132 (6).
   * @purity non-pure
   */
  drawAllDiagrams(): Promise<void> {
    return this.diagrams.drawAllDiagrams();
  }

  /**
   * Spec: INV-132 (6), INV-139.
   * @purity non-pure
   */
  showDiagramsForPaper(textWidthPx: number): () => void {
    return this.diagrams.showDiagramsForPaper(textWidthPx);
  }

  /**
   * Spec: INV-132 (5).
   * @purity non-pure
   */
  drawDiagramsIn(element: DrawnBlock): Promise<boolean> {
    return this.diagrams.drawDiagramsIn(element);
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  prepareBlock(blockId: number, newRaw: string) {
    this.editing.prepareBlock(blockId, newRaw);
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  prepareInsert(raw: string, at: InsertPlace) {
    this.editing.prepareInsert(raw, at);
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  takePreparedBody() {
    this.editing.takePreparedBody();
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  takeTableBody(change: TablePlan) {
    this.editing.takeTableBody(change);
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  finishTakenBody() {
    this.editing.finishTakenBody();
  }

  /**
   * Spec: 5.14.3, INV-48.
   * @purity non-pure
   */
  commitBlock(blockId: number, newRaw: string, anchor?: CapturedAnchor | null): Promise<void> {
    return this.editing.commitBlock(blockId, newRaw, anchor);
  }

  /**
   * Spec: INV-74.
   * @purity non-pure
   */
  deleteBlocks(firstId: number, lastId: number): Promise<void> {
    return this.editing.deleteBlocks(firstId, lastId);
  }

  /**
   * Spec: INV-80.
   * @purity non-pure
   */
  replaceBody(body: string, offset: number, newOffset?: number): Promise<void> {
    return this.editing.replaceBody(body, offset, newOffset);
  }

  /**
   * Spec: INV-62.
   * @purity non-pure
   */
  replaceTableBlock(blockId: number, change: TablePlan | null): Promise<void> {
    return this.editing.replaceTableBlock(blockId, change);
  }

  /**
   * Spec: INV-52.
   * @purity non-pure
   */
  insertBlock(raw: string, at: InsertPlace): ReturnType<EditMarkdownBody["insertBlock"]> {
    return this.editing.insertBlock(raw, at);
  }

  /**
   * Spec: INV-48.
   * @purity non-pure
   */
  undoLastCommit(): Promise<void> {
    return this.editing.undoLastCommit();
  }

  /**
   * Spec: INV-48.
   * @purity non-pure
   */
  redoLastCommit(): Promise<void> {
    return this.editing.redoLastCommit();
  }

  /**
   * Spec: INV-52.
   * @purity non-pure
   */
  insertAfter(blockId: number | null, raw: string): Promise<void> {
    return this.insertBlock(raw, { afterBlockId: blockId }).rendering;
  }

  /**
   * Spec: INV-46.
   * @purity non-pure
   */
  retargetPendingAnchor(blockId: number, offsetTop?: number) {
    this.place.retargetPendingAnchor(blockId, offsetTop);
  }

  /**
   * Spec: INV-46.
   * @purity non-pure
   */
  keepJump(target: DrawnBlock, blockTop?: number) {
    this.place.keepJump(target, blockTop);
  }
}
