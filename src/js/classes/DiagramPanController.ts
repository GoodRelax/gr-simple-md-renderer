// Spec: INV-16b, INV-117, 11-s.

import { isBeyondDragThreshold, isPointerlessClick } from "../pointerInput.ts";
import { panGestureStateMachine } from "../panGestureTransitions.ts";
import { selectCell } from "../stateTable.ts";
import EventDispatcher from "./EventDispatcher.ts";
import EventTurn from "./EventTurn.ts";

type PanGestureState = keyof (typeof panGestureStateMachine)["pointerMoved"];
type PanGestureEvent = keyof typeof panGestureStateMachine;
type PanInput = { pointer: MouseEvent; container?: HTMLElement };

export default class DiagramPanController {
  declare preview: HTMLElement;
  declare panState: {
    container: HTMLElement;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  } | null;
  declare _currentPanGestureState: PanGestureState;
  declare _boxAt: ((target: Element) => HTMLElement | null) | null;
  declare _canScrollBoxVertically: boolean;
  declare _turn: EventTurn;
  declare _events: EventDispatcher<PanGestureEvent, PanInput>;
  declare _scrollBoxObserver: MutationObserver;

  /** Spec: INV-16b, INV-117. @purity non-pure */
  constructor(
    preview: HTMLElement,
    boxAt: ((target: Element) => HTMLElement | null) | null = null,
    signal?: AbortSignal,
    { canScrollBoxVertically = true, turn = new EventTurn() }: { canScrollBoxVertically?: boolean; turn?: EventTurn } = {},
  ) {
    this.preview = preview;
    this._boxAt = boxAt;
    this._canScrollBoxVertically = canScrollBoxVertically;
    this.panState = null;
    this._currentPanGestureState = "idle";
    this._turn = turn;
    this._events = new EventDispatcher(turn, (name, input) => this._step(name, input));
    /** @purity non-pure */
    this._scrollBoxObserver = new MutationObserver(() => {
      const press = this.panState;
      if (press && !this._isScrollBoxInPreview(press.container)) this.scrollBoxRemoved(press.container);
    });
    this.setupListeners(signal);
  }

  // Section: semi-pure-mutable

  /** Spec: INV-16b, INV-117. @purity semi-pure-mutable */
  findScrollContainerAt(target: Element): HTMLElement | null {
    return this._boxAt ? this._boxAt(target) : target.closest<HTMLElement>(".mermaid, .plantuml-wrapper");
  }

  /** @purity semi-pure-mutable */
  _isScrollBoxInPreview(container: HTMLElement): boolean {
    return container.isConnected && this.preview.contains(container);
  }

  // Section: non-pure

  /** Spec: INV-16b, INV-117. @purity non-pure */
  setupListeners(signal?: AbortSignal) {
    const doc = this.preview.ownerDocument;
    const options = { signal };
    this.preview.addEventListener("mousedown", (e) => this._takePress(e), options);
    if (!this._canScrollBoxVertically) {
      /** @purity non-pure */
      this.preview.addEventListener("dragstart", (e) => {
        if (this.panState && this.preview.contains(this.panState.container)) e.preventDefault();
      }, options);
    }
    doc.addEventListener("mousemove", (e) => this._followPointer(e), options);
    this.preview.addEventListener("click", (e) => this._stopClickOfPan(e), { capture: true, signal });
    // Why: The pointer events end the pan too, because they come where a mouseup may not.
    const end = () => this.endPan();
    doc.addEventListener("mouseup", end, options);
    doc.addEventListener("pointerup", end, options);
    doc.addEventListener("pointercancel", end, options);
    signal?.addEventListener("abort", () => this.endPan(() => this._keepClickOfPan()), { once: true });
  }

  /** Spec: 11-s. @purity non-pure */
  endPan(then?: () => void) {
    this._turn.run(() => this._events.post("pressEnded", null, then));
  }

  /** Spec: 11-s. @purity non-pure */
  scrollBoxRemoved(container: HTMLElement) {
    if (this.panState?.container === container) this._post("scrollBoxRemoved");
  }

  /** @purity non-pure */
  setCursor(container: HTMLElement, active: boolean) {
    const cursor = active ? "grabbing" : "";
    container.style.cursor = cursor;
    this.preview.ownerDocument.body.style.cursor = cursor;
  }

  /** Spec: 11-s. @purity non-pure */
  _takePress(e: MouseEvent) {
    const container = e.button === 0 && e.target instanceof Element ? this.findScrollContainerAt(e.target) : null;
    if (container) this._post("scrollBoxPressed", { pointer: e, container });
    else this._post("otherPlacePressed");
  }

  /** Spec: 11-s, PRT-U20. @purity non-pure */
  _followPointer(e: MouseEvent) {
    const press = this.panState;
    if (!press) return;
    if (!this._isScrollBoxInPreview(press.container)) this.scrollBoxRemoved(press.container);
    else if ((e.buttons & 1) === 0) this.endPan();
    else this._post("pointerMoved", { pointer: e });
  }

  /** Spec: 3.5, 11-s. @purity non-pure */
  _stopClickOfPan(e: MouseEvent) {
    if (!isPointerlessClick(e)) this._post("clickCame", { pointer: e });
  }

  /** Spec: INV-16b, 11-s. @purity non-pure */
  _keepClickOfPan() {
    if (this._currentPanGestureState !== "panned") return;
    const doc = this.preview.ownerDocument;
    const listeners = new window.AbortController();
    const options = { capture: true, signal: listeners.signal };
    const clear = () => listeners.abort();
    doc.addEventListener("pointerdown", clear, options);
    doc.addEventListener("mousedown", clear, options);
    /** @purity non-pure */
    doc.addEventListener("click", (e) => {
      if (isPointerlessClick(e)) return;
      if (e.target instanceof Node && this.preview.contains(e.target)) this._post("clickCame", { pointer: e });
      clear();
    }, options);
  }

  /** Spec: 11-s. @purity non-pure */
  _post(name: PanGestureEvent, input: PanInput | null = null) {
    this._turn.run(() => this._events.post(name, input));
  }

  /** Spec: 11-s. @purity non-pure */
  _step(name: PanGestureEvent, input: PanInput | null) {
    const press = this.panState;
    const point = input?.pointer;
    const isBeyondThreshold = press && point && isBeyondDragThreshold(
      { x: press.startX, y: press.startY },
      { x: point.clientX, y: point.clientY },
    );
    const next = selectCell(panGestureStateMachine[name][this._currentPanGestureState], () => !!isBeyondThreshold);
    if (!next) return;
    this._currentPanGestureState = next.to;
    for (const action of next.actions) this._runTransitionAction(action, input);
  }

  /** Spec: 11-s. @purity non-pure */
  _runTransitionAction(action: string, input: PanInput | null) {
    switch (action) {
      case "keepPress": {
        const { pointer, container } = input!;
        pointer.preventDefault();
        this.panState = {
          container: container!,
          startX: pointer.clientX, startY: pointer.clientY,
          lastX: pointer.clientX, lastY: pointer.clientY,
        };
        this._scrollBoxObserver.observe(this.preview.ownerDocument, { childList: true, subtree: true });
        break;
      }
      case "showGrabCursor":
      case "showRestCursor":
        this.setCursor(this.panState!.container, action === "showGrabCursor");
        break;
      case "scrollBox":
        this._scrollBox(input!.pointer);
        break;
      case "forgetPress":
        this._scrollBoxObserver.disconnect();
        this.panState = null;
        break;
      case "stopClick":
        input!.pointer.preventDefault();
        break;
      default:
        throw new Error(`Unknown pan action: ${action}`);
    }
  }

  /** Spec: 3.5, 11-s. @purity non-pure */
  _scrollBox(e: MouseEvent) {
    const press = this.panState!;
    const { container } = press;
    const canScrollVertically = this._canScrollBoxVertically && container.scrollHeight > container.clientHeight;
    const verticalBox = canScrollVertically ? container : this.preview;
    container.scrollLeft -= e.clientX - press.lastX;
    verticalBox.scrollTop -= e.clientY - press.lastY;
    press.lastX = e.clientX;
    press.lastY = e.clientY;
  }
}
