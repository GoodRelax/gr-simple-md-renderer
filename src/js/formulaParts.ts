// Spec: 5.28.6.
// Summary: The module shall read the lines, the frames and the faces of letters out of the nodes that KaTeX makes.

import type { Step } from "./outlineShapes.ts";
import { thickLine } from "./outlineShapes.ts";
import type { FormulaNode } from "./libraryPorts.ts";
import { indexRange } from "./ranges.ts";
import type { Glyph } from "./glyphFont.ts";

export type Look = { size: number; family: string; isBold: boolean; isItalic: boolean; color: string | null; align: number };

const FRAME_RULE = 0.04;

const ANGLE_RULE = 0.049;

const MOST_DASHES = 200;

const FACES = ["Main-BoldItalic", "Main-Bold", "Main-Italic", "Math-BoldItalic", "Math-Italic", "SansSerif-Bold", "SansSerif-Italic", "Caligraphic-Bold", "Fraktur-Bold"];

/** @purity pure */
export const em = (value: string | null = null) => (value?.endsWith("em") ? Number.parseFloat(value) : 0);

/** @purity pure */
export const classesOf = ({ classes = [] }: FormulaNode) => classes;

/** @purity pure */
export const has = (node: FormulaNode, name: string) => classesOf(node).includes(name);

/**
 * Summary: The function shall return the stroke of \cancel, whose ends are at the corners of the box.
 * @purity pure
 */
export function strokeSteps(line: Readonly<Record<string, string>>, width: number, height: number, size: number): Step[] {
  const [startY, endY] = ["y1", "y2"].map((name) => (line[name] === "0" ? 0 : height));
  return thickLine([0, startY], [width, endY], em(line["stroke-width"]) * size);
}

/**
 * Summary: The function shall return how thick the line of a frame is, in em, and 0 for a colored box without one.
 * @purity pure
 */
export function frameLineOf(node: FormulaNode): number {
  if (has(node, "angl")) return em(node.style?.["borderTopWidth"]) || ANGLE_RULE;
  const isFramed = has(node, "fbox") || has(node, "fcolorbox");
  return em(node.style?.["borderWidth"]) || (isFramed ? FRAME_RULE : 0);
}

/**
 * Summary: The function shall return the dashes of a line, or the whole line when the thickness is 0.
 * @purity pure
 */
export function dashesOf(length: number, thickness: number): (readonly [start: number, length: number])[] {
  if (thickness === 0) return [[0, length]];
  const count = Math.min(MOST_DASHES, Math.max(1, Math.round(length / thickness / 6)));
  const dash = length / (2 * count - 1);
  return indexRange(0, count).map((index) => [2 * index * dash, dash]);
}

/**
 * Summary: The function shall return the font of KaTeX nearest to the look, as a browser picks it.
 * @purity pure
 */
export function faceOf({ family, isBold, isItalic }: Pick<Look, "family" | "isBold" | "isItalic">): string {
  const bold = isBold ? "Bold" : "";
  const italic = isItalic ? "Italic" : "";
  const wanted = [`${family}-${bold}${italic}`, `${family}-${bold}`, `${family}-${italic}`];
  if (family === "Math") wanted.push("Math-Italic"); // Why: This family has no upright face.
  return wanted.find((face) => FACES.includes(face)) ?? `${family}-Regular`;
}

/**
 * Summary: The function shall return a closed line of a glyph as steps, in thousandths of an em, y up.
 * Why: In a TrueType outline, two points beside the line have a point of the line half way between them.
 * @purity pure
 */
export function contourSteps(contour: Glyph["contours"][number]): Step[] {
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

/**
 * Summary: The function shall find the node that holds the lines of the formula.
 * @throws {Error} KaTeX gave no formula (a wrong one)
 * @purity pure
 */
export function htmlNodeOf(tree: FormulaNode): FormulaNode {
  if (has(tree, "katex-html")) return tree;
  const inner = tree.children?.[0];
  if (!inner) throw new Error("no formula");
  return htmlNodeOf(inner);
}

export type Paint = (x: number, y: number, room: number) => void;

/** Summary: The type shall be a laid out part: how wide it is by itself, whether it fills the room it gets (a bar, a root, a brace), and how to draw it at a place. */
export type Box = { width: number; isFilling: boolean; paint: Paint };

const LEFT = 0;

export const CENTER = 0.5;

const RIGHT = 1;

const SIZES = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.44, 1.728, 2.074, 2.488];

/** Summary: The table shall hold what a class of KaTeX changes of the letters inside: the family, bold, italic. */
export const FONTS: Readonly<Record<string, Partial<Pick<Look, "family" | "isBold" | "isItalic">>>> = Object.freeze({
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

export const ALIGNS: Readonly<Record<string, number>> = Object.freeze({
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

/** @purity pure */
export const widthsOf = (boxes: Box[]) => boxes.reduce((sum, { width }) => sum + width, 0);

/**
 * Summary: The function shall return the look inside a node.
 * @purity pure
 */
export function lookIn(look: Look, node: FormulaNode): Look {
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

/** @purity pure */
export function rowOf(boxes: Box[]): Box {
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
