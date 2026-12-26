// Spec: 5.28 (2), INV-135 (2).
// Summary: The module shall give the kinds of diagrams whose time grows much faster than their text with limits of their own.
// Why: A diagram can hold other diagrams, so the limits sit in the kinds themselves and not in a look at the first word, and what a drawing has spent is counted over all of its diagrams.
import { LimitError, resolveLimits } from "@mermaid-js/core/limits";
import { esc, treeWriter } from "@mermaid-js/core/svg";
import { detectFlowchart } from "@mermaid-js/diagram-flowchart/language";
import { detectYaml } from "@mermaid-js/diagram-json/language";
import { flowchart } from "@mermaid-js/diagram-flowchart";
import { handDrawn } from "@mermaid-js/plugin-hand-drawn";
import { json } from "@mermaid-js/diagram-json";
import { venn } from "@mermaid-js/diagram-venn";
import { countText, resetText } from "../mermaidRepairs.ts";
import { LARGEST_LETTERS_PX, WIDEST_LINE_PX, WIDEST_STYLED_LINE_PX, dashesOn, limitedLetters, limitedWidth, partedOpacity } from "../paintLimits.ts";
import { fontSearchCost } from "../rareScripts.ts";
import type { SvgNode } from "@mermaid-js/core/svg";
import type { MermaidPlugin } from "mermaid";
import { SLOW_DIAGRAM_LIMITS, longestWord, pictureTooLong, lengthOfElement, refuseSlowJson, withoutAliasTargets, outlineLength, filledWidthPlusHeight } from "./mermaidSizes.ts";
import type { Attributes } from "./mermaidSizes.ts";

type Outline = NonNullable<typeof handDrawn.outline>;

// Summary: The object shall count what the diagrams of one drawing have used up.
const spent = { vennParts: 0, laneEdges: 0, handDrawnPx: 0, writtenChars: 0, dashes: 0 };

// Why: The kinds are changed in place (applyKindLimits), so their own functions are kept here.
const UNLIMITED_KINDS = { parseVenn: venn.parse, layoutVenn: venn.layout, parseFlowchart: flowchart.parse, layoutFlowchart: flowchart.layout, parseJson: json.parse, layoutJson: json.layout };

/** Summary: The type shall be the parts of mermaid's tree of a picture through which its writer puts everything into it. */
type WrittenTree = {
  appendElement(parent: SvgNode, tag: string, attrs?: Readonly<Record<string, unknown>>): SvgNode;
  appendTextNode(parent: SvgNode, text: string): void;
  remove(node: SvgNode): void;
  parent(node: SvgNode): SvgNode | undefined;
  getAttr(node: SvgNode, name: string): string | undefined;
};

// Why: The methods are changed in place (limitWriting), so mermaid's own are taken here once, however often GRSMD makes mermaid.
const WRITTEN_TREE = Object.getPrototypeOf(treeWriter().tree) as WrittenTree;
const UNLIMITED_WRITING = { appendElement: WRITTEN_TREE.appendElement, appendTextNode: WRITTEN_TREE.appendTextNode, remove: WRITTEN_TREE.remove };

// Why: A label that is a formula is written as text, and taken out again for its shapes (markedLabels.ts), so the length of each text is kept. The parts of one <text> share the count of its parts.
const TEXT_TAGS = ["text", "tspan"];

// Why: WebKit (Safari) paints 160,000 letters of a picture in 1.7 s, and lays a word out in a time that grows with the square of its length: 28 labels of 4,000 letters without a space took 2.5 s. With these shares, both take less than 1.5 s.
const DRAWN = 0.5;
const SLOW_WORD = 900;
const LINE_PART = 6; // Why: Safari takes 13 microseconds for each part of a line with a look of its own (**a**b), however short it is.
const SAME_TEXT_PART = 0.04; // Why: When a picture is replaced, Safari takes the parts of one <text> away in a time that grows with the square of their number: 7 s for ten labels of 3,900 parts.
type WrittenText = { chars: number; readonly whole: { parts: number } };
const writtenTexts = new WeakMap<WrittenTree, Map<SvgNode, WrittenText>>();

const BROWSER_LETTERS_PX = 16;

const DASH_OF_PATH = 2; // Why: Firefox takes twice as long for a dash on a curve or on a line with corners as for one on a straight line (100,000 dashes: 1.7 to 2.5 s, and 0.8 to 1.1 s).

/** @purity pure */
const parseVenn: typeof venn.parse = (text, context) => UNLIMITED_KINDS.parseVenn(text, { ...context, limits: { ...resolveLimits(), ...context.limits, maxNodes: SLOW_DIAGRAM_LIMITS.vennParts } });

/** @purity pure */
const parseFlowchart: typeof flowchart.parse = (text, context) => {
  const isLanes = detectFlowchart(text, context.preprocessed) === "swimlane";
  return UNLIMITED_KINDS.parseFlowchart(text, isLanes ? { ...context, limits: { ...resolveLimits(), ...context.limits, maxEdges: SLOW_DIAGRAM_LIMITS.laneEdges } } : context);
};

/** @purity pure */
const parseJson: typeof json.parse = (text, context) => {
  refuseSlowJson(text, detectYaml(text, context.preprocessed), context.preprocessed?.bodyStart);
  return UNLIMITED_KINDS.parseJson(text, context);
};

/**
 * Why: The line from an alias goes around every box of the diagram, so its time grows with the size of the file, and one alias is enough to stop the page.
 * @purity pure
 */
const layoutJson: typeof json.layout = (model, context) => UNLIMITED_KINDS.layoutJson(model.root ? { ...model, root: withoutAliasTargets(model.root) } : model, context);

/**
 * @throws {LimitError} the venn diagrams of this drawing have too many parts together
 * @purity non-pure
 */
const layoutVenn: typeof venn.layout = (model, context) => {
  spent.vennParts += model.subsets.length + model.textNodes.length;
  if (spent.vennParts > SLOW_DIAGRAM_LIMITS.vennParts) throw new LimitError("maxNodes", SLOW_DIAGRAM_LIMITS.vennParts, spent.vennParts, `The venn diagrams of one diagram have more than ${SLOW_DIAGRAM_LIMITS.vennParts} parts.`);
  return UNLIMITED_KINDS.layoutVenn(model, context);
};

/**
 * @throws {LimitError} the swimlane diagrams of this drawing have too many edges together
 * @purity non-pure
 */
const layoutFlowchart: typeof flowchart.layout = (model, context) => {
  if (model.swimlane) spent.laneEdges += model.edges.length;
  if (spent.laneEdges > SLOW_DIAGRAM_LIMITS.laneEdges) throw new LimitError("maxEdges", SLOW_DIAGRAM_LIMITS.laneEdges, spent.laneEdges, `The swimlane diagrams of one diagram have more than ${SLOW_DIAGRAM_LIMITS.laneEdges} edges.`);
  return UNLIMITED_KINDS.layoutFlowchart(model, context);
};

const { active, draw } = handDrawn.outline as Outline;

/** @purity non-pure */
const drawOutline: Outline["draw"] = (role, tag, attributes, sink, context) => {
  const size = filledWidthPlusHeight(tag, attributes); // Why: An edge has no filling, so it adds nothing.
  if (Number.isNaN(size)) return false;
  spent.handDrawnPx += size;
  return spent.handDrawnPx <= SLOW_DIAGRAM_LIMITS.handDrawnPx && draw(role, tag, attributes, sink, context);
};

/** Summary: The part shall draw the hand-drawn look, and plain outlines after a length. */
export const limitedHandDrawnPlugin = { ...handDrawn, outline: { active, draw: drawOutline } } as MermaidPlugin;

// Section: the length of the picture

/**
 * Summary: The function shall return the size of the letters that an element gives to what it holds, in px.
 * @purity semi-pure-mutable
 */
function lettersIn(tree: WrittenTree, node: SvgNode | undefined): number {
  if (node === undefined) return BROWSER_LETTERS_PX;
  const around = lettersIn(tree, tree.parent(node));
  return limitedLetters(tree.getAttr(node, "font-size") ?? "", around) ?? around;
}

/**
 * Summary: The function shall return what a width in percent is a share of: the diagonal of the picture around an element, in px, divided by the root of 2, as SVG has it.
 * @purity semi-pure-mutable
 */
function diagonalAround(tree: WrittenTree, node: SvgNode | undefined): number {
  if (node === undefined) return 0; // Why: Mermaid writes the svg element with its size before all others, so this is not reached.
  const [, , width, height] = (tree.getAttr(node, "viewBox") ?? "").split(" ").map(Number);
  return height === undefined ? diagonalAround(tree, tree.parent(node)) : Math.hypot(width, height) / Math.SQRT2;
}

/**
 * Summary: The function shall return the width of the line of an element in px, at most the widest one that is drawn.
 * @purity semi-pure-mutable
 */
function lineWidth(tree: WrittenTree, parent: SvgNode, attrs: Attributes): number {
  const width = String(attrs["stroke-width"] ?? "");
  const letters = /[a-z]$/i.test(width) ? lettersIn(tree, parent) : 0; // Why: Nearly every width is a number of px without a unit.
  const whole = width.endsWith("%") ? diagonalAround(tree, parent) : (limitedLetters(String(attrs["font-size"] ?? ""), letters) ?? letters);
  return limitedWidth(width, whole) ?? widthAround(tree, parent);
}

/**
 * Summary: The function shall return the width in px of the lines that an element hands down to what it holds.
 * Why: Only a figure of a sequence diagram has such a width, and it is a number of px.
 * @purity semi-pure-mutable
 */
function widthAround(tree: WrittenTree, node: SvgNode | undefined): number {
  if (node === undefined) return 1;
  return limitedWidth(tree.getAttr(node, "stroke-width") ?? "", 0) ?? widthAround(tree, tree.parent(node));
}

// Section: non-pure

/** @purity non-pure */
export function resetSpent() {
  Object.assign(spent, { vennParts: 0, laneEdges: 0, handDrawnPx: 0, writtenChars: 0, dashes: 0 });
  resetText();
}

// Section: non-pure: the length of the picture

/**
 * @throws {LimitError} the picture is longer than mermaid allows
 * @purity non-pure
 */
function noteWritten(length: number) {
  spent.writtenChars += length;
  if (spent.writtenChars > resolveLimits().maxOutputLength) throw pictureTooLong();
}

/**
 * Summary: The function shall tell whether the dashes of a line are more than this drawing has left, or stand on a line that is too wide for them, and count them if not.
 * Why: A browser paints each dash by itself, so the time grows with the length of the line and not with the text; on one line it grows with the square of their number (100,000 dashes on one short line took 7.5 s in Chromium). A line that goes over a limit leaves the rest for the others.
 * @purity non-pure
 */
function hasTooManyDashes(tag: string, attrs: Attributes, width: number): boolean {
  const pattern = attrs["stroke-dasharray"];
  if (pattern === undefined) return false;
  const share = tag === "path" ? DASH_OF_PATH : 1;
  const dashes = width > WIDEST_STYLED_LINE_PX ? Infinity : dashesOn(String(pattern), outlineLength(tag, attrs)) * share;
  const isWithin = dashes <= SLOW_DIAGRAM_LIMITS.dashesOfLine && spent.dashes + dashes <= SLOW_DIAGRAM_LIMITS.dashes;
  if (isWithin) spent.dashes += dashes;
  return !isWithin;
}

/**
 * Summary: The function shall return the attributes of an element with letters that are not too large and lines that are not too wide, and without more dashes than a drawing may have.
 * Why: Every style that a text can write (linkStyle, classDef, style, the theme and the settings of a kind) ends up here as an attribute; mermaid drops themeCSS.
 * @purity non-pure
 */
function withoutSlowPaint(tree: WrittenTree, parent: SvgNode, tag: string, attrs: Attributes = {}): Attributes {
  const { "font-size": size } = attrs;
  // Why: It is the only style of a shape that mermaid writes as a style, and nothing else stands with it. The time to mix grows with the area around a line and not with its width. The bands of a sankey diagram have it on their groups, where no text writes it.
  const isMixed = tag !== "g" && String(attrs.style ?? "").includes("mix-blend-mode");
  const isStyled = ["stroke-width", "stroke-dasharray", "opacity"].some((name) => attrs[name] !== undefined);
  const width = isStyled ? lineWidth(tree, parent, attrs) : 0;
  const isDashed = hasTooManyDashes(tag, attrs, width);
  const isLarge = size !== undefined && limitedLetters(String(size), lettersIn(tree, parent)) === LARGEST_LETTERS_PX;
  const isWide = attrs["stroke-width"] !== undefined && width === WIDEST_LINE_PX;
  const isFaint = attrs.opacity !== undefined && width > WIDEST_STYLED_LINE_PX;
  const isQuick = ![isDashed, isMixed, isFaint, isLarge, isWide].includes(true);
  if (isQuick) return attrs;
  return { ...attrs, ...(isMixed && { style: undefined }), ...(isFaint && partedOpacity(attrs)), ...(isDashed && { "stroke-dasharray": undefined }), ...(isLarge && { "font-size": LARGEST_LETTERS_PX }), ...(isWide && { "stroke-width": WIDEST_LINE_PX }) };
}

/**
 * Summary: The function shall make mermaid count the length of a picture while it writes it, and leave out what is painted slowly.
 * Why: Mermaid looks at the length of the finished picture, and a name that many parts repeat can make hundreds of millions of characters before that.
 * Why: Mermaid has no setting for it; every picture goes through these methods, because GRSMD has a part that edits the tree (DiagramMath). The picture of an inner diagram is written in the same way, once, before it goes into the outer one, so what all of them write is the length of the whole.
 * @purity non-pure
 */
function limitWriting() {
  Object.assign(WRITTEN_TREE, {
    /** @purity non-pure */
    appendElement(this: WrittenTree, parent: SvgNode, tag: string, attrs?: Attributes) {
      const limited = withoutSlowPaint(this, parent, tag, attrs);
      const length = lengthOfElement(tag, limited);
      noteWritten(length);
      const element = UNLIMITED_WRITING.appendElement.call(this, parent, tag, limited);
      if (!TEXT_TAGS.includes(tag)) return element;
      const texts = writtenTexts.get(this) ?? new Map<SvgNode, WrittenText>();
      writtenTexts.set(this, texts.set(element, { chars: length, whole: texts.get(parent)?.whole ?? { parts: 0 } }));
      return element;
    },
    /** @purity non-pure */
    appendTextNode(this: WrittenTree, parent: SvgNode, text: string) {
      const { length } = esc(text);
      noteWritten(length);
      const written = writtenTexts.get(this)?.get(parent);
      if (written) {
        // Why: A title or a description is not drawn, so it has no such record.
        const part = LINE_PART + SAME_TEXT_PART * written.whole.parts++;
        countText(text, DRAWN + longestWord(text) / SLOW_WORD + part / Math.max(1, text.length), fontSearchCost(text));
        written.chars += length;
      }
      UNLIMITED_WRITING.appendTextNode.call(this, parent, text);
    },
    /** @purity non-pure */
    remove(this: WrittenTree, node: SvgNode) {
      noteWritten(-(writtenTexts.get(this)?.get(node)?.chars ?? 0));
      UNLIMITED_WRITING.remove.call(this, node);
    },
  } satisfies Omit<WrittenTree, "parent" | "getAttr">);
}

// Section: non-pure: all of them

/**
 * Summary: The function shall give three kinds of mermaid their limits.
 * Why: The kinds are changed in place, because registerPlugins({ replace: true }) loses the layout that mermaid keeps beside a kind, and a swimlane diagram then has no lanes.
 * @purity non-pure
 */
export function applyKindLimits() {
  Object.assign(venn, { parse: parseVenn, layout: layoutVenn });
  Object.assign(flowchart, { parse: parseFlowchart, layout: layoutFlowchart });
  Object.assign(json, { parse: parseJson, layout: layoutJson });
  limitWriting();
}
