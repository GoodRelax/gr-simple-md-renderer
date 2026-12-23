import { inTurn } from "./inTurn.ts";
import { vi } from "vitest";
import { fakeDrawer } from "./fakeDrawer.ts";
import type { Mock } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import hljs from "highlight.js/lib/common";
import DOMPurify from "dompurify";
import MarkdownRenderer from "../../js/classes/MarkdownRenderer.ts";
import MermaidRenderer from "../../js/classes/MermaidRenderer.ts";
import PlantUMLRenderer from "../../js/classes/PlantUMLRenderer.ts";
import ScrollMemento from "../../js/classes/ScrollMemento.ts";
import RendererOrchestrator from "../../js/classes/RendererOrchestrator.ts";
import ApplicationState from "../../js/classes/ApplicationState.ts";
import BlockEditController from "../../js/classes/BlockEditController.ts";
import EventTurn from "../../js/classes/EventTurn.ts";
import BlockRangeSelection from "../../js/classes/BlockRangeSelection.ts";
import { CONFIG } from "../../js/config.ts";
import { nestingLimit } from "../../js/nestingLimit.ts";
import { useLongTextRules } from "../../js/longTextRules.ts";
import { viewPortOf } from "./viewPort.ts";
import type { BlockRangeHost } from "../../js/classes/BlockRangeSelection.ts";
import type { MarkdownBlock } from "../../js/classes/MarkdownBlockModel.ts";
import type MarkdownBlockModel from "../../js/classes/MarkdownBlockModel.ts";
import type SourceFileRenderer from "../../js/classes/SourceFileRenderer.ts";

/** Summary: The type shall be a spelling service made of spies, which a test puts on the host (InvisibleCharOverlay.spell.test.ts). */
type SpellingFake = { ignored: Set<string>; lex: (text: string) => unknown; peek: Mock; load: Mock };

/** Summary: The type shall hold a block and its wrapper on screen. */
export type ShownBlock = { block: MarkdownBlock; el: HTMLElement };

/**
 * Summary: The type shall hold the real renderer stack and the block editor, as setupEdit composes them.
 * Why: The types leave null out of block() and editor(), because a missing one fails the test at its first use.
 */
export interface EditStack {
  preview: HTMLElement;
  orchestrator: RendererOrchestrator;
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

// Test files that use this helper must mock utils.waitForDOMStability
// (jsdom has no ResizeObserver), as performance.inplaceEdit.test.ts does.

/**
 * A fake BlockEditHost (the port UIController implements in unit f).
 * The palette and the popover are real elements outside the preview, found by reference.
 */
export function fakeHost() {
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
    showToast: vi.fn(),
    writeClipboardNow: vi.fn((_text: string) => true), // a block range's source (INV-74)
    writeClipboardLater: vi.fn((_text: string) => Promise.resolve(true)),
  };
  return host;
}

/** Let the render queue (partial renders) finish. */
export async function flush() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

/** Summary: The function shall wait until the renders asked for so far are done, and what opens after them (11-k) is open. */
export async function drawn(s: EditStack) {
  await s.orchestrator._renderQueue;
}

/**
 * Real renderer stack + real orchestrator + BlockEditController with a fake host.
 * @param md - document to load
 * @param opts - editMode: the palette is shown (paletteShown dispatched)
 */
export async function setupEdit(md: string | null, { editMode = true }: { editMode?: boolean } = {}): Promise<EditStack> {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const preview = document.createElement("div");
  preview.id = "preview";
  document.body.appendChild(preview);
  const marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  useLongTextRules();
  marked.use(nestingLimit(CONFIG.nesting));
  const mermaidLib = fakeDrawer();
  const markdownRenderer = new MarkdownRenderer(preview, marked, hljs, DOMPurify);
  const scrollMemento = new ScrollMemento(preview);
  const orchestrator = new RendererOrchestrator(
    new ApplicationState(),
    markdownRenderer,
    new MermaidRenderer(preview, mermaidLib),
    new PlantUMLRenderer(preview, { encode: () => "ENC" }),
    scrollMemento,
    viewPortOf(preview),
    { render: vi.fn(), reload: vi.fn(), destroy: vi.fn() } as unknown as SourceFileRenderer,
  );
  const host = fakeHost();
  // the block range's frames are run by s.frame() (INV-74: shown once per frame)
  const frames: (() => void)[] = [];
  let ranges: BlockRangeSelection | null = null;
  /** @purity non-pure */
  const createRanges = (rangeHost: BlockRangeHost) => {
    ranges = new BlockRangeSelection(preview, markdownRenderer, rangeHost, { requestFrame: (fn) => frames.push(fn) });
    return ranges;
  };
  const bec = inTurn(new BlockEditController(preview, orchestrator, markdownRenderer, scrollMemento, host, undefined, undefined, createRanges), host.turn);
  if (md !== null) await orchestrator.loadMarkdown(md, "light");
  if (editMode) {
    host.shown = true; // UIController shows the palette, then tells the controller
    bec.dispatch("paletteShown");
  }
  const s = { preview, orchestrator, markdownRenderer, scrollMemento, mermaidLib, host, bec, ranges } as unknown as EditStack;
  /** Run the frames asked for so far, then show the selection now (BlockRangeSelection.update). */
  s.frame = () => {
    frames.splice(0).forEach((fn) => fn());
    (ranges as BlockRangeSelection).update();
  };
  /** First block matching pred, with its wrapper on screen. */
  s.block = (pred) => {
    const block = (orchestrator.getModel() as MarkdownBlockModel).getBlocks().find(pred);
    return { block, el: block ? markdownRenderer.getBlockElement(block.id) : null } as ShownBlock;
  };
  /** The open block editor (the controller's own textarea), or null. */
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
