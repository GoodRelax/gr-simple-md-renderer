// Spec: INV-16, INV-16b, INV-117.
// Summary: The class shall enable image zoom and drag while the current pointers support them.

import DiagramPanController from "./DiagramPanController.ts";
import ImageZoom from "./ImageZoom.ts";

export default class ImageZoomControls {
  declare _preview: HTMLElement;
  declare _topbar: HTMLElement | null;
  declare _fine: MediaQueryList;
  declare _coarse: MediaQueryList;
  declare _zoom: ImageZoom | null;
  declare _drag: { pan: DiagramPanController; listeners: AbortController } | null;

  /** Spec: INV-16, INV-16b, INV-117. @purity non-pure */
  constructor(preview: HTMLElement, topbar: HTMLElement | null = null) {
    this._preview = preview;
    this._topbar = topbar;
    this._fine = window.matchMedia("(pointer: fine)");
    this._coarse = window.matchMedia("(any-pointer: coarse)");
    this._zoom = null;
    this._drag = null;
    const onChange = () => this._sync();
    this._fine.addEventListener("change", onChange);
    this._coarse.addEventListener("change", onChange);
    this._sync();
  }

  /** Spec: INV-16, INV-16b, INV-117. @purity non-pure */
  _sync() {
    if (!this._fine.matches) {
      this._stopZoom();
      return;
    }
    this._zoom ??= new ImageZoom(
      this._preview,
      this._topbar,
      () => !this._preview.ownerDocument.body.classList.contains("view-code"),
      (frame) => this._drag?.pan.scrollBoxRemoved(frame),
    );
    if (this._coarse.matches) this._stopDrag();
    else this._drag ??= this._startDrag(this._zoom);
  }

  /** Spec: INV-16b, INV-117. @purity non-pure */
  _startDrag(zoom: ImageZoom) {
    const listeners = new window.AbortController();
    const pan = new DiagramPanController(
      this._preview, (target) => zoom.findScrollContainerAt(target), listeners.signal,
      { canScrollBoxVertically: false, turn: zoom._turn },
    );
    return { pan, listeners };
  }

  /** Spec: INV-16b, INV-117. @purity non-pure */
  _stopDrag() {
    this._drag?.listeners.abort();
    this._drag = null;
  }

  /** Spec: INV-16, INV-16b, INV-117. @purity non-pure */
  _stopZoom() {
    this._zoom?.dispose();
    this._stopDrag();
    this._zoom = null;
  }
}
