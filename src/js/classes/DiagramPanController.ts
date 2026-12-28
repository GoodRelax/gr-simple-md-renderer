import { isBeyondDragThreshold, isPointerlessClick } from "../pointerInput.ts";


export default class DiagramPanController {
  declare preview: HTMLElement;
  declare panState: {
    container: HTMLElement;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    active: boolean;
  } | null;
  declare isPanned: boolean;
  declare _imageFrameAt: (target: Element) => HTMLElement | null;

  /** Spec: INV-16b, INV-117. @purity non-pure */
  constructor(
    preview: HTMLElement,
    imageFrameAt: (target: Element) => HTMLElement | null = () => null,
    signal?: AbortSignal,
  ) {
    this.preview = preview;
    this._imageFrameAt = imageFrameAt;
    this.panState = null;
    this.isPanned = false; // Summary: The field shall be true from the end of a pan until the next press.
    this.setupListeners(signal);
  }

  // Section: semi-pure-mutable

  /** Spec: INV-16b, INV-117. @purity semi-pure-mutable */
  findScrollContainerAt(target: Element): HTMLElement | null {
    const diagram = target.closest<HTMLElement>(".mermaid, .plantuml-wrapper");
    return diagram ?? this._imageFrameAt(target);
  }

  // Section: non-pure

  /** Spec: INV-16b, INV-117. @purity non-pure */
  setupListeners(signal?: AbortSignal) {
    const options = { signal };
    this.preview.addEventListener("mousedown", (e) => this._takePress(e), options);
    this.preview.addEventListener("dragstart",
      /** Spec: INV-117. @purity non-pure */
      (e) => {
        const box = this.panState?.container;
        if (box && this._imageFrameAt(box) === box) e.preventDefault();
      }, options);
    document.addEventListener("mousemove", (e) => this._followPointer(e), options);
    this.preview.addEventListener("click", (e) => this._stopClickOfPan(e), { capture: true, signal });
    // Why: The pointer events end the pan too, because they come where a mouseup may not.
    /** @purity non-pure */
    const end = () => this.endPan();
    document.addEventListener("mouseup", end, options);
    document.addEventListener("pointerup", end, options);
    document.addEventListener("pointercancel", end, options);
  }

  /**
   * @purity non-pure
   */
  endPan() {
    if (!this.panState) return;
    if (this.panState.active) {
      this.setCursor(this.panState.container, false);
      this.isPanned = true;
    }
    this.panState = null;
  }

  /** @purity non-pure */
  setCursor(container: HTMLElement, active: boolean) {
    const cursor = active ? "grabbing" : "";
    container.style.cursor = cursor;
    document.body.style.cursor = cursor;
  }

  /**
   * Summary: The method shall note a press of the main button on a diagram, which a drag makes a pan.
   * @purity non-pure
   */
  _takePress(e: MouseEvent) {
    this.isPanned = false;
    if (e.button !== 0) return;
    const container = this.findScrollContainerAt(e.target as Element);
    if (!container) return;
    e.preventDefault();
    this.panState = {
      container,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      active: false,
    };
  }

  /**
   * Summary: The method shall move the pressed diagram with the pointer from the drag threshold on.
   * @purity non-pure
   */
  _followPointer(e: MouseEvent) {
    const s = this.panState;
    if (!s) return;
    // Why: With no button held the press ended without a mouseup reaching here (WebKit sends none when the pressed element left the DOM, as when a click on a diagram opens its code, PRT-U20), so a move does not pan.
    if ((e.buttons & 1) === 0) {
      this.endPan();
      return;
    }
    if (!s.active) {
      // Why: The threshold is the rule that tells a tap from a drag elsewhere too, so exactly 5 px does not pan.
      if (!isBeyondDragThreshold({ x: s.startX, y: s.startY }, { x: e.clientX, y: e.clientY })) return;
      s.active = true;
      this.setCursor(s.container, true);
    }

    s.container.scrollLeft -= e.clientX - s.lastX;
    const dy = e.clientY - s.lastY;
    const isImageFrame = this._imageFrameAt(s.container) === s.container;
    if (!isImageFrame && s.container.scrollHeight > s.container.clientHeight) {
      s.container.scrollTop -= dy;
    } else {
      this.preview.scrollTop -= dy;
    }
    s.lastX = e.clientX;
    s.lastY = e.clientY;
  }

  /**
   * Spec: 3.5.
   * Why: The diagram moves with the pointer, so the release lands on the link where the drag began, and the browser makes a click of it.
   * @purity non-pure
   */
  _stopClickOfPan(e: MouseEvent) {
    if (this.isPanned && !isPointerlessClick(e)) e.preventDefault();
  }
}
