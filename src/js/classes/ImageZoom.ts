// Spec: INV-16, INV-16b, INV-117, 5.25.
// Summary: The class shall give fitted document images zoom, focus and a scroll frame.

import { CONFIG } from "../config.ts";
import { drawnImageWidth, imageWidthAtStep, imageZoomRange, isImageFitLimited, nextImageZoomStep } from "../imageFit.ts";
import { zoomKeyStep } from "../keyInput.ts";
import { changedImages, imageBoxObserver } from "../imageBoxes.ts";

const EXCLUDED = "td, th, .mermaid, .plantuml-wrapper, .plantuml-diagram, .external-image-placeholder";
const ZOOM_WIDTH = "--grsmd-image-zoom-width";
const TOPBAR_HEIGHT = "--grsmd-image-topbar-height";
const MEASURING = "grsmd-image-measuring";

type Zoom = { frame: HTMLSpanElement; range: ReturnType<typeof imageZoomRange>; step: number };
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
  declare _zooms: WeakMap<HTMLImageElement, Zoom>;
  declare _imageByFrame: WeakMap<Element, HTMLImageElement>;
  declare _writtenTabs: Map<HTMLImageElement, string | null>;
  declare _imageSizes: ResizeObserver | null;
  declare _listeners: AbortController;
  declare _mutations: MutationObserver;
  declare _barSize: ResizeObserver | null;
  declare _lastPointerType: string | null;

  /** Spec: INV-16, INV-117. @purity non-pure */
  constructor(preview: HTMLElement, topbar: HTMLElement | null = null) {
    this._preview = preview;
    this._zooms = new WeakMap();
    this._imageByFrame = new WeakMap();
    this._writtenTabs = new Map();
    this._imageSizes = imageBoxObserver((images) => this._refreshTabStops(images));
    this._listeners = new window.AbortController();
    this._lastPointerType = null;
    this._mutations = new MutationObserver((records) => this._refreshChangedImages(records));
    this._mutations.observe(preview, { childList: true, subtree: true });
    this._listen();
    this._barSize = this._watchTopbar(topbar);
    this._refreshAll();
  }

  /** Spec: INV-16, INV-117. @purity non-pure */
  dispose() {
    this._mutations.disconnect();
    this._imageSizes?.disconnect();
    this._barSize?.disconnect();
    this._listeners.abort();
    for (const image of this._writtenTabs.keys()) {
      this._reset(image);
      this._restoreTabStop(image);
    }
  }

  /** Spec: INV-16b, INV-117. @purity semi-pure-mutable */
  findScrollContainerAt(target: Element): HTMLElement | null {
    const image = this._imageAt(target);
    const zoom = image && this._zooms.get(image);
    return zoom && zoom.step > 0 ? zoom.frame : null;
  }

  /** Spec: INV-117. @purity semi-pure-mutable */
  _imageAt(target: EventTarget | null): HTMLImageElement | null {
    if (!(target instanceof Element)) return null;
    const image = target instanceof HTMLImageElement ? target : this._imageByFrame.get(target);
    const isInDocument = image && this._preview.contains(image) && !image.closest(EXCLUDED);
    return isInDocument ? image : null;
  }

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
    update();
    if (typeof ResizeObserver !== "function") return null;
    const observer = new ResizeObserver(update);
    observer.observe(topbar, { box: "border-box" });
    return observer;
  }

  /** Spec: INV-117. @purity non-pure */
  _refreshAll() {
    if (this._preview.ownerDocument.body.classList.contains("view-code")) return;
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

  /** Spec: INV-29, INV-117. @purity non-pure */
  _refreshChangedImages(records: MutationRecord[]) {
    const { added, removed } = changedImages(records);
    for (const image of removed) {
      if (this._preview.contains(image)) continue;
      added.delete(image);
      this._imageSizes?.unobserve(image);
      this._reset(image);
      this._restoreTabStop(image);
    }
    this._observeImages(added);
    this._refreshTabStops(added);
  }

  /**
   * Spec: INV-117.
   * Why: Used CSS dimensions retain subpixel layout sizes through transforms. The picture is contained in the content box.
   * @purity semi-pure-mutable
   */
  _drawnWidth(image: HTMLImageElement): number {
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
  _fittedWidths(images: Iterable<HTMLImageElement>) {
    const candidates = [...images].map(
      /** Spec: INV-117. @purity semi-pure-mutable */
      (image) => {
        const canMeasure = this._imageAt(image) && !this._zooms.has(image);
        return { image, drawn: canMeasure ? this._drawnWidth(image) : 0, written: image.naturalWidth };
      },
    );
    const withWrittenSize = candidates.filter(
      /** Spec: INV-117. @purity semi-pure-mutable */
      ({ image, drawn, written }) => {
      const hasSize = image.hasAttribute("width") || image.hasAttribute("height") || image.hasAttribute("style");
        return hasSize && isImageFitLimited(drawn, written, written);
      },
    );
    for (const { image } of withWrittenSize) image.classList.add(MEASURING);
    try {
      for (const item of withWrittenSize) item.written = this._drawnWidth(item.image);
    } finally {
      for (const { image } of withWrittenSize) image.classList.remove(MEASURING);
    }
    return candidates.map(({ image, drawn, written }) => ({
      image,
      width: isImageFitLimited(drawn, written, image.naturalWidth) ? drawn : 0,
    }));
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _refreshTabStops(images: Iterable<HTMLImageElement>) {
    for (const { image, width } of this._fittedWidths(images)) {
      this._setTabStop(image, width > 0 || this._zooms.has(image));
    }
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _setTabStop(image: HTMLImageElement, enabled: boolean) {
    const written = this._writtenTabs.get(image);
    if (enabled) {
      if (written === undefined) this._writtenTabs.set(image, image.getAttribute("tabindex"));
      if (image.tabIndex !== 0) image.tabIndex = 0;
      return;
    }
    if (written === null && image.ownerDocument.activeElement === image) {
      image.tabIndex = -1;
      return;
    }
    this._restoreTabStop(image);
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _restoreTabStop(image: HTMLImageElement) {
    const written = this._writtenTabs.get(image);
    if (written === undefined) return;
    if (written === null) image.removeAttribute("tabindex");
    else image.setAttribute("tabindex", written);
    this._writtenTabs.delete(image);
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _leaveFocus(event: FocusEvent) {
    const image = event.target;
    const isTemporary = image instanceof HTMLImageElement && image.tabIndex === -1 && this._writtenTabs.get(image) === null;
    if (isTemporary) this._restoreTabStop(image);
  }

  /** Spec: INV-117. @purity non-pure */
  _wheel(event: WheelEvent) {
    const shouldZoom = event.ctrlKey && !event.defaultPrevented && event.deltaY !== 0;
    if (!shouldZoom) return;
    this._takeZoom(event, event.deltaY < 0 ? 1 : -1);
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
    this._takeZoom(event, 0);
  }

  /** Spec: INV-117. @purity non-pure */
  _takeZoom(event: Event, direction: -1 | 0 | 1) {
    const image = this._imageAt(event.target);
    if (!image) return;
    const zoom = this._zooms.get(image);
    const width = zoom ? 0 : this._fittedWidths([image])[0].width;
    if (!zoom && width <= 0) return;
    event.preventDefault();
    if (direction === 0) {
      this._reset(image);
      this._refreshTabStops([image]);
    } else {
      this._changeStep(image, zoom ?? this._startZoom(image, width), direction);
    }
  }

  /** Spec: INV-117. @purity non-pure */
  _startZoom(image: HTMLImageElement, width: number): Zoom {
    const parent = image.parentElement;
    const media = parent?.localName === "picture" ? parent : image;
    const frame = image.ownerDocument.createElement("span");
    const wasFocused = image.ownerDocument.activeElement === image;
    frame.className = "grsmd-image-zoom-frame";
    media.before(frame);
    moveMedia(frame, media, null);
    const zoom = { frame, range: imageZoomRange(width, image.naturalWidth, CONFIG.zoom), step: 0 };
    this._zooms.set(image, zoom);
    this._imageByFrame.set(frame, image);
    this._setTabStop(image, true);
    this._restoreFocus(image, wasFocused);
    return zoom;
  }

  /** Spec: INV-117. @purity non-pure */
  _changeStep(image: HTMLImageElement, zoom: Zoom, direction: -1 | 1) {
    const next = nextImageZoomStep(zoom.step, direction, zoom.range);
    if (next === zoom.step) return;
    if (next === 0) {
      this._reset(image);
      this._refreshTabStops([image]);
      return;
    }
    zoom.step = next;
    zoom.frame.classList.toggle("grsmd-image-pannable", next > 0);
    zoom.frame.style.setProperty(ZOOM_WIDTH, `${imageWidthAtStep(next, zoom.range)}px`);
  }

  /** Spec: INV-117. @purity non-pure */
  _reset(image: HTMLImageElement) {
    const zoom = this._zooms.get(image);
    if (!zoom) return;
    const { frame } = zoom;
    const parent = frame.parentNode;
    const media = frame.firstElementChild;
    const wasFocused = image.ownerDocument.activeElement === image;
    if (parent && media instanceof HTMLElement) moveMedia(parent, media, frame);
    this._zooms.delete(image);
    this._imageByFrame.delete(frame);
    frame.remove();
    this._restoreFocus(image, wasFocused);
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _restoreFocus(image: HTMLImageElement, wasFocused: boolean) {
    if (wasFocused && image.ownerDocument.activeElement !== image) image.focus({ preventScroll: true });
  }
}
