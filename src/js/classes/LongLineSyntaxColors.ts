import { CONFIG } from "../config.ts";
import { lineFeedsIn } from "../caretMatching.ts";
import { indexRange } from "../ranges.ts";
import { CHUNK_CLASS, COLOR_GROUPS, TOKENS_ATTRIBUTE, editedTokens, layerLineHtml, tokensByLine, tokensFromJson, tokensJson } from "../longLineTokens.ts";

// Spec: INV-86 (e).
// Why: A span a token leaves the layer up to 69 px off the textarea's one box in Chromium (spec 5.19.12), so the colors are ranges, not spans.
// Why: Ranges are made only near the screen, because over a whole 30 KB line they took 420 ms a frame in Chromium, and 87 of them in one text node 885 ms in WebKit

const HIGHLIGHT_PREFIX = "grsmd-code-";

/**
 * @purity semi-pure-mutable
 * @returns [group, start, end]
 */
function readTokens(chunk: Element): number[][] {
  return tokensFromJson(chunk.getAttribute(TOKENS_ATTRIBUTE));
}

/**
 * @purity semi-pure-mutable
 * @param at - the place of the edit
 * @param length - the chunk's characters before the edit
 */
function isContinuedInNextChunk(chunk: Element, group: number, at: number, length: number): boolean {
  if (at !== length) return false;
  const next = chunk.nextSibling;
  if (next?.nodeType !== Node.ELEMENT_NODE || !(next as Element).classList.contains(CHUNK_CLASS)) return false;
  const [firstToken] = readTokens(next as Element);
  return firstToken !== undefined && firstToken[0] === group && firstToken[1] === 0;
}

/**
 * Why: a chunk holds no line feed, so the text and the other spans between chunks tell the lines
 * @purity semi-pure-mutable
 * @param elements - the blocks, in order
 */
function readChunksByLine(elements: Element[]): { chunk: Element; lineIndex: number; chunkIndex: number }[] {
  const places: { chunk: Element; lineIndex: number; chunkIndex: number }[] = [];
  let lineIndex = 0;
  let chunkIndex = 0;
  for (const block of elements) {
    for (const node of block.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE && (node as Element).classList.contains(CHUNK_CLASS)) {
        places.push({ chunk: node as Element, lineIndex, chunkIndex: chunkIndex++ });
        continue;
      }
      const feeds = lineFeedsIn(node.textContent as string);
      if (feeds === 0) continue;
      lineIndex += feeds;
      chunkIndex = 0;
    }
  }
  return places;
}

/**
 * @purity semi-pure-mutable
 * @returns the chunk and the elements after it, count of them in all
 */
function readNextChunks(chunk: Element, count: number): Element[] {
  const chunks = [chunk];
  for (let next = chunk.nextElementSibling; next && chunks.length < count; next = next.nextElementSibling) chunks.push(next);
  return chunks;
}

// Section: non-pure

/**
 * @purity non-pure
 * @param tokens - [group, start, end]
 */
function writeTokens(chunk: Element, tokens: number[][]) {
  chunk.setAttribute(TOKENS_ATTRIBUTE, tokensJson(tokens));
}

/**
 * Spec: INV-86 (e).
 * @purity non-pure
 */
function cutAtLineFeeds(chunk: Element) {
  const node = chunk.firstChild as Text | null;
  if (!node || !node.data.includes("\n")) return;
  const texts = node.data.split("\n");
  const starts = [];
  const ends = [];
  let at = 0;
  for (const text of texts) {
    starts.push(at);
    ends.push(at + text.length);
    at += text.length + 1;
  }
  const tokens = tokensByLine(readTokens(chunk), starts, ends);
  // Why: One argument however many line feeds, because jsdom overflows its stack at 92,000 arguments.
  const after = document.createDocumentFragment();
  for (const lineIndex of indexRange(1, texts.length)) {
    const part = document.createElement("span");
    part.className = CHUNK_CLASS;
    part.textContent = texts[lineIndex];
    writeTokens(part, tokens[lineIndex]);
    after.append("\n", part);
  }
  node.data = texts[0];
  writeTokens(chunk, tokens[0]);
  chunk.after(after);
}

/**
 * Spec: INV-86 (e).
 * Why: a scroll runs this in its own task, before the frame, so no frame shows a chunk uncolored, whichever element scrolls
 */
export default class LongLineSyntaxColors {
  declare _layer: HTMLElement;
  declare _chunks: HTMLCollectionOf<Element>;
  declare _graphemes: Intl.Segmenter;
  declare _highlights: Map<number, Highlight>;
  declare _coloredChunks: Map<Element, { group: number; range: StaticRange }[]>;
  declare _frame: number;
  declare _onFrame: () => void;
  declare _onViewChanged: () => void;

  /**
   * @purity non-pure
   * @param layer - holds the chunks
   */
  constructor(layer: HTMLElement) {
    this._layer = layer;
    this._chunks = layer.getElementsByClassName(CHUNK_CLASS); // Why: live, and only its length is read
    this._graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    this._highlights = new Map(); // Why: registered only while it has ranges: a registered one costs every text box a look (40 KB of lines: WebKit 19 -> 73 ms a frame)
    this._coloredChunks = new Map();
    // Summary: The field shall hold the id of the frame asked for, where 0 means that none is waiting.
    this._frame = 0;
    /** @purity non-pure */
    this._onFrame = () => {
      this._frame = 0;
      this.colorNearScreen();
    };
    /** @purity non-pure */
    this._onViewChanged = () => this.colorNearScreen();
    document.addEventListener("scroll", this._onViewChanged, { capture: true, passive: true });
    window.addEventListener("resize", this._onViewChanged);
  }

  // Section: semi-pure-mutable

  /**
   * @purity semi-pure-mutable
   * @returns the browser colors by CSS Custom Highlights (Safari: 17.2)
   */
  static isSupported(): boolean {
    return Boolean(globalThis.CSS?.highlights) && typeof Highlight === "function" && typeof StaticRange === "function" && typeof Intl.Segmenter === "function";
  }

  /**
   * Spec: INV-86 (e).
   * @purity semi-pure-mutable
   * @param html - a line's highlight.js HTML
   */
  makeLayerLine(html: string): string {
    return layerLineHtml(html, this._graphemes);
  }

  /**
   * Spec: INV-86 (e).
   * @purity semi-pure-mutable
   * @param elements - the blocks, in order
   * @returns the colored chunks: a line, from the first block's first line -> the chunks' places in it
   */
  readColoredPlaces(elements: Element[]): Map<number, Set<number>> {
    const coloredPlaces: Map<number, Set<number>> = new Map();
    if (this._chunks.length === 0) return coloredPlaces;
    for (const { chunk, lineIndex, chunkIndex } of readChunksByLine(elements)) {
      if (!this._coloredChunks.has(chunk)) continue;
      if (!coloredPlaces.has(lineIndex)) coloredPlaces.set(lineIndex, new Set());
      (coloredPlaces.get(lineIndex) as Set<number>).add(chunkIndex);
    }
    return coloredPlaces;
  }

  // Section: non-pure

  /**
   * Spec: INV-86 (e).
   * @purity non-pure
   */
  colorNearScreen() {
    // Spec: INV-148.
    // Why: The JSON window already chose the pieces by their recorded positions.
    if (this._layer.classList.contains("code-edit-json-window")) return;
    const { chunkMarginXPx: marginXPx, chunkMarginYPx: marginYPx } = CONFIG.codeEdit;
    const chunks = this._layer.querySelectorAll(`.${CHUNK_CLASS}`); // Why: A list is made once, because jsdom walks a live one again at each item.
    const nearFlags = [];
    for (const chunk of chunks) {
      const { left, right, top, bottom } = chunk.getBoundingClientRect();
      const isNearScreen = right > -marginXPx && left < window.innerWidth + marginXPx && bottom > -marginYPx && top < window.innerHeight + marginYPx;
      nearFlags.push(isNearScreen);
    }
    for (const [index, chunk] of chunks.entries()) {
      if (nearFlags[index]) this._color(chunk);
      else this._uncolor(chunk);
    }
  }

  /**
   * Spec: INV-86 (e).
   * Why: a frame callback runs before the paint, and the places it reads are the layout that frame needs anyway
   * @purity non-pure
   */
  colorNearScreenSoon() {
    if (this._chunks.length === 0 || this._frame !== 0) return;
    this._frame = requestAnimationFrame(this._onFrame);
  }

  /**
   * Spec: INV-86 (e).
   * @purity non-pure
   * @param elements - the blocks, in order
   */
  releaseChunks(elements: Element[]) {
    if (this._chunks.length === 0) return;
    for (const { chunk } of readChunksByLine(elements)) this._uncolor(chunk);
  }

  /**
   * Spec: INV-86 (e).
   * @purity non-pure
   * @param elements - the blocks, in order
   * @param coloredPlaces - from readColoredPlaces
   * @param edit - the lines the edit replaced and those it made, from the first block's first line
   */
  recolorChunks(
    elements: Element[],
    coloredPlaces: Map<number, Set<number>>,
    { first, replaced, added }: { first: number; replaced: number; added: number },
  ) {
    for (const { chunk, lineIndex, chunkIndex } of readChunksByLine(elements)) {
      const oldLineIndex = lineIndex < first ? lineIndex : lineIndex - added + replaced;
      const isMadeByEdit = lineIndex >= first && lineIndex < first + added;
      if (isMadeByEdit || coloredPlaces.get(oldLineIndex)?.has(chunkIndex)) this._color(chunk);
    }
  }

  /**
   * Why: a chunk's open tag would be carried to the next line, among its text, if a chunk spanned two lines
   * @purity non-pure
   */
  noteEdit(node: Text, at: number, removed: number, inserted: number) {
    const chunk = node.parentElement;
    if (!chunk?.classList.contains(CHUNK_CLASS)) return;
    const hadColor = this._coloredChunks.has(chunk);
    this._uncolor(chunk);
    const oldTokens = readTokens(chunk);
    const tokens = editedTokens(oldTokens, at, removed, inserted);
    // Why: A word cut in two goes on in the next chunk, so a character typed at the cut belongs to the word and the token end moves on by the inserted length.
    const last = tokens.at(-1);
    const isTypedAtWordCut = last && last[2] === at && inserted > 0 && removed === 0 && isContinuedInNextChunk(chunk, last[0], at, node.data.length - inserted);
    if (isTypedAtWordCut) last[2] += inserted;
    writeTokens(chunk, tokens);
    const partCount = lineFeedsIn(node.data) + 1;
    cutAtLineFeeds(chunk);
    if (hadColor) for (const part of readNextChunks(chunk, partCount)) this._color(part);
  }

  /**
   * @purity non-pure
   */
  colorAll() {
    for (const chunk of this._layer.querySelectorAll(`.${CHUNK_CLASS}`)) this._color(chunk);
  }

  /**
   * @purity non-pure
   */
  clear() {
    for (const chunk of [...this._coloredChunks.keys()]) this._uncolor(chunk);
  }

  /**
   * @purity non-pure
   */
  stop() {
    document.removeEventListener("scroll", this._onViewChanged, { capture: true });
    window.removeEventListener("resize", this._onViewChanged);
    cancelAnimationFrame(this._frame);
    this._frame = 0;
    this.clear();
  }

  /** @purity non-pure */
  _color(chunk: Element) {
    if (this._coloredChunks.has(chunk)) return;
    const node = chunk.firstChild as Text | null;
    if (!node) return;
    const ranges = [];
    for (const [group, start, end] of readTokens(chunk)) {
      const range = new StaticRange({ startContainer: node, startOffset: start, endContainer: node, endOffset: Math.min(end, node.data.length) });
      this._registerHighlight(group);
      (this._highlights.get(group) as Highlight).add(range);
      ranges.push({ group, range });
    }
    this._coloredChunks.set(chunk, ranges);
  }

  /** @purity non-pure */
  _uncolor(chunk: Element) {
    for (const { group, range } of this._coloredChunks.get(chunk) ?? []) {
      const highlight = this._highlights.get(group) as Highlight;
      highlight.delete(range);
      if (highlight.size > 0) continue;
      CSS.highlights.delete(HIGHLIGHT_PREFIX + COLOR_GROUPS[group][0]);
      this._highlights.delete(group);
    }
    this._coloredChunks.delete(chunk);
  }

  /** @purity non-pure */
  _registerHighlight(group: number) {
    if (this._highlights.has(group)) return;
    const highlight = new Highlight();
    highlight.priority = -1; // Why: The priority -1 puts the colors under Find's marks and the IME's underline, so those stay visible.
    CSS.highlights.set(HIGHLIGHT_PREFIX + COLOR_GROUPS[group][0], highlight);
    this._highlights.set(group, highlight);
  }
}
