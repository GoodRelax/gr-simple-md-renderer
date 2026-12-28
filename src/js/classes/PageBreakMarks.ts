// Spec: INV-107, 5.29.
// Summary: The class shall draw page break marks and apply pagination to the renderer's wrappers.

import { CONFIG } from "../config.ts";
import type { DocumentToken } from "../documentTokens.ts";
import { breakingMarks, isPageBreakToken } from "../pageBreaks.ts";
import type { PageBreakKind } from "../pageBreaks.ts";

export default class PageBreakMarks {
  private readonly _marks = new WeakSet<Element>();

  /**
   * Spec: INV-107, INV-101 (4).
   * Summary: The method shall install a marker's empty separator and return whether it did so.
   * @purity non-pure
   */
  show(wrapper: HTMLElement, block: Pick<DocumentToken, "type" | "raw">): boolean {
    if (!isPageBreakToken(block)) return false;
    const label = CONFIG.messages.print.pageBreak;
    const mark = wrapper.ownerDocument.createElement("div");
    mark.className = "grsmd-page-break-mark";
    mark.dataset.label = label;
    mark.setAttribute("role", "separator");
    mark.setAttribute("aria-label", label);
    wrapper.classList.add("md-block-page-break");
    wrapper.appendChild(mark);
    this._marks.add(wrapper);
    return true;
  }

  /**
   * Spec: INV-107.
   * Summary: The method shall tell whether a kept wrapper has the marker status of the incoming block.
   * @purity semi-pure-mutable
   */
  isMatchOf(wrapper: Element, block: Pick<DocumentToken, "type" | "raw">): boolean {
    return this._marks.has(wrapper) === isPageBreakToken(block);
  }

  /**
   * Spec: INV-107, INV-77.
   * Summary: The method shall walk the preview's direct children once and update the trusted marker wrappers.
   * @purity non-pure
   */
  refresh(preview: HTMLElement, wrappers: Pick<WeakMap<Element, number>, "has">, isForPaper = false): void {
    const kinds: PageBreakKind[] = [];
    const marks = new Map<number, Element>();
    for (let wrapper = preview.firstElementChild; wrapper; wrapper = wrapper.nextElementSibling) {
      if (!wrappers.has(wrapper)) continue;
      if (this._marks.has(wrapper)) {
        marks.set(kinds.length, wrapper);
        kinds.push(isForPaper && wrapper.classList.contains("md-block-editing") ? "content" : "mark");
      } else {
        kinds.push(wrapper.classList.contains("md-block-hidden") ? "hidden" : "content");
      }
    }
    const breaks = new Set(breakingMarks(kinds));
    for (const [index, wrapper] of marks) {
      wrapper.classList.toggle("md-block-break-after", breaks.has(index));
    }
  }
}
