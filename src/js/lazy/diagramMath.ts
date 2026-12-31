// Spec: 5.28.6, INV-135 (9).
// Summary: The module shall draw the formulas ($$...$$) in the labels of a diagram with KaTeX, as shapes of the picture.
// Why: Mermaid's own part for formulas brings MathJax (690 kB packed), and GRSMD has KaTeX and its fonts already.
// Why: Mermaid gives each formula of a label to box() while it lays the diagram out, so the boxes and lines leave the right room.

import { resolveLimits } from "@mermaid-js/core/limits";
import { checkCssColor, esc, pathBuilder } from "@mermaid-js/core/svg";
import { DEFAULT_FONT_FAMILY, decodeEntities, tableMeasurer } from "@mermaid-js/core/text";
import { FILLERS, FORMULA_DELIMITER, MARK, markFormulas, markOf, withSources } from "../diagramFormulaMarks.ts";
import { layOutFormula, workBudget } from "../formulaLayout.ts";
import { readGlyphs } from "../glyphFont.ts";
import { drawMarkedLabels } from "./markedLabels.ts";
import type { HookContext } from "@mermaid-js/core";
import type { SvgTree } from "@mermaid-js/core/svg";
import type { InlineBox, InlinePairProvider, InlinePatternProvider, SvgFragment } from "@mermaid-js/core/text";
import type { MermaidPlugin } from "mermaid";
import type { MarkedFormula } from "../diagramFormulaMarks.ts";
import type { FormulaPort } from "../libraryPorts.ts";
import type { FormulaShapes, Shape, SpendWork } from "../formulaLayout.ts";
import type { Glyph } from "../glyphFont.ts";
import type { LabelRoom } from "./markedLabels.ts";
import { pictureTooLong } from "./mermaidSizes.ts";
import type { Step } from "../outlineShapes.ts";

/**
 * Spec: INV-135 (9).
 * Why: A drawing cannot be stopped, so what its formulas may hold is limited; a formula of a label has some dozens of characters.
 */
export const FORMULA_LIMITS = Object.freeze({ formulaLength: 1000, drawingLength: 5000, drawingWork: 160_000, sizeEm: 200 });

const LINE_GAP_PX = 2; // Why: The boxes of two lines touch each other, and with them the foot of one fraction and the head of the next.
const ARROW_GAP_PX = 6; // Why: Mermaid puts a message right on its arrow, and the foot of a fraction would touch the line.
const NOT_ASCII = /[^\x20-\x7e]/;
const FORMULA_SCALE = 1.5; // Why: A formula in the text of a document has the same size against the letters around it (#preview .katex, style.css).
const WRONG_COLOR = "#e5484d"; // Why: KaTeX's own red (#cc0000) is hard to read on the dark boxes; this one stands out on both (3.4 : 1 or more).
const WRONG_COLUMNS = 40;
const WRONG_LINE = new RegExp(`.{1,${WRONG_COLUMNS}}`, "gsu");
const WRONG_LINES = 5;

const NO_FORMULAS: FormulaPort = Object.freeze({
  /**
   * @throws {Error} always: KaTeX could not run
   * @purity pure
   */
  treeOf: () => {
    throw new Error("KaTeX is not there");
  },
  /** @purity pure */
  fontOf: () => new Uint8Array(),
});

type PathBuilder = ReturnType<typeof pathBuilder>;

/** @purity pure */
const paintOf = (color: string | null) => (color === null ? {} : { fill: checkCssColor(color) });

/**
 * Why: The source of the formula is what a screen reader says for the shapes.
 * @purity pure
 */
const boxOf = (tex: string, size: Omit<InlineBox, "node">, children: SvgFragment[]): InlineBox => ({ ...size, node: { tag: "g", attrs: { role: "math", "aria-label": tex }, children } });

/**
 * Why: "&lt;" and "#lt;" are how mermaid writes the characters that it reads as its own, so a formula can hold them too.
 * @purity pure
 */
const decoded = (tex: string) => tex.replace(/[&#]#?(lt|gt|amp|quot|\d{2,});/g, (_, name: string) => decodeEntities(/\d/.test(name) ? `&#${name};` : `&${name};`));

/** Summary: The type shall be a formula that was laid out: its shapes, or null when it cannot be drawn, and the work that it took. */
type KnownFormula = { shapes: FormulaShapes | null; work: number };

/**
 * Summary: The function shall return the shapes as parts of the picture, the outlines of one color that follow each other as one path.
 * @purity pure
 */
function fragmentsOf(shapes: Shape[], px: number, top: number): SvgFragment[] {
  const parts: SvgFragment[] = [];
  let path = pathBuilder();
  for (const [index, shape] of shapes.entries()) {
    if (shape.kind === "text") {
      parts.push({ tag: "text", attrs: { x: shape.x * px, y: top + shape.y * px, "font-size": shape.size * px, ...paintOf(shape.color) }, children: [shape.text] });
      continue;
    }
    for (const step of shape.steps) addStep(path, step, px, top);
    const next = shapes[index + 1];
    const isPathOpen = next?.kind === "outline" && next.color === shape.color;
    if (isPathOpen) continue;
    parts.push({ tag: "path", attrs: { d: path.done(), ...paintOf(shape.color) } });
    path = pathBuilder();
  }
  return parts;
}

/** @purity pure */
function boxOfShapes(tex: string, { width, height, depth, shapes }: FormulaShapes, px: number, gap: number): InlineBox {
  const baseline = height * px + gap;
  return boxOf(tex, { width: width * px, height: baseline + depth * px + gap, baseline }, fragmentsOf(shapes, px, baseline));
}

/**
 * Summary: The function shall return the source of a formula that cannot be drawn, in red, as GRSMD shows a wrong formula in the text.
 * @purity semi-pure-mutable
 */
function boxOfSource(tex: string, { font, measurer, metrics }: LabelRoom): InlineBox {
  const lines = tex.trim().match(WRONG_LINE) ?? [""];
  const shown = lines.length > WRONG_LINES ? [...lines.slice(0, WRONG_LINES - 1), "..."] : [...lines];
  const lineHeight = metrics.ascent + metrics.descent;
  const texts = shown.map((text, index): SvgFragment => ({ tag: "text", attrs: { x: 0, y: metrics.ascent + index * lineHeight, "font-size": font.size, ...paintOf(WRONG_COLOR) }, children: [text] }));
  return boxOf(tex, { width: Math.max(...shown.map((text) => measurer.width(text, font, 0))), height: lineHeight * shown.length, baseline: metrics.ascent }, texts);
}

// Section: non-pure

/**
 * Summary: The function shall write one step at its place in the picture.
 * @purity non-pure
 */
function addStep(path: PathBuilder, { kind, points }: Step, px: number, top: number) {
  const [a, b, c, d, e, f] = points.map((value, index) => value * px + (index % 2 === 0 ? 0 : top));
  if (kind === "M") path.moveTo(a, b);
  else if (kind === "L") path.lineTo(a, b);
  else if (kind === "Q") path.quadTo(a, b, c, d);
  else if (kind === "C") path.curveTo(a, b, c, d, e, f);
  else path.close();
}

/** Summary: The class shall lay out the formulas of the diagrams, and count what those of one drawing hold together. */
export default class DiagramMath {
  declare _formulas: FormulaPort;
  declare _fonts: Map<string, Map<number, Glyph>>;
  declare _marked: MarkedFormula[];
  declare _drawnLength: number;
  declare _fitting: Map<string, boolean>;
  declare _spendLayout: SpendWork;
  declare _spendLayoutAgain: SpendWork;
  declare _spendPlace: SpendWork;
  declare _known: Map<string, KnownFormula>;
  declare _places: Map<MarkedFormula, { asked: number; drawn: number }>;

  /** @purity non-pure */
  constructor() {
    this._formulas = NO_FORMULAS;
    this._fonts = new Map(); // Why: A font is read once, when a formula first needs it.
    this.startDrawing("", 0);
  }

  // Section: pure

  /**
   * Summary: The method shall return the part of mermaid that takes the formulas out of the labels.
   * @purity pure
   */
  plugin(): MermaidPlugin {
    const marks: InlinePatternProvider = {
      pattern: MARK,
      /** @purity non-pure */
      box: (mark, request) => this._boxOfMark(Number(MARK.exec(mark)?.[1]), request),
    };
    // Why: A formula of several lines, and one in a text that is not marked, still stands between its delimiters.
    const pairs: InlinePairProvider = {
      open: FORMULA_DELIMITER,
      close: FORMULA_DELIMITER,
      /** @purity non-pure */
      box: (tex, request) => this._box({ source: tex, tex, isLow: false, isOverArrow: false, uses: Infinity, copies: 1 }, request),
    };
    /** @purity non-pure */
    const postRender = (tree: SvgTree, context: HookContext) => {
      // Why: Without a formula, a mark is a text that the diagram itself holds.
      if (this._marked.length > 0) drawMarkedLabels(tree, context, (index, room) => this._boxOfMark(index, room) ?? null);
    };
    return { kind: "extension", id: "math", inline: [marks, pairs], postRender } as MermaidPlugin;
  }

  // Section: semi-pure-mutable

  /**
   * Summary: The method shall put the formulas as written in place of the marks that are left in the picture, in its attributes and in a text that no part of mermaid gives a formula.
   * Why: Mermaid has looked at the length of the picture before, and a mark is far shorter than a long formula.
   * @throws {LimitError} the picture gets longer than mermaid allows
   * @purity semi-pure-mutable
   */
  finishDrawing(svg: string): string {
    const { maxOutputLength } = resolveLimits();
    let length = svg.length;
    /** @purity non-pure */
    const written = (source: string) => {
      const text = esc(source); // Why: esc() also drops the characters that no XML may hold.
      length += text.length;
      if (length > maxOutputLength) throw pictureTooLong();
      return text;
    };
    return withSources(svg, this._marked, written);
  }

  // Section: non-pure

  /** @purity non-pure */
  useFormulas(formulas: FormulaPort) {
    this._formulas = formulas;
  }

  /**
   * Summary: The method shall return the text of a diagram for mermaid, with a mark in place of each formula.
   * Why: A diagram can hold other diagrams, so what a drawing holds is counted over all of them.
   * @param mostLength - how long a text mermaid takes
   * @purity non-pure
   */
  startDrawing(text: string, mostLength: number): string {
    this._drawnLength = 0;
    this._fitting = new Map();
    this._spendLayout = workBudget(FORMULA_LIMITS.drawingWork); // Why: This limits the time.
    this._spendLayoutAgain = workBudget(FORMULA_LIMITS.drawingWork); // Why: A formula with letters that KaTeX lacks is laid out once more for the font of the diagram, and must not take the room of the other formulas for that.
    this._spendPlace = workBudget(FORMULA_LIMITS.drawingWork); // Why: This limits the size of the picture, into which a formula comes once for each of its places.
    this._known = new Map();
    this._places = new Map();
    const marked = markFormulas(text, (formula) => this._fillerOf(formula), mostLength);
    this._marked = marked.formulas;
    return marked.text;
  }

  /**
   * @returns undefined for a mark of no formula, which only the text of the diagram can hold
   * @purity non-pure
   */
  _boxOfMark(index: number, room: LabelRoom): InlineBox | undefined {
    const formula = this._marked[index];
    return formula && this._box(formula, room);
  }

  /**
   * Summary: The method shall return the fillers that make a mark as wide as its formula.
   * Why: The widths of the two ends, a digit and a filler are those of the letters in mermaid's own table.
   * @purity non-pure
   */
  _fillerOf(formula: MarkedFormula): string {
    const font = { family: DEFAULT_FONT_FAMILY, size: 1, weight: 400 };
    const { shapes } = this._layOutOnce(formula, { font, measurer: tableMeasurer, metrics: tableMeasurer.metrics(font) });
    if (!shapes) return FILLERS.wide.repeat(Math.min(formula.tex.length, WRONG_COLUMNS));
    const [empty, wide, narrow] = [markOf(0), FILLERS.wide, FILLERS.narrow].map((text) => tableMeasurer.width(text, font, 0));
    const missing = Math.max(0, shapes.width * FORMULA_SCALE - empty);
    return FILLERS.wide.repeat(Math.floor(missing / wide)) + FILLERS.narrow.repeat(Math.round((missing % wide) / narrow));
  }

  /**
   * Why: A formula that cannot be drawn is shown as its source, so that the rest of the diagram is drawn.
   * @purity non-pure
   */
  _box(formula: MarkedFormula, room: LabelRoom): InlineBox {
    const { shapes, work } = this._layOutOnce(formula, room);
    const tex = decoded(formula.tex);
    if (!shapes || !this._hasPlace(formula, work)) return boxOfSource(tex, room);
    const box = boxOfShapes(tex, shapes, room.font.size * FORMULA_SCALE, formula.isLow ? 0 : LINE_GAP_PX);
    return formula.isOverArrow ? { ...box, height: box.height + ARROW_GAP_PX } : box;
  }

  /**
   * Summary: The method shall tell whether the picture has room for the formula at the place that mermaid asks for now.
   * Why: Mermaid asks twice for a formula of some labels (a message of a sequence diagram), so the second round gets the answers of the first and costs nothing. A kind that draws a label again and again (packet, in each row) pays for each time after that.
   * @purity non-pure
   */
  _hasPlace(formula: MarkedFormula, work: number): boolean {
    const place = this._places.get(formula) ?? { asked: 0, drawn: 0 };
    this._places.set(formula, place);
    const round = Math.floor(place.asked / formula.uses);
    const turn = place.asked % formula.uses;
    place.asked++;
    if (round > 1) return this._canPlace(work);
    if (round === 0 && this._canPlace(work * formula.copies)) place.drawn++;
    return turn < place.drawn;
  }

  /** @purity non-pure */
  _canPlace(work: number): boolean {
    try {
      this._spendPlace(work);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Why: The same formula again takes no time and adds no characters, wherever it stands.
   * @purity non-pure
   */
  _layOutOnce({ tex, isLow }: MarkedFormula, room: LabelRoom): KnownFormula {
    const { family, weight } = room.font;
    const key = JSON.stringify([tex, isLow, ...(NOT_ASCII.test(tex) ? [family, weight] : [])]); // Why: Only the letters that KaTeX lacks take the width of the label's font.
    const before = this._known.get(key);
    if (before) return before;
    const known: KnownFormula = { shapes: null, work: 0 };
    const spendAll = this._fitting.has(decoded(tex)) ? this._spendLayoutAgain : this._spendLayout;
    this._known.set(key, known);
    /** @purity non-pure */
    const spend: SpendWork = (amount) => {
      known.work += amount;
      spendAll(amount);
    };
    try {
      known.shapes = this._layOut(decoded(tex), isLow, room, spend);
    } catch {
      // Why: Whatever is wrong with the formula, its source is shown.
    }
    return known;
  }

  /**
   * @throws {Error} the formula is too long, too large or takes too much work, or KaTeX cannot draw it
   * @purity non-pure
   */
  _layOut(tex: string, isLow: boolean, { font, measurer }: LabelRoom, spend: SpendWork): FormulaShapes {
    if (!this._isFitting(tex)) throw new Error("the formulas are too long");
    // Why: The letters that KaTeX lacks are drawn as large as the formula, so their width in em is that of the label's font.
    /** @purity semi-pure-mutable */
    const widthOf = (text: string) => measurer.width(text, font, 0) / font.size;
    const drawn = layOutFormula(this._formulas.treeOf(tex, WRONG_COLOR, !isLow), { glyphs: (face) => this._glyphs(face), widthOf }, spend);
    const [width, height] = [drawn.width, drawn.height + drawn.depth];
    if (Math.max(width, height) > FORMULA_LIMITS.sizeEm) throw new Error("the formula is too large");
    // Why: Mermaid gives up the whole diagram for a box of a negative size, which negative spaces can make.
    if (Math.min(width, height) < 0) throw new Error("the formula has a negative size");
    return drawn;
  }

  /**
   * Summary: The method shall tell whether the formula is short enough, by itself and with those that came before it.
   * Why: A formula is laid out once more for another font or form, but the diagram holds its characters once.
   * @purity non-pure
   */
  _isFitting(tex: string): boolean {
    const known = this._fitting.get(tex);
    if (known !== undefined) return known;
    this._drawnLength += tex.length;
    const isFitting = tex.length <= FORMULA_LIMITS.formulaLength && this._drawnLength <= FORMULA_LIMITS.drawingLength;
    this._fitting.set(tex, isFitting);
    return isFitting;
  }

  /** @purity non-pure */
  _glyphs(face: string): Map<number, Glyph> {
    const known = this._fonts.get(face);
    if (known) return known;
    const glyphs = readGlyphs(this._formulas.fontOf(face));
    this._fonts.set(face, glyphs);
    return glyphs;
  }
}
