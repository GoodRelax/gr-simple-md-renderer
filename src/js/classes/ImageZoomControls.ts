// Spec: INV-16, INV-16b, INV-117.
// Summary: The class shall enable image zoom and drag while the current pointers support them.

import DiagramPanController from "./DiagramPanController.ts";
import ImageZoom from "./ImageZoom.ts";

class ImagePan extends DiagramPanController {
  /** Spec: INV-16b, INV-117. @purity semi-pure-mutable */
  override findScrollContainerAt(target: Element): HTMLElement | null {
    return this._imageFrameAt(target);
  }
}

export default class ImageZoomControls {
  declare _preview: HTMLElement;
  declare _topbar: HTMLElement | null;
  declare _fine: MediaQueryList;
  declare _coarse: MediaQueryList;
  declare _onChange: () => void;
  declare _zoom: ImageZoom | null;
  declare _drag: { pan: ImagePan; listeners: AbortController } | null;

  /** Spec: INV-16, INV-16b, INV-117. @purity non-pure */
  constructor(preview: HTMLElement, topbar: HTMLElement | null = null) {
    this._preview = preview;
    this._topbar = topbar;
    this._fine = window.matchMedia("(pointer: fine)");
    this._coarse = window.matchMedia("(any-pointer: coarse)");
    this._zoom = null;
    this._drag = null;
    this._onChange = () => this._sync();
    this._fine.addEventListener("change", this._onChange);
    this._coarse.addEventListener("change", this._onChange);
    this._sync();
  }

  /** Spec: INV-16, INV-16b, INV-117. @purity non-pure */
  dispose() {
    this._fine.removeEventListener("change", this._onChange);
    this._coarse.removeEventListener("change", this._onChange);
    this._stopZoom();
  }

  /** Spec: INV-16, INV-16b, INV-117. @purity non-pure */
  _sync() {
    if (!this._fine.matches) {
      this._stopZoom();
      return;
    }
    this._zoom ??= new ImageZoom(this._preview, this._topbar);
    if (this._coarse.matches) this._stopDrag();
    else this._drag ??= this._startDrag(this._zoom);
  }

  /** Spec: INV-16b, INV-117. @purity non-pure */
  _startDrag(zoom: ImageZoom) {
    const listeners = new window.AbortController();
    const pan = new ImagePan(this._preview, (target) => zoom.findScrollContainerAt(target), listeners.signal);
    return { pan, listeners };
  }

  /** Spec: INV-16b, INV-117. @purity non-pure */
  _stopDrag() {
    if (!this._drag) return;
    this._drag.pan.endPan();
    this._drag.listeners.abort();
    this._drag = null;
  }

  /** Spec: INV-16, INV-16b, INV-117. @purity non-pure */
  _stopZoom() {
    this._stopDrag();
    this._zoom?.dispose();
    this._zoom = null;
  }
}
