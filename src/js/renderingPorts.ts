// Spec: 3.1, 3.2, 5.16.
// Summary: The module shall hold the ports of the drawing use cases (drawingSide.ts), types only, which the adapters implement and main.ts wires.
// Why: The use case names what it needs in its own words, so its code imports no adapter and no part of the screen.
// Why: The methods are written as methods, because TypeScript then lets an adapter name the elements that a port keeps opaque.

import type MarkdownBlockModel from "./classes/MarkdownBlockModel.ts";
import type { BlockLinks, MarkdownBlock } from "./classes/MarkdownBlockModel.ts";
import type { DocumentToken, DocumentTokens } from "./documentTokens.ts";

/** Summary: The type shall stand for something on screen (a block, a diagram, a range), which the use case hands on and never looks into. */
export type DrawnBlock = object;

/** Summary: The type shall stand for the place being read, which only the scroll side looks into. */
type ReadPlace = object;

/** Summary: The type shall stand for a library, which only the renderers look into. */
export type OpaqueLibrary = object;

export type Theme = "light" | "dark";

/** Spec: INV-23. */
export type PlantUmlMode = "consent" | "placeholder";

/** Summary: The type shall map a theme to the sources of the diagrams that wait for [Render]. */
export type KeptForRender = Map<string, Set<string>>;

/** Spec: INV-67, INV-71. */
export interface MarkdownLexers {
  lexBlocks: (src: string) => DocumentTokens;
  lexInline: (src: string) => DocumentToken[];
  lexFull: (src: string) => DocumentTokens;
  walkTokens: (tokens: DocumentToken[], fn: (token: DocumentToken) => void) => void;
}

/** Summary: MarkdownRenderer shall implement the port. */
export interface MarkdownDrawingPort {
  lex(src: string): DocumentTokens;
  lexInline(src: string, links?: BlockLinks): DocumentToken[];
  lexFull(src: string): DocumentTokens;
  walkTokens(tokens: DocumentToken[], fn: (token: DocumentToken) => void): void;
  renderBlocks(model: MarkdownBlockModel): void;
  replaceBlocks(renderedModel: MarkdownBlockModel, currentModel: MarkdownBlockModel, keepBlockId?: number | null): DrawnBlock[];
  redrawBlocks(model: MarkdownBlockModel, keepBlockId?: number | null): DrawnBlock[];
  keepShownBlocks(): DrawnBlock[];
  putBackBlocks(blocks: DrawnBlock[]): void;
  stillShown(blocks: DrawnBlock[]): DrawnBlock[];
  getBlockElement(blockId: number | null): DrawnBlock | null;
  findBlockIdAt(place: DrawnBlock | null): number | null;
  markWrittenInPlace(block: Readonly<MarkdownBlock>, links: BlockLinks): void;
  isStale(blockId: number): boolean;
  hasPendingMath(): boolean;
  hasPendingHighlight(): boolean;
  highlightPending(): void;
  missingLibraries(): string[];
  forgetMissingLibraries(): void;
  useLibrary(name: string, library: OpaqueLibrary | null): void;
}

/**
 * Summary: MermaidRenderer shall implement the port.
 * Summary: A root that is left out shall be the whole preview.
 */
export interface MermaidDrawingPort {
  render(theme: string, root?: DrawnBlock | DrawnBlock[], heights?: number[], onPlaced?: () => void): Promise<void>;
  renderLoading(theme: string): Promise<void>;
  drawNearest(theme: string): Promise<boolean>;
  drawIn(theme: string, element: DrawnBlock): Promise<boolean>;
  drawAll(theme: string): Promise<void>;
  showOnPaper(isScreenDark: boolean, textWidthPx: number): () => void;
  diagramHeights(): number[];
  hasLoadingBoxes(): boolean;
  showLoadFailed(): void;
  missingLibraries(): string[];
  forgetMissingLibraries(): void;
  useLibrary(name: string, library: OpaqueLibrary | null): void;
}

/**
 * Summary: PlantUMLRenderer shall implement the port.
 * Summary: A root that is left out shall be the whole preview.
 */
export interface PlantUmlDrawingPort {
  render(theme: string, root?: DrawnBlock | DrawnBlock[], mode?: PlantUmlMode, keepRender?: KeptForRender | null): Promise<void>;
  hold(theme: string, root?: DrawnBlock | DrawnBlock[], mode?: PlantUmlMode, keepRender?: KeptForRender | null): void;
  heldForRender(): KeptForRender;
  runWaiting(): Promise<boolean>;
  turnHeldToRender(): void;
}

/**
 * Spec: 11-g.
 * Summary: PlantUMLRenderer shall implement the port.
 */
export interface LibraryTakerPort {
  /** Summary: The method shall take a library that has run, and leave alone one that the renderer does not use. */
  useLibrary(name: string, library: OpaqueLibrary | null): void;
}

export interface CodeViewMeta {
  fileName: string;
  fileSize: number;
  lineCount: number;
  language: string;
  updatedAtStr: string;
}

/**
 * Spec: INV-81 (3).
 * Summary: The type shall be told what the code view shows, once, right when it has drawn, and never when nothing is shown: another document came during a wait, there is no file to reload, or a reload stopped (its reader gave no text, the text may not be replaced, or an editor opened during a wait).
 * Why: An editor that the user opened while render waited keeps its place, so render tells then without a drawing.
 */
export type CodeViewShown = (metadata: CodeViewMeta) => void;

/** Summary: SourceFileRenderer shall implement the port. */
export interface CodeDrawingPort {
  render(file: File, isCurrent: () => boolean, text: string, onShown: CodeViewShown): Promise<void>;
  reload(fileHandle: FileSystemFileHandle | null, isCurrent: () => boolean, readText: (file: File) => Promise<string | null>, onShown: CodeViewShown): Promise<void>;
  showText(text: string): void;
  takeSavedFile(file: File): void;
  currentMeta(): CodeViewMeta | null;
  recolor(): void;
  stopColoring(): void;
  isWaitingForHljs(): boolean;
  missingLibraries(): string[];
  forgetMissingLibraries(): void;
  useLibrary(name: string, library: OpaqueLibrary | null): void;
  destroy(): void;
}

/** Summary: The type shall hold a block by its number among the blocks on screen, with the top it has there. */
export type ShownPlace = { element: DrawnBlock; index: number; count: number; offsetTop: number };

export type PlaceHold = { follow: () => void; stop: () => void };

/** Summary: ScrollMemento shall implement the port. */
export interface ScrollPort {
  readScrollTop(): number;
  restore(pos: number): void;
  isPulledBackFrom(pos: number): boolean;
  shownTopEdge(): number;
  watchUserMoves(onMoved?: (block: DrawnBlock, blockTop: number) => void): { place: () => ReadPlace | null; stop: () => void };
  captureBlockPlace(): ShownPlace | null;
  captureShownBlocks(): ShownPlace[];
  holdPlace(kept: ShownPlace | null): PlaceHold;
  letGoOfPlace(butJump?: boolean): void;
  captureAnchor(element: DrawnBlock | null): { offsetTop: number } | null;
  restoreAnchor(anchor: { offsetTop: number } | null, element: DrawnBlock | null): void;
  captureReadingAnchor(): ReadPlace | null;
  restoreReadingAnchor(saved: ReadPlace | null): void;
  capturePlaceAt(top: number): ReadPlace | null;
  movedBy(saved: ReadPlace | null): number;
}

/** Summary: The type shall hold a caret's place in what is drawn: the characters before it, and whether a space comes between. */
export type LinePlace = { count: number; isAfterSpace: boolean };

/** Summary: main.ts shall make the port from the functions for the page and for the drawn text. */
export interface ViewPort {
  applyTheme(theme: Theme): void;
  waitForStable(): Promise<unknown>;
  placeOfLine(line: { offset: number; sourceOffset: number }, element: DrawnBlock, source: string, type: string | null): LinePlace | null;
  anchorMovedToCaretLine(anchor: { offsetTop: number; line?: { offset: number } }, element: DrawnBlock, place: LinePlace | null): { offsetTop: number } | null;
}

/**
 * Spec: 11-g.
 * Summary: A root that is left out shall be the whole preview.
 */
export type PlantUmlStepInput = {
  theme: string;
  root?: DrawnBlock | DrawnBlock[];
  mode: PlantUmlMode;
  keepRender?: KeptForRender | null;
};

/**
 * Spec: 11-g.
 * Summary: LibraryLoader shall implement the port.
 */
export interface LibraryPort {
  dispatch(name: string, event: string, input?: { step?: "full" | "partial" | null }): Promise<boolean>;
  dispatchPage(event: string, input?: Partial<PlantUmlStepInput>): Promise<boolean>;
}

/**
 * Spec: 11-g.
 * Summary: The port shall be the drawing side as the loader calls it (RedrawWithLibraries implements it).
 */
export interface LibraryHost {
  isShownWithout: (name: string) => boolean;
  handToRenderers: (name: string, library: OpaqueLibrary | null) => void;
  redrawShownWithout: (name: string, step: "full" | "partial" | null) => Promise<boolean> | null;
  showFailure: (name: string) => void;
}

/**
 * Spec: 11-g.
 * Summary: The port shall be what the loader calls for the PlantUML step (AskToSendDiagrams implements it).
 */
export interface DiagramSendingPort {
  holdPlantUml: (input: PlantUmlStepInput) => void;
  runPlantUmlStep: (input: PlantUmlStepInput) => Promise<unknown>;
  runWaitingPlantUml: () => void;
  turnHeldPlantUmlToRender: () => void;
}
