import { vi } from "vitest";
import type { DiagramDrawer, Drawing } from "../../js/classes/MermaidDrawer.ts";

/**
 * Spec: 5.28.
 * Summary: The function shall return what the drawing of a diagram gives: a fragment of this markup.
 */
export function drawingOf(markup = "<svg></svg>"): Drawing {
  return { content: document.createRange().createContextualFragment(markup) };
}

/**
 * Spec: 5.28.
 * Summary: The function shall return a stand-in for the frame mermaid runs in, which draws the source of a diagram as text in an SVG at once.
 */
export function fakeDrawer() {
  return { draw: vi.fn<DiagramDrawer["draw"]>(async (source) => {
    const drawing = drawingOf();
    drawing.content?.firstElementChild?.append(source);
    return drawing;
  }) };
}
