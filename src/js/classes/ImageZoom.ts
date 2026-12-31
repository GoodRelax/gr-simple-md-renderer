// Spec: INV-16, INV-16b, INV-117, 5.25.
// Summary: The class shall give fitted document images zoom, focus and a scroll frame.

import { CONFIG } from "../config.ts";
import { drawnImageWidth, imageWidthAtStep, imageZoomRange, isImageFitLimited, nextImageZoomStep } from "../imageFit.ts";
import { zoomKeyStep } from "../keyInput.ts";
import { createImageBoxObserver, readChangedImages } from "../imageBoxes.ts";
import { imageZoomStateMachine } from "../imageZoomTransitions.ts";
import { selectCell } from "../stateTable.ts";
import EventDispatcher from "./EventDispatcher.ts";
import EventTurn from "./EventTurn.ts";

const EXCLUDED = "td, th, .mermaid, .plantuml-wrapper, .plantuml-diagram, .external-image-placeholder";
const ZOOM_WIDTH = "--grsmd-image-zoom-width";
const TOPBAR_HEIGHT = "--grsmd-image-topbar-height";
const MEASURING = "grsmd-image-measuring";
const FRAME = "grsmd-image-zoom-frame";
const WITH_IMAGES = "grsmd-with-images";

type ImageZoomEvent = keyof typeof imageZoomStateMachine;
type ImageZoomRange = ReturnType<typeof imageZoomRange>;
type ImageZoomState = {
  currentImageZoomState: string;
  writtenTabIndex: string | null;
  frame: HTMLSpanElement | null;
  range: ImageZoomRange | null;
  step: number;
};
type ZoomDirection = "in" | "out" | "reset";
type ZoomInput = { image: HTMLImageElement; drawnWidthPx?: number; event?: Event; direction?: ZoomDirection };
type MoveParent = Node & { moveBefore?: (node: Node, before: Node | null) => void };

/**
 * Spec: INV-117.
 * Why: A state-preserving move keeps the focus and the selected picture source in browsers that provide it.
 * @purity non-pure
 */
function moveMedia(parent: MoveParent, media: HTMLElement, before: Element | null) {
  if (parent.moveBefore && media.isConnected) parent.moveBefore(media, before);
  else parent.insertBefore(media, before);
}

export default class ImageZoom {
  declare _preview: HTMLElement;
  declare _images: Map<HTMLImageElement, ImageZoomState>;
  declare _turn: EventTurn;
  declare _events: EventDispatcher<ImageZoomEvent, ZoomInput>;
  declare _isMarkdownShown: () => boolean;
  declare _onScrollBoxRemoved: ((frame: HTMLElement) => void) | null;
  declare _imageSizes: ResizeObserver | null;
  declare _listeners: AbortController;
  declare _mutations: MutationObserver;
  declare _barSize: ResizeObserver | null;
  declare _lastPointerType: string | null;

  /** Spec: INV-16, INV-117, 11-r. @purity non-pure */
  constructor(
    preview: HTMLElement,
    topbar: HTMLElement | null = null,
    isMarkdownShown: () => boolean = () => true,
    onScrollBoxRemoved: ((frame: HTMLElement) => void) | null = null,
  ) {
    this._preview = preview;
    this._images = new Map();
    this._turn = new EventTurn();
    this._events = new EventDispatcher(this._turn, (name, input) => this._step(name, input!));
    this._isMarkdownShown = isMarkdownShown;
    this._onScrollBoxRemoved = onScrollBoxRemoved;
    this._imageSizes = createImageBoxObserver((images) => this._refreshTabStops(images));
    this._listeners = new window.AbortController();
    this._lastPointerType = null;
    this._mutations = new MutationObserver((records) => this._refreshChangedImages(records));
    this._mutations.observe(preview, { childList: true, subtree: true });
    this._listen();
    this._markWithImages();
    this._barSize = this._watchTopbar(topbar);
    this._refreshAll();
  }

  /** Spec: INV-16, INV-117. @purity non-pure */
  dispose() {
    this._mutations.disconnect();
    this._imageSizes?.disconnect();
    this._barSize?.disconnect();
    this._listeners.abort();
    for (const image of this._images.keys()) this._post("zoomDisabled", { image });
  }

  // Section: semi-pure-mutable

  /** Spec: INV-16b, INV-117. @purity semi-pure-mutable */
  findScrollContainerAt(target: Element): HTMLElement | null {
    const image = this._imageAt(target);
    const zoom = image && this._images.get(image);
    return zoom && zoom.step > 0 ? zoom.frame : null;
  }

  /** Spec: INV-117. @purity semi-pure-mutable */
  _imageAt(target: EventTarget | null): HTMLImageElement | null {
    if (!(target instanceof Element)) return null;
    let image = target instanceof HTMLImageElement ? target : null;
    if (!image && target.classList.contains(FRAME)) {
      const media = target.firstElementChild;
      const framed = media instanceof HTMLImageElement ? media : media?.querySelector("img");
      if (framed && this._images.get(framed)?.frame === target) image = framed;
    }
    const isInDocument = image && this._preview.contains(image) && !image.closest(EXCLUDED);
    return isInDocument ? image : null;
  }

  // Section: non-pure

  /** Spec: INV-117. @purity non-pure */
  _listen() {
    const signal = this._listeners.signal;
    this._preview.addEventListener("wheel", (event) => this._wheel(event), { passive: false, signal });
    this._preview.addEventListener("dblclick", (event) => this._doubleClick(event), { capture: true, signal });
    this._preview.addEventListener("pointerdown",
      /** Spec: INV-57. @purity non-pure */
      (event) => { this._lastPointerType = event.pointerType; }, { capture: true, signal });
    this._preview.addEventListener("keydown", (event) => this._key(event), { signal });
    this._preview.addEventListener("focusout", (event) => this._leaveFocus(event), { signal });
    for (const type of ["load", "error"]) {
      /** Spec: INV-19, INV-117. @purity non-pure */
      this._preview.addEventListener(type, (event) => {
        const image = this._imageAt(event.target);
        if (image) this._refreshTabStops([image]);
      }, { capture: true, signal });
    }
    this._preview.addEventListener("toggle", () => this._refreshAll(), { capture: true, signal });
    window.addEventListener("resize", () => this._refreshAll(), { signal });
  }

  /**
   * Spec: INV-117.
   * Why: On a touch screen the preview grows with the document. The available height depends on the sticky bar, including when the reader resizes its text box.
   * @purity non-pure
   */
  _watchTopbar(topbar: HTMLElement | null): ResizeObserver | null {
    if (!topbar) return null;
    /** Spec: INV-117. @purity non-pure */
    const update = () => {
      const height = `${topbar.getBoundingClientRect().height}px`;
      this._preview.style.setProperty(TOPBAR_HEIGHT, height);
      this._refreshAll();
    };
    if (typeof ResizeObserver !== "function") {
      update();
      return null;
    }
    // Why: The observer tells the size once before the first paint, and to read it here would lay the page out in the middle of the start (INV-81).
    const observer = new ResizeObserver(update);
    observer.observe(topbar, { box: "border-box" });
    return observer;
  }

  /** Spec: INV-117. @purity non-pure */
  _refreshAll() {
    if (!this._isMarkdownShown()) return;
    const images = this._preview.querySelectorAll("img");
    this._observeImages(images);
    this._refreshTabStops(images);
  }

  /** Spec: INV-117. @purity non-pure */
  _observeImages(images: Iterable<HTMLImageElement>) {
    if (!this._imageSizes) return;
    for (const image of images) {
      if (this._imageAt(image)) this._imageSizes.observe(image);
    }
  }

  /**
   * Spec: INV-117, 5.25.
   * Why: The preview is a size container for the height of its images, and that costs each reading of a style a layout, so a document without images goes without (style.css).
   * @purity non-pure
   */
  _markWithImages() {
    this._preview.classList.toggle(WITH_IMAGES, this._preview.querySelector("img") !== null);
  }

  /** Spec: INV-29, INV-117. @purity non-pure */
  _refreshChangedImages(records: MutationRecord[]) {
    const { added, removed } = readChangedImages(records);
    if (added.size + removed.size > 0) this._markWithImages();
    for (const image of removed) {
      if (this._preview.contains(image)) continue;
      added.delete(image);
      this._imageSizes?.unobserve(image);
      this._post("imageRemoved", { image });
    }
    this._observeImages(added);
    this._refreshTabStops(added);
  }

  /**
   * Spec: INV-117.
   * Why: Used CSS dimensions retain subpixel layout sizes through transforms. The picture is contained in the content box.
   * @purity semi-pure-mutable
   */
  _readDrawnWidth(image: HTMLImageElement): number {
    if (image.naturalWidth <= 0 || image.offsetWidth === 0) return 0;
    const style = window.getComputedStyle(image);
    let width = parseFloat(style.width);
    let height = parseFloat(style.height);

    if (style.boxSizing === "border-box") {
      width -= parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
        + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      height -= parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
        + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    }

    return drawnImageWidth(Math.max(0, width), Math.max(0, height), image.naturalWidth, image.naturalHeight);
  }

  /**
   * Spec: INV-117.
   * Why: The uncapped reading keeps the author's sizes, including relative sizes. The temporary styles are read as a batch and taken back before the next paint.
   * @purity non-pure
   */
  _measureFittedWidths(images: Iterable<HTMLImageElement>) {
    const candidates = [...images]
      .filter((image) => this._imageAt(image) && this._images.get(image)?.currentImageZoomState !== "zoomed")
      .map(
        /** @purity semi-pure-mutable */
        (image) => {
          const naturalWidthPx = image.naturalWidth;
          return { image, drawnWidthPx: this._readDrawnWidth(image), naturalWidthPx, uncappedWidthPx: naturalWidthPx };
        },
      );
    const withWrittenSize = candidates.filter(
      /** @purity semi-pure-mutable */
      ({ image, drawnWidthPx, naturalWidthPx }) => {
        const hasSize = image.hasAttribute("width") || image.hasAttribute("height") || image.hasAttribute("style");
        return hasSize && isImageFitLimited(drawnWidthPx, naturalWidthPx, naturalWidthPx);
      },
    );
    for (const { image } of withWrittenSize) image.classList.add(MEASURING);
    try {
      for (const item of withWrittenSize) item.uncappedWidthPx = this._readDrawnWidth(item.image);
    } finally {
      for (const { image } of withWrittenSize) image.classList.remove(MEASURING);
    }
    return candidates.map(({ image, drawnWidthPx, uncappedWidthPx, naturalWidthPx }) => ({
      image,
      drawnWidthPx: isImageFitLimited(drawnWidthPx, uncappedWidthPx, naturalWidthPx) ? drawnWidthPx : 0,
    }));
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _refreshTabStops(images: Iterable<HTMLImageElement>) {
    for (const measurement of this._measureFittedWidths(images)) this._post("sizeMeasured", measurement);
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _restoreTabStop(image: HTMLImageElement, writtenTabIndex: string | null) {
    if (writtenTabIndex === null) image.removeAttribute("tabindex");
    else image.setAttribute("tabindex", writtenTabIndex);
  }

  /** Spec: INV-14, INV-117, 11-r. @purity non-pure */
  _leaveFocus(event: FocusEvent) {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    if (this._images.get(image)?.currentImageZoomState === "unfittedWithFocus") this._post("focusLeft", { image });
  }

  /** Spec: INV-117. @purity non-pure */
  _wheel(event: WheelEvent) {
    const isZoomWheel = event.ctrlKey && !event.defaultPrevented && event.deltaY !== 0;
    if (!isZoomWheel) return;
    this._takeZoom(event, event.deltaY < 0 ? "in" : "out");
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _key(event: KeyboardEvent) {
    const step = zoomKeyStep(event);
    if (step === null || event.target !== this._preview.ownerDocument.activeElement) return;
    this._takeZoom(event, step);
  }

  /** Spec: INV-57, INV-117. @purity non-pure */
  _doubleClick(event: MouseEvent) {
    if (this._lastPointerType !== null && this._lastPointerType !== "mouse") return;
    this._takeZoom(event, "reset");
  }

  /** Spec: 11-r. @purity non-pure */
  _takeZoom(event: Event, direction: ZoomDirection) {
    const image = this._imageAt(event.target);
    if (!image) return;
    /** @purity non-pure */
    this._turn.run(() => {
      const measurement = this._measureFittedWidths([image])[0];
      if (measurement) this._events.post("sizeMeasured", measurement);
      this._events.post(direction === "reset" ? "zoomResetRequested" : "zoomStepRequested", {
        image, event, direction, drawnWidthPx: measurement?.drawnWidthPx ?? 0,
      });
    });
  }

  /** Spec: 11-r. @purity non-pure */
  _post(name: ImageZoomEvent, input: ZoomInput) {
    this._turn.run(() => this._events.post(name, input));
  }

  /** Spec: 11-r. @purity non-pure */
  _step(name: ImageZoomEvent, input: ZoomInput) {
    const { image, drawnWidthPx = 0, direction } = input;
    const state = this._images.get(image) ?? {
      currentImageZoomState: "unfitted", writtenTabIndex: null, frame: null, range: null, step: 0,
    };
    if (name === "imageRemoved" || name === "zoomDisabled") this._images.delete(image);
    else this._images.set(image, state);

    const range = state.range ?? (name === "zoomStepRequested" ? imageZoomRange(drawnWidthPx, image.naturalWidth, CONFIG.zoom) : null);
    const step = range && name === "zoomStepRequested"
      ? nextImageZoomStep(state.step, direction === "out" ? -1 : 1, range)
      : state.step;
    const isFitLimited = drawnWidthPx > 0;
    const isFocusKept = state.writtenTabIndex === null && image.ownerDocument.activeElement === image;
    const isStepChanged = step !== state.step;
    const guards: Record<string, boolean> = {
      isFitLimited,
      "isFitFree&&isFocusKept": !isFitLimited && isFocusKept,
      "isFitFree&&isFocusElsewhere": !isFitLimited && !isFocusKept,
      isStepChanged,
      isNextStepZero: isStepChanged && step === 0,
      isNextStepOther: isStepChanged && step !== 0,
    };
    const next = selectCell(imageZoomStateMachine[name][state.currentImageZoomState], (guard) => guards[guard]);
    if (!next) return;
    if (state.currentImageZoomState === "unfitted") state.writtenTabIndex = image.getAttribute("tabindex");
    state.currentImageZoomState = next.to;
    for (const action of next.actions) this._runTransitionAction(action, input, state, step, range);
  }

  /** Spec: 11-r. @purity non-pure */
  _runTransitionAction(action: string, { image, event }: ZoomInput, state: ImageZoomState, step: number, range: ImageZoomRange | null) {
    switch (action) {
      case "addTabStop":
        image.tabIndex = 0;
        break;
      case "leaveTabOrder":
        image.tabIndex = -1;
        break;
      case "restoreTabStop":
        this._restoreTabStop(image, state.writtenTabIndex);
        break;
      case "takeInput":
        event?.preventDefault();
        break;
      case "addFrame":
        this._startZoom(image, state, range!);
        break;
      case "applyStep":
        this._changeStep(state, step);
        break;
      case "removeFrame":
        this._reset(image, state);
        break;
      case "measureSize":
        this._turn.add(() => this._refreshTabStops([image]));
        break;
      default:
        throw new Error(`Unknown image zoom action: ${action}`);
    }
  }

  /** Spec: INV-117. @purity non-pure */
  _startZoom(image: HTMLImageElement, state: ImageZoomState, range: ImageZoomRange) {
    const parent = image.parentElement;
    const media = parent?.localName === "picture" ? parent : image;
    const frame = image.ownerDocument.createElement("span");
    const isPreviouslyFocused = image.ownerDocument.activeElement === image;
    frame.className = FRAME;
    state.frame = frame;
    state.range = range;
    media.before(frame);
    moveMedia(frame, media, null);
    this._restoreFocus(image, isPreviouslyFocused);
  }

  /** Spec: INV-117. @purity non-pure */
  _changeStep(state: ImageZoomState, step: number) {
    const { frame, range } = state;
    state.step = step;
    frame!.classList.toggle("grsmd-image-pannable", step > 0);
    frame!.style.setProperty(ZOOM_WIDTH, `${imageWidthAtStep(step, range!)}px`);
  }

  /** Spec: INV-117, 11-r. @purity non-pure */
  _reset(image: HTMLImageElement, state: ImageZoomState) {
    const { frame } = state;
    if (!frame) return;
    const parent = frame.parentNode;
    const media = frame.firstElementChild;
    const isPreviouslyFocused = image.ownerDocument.activeElement === image;
    if (parent && media instanceof HTMLElement) moveMedia(parent, media, frame);
    state.frame = null;
    state.range = null;
    state.step = 0;
    frame.remove();
    this._onScrollBoxRemoved?.(frame);
    this._restoreFocus(image, isPreviouslyFocused);
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _restoreFocus(image: HTMLImageElement, isPreviouslyFocused: boolean) {
    if (isPreviouslyFocused && image.ownerDocument.activeElement !== image) image.focus({ preventScroll: true });
  }
}
