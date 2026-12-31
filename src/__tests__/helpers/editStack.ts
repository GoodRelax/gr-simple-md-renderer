import { inTurn } from "./inTurn.ts";
import { vi } from "vitest";
import { fakeDrawer } from "./fakeDrawer.ts";
import type { Mock } from "vitest";
import { Marked } from "marked";
import { mathExtension } from "./math.ts";
import type MarkdownRenderer from "../../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../../js/classes/MarkedParser.ts";
import MermaidRenderer from "../../js/classes/MermaidRenderer.ts";
import ScrollMemento from "../../js/classes/ScrollMemento.ts";
import { connectedDrawing } from "./connectedDrawing.ts";
import type { DrawingSide } from "../../js/drawingSide.ts";
import ApplicationState from "../../js/classes/ApplicationState.ts";
import BlockEditController from "../../js/classes/BlockEditController.ts";
import EventTurn from "../../js/classes/EventTurn.ts";
import BlockRangeSelection from "../../js/classes/BlockRangeSelection.ts";
import { CONFIG } from "../../js/config.ts";
import { createNestingLimiter } from "../../js/nestingLimit.ts";
import { useLongTextRules } from "../../js/longTextRules.ts";
import { viewPortOf } from "./viewPort.ts";
import { markdownRendererOf } from "./markdownRendererOf.ts";
import { plantUmlRendererOf } from "./consentParts.ts";
import type { BlockRangeHost } from "../../js/classes/BlockRangeSelection.ts";
import type { MarkdownBlock } from "../../js/classes/MarkdownBlockModel.ts";
import type MarkdownBlockModel from "../../js/classes/MarkdownBlockModel.ts";
import type SourceFileRenderer from "../../js/classes/SourceFileRenderer.ts";
import type { BlockEditSpelling } from "../../js/classes/BlockTextareaSpellMarks.ts";

/** Summary: The type shall be a spelling service made of spies, which a test hands to setupEdit (InvisibleCharOverlay.spell.test.ts). */
type SpellingFake = { ignored: Set<string>; lex: BlockEditSpelling["lex"]; peek: Mock; load: Mock };

/** Summary: The type shall hold a block and its wrapper on screen. */
export type ShownBlock = { block: MarkdownBlock; el: HTMLElement };

/**
 * Summary: The type shall hold the real renderer stack and the block editor, as setupEdit composes them.
 * Why: The types leave null out of block() and editor(), because a missing one fails the test at its first use.
 */
export interface EditStack {
  preview: HTMLElement;
  drawing: DrawingSide;
  markdownRenderer: MarkdownRenderer;
  scrollMemento: ScrollMemento;
  mermaidLib: ReturnType<typeof fakeDrawer>;
  host: ReturnType<typeof fakeHost> & { spelling: SpellingFake };
  bec: BlockEditController;
  ranges: BlockRangeSelection;
  frame: () => void;
  block: (pred: (block: MarkdownBlock) => boolean) => ShownBlock;
  editor: () => HTMLTextAreaElement;
  typeInTopEditor: () => void;
  teardown: () => void;
}

// Why: jsdom has no ResizeObserver, so a test file that uses this helper mocks utils.waitForDOMStability, as performance.inplaceEdit.test.ts does.

/** Summary: The function shall make a fake BlockEditHost (the port that UIController implements), with a real palette and popover outside the preview, found by reference. */
function fakeHost() {
  const palette = document.createElement("div");
  palette.setAttribute("role", "toolbar");
  palette.innerHTML = '<button type="button">B</button><button type="button">I</button>';
  const popover = document.createElement("div");
  popover.innerHTML = '<button type="button">Flowchart</button>';
  document.body.append(palette, popover);
  const host = {
    turn: new EventTurn(),
    palette,
    popover,
    shown: false,
    showPalette: vi.fn((_failed: () => void) => {
      host.shown = true;
    }),
    hidePalette: vi.fn((_failed: () => void) => {
      host.shown = false;
    }),
    isPaletteNode: vi.fn((node: EventTarget | null): boolean => palette.contains(node as Node | null) || popover.contains(node as Node | null)),
    renderFromEditor: vi.fn(),
    onEditorInput: vi.fn(),
    onEditStateChanged: vi.fn(),
    onCommitFailed: vi.fn(),
    showToast: vi.fn(),
    openFind: vi.fn(),
    runFormat: vi.fn((_command: string) => {}),
    writeClipboardNow: vi.fn((_text: string) => true), // Spec: INV-74.
    writeClipboardAsync: vi.fn((_text: string) => Promise.resolve(true)),
  };
  return host;
}

/** Summary: The function shall let the render queue (partial renders) finish. */
export async function flush() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

/** Summary: The function shall wait until the renders asked for so far are done, and what opens after them (11-k) is open. */
export async function drawn(s: EditStack) {
  await s.drawing.queue.rendered();
}

/**
 * Summary: The function shall set up a BlockEditController with a fake host on the real renderers and the real drawing.
 * @param md - document to load
 * @param opts - editMode: the palette is shown (editModeToggled dispatched); spelling: the spelling service of the page (none by default)
 */
export async function setupEdit(md: string | null, { editMode = true, spelling }: { editMode?: boolean; spelling?: SpellingFake } = {}): Promise<EditStack> {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const preview = document.createElement("div");
  preview.id = "preview";
  document.body.appendChild(preview);
  const marked = new Marked();
  marked.use(mathExtension());
  useLongTextRules();
  marked.use(createNestingLimiter(CONFIG.nesting));
  const mermaidLib = fakeDrawer();
  const markdownRenderer = markdownRendererOf(preview, new MarkedParser(marked));
  const scrollMemento = new ScrollMemento(preview);
  const host = Object.assign(fakeHost(), { spelling });
  const drawing = connectedDrawing(
    new ApplicationState(),
    markdownRenderer,
    new MermaidRenderer(preview, mermaidLib),
    plantUmlRendererOf(preview, { encode: () => "ENC" }),
    scrollMemento,
    viewPortOf(preview),
    { render: vi.fn(), reload: vi.fn(), destroy: vi.fn() } as unknown as SourceFileRenderer,
    host.turn,
  );
  // Why: A block range is shown once per frame (INV-74), and s.frame() runs the frames.
  const frames: (() => void)[] = [];
  let ranges: BlockRangeSelection | null = null;
  /** @purity non-pure */
  const createRanges = (rangeHost: BlockRangeHost) => {
    ranges = new BlockRangeSelection(preview, markdownRenderer, rangeHost, { requestFrame: (fn) => frames.push(fn) });
    return ranges;
  };
  const bec = inTurn(new BlockEditController(preview, drawing, markdownRenderer, scrollMemento, host, undefined, undefined, createRanges), host.turn);
  if (md !== null) await drawing.viewKind.loadMarkdown(md, "light");
  if (editMode) {
    host.shown = true; // Why: UIController shows the palette first, and then tells the controller.
    bec.dispatch("editModeToggled");
  }
  const s = { preview, drawing, markdownRenderer, scrollMemento, mermaidLib, host, bec, ranges } as unknown as EditStack;
  /** Summary: The function shall run the frames asked for so far, and then show the selection now (BlockRangeSelection.update). */
  s.frame = () => {
    frames.splice(0).forEach((fn) => fn());
    (ranges as BlockRangeSelection).update();
  };
  /** Summary: The function shall return the first block that pred takes, with its wrapper on screen. */
  s.block = (pred) => {
    const block = (drawing.body.getModel() as MarkdownBlockModel).getBlocks().find(pred);
    return { block, el: block ? markdownRenderer.getBlockElement(block.id) : null } as ShownBlock;
  };
  /** Summary: The function shall return the open block editor (the controller's own textarea), or null. */
  s.editor = () => preview.querySelector(".md-block-editing > textarea.md-block-editor") as HTMLTextAreaElement;
  /** Summary: The function shall send what TopEditor sends for text typed into #editor (11-l); the fake renderFromEditor renders nothing, so it stays unrendered. */
  s.typeInTopEditor = () => bec.dispatch("topEditorChanged");
  s.teardown = () => {
    bec.dispatch("documentCleared");
    preview.remove();
    host.palette.remove();
    host.popover.remove();
  };
  return s;
}
