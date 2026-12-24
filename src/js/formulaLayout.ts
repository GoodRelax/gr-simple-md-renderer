// Spec: 5.28.6.
// Summary: The module shall turn the layout tree of KaTeX into shapes with places, as katex.min.css lays it out in a page.
// Why: KaTeX has computed all heights; the style sheet only adds the widths of the letters, the spaces and how a list is aligned. Without the page nothing is measured, so a diagram is drawn at once and is the same everywhere.
// Why: It knows only what KaTeX makes with "trust" off, so a link or an image in the tree is refused.

import { mapSteps, placeInBox, readPath, rectangle, thickLine } from "./formulaPath.ts";
import { indexRange } from "./ranges.ts";
import type { FormulaNode } from "./libraryPorts.ts";
import type { Glyph } from "./glyphFont.ts";
import type { Step } from "./formulaPath.ts";

/** Summary: The type shall be a drawn part of a formula, in em from its left end and its baseline (y down); one without a color takes the color of the label. */
export type Shape = { kind: "outline"; color: string | null; steps: Step[] } | { kind: "text"; color: string | null; text: string; x: number; y: number; size: number };
export type FormulaShapes = { width: number; height: number; depth: number; shapes: Shape[] };

/** Summary: The port shall give the letters: those of a KaTeX font by its face ("Main-Regular"), and the width in em of the others in the font of the label. */
export interface LetterSource {
  glyphs(face: string): ReadonlyMap<number, Glyph>;
  widthOf(text: string): number;
}

type Look = { size: number; family: string; isBold: boolean; isItalic: boolean; color: string | null; align: number };
type Paint = (x: number, y: number, room: number) => void;
/** Summary: The type shall be a laid out part: how wide it is by itself, whether it fills the room it gets (a bar, a root, a brace), and how to draw it at a place. */
type Box = { width: number; isFilling: boolean; paint: Paint };
type Sides = readonly [left: number, right: number];
/** Summary: The type shall be a part of a list: its box, its spaces, what it leaves free of the list's width, and how far its baseline is below the list's. */
type ListRow = { box: Box; align: number; left: number; right: number; cut: number; down: number };

const LEFT = 0;
const CENTER = 0.5;
const RIGHT = 1;
const SIZES = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.44, 1.728, 2.074, 2.488];
const MU = 1 / 18;
const UNITS_PER_EM = 1000;
const NEXT_LINE = { height: 0.9, depth: 0.3 }; // Why: A line of KaTeX's page is at least 1.2 em high.
const TAG_GAP = 2;
const LABEL_GAP = 0.3;
const LABEL_LINE_DEPTH = 0.25; // Why: The page counts "bottom" to the lower end of the label's line, which is this far under its letters.
const STROKE_RULE = 0.08;
const FRAME_RULE = 0.04;
const ANGLE_RULE = 0.049;
const EMPTY_DELIMITER = 0.12;
const BOLD_MOVE = { x: 0.02, y: 0.01 };
const MOST_DASHES = 200;

/**
 * Spec: INV-135 (9).
 * Summary: The constant shall be how much work the drawing of one formula may take: 1 for each part laid out or drawn and for each step of an outline.
 * Why: A letter takes 20 to 70, so 1,000 letters fit in. Of 1,148 formulas in real documents none takes more than 13,149.
 */
const MOST_WORK = 100_000;
const WORK_PER_TEXT = 10; // Why: A letter drawn as text is one element of the picture, about as long as ten steps.

/** Summary: The type shall be told of an amount of work each time some is done, and throw when no more is allowed. */
export type SpendWork = (amount: number) => void;

/**
 * Spec: INV-135 (9).
 * Summary: The function shall return what counts work up to a limit, and tells the outer count of it too.
 * Why: The work is counted while it is done and not by what it leaves: a part that shows nothing, drawn twice by each of 20 parts around it, takes minutes and leaves nothing to count.
 * @purity non-pure
 */
export function workBudget(most: number, outer: SpendWork | null = null): SpendWork {
  let left = most;
  /**
   * @throws {Error} the work is over the limit
   * @purity non-pure
   */
  return (amount) => {
    outer?.(amount);
    left -= amount;
    if (left < 0) throw new Error("too much work");
  };
}

/** Summary: The table shall hold what a class of KaTeX changes of the letters inside: the family, bold, italic. */
const FONTS: Readonly<Record<string, Partial<Pick<Look, "family" | "isBold" | "isItalic">>>> = Object.freeze({
  textbf: { isBold: true },
  textit: { isItalic: true },
  textrm: { family: "Main" },
  textsf: { family: "SansSerif" },
  texttt: { family: "Typewriter" },
  mathnormal: { family: "Math", isItalic: true },
  mathit: { family: "Main", isItalic: true },
  mathrm: { isItalic: false },
  mathbf: { family: "Main", isBold: true },
  boldsymbol: { family: "Math", isBold: true, isItalic: true },
  amsrm: { family: "AMS" },
  mathbb: { family: "AMS" },
  textbb: { family: "AMS" },
  mathcal: { family: "Caligraphic" },
  mathfrak: { family: "Fraktur" },
  textfrak: { family: "Fraktur" },
  mathboldfrak: { family: "Fraktur", isBold: true },
  textboldfrak: { family: "Fraktur", isBold: true },
  mathtt: { family: "Typewriter" },
  mathscr: { family: "Script" },
  textscr: { family: "Script" },
  mathsf: { family: "SansSerif" },
  mathboldsf: { family: "SansSerif", isBold: true },
  textboldsf: { family: "SansSerif", isBold: true },
  mathsfit: { family: "SansSerif", isItalic: true },
  mathitsf: { family: "SansSerif", isItalic: true },
  textitsf: { family: "SansSerif", isItalic: true },
  mainrm: { family: "Main", isItalic: false },
  "small-op": { family: "Size1" },
  "large-op": { family: "Size2" },
  "delim-size1": { family: "Size1" },
  "delim-size4": { family: "Size4" },
});

const ALIGNS: Readonly<Record<string, number>> = Object.freeze({
  msupsub: LEFT,
  "svg-align": LEFT,
  "col-align-l": LEFT,
  mfrac: CENTER,
  "op-limits": CENTER,
  "katex-accent": CENTER,
  "x-arrow": CENTER,
  "col-align-c": CENTER,
  "col-align-r": RIGHT,
});

/** Summary: The table shall hold the space, in em, that a class puts beside its part. */
const SPACES: Readonly<Record<string, Sides>> = Object.freeze({
  "katex-root": [5 * MU, -10 * MU],
  "cancel-lap": [-0.2, -0.2],
  "x-arrow-pad": [0.5, 0.5],
  "cd-arrow-pad": [0.27778, 0.55556],
  boxpad: [0.3, 0.3],
  "cancel-pad": [0.2, 0.2],
  anglpad: [0.03889, 0.03889],
});

/** Summary: The table shall hold where in a stretched part each of its pieces lies: from where, and how wide, as shares of the whole. */
const PIECES: Readonly<Record<string, readonly [from: number, width: number]>> = Object.freeze({
  "halfarrow-left": [0, 0.502],
  "halfarrow-right": [0.498, 0.502],
  "brace-left": [0, 0.251],
  "brace-center": [0.25, 0.5],
  "brace-right": [0.749, 0.251],
});

/** Summary: The table shall hold how much of its own width a part that takes no room stands to the left. */
const LAPS: Readonly<Record<string, number>> = Object.freeze({ llap: 1, clap: 0.5, rlap: 0 });

const LINES = ["frac-line", "overline-line", "underline-line", "katex-hline", "katex-hdashline"];
const EMPTY = ["pstrut", "katex-strut", "vlist-s", "katex-fix", "eqn-num"]; // Why: The page counts the equations by itself; a formula of a diagram has no number.
const FACES = ["Main-BoldItalic", "Main-Bold", "Main-Italic", "Math-BoldItalic", "Math-Italic", "SansSerif-Bold", "SansSerif-Italic", "Caligraphic-Bold", "Fraktur-Bold"];

/**
 * Summary: The list shall hold the classes that the layout reads.
 * Why: A class that KaTeX adds later would be laid out as if it were none, so a test compares the list with KaTeX's style sheet.
 */
export const READ_CLASSES: readonly string[] = Object.freeze([
  ...[FONTS, ALIGNS, SPACES, PIECES, LAPS].flatMap((table) => Object.keys(table)),
  ...LINES,
  ...EMPTY,
  ...["vlist-t", "vlist", "vlist-r", "katex-html", "katex-newline", "katex-tag", "katex-sout", "katex-stretchy", "katex-rule", "vertical-separator", "nulldelimiter", "arraycolsep", "delimsizing", "accent-body", "accent-full"],
  ...["reflectbox", "cd-vert-arrow", "cd-label-left", "cd-label-right", "fbox", "fcolorbox", "angl"],
]);

/** @purity pure */
const ignore = () => {};
/** @purity pure */
const emptyBox = (width: number): Box => ({ width, isFilling: false, paint: ignore });

/** @purity pure */
const em = (value: string | null = null) => (value?.endsWith("em") ? Number.parseFloat(value) : 0);

/** @purity pure */
const classesOf = ({ classes = [] }: FormulaNode) => classes;

/** @purity pure */
const has = (node: FormulaNode, name: string) => classesOf(node).includes(name);

/** @purity pure */
const widthsOf = (boxes: Box[]) => boxes.reduce((sum, { width }) => sum + width, 0);

/** Summary: The class shall lay out one formula. */
class Layout {
  declare shapes: Shape[];
  declare _letters: LetterSource;
  declare _spend: SpendWork;

  /** @purity non-pure */
  constructor(letters: LetterSource, spend: SpendWork) {
    this.shapes = [];
    this._letters = letters;
    this._spend = spend;
  }

  /** @purity non-pure */
  _draw(shape: Shape) {
    this._spend(shape.kind === "outline" ? shape.steps.length : WORK_PER_TEXT);
    if (shape.color !== "transparent") this.shapes.push(shape);
  }

  /** @purity non-pure */
  _outline(color: string | null, steps: Step[]) {
    this._draw({ kind: "outline", color, steps });
  }

  /**
   * Summary: The method shall return the look inside a node.
   * @purity pure
   */
  _lookIn(look: Look, node: FormulaNode): Look {
    const classes = classesOf(node);
    const next = { ...look, color: node.style?.["color"] ?? look.color };
    for (const name of classes) {
      Object.assign(next, FONTS[name]);
      next.align = ALIGNS[name] ?? next.align;
    }
    const sizeAt = classes.map((name) => /^size(\d+)$/.exec(name)?.[1]).find(Boolean);
    if (!sizeAt) return next;
    if (classes.includes("delimsizing")) next.family = `Size${sizeAt}`;
    const sizeBefore = classes.map((name) => /^reset-size(\d+)$/.exec(name)?.[1]).find(Boolean);
    if (sizeBefore) next.size *= SIZES[Number(sizeAt) - 1] / SIZES[Number(sizeBefore) - 1];
    return next;
  }

  /**
   * Summary: The method shall lay out a node with the space beside it and its move from its place.
   * Why: Every part is laid out here and drawn by the paint() made here, so the work of both is counted here.
   * @throws {Error} the node is a link or an image, or the work is over its limit
   * @purity non-pure
   */
  layOut(node: FormulaNode, outer: Look): Box {
    const { style = {} } = node;
    const isTrusted = node.src !== undefined || node.attributes?.["href"] !== undefined;
    if (isTrusted) throw new Error("a link or an image");
    const work = 1 + (node.text?.length ?? 0);
    this._spend(work);
    if (classesOf(node).some((name) => EMPTY.includes(name))) return emptyBox(0);
    const look = this._lookIn(outer, node);
    const { size } = look;
    const inner = this._content(node, look);
    const [spaceLeft, spaceRight] = SPACES[classesOf(node).find((name) => SPACES[name]) ?? ""] ?? [0, 0];
    const slant = node.text === undefined ? 0 : (node.italic ?? 0); // Why: A list keeps the slant of its letter only for KaTeX's own use.
    const left = (spaceLeft + em(style["marginLeft"]) + em(style["paddingLeft"])) * size;
    const right = (spaceRight + em(style["marginRight"]) + slant) * size;
    const [moveX, moveY] = [left + em(style["left"]) * size, em(style["top"]) * size];
    const isDoubled = style["textShadow"] !== undefined; // Why: This is \pmb, which makes letters bold by drawing them twice (KaTeX's functions/pmb.ts).
    /** @purity non-pure */
    const paint: Paint = (x, y, room) => {
      this._spend(work);
      inner.paint(x + moveX, y + moveY, room);
      if (isDoubled) inner.paint(x + moveX + BOLD_MOVE.x * size, y + moveY + BOLD_MOVE.y * size, room);
    };
    return { width: left + inner.width + right, isFilling: inner.isFilling, paint };
  }

  /**
   * Summary: The method shall lay out what a node holds, by what its classes say.
   * @purity non-pure
   */
  _content(node: FormulaNode, look: Look): Box {
    const { children = [], style = {}, text } = node;
    const { size, color } = look;
    if (text !== undefined) return this._letterRow(text, look);
    if (has(node, "vlist-t")) return this._list(node, look);
    if (isPicture(children[0])) return this._stretched(node, look);
    const line = classesOf(node).find((name) => LINES.includes(name));
    if (line) return this._line(em(style["borderBottomWidth"]) * size, line === "katex-hdashline", color);
    if (has(node, "katex-sout")) return this._line(STROKE_RULE * size, false, color);
    if (has(node, "vertical-separator")) return this._separator(node, look);
    if (has(node, "katex-rule")) return this._rule(node, look);
    if (has(node, "katex-stretchy")) return children.length > 0 ? this._pieces(node, look) : this._frame(node, look);
    if (has(node, "nulldelimiter")) return emptyBox(EMPTY_DELIMITER * size);
    if (has(node, "arraycolsep")) return emptyBox(em(style["width"]) * size);
    if (has(node, "cd-vert-arrow")) return this._withSideLabels(children, look);
    return this._placed(node, this._row(children.map((child) => this.layOut(child, look))));
  }

  /**
   * Summary: The method shall change a row as the class of its node says: turned round, or without room of its own.
   * @purity non-pure
   */
  _placed(node: FormulaNode, row: Box): Box {
    if (has(node, "reflectbox")) return this._mirrored(row);
    const lap = classesOf(node).find((name) => LAPS[name] !== undefined);
    if (lap) return { ...row, width: 0, paint: (x, y, room) => row.paint(x - row.width * LAPS[lap], y, room) };
    const isLooseAccent = has(node, "accent-body") && !has(node, "accent-full");
    return isLooseAccent ? { ...row, width: 0 } : row;
  }

  /** @purity pure */
  _row(boxes: Box[]): Box {
    if (boxes.length === 1) return boxes[0];
    /** @purity non-pure */
    const paint: Paint = (x, y, room) => {
      let left = x;
      for (const box of boxes) {
        box.paint(left, y, room);
        left += box.width;
      }
    };
    return { width: widthsOf(boxes), isFilling: boxes.some(({ isFilling }) => isFilling), paint };
  }

  /**
   * Summary: The method shall lay out letters: as outlines from KaTeX's fonts, and as text where they have none (Japanese).
   * @purity non-pure
   */
  _letterRow(text: string, { size, color, ...font }: Look): Box {
    const glyphs = this._letters.glyphs(faceOf(font));
    const pieces = text.replace(/\u200b/g, "").match(/./gsu) ?? [];
    /** @purity semi-pure-immutable */
    const boxOf = (letter: string): Box => {
      const glyph = glyphs.get(letter.codePointAt(0) as number);
      if (!glyph) return { ...emptyBox(this._letters.widthOf(letter) * size), paint: (x, y) => this._draw({ kind: "text", color, text: letter, x, y, size }) };
      const scale = size / UNITS_PER_EM;
      /** @purity non-pure */
      const paint: Paint = (x, y) => this._outline(color, mapSteps(stepsOf(glyph), (px, py) => [x + px * scale, y - py * scale]));
      return { width: glyph.width * scale, isFilling: false, paint: glyph.contours.length > 0 ? paint : ignore };
    };
    return this._row(pieces.map(boxOf));
  }

  /**
   * Summary: The method shall lay out a list of parts above each other, each at the height that KaTeX gave it, on the side or in the middle.
   * @purity non-pure
   */
  _list({ children = [] }: FormulaNode, look: Look): Box {
    const rows = (children[0]?.children?.[0]?.children ?? []).map((part) => this._listRow(part, look));
    const width = Math.max(0, ...rows.map(({ box, left, right }) => left + box.width + right));
    /** @purity non-pure */
    const paint: Paint = (x, y) => {
      for (const { box, align, left, right, cut, down } of rows) {
        const room = width - (cut > 0 ? cut : left + right);
        const free = box.isFilling ? 0 : Math.max(0, room - box.width);
        box.paint(x + left + free * align, y + down, room);
      }
    };
    return { width, isFilling: false, paint };
  }

  /**
   * Why: The first child of a part is a bar whose height tells where its baseline is.
   * @purity non-pure
   */
  _listRow(part: FormulaNode, look: Look): ListRow {
    const { size } = look;
    const { style = {}, children: [bar, ...content] = [] } = part;
    const own = this._lookIn(look, part);
    const cut = /^calc\(100% - ([\d.]+)em\)$/.exec(style["width"] ?? "")?.[1];
    return {
      box: this._row(content.map((child) => this.layOut(child, own))),
      align: own.align,
      left: em(style["marginLeft"]) * size,
      right: em(style["marginRight"]) * size,
      cut: Number(cut ?? 0) * size,
      down: (em(style["top"]) + em(bar?.style?.["height"])) * size,
    };
  }

  /**
   * Summary: The method shall lay out an SVG of KaTeX, as wide as it says or as the room it gets.
   * @purity non-pure
   */
  _stretched({ children = [], style = {} }: FormulaNode, { size, color }: Look): Box {
    const [{ attributes = {}, children: parts = [] }] = children;
    const height = em(style["height"]) * size;
    const ownWidth = style["width"] === undefined ? null : em(style["width"]) * size;
    /** @purity non-pure */
    const paint: Paint = (x, y, room) => {
      const width = ownWidth ?? room;
      for (const part of parts) {
        const steps = part.attributes ? strokeSteps(part.attributes, width, height, size) : mapSteps(readPath(pathOf(part)), placeInBox(attributes, width, height));
        this._outline(color, mapSteps(steps, (px, py) => [x + px, y - height + py]));
      }
    };
    return { width: ownWidth ?? em(style["minWidth"]) * size, isFilling: ownWidth === null, paint };
  }

  /** @purity non-pure */
  _pieces({ children = [], style = {} }: FormulaNode, look: Look): Box {
    const pieces = children.map((child) => ({ box: this._stretched(child, look), share: PIECES[classesOf(child).find((name) => PIECES[name]) ?? ""] ?? [0, 1] }));
    /** @purity non-pure */
    const paint: Paint = (x, y, room) => {
      for (const { box, share } of pieces) box.paint(x + room * share[0], y, room * share[1]);
    };
    return { width: em(style["minWidth"]) * look.size, isFilling: true, paint };
  }

  /** @purity non-pure */
  _line(thickness: number, isDashed: boolean, color: string | null): Box {
    /** @purity non-pure */
    const paint: Paint = (x, y, room) =>
      this._outline(color, dashesOf(room, isDashed ? thickness : 0).flatMap(([start, length]) => rectangle(x + start, y - thickness, length, thickness)));
    return { width: 0, isFilling: true, paint };
  }

  /** @purity non-pure */
  _separator({ style = {} }: FormulaNode, { size, color }: Look): Box {
    const thickness = em(style["borderRightWidth"]) * size;
    const height = em(style["height"]) * size;
    const top = -em(style["verticalAlign"]) * size - height;
    const dashes = dashesOf(height, style["borderRightStyle"] === "dashed" ? thickness : 0);
    /** @purity non-pure */
    const paint: Paint = (x, y) => this._outline(color, dashes.flatMap(([start, length]) => rectangle(x - thickness / 2, y + top + start, thickness, length)));
    return { width: 0, isFilling: false, paint };
  }

  /** @purity non-pure */
  _rule({ style = {} }: FormulaNode, { size, color }: Look): Box {
    const [width, height, up] = ["borderRightWidth", "borderTopWidth", "bottom"].map((name) => em(style[name]) * size);
    /** @purity non-pure */
    const paint: Paint = (x, y) => this._outline(color, rectangle(x, y - up - height, width, height));
    return { width, isFilling: false, paint };
  }

  /**
   * Summary: The method shall lay out the frame of \boxed, \colorbox and \angl.
   * @purity non-pure
   */
  _frame(node: FormulaNode, { size, color }: Look): Box {
    const { style = {} } = node;
    const height = em(style["height"]) * size;
    const line = frameLineOf(node) * size;
    const isAngle = has(node, "angl");
    /** @purity non-pure */
    const paint: Paint = (x, y, room) => {
      const top = y - height;
      if (style["backgroundColor"]) this._outline(style["backgroundColor"], rectangle(x, top, room, height));
      if (line === 0) return;
      const topAndRight = [...rectangle(x, top, room, line), ...rectangle(x + room - line, top, line, height)];
      const leftAndBottom = [...rectangle(x, top, line, height), ...rectangle(x, y - line, room, line)];
      this._outline(style["borderColor"] ?? color, isAngle ? topAndRight : [...topAndRight, ...leftAndBottom]);
    };
    return { width: 0, isFilling: true, paint };
  }

  /**
   * Summary: The method shall lay out an upright arrow of the CD environment with the labels at its sides.
   * @purity non-pure
   */
  _withSideLabels(children: FormulaNode[], look: Look): Box {
    const isLabel = (node: FormulaNode) => has(node, "cd-label-left") || has(node, "cd-label-right");
    const arrows = children.filter((child) => !isLabel(child));
    const arrow = this._row(arrows.map((child) => this.layOut(child, look)));
    const below = (Math.max(0, ...arrows.map(({ depth = 0 }) => depth)) - LABEL_LINE_DEPTH) * look.size;
    const labels = children.filter(isLabel).map(/** @purity non-pure */ (child) => {
      const { size } = this._lookIn(look, child);
      const box = this.layOut(child, look);
      const gap = LABEL_GAP * size;
      return { box, x: arrow.width / 2 + (has(child, "cd-label-left") ? -gap - box.width : gap), down: below - em(child.style?.["bottom"]) * size };
    });
    /** @purity non-pure */
    const paint: Paint = (x, y, room) => {
      arrow.paint(x, y, room);
      for (const label of labels) label.box.paint(x + label.x, y + label.down, room);
    };
    return { ...arrow, paint };
  }

  /** @purity non-pure */
  _mirrored(row: Box): Box {
    /** @purity non-pure */
    const paint: Paint = (x, y, room) => {
      const before = this.shapes.length;
      row.paint(x, y, room);
      for (const shape of this.shapes.slice(before)) {
        if (shape.kind !== "outline") continue;
        this._spend(shape.steps.length);
        shape.steps = mapSteps(shape.steps, (px, py) => [2 * x + row.width - px, py]);
      }
    };
    return { ...row, paint };
  }
}

// Section: parts of the boxes

/**
 * Summary: The function shall tell whether a node is an SVG of KaTeX, the one kind with attributes and no classes.
 * @purity pure
 */
const isPicture = (node?: FormulaNode) => node?.attributes !== undefined && node.classes === undefined;

/** @purity pure */
const pathOf = (part: FormulaNode) => / d="([^"]*)"/.exec(part.toMarkup?.() ?? "")?.[1] ?? "";

/**
 * Summary: The function shall return the stroke of \cancel, whose ends are at the corners of the box.
 * @purity pure
 */
function strokeSteps(line: Readonly<Record<string, string>>, width: number, height: number, size: number): Step[] {
  const [startY, endY] = ["y1", "y2"].map((name) => (line[name] === "0" ? 0 : height));
  return thickLine([0, startY], [width, endY], em(line["stroke-width"]) * size);
}

/**
 * Summary: The function shall return how thick the line of a frame is, in em, and 0 for a colored box without one.
 * @purity pure
 */
function frameLineOf(node: FormulaNode): number {
  if (has(node, "angl")) return em(node.style?.["borderTopWidth"]) || ANGLE_RULE;
  const isFramed = has(node, "fbox") || has(node, "fcolorbox");
  return em(node.style?.["borderWidth"]) || (isFramed ? FRAME_RULE : 0);
}

/**
 * Summary: The function shall return the dashes of a line, or the whole line when the thickness is 0.
 * @purity pure
 */
function dashesOf(length: number, thickness: number): (readonly [start: number, length: number])[] {
  if (thickness === 0) return [[0, length]];
  const count = Math.min(MOST_DASHES, Math.max(1, Math.round(length / thickness / 6)));
  const dash = length / (2 * count - 1);
  return indexRange(0, count).map((index) => [2 * index * dash, dash]);
}

/**
 * Summary: The function shall return the font of KaTeX nearest to the look, as a browser picks it.
 * @purity pure
 */
function faceOf({ family, isBold, isItalic }: Pick<Look, "family" | "isBold" | "isItalic">): string {
  const bold = isBold ? "Bold" : "";
  const italic = isItalic ? "Italic" : "";
  const wanted = [`${family}-${bold}${italic}`, `${family}-${bold}`, `${family}-${italic}`];
  if (family === "Math") wanted.push("Math-Italic"); // Why: This family has no upright face.
  return wanted.find((face) => FACES.includes(face)) ?? `${family}-Regular`;
}

const stepsByGlyph = new WeakMap<Glyph, Step[]>(); // Why: The same letters come again in every diagram.

/** @purity non-pure */
function stepsOf(glyph: Glyph): Step[] {
  const known = stepsByGlyph.get(glyph);
  if (known) return known;
  const steps = glyph.contours.flatMap(contourSteps);
  stepsByGlyph.set(glyph, steps);
  return steps;
}

/**
 * Summary: The function shall return a closed line of a glyph as steps, in thousandths of an em, y up.
 * Why: In a TrueType outline, two points beside the line have a point of the line half way between them.
 * @purity pure
 */
function contourSteps(contour: Glyph["contours"][number]): Step[] {
  const first = contour.findIndex(([, , isOn]) => isOn);
  if (first < 0) return [];
  const steps: Step[] = [{ kind: "M", points: contour[first].slice(0, 2) as number[] }];
  let handle: number[] | null = null;
  for (const [x, y, isOn] of [...contour.slice(first + 1), ...contour.slice(0, first + 1)]) {
    if (handle) steps.push({ kind: "Q", points: isOn ? [...handle, x, y] : [...handle, (handle[0] + x) / 2, (handle[1] + y) / 2] });
    else if (isOn) steps.push({ kind: "L", points: [x, y] });
    handle = isOn ? null : [x, y];
  }
  return [...steps, { kind: "Z", points: [] }];
}

// Section: the whole formula

/** Summary: The type shall be a line of a formula: the space above it, its boxes, and how far it goes up and down from its baseline. */
type FormulaLine = { gap: number; boxes: Box[]; height: number; depth: number };

/**
 * Summary: The function shall find the node that holds the lines of the formula.
 * @throws {Error} KaTeX gave no formula (a wrong one)
 * @purity pure
 */
function htmlNodeOf(tree: FormulaNode): FormulaNode {
  if (has(tree, "katex-html")) return tree;
  const inner = tree.children?.[0];
  if (!inner) throw new Error("no formula");
  return htmlNodeOf(inner);
}

/** @purity non-pure */
function linesOf(tree: FormulaNode, layout: Layout): FormulaLine[] {
  const look: Look = { size: 1, family: "Main", isBold: false, isItalic: false, color: null, align: CENTER };
  const lines: FormulaLine[] = [{ gap: 0, boxes: [], height: 0, depth: 0 }];
  for (const part of htmlNodeOf(tree).children ?? []) {
    if (has(part, "katex-newline")) {
      lines.push({ gap: em(part.style?.["marginTop"]), boxes: [], height: NEXT_LINE.height, depth: 0 });
      continue;
    }
    const line = lines.at(-1) as FormulaLine;
    if (has(part, "katex-tag")) line.boxes.push(emptyBox(TAG_GAP)); // Why: The page puts the number of an equation at its right edge, and a label has none.
    line.boxes.push(layout.layOut(part, look));
    line.height = Math.max(line.height, part.height ?? 0);
    line.depth = Math.max(line.depth, part.depth ?? 0);
  }
  return lines;
}

/**
 * Summary: The function shall lay out a formula from the tree that KaTeX makes, with its lines in the middle.
 * @param spend - the count of the work around this formula, such as that of the whole diagram
 * @throws {Error} the formula is wrong, takes too much work, or has a part that KaTeX does not make with "trust" off
 * @purity semi-pure-immutable
 */
export function layOutFormula(tree: FormulaNode, letters: LetterSource, spend: SpendWork | null = null): FormulaShapes {
  const layout = new Layout(letters, workBudget(MOST_WORK, spend));
  const lines = linesOf(tree, layout);
  const width = Math.max(...lines.map(({ boxes }) => widthsOf(boxes)));
  let baseline = 0;
  let depthBefore: number | null = null;
  for (const { gap, boxes, height, depth } of lines) {
    if (depthBefore !== null) baseline += Math.max(depthBefore, NEXT_LINE.depth) + gap + height;
    let x = (width - widthsOf(boxes)) / 2;
    for (const box of boxes) {
      box.paint(x, baseline, box.width);
      x += box.width;
    }
    depthBefore = depth;
  }
  return { width, height: lines[0].height, depth: baseline + (depthBefore ?? 0), shapes: layout.shapes };
}
