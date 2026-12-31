// Spec: 5.28.6, INV-135 (9).
// Summary: The module shall draw the formulas of the labels that mermaid writes without asking for the parts inside them: the title of a diagram, and all labels of gitGraph and ZenUML.
// Why: Mermaid measures such a label as text, so its formula still stands as a mark in the finished picture, where it is taken out and drawn.

import { translate } from "@mermaid-js/core/svg";
import { MARK, markOf } from "../diagramFormulaMarks.ts";
import { LARGEST_LETTERS_PX } from "../paintLimits.ts";
import type { HookContext } from "@mermaid-js/core";
import type { SvgNode, SvgTree } from "@mermaid-js/core/svg";
import type { InlineBox, InlineRequest, SvgFragment } from "@mermaid-js/core/text";

/** Summary: The type shall be what a box needs to know of the label around it. */
export type LabelRoom = Pick<InlineRequest, "font" | "measurer" | "metrics">;
/** Summary: The type shall be the function that draws the formula of a mark; it returns null for a mark of no formula. */
type BoxOf = (index: number, room: LabelRoom) => InlineBox | null;
type LabelText = { element: SvgNode; text: string };
type AttributeName = Parameters<SvgTree["getAttr"]>[1];

const LABEL_TAGS = ["text", "tspan"];
const MIDDLE = ["central", "middle"];
const SHARE_BEFORE: Readonly<Record<string, number>> = Object.freeze({ middle: 0.5, end: 1 });

/**
 * Summary: The function shall return an attribute of an element, or the one that it has from the elements around it.
 * @purity semi-pure-mutable
 */
function inherited(tree: SvgTree, element: SvgNode, name: AttributeName): string | undefined {
  const parent = tree.parent(element);
  const isOutermost = parent === undefined || parent === tree.root;
  return tree.getAttr(element, name) ?? (isOutermost ? undefined : inherited(tree, parent, name));
}

/**
 * Summary: The function shall return the labels that hold a mark and nothing but one text.
 * @purity semi-pure-mutable
 */
function markedLabels(tree: SvgTree): LabelText[] {
  return tree.find((node) => LABEL_TAGS.includes(tree.tag(node) ?? "")).flatMap(/** @purity semi-pure-mutable */ (element) => {
    const [content, ...others] = tree.children(element);
    const text = content === undefined ? undefined : tree.textOf(content);
    const isMarked = text !== undefined && others.length === 0 && MARK.test(text);
    const isPlaced = tree.getAttr(element, "x") !== undefined && tree.getAttr(element, "y") !== undefined;
    return isMarked && isPlaced ? [{ element, text }] : [];
  });
}

// Section: non-pure

/** @purity non-pure */
function append(tree: SvgTree, parent: SvgNode, { tag, attrs, children = [] }: SvgFragment) {
  const element = tree.append(parent, tag, attrs);
  for (const child of children) {
    if (typeof child === "string") tree.appendText(element, child);
    else append(tree, element, child);
  }
}

/**
 * Summary: The function shall return the texts and the formulas of a label side by side, from x = 0 on the baseline, and their width.
 * @purity non-pure
 */
function rowOf(text: string, room: LabelRoom, look: SvgFragment["attrs"], boxOf: BoxOf): { width: number; parts: SvgFragment[] } {
  const parts: SvgFragment[] = [];
  let width = 0;
  // Why: split() gives the texts and, between them, what the group of the mark holds.
  for (const [index, piece] of text.split(MARK).entries()) {
    const isMark = index % 2 === 1;
    const box = isMark ? boxOf(Number(piece), room) : null;
    const written = isMark ? markOf(Number(piece)) : piece;
    if (box) {
      parts.push({ tag: "g", attrs: { transform: translate(width, -box.baseline) }, children: [box.node] });
      width += box.width;
    } else if (written !== "") {
      parts.push({ tag: "text", attrs: { x: width, y: 0, ...look }, children: [written] });
      width += room.measurer.width(written, room.font, 0);
    }
  }
  return { width, parts };
}

/**
 * Spec: 5.28.6.
 * Summary: The function shall put a group of texts and drawn formulas in the place of each label that still holds a mark.
 * @purity non-pure
 */
export function drawMarkedLabels(tree: SvgTree, { measurer, theme }: HookContext, boxOf: BoxOf) {
  for (const { element, text } of markedLabels(tree)) {
    /** @purity semi-pure-mutable */
    const attribute = (name: AttributeName) => inherited(tree, element, name);
    const size = parseFloat(attribute("font-size") ?? "") || Math.min(theme.number("fontSize"), LARGEST_LETTERS_PX);
    const weight = attribute("font-weight");
    const font = { family: theme.value("fontFamily"), size, weight: weight === "bold" ? 700 : Number(weight ?? 400) };
    const metrics = measurer.metrics(font);
    const fill = attribute("fill");
    const { width, parts } = rowOf(text, { font, measurer, metrics }, { "font-size": size, ...(weight && { "font-weight": weight }) } as SvgFragment["attrs"], boxOf);
    const room = measurer.width(text, font, 0); // Why: Mermaid has made the room for the text with the mark, so the label goes to the middle of it.
    const left = Number(attribute("x")) - room * (SHARE_BEFORE[attribute("text-anchor") ?? ""] ?? 0) + (room - width) / 2;
    const isInMiddle = MIDDLE.includes(attribute("dominant-baseline") ?? "");
    const baseline = Number(attribute("y")) + (isInMiddle ? (metrics.ascent - metrics.descent) / 2 : 0);
    const parent = tree.parent(element) as SvgNode;
    const whole = tree.tag(element) === "tspan" ? parent : element; // Why: A text can hold no shapes, so the group stands beside it.
    const turn = tree.getAttr(whole, "transform");
    const label: SvgFragment = { tag: "g", attrs: { transform: translate(left, baseline), ...(fill && { fill }) } as SvgFragment["attrs"], children: parts };
    append(tree, tree.parent(whole) as SvgNode, turn === undefined ? label : { tag: "g", attrs: { transform: turn } as SvgFragment["attrs"], children: [label] });
    tree.remove(element);
  }
}
