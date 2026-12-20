/**
 * Summary: The class shall animate keyboard scrolling by a velocity-friction model, started by startScroll(dir) on keydown ArrowUp/Down, stopped by stopScroll() on keyup, and ended by destroy() on page leave or clear.
 */
export default class SmoothScrollEngine {
  /**
   * @param {{acceleration: number, maxSpeed: number, friction: number}} config - CONFIG.scroll reference
   * @param {HTMLElement} [scrollTarget] - element to scroll (defaults to window)
   * @purity non-pure
   */
  constructor(config, scrollTarget) {
    this._cfg = config;
    this._scrollTarget = scrollTarget || null;
    this._velocity = 0;
    this._direction = 0; // Summary: The field shall be +1 for down and -1 for up.
    this._keyHeld = false;
    this._rafId = null;
    this._lastTs = null;
    this._loop = this._loop.bind(this);
  }

  /**
   * @purity non-pure
   * @param {number} direction
   */
  startScroll(direction) {
    this._direction = direction;
    this._keyHeld = true;
    if (!this._rafId) {
      this._lastTs = null;
      this._rafId = requestAnimationFrame(this._loop);
      this._setScrolling(true);
    }
  }

  /**
   * Why: Only the key flag is cleared, so the inertia decays naturally after keyup.
   * @purity non-pure
   */
  stopScroll() {
    this._keyHeld = false;
  }

  /**
   * @purity non-pure
   */
  destroy() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._rafId = null;
    this._velocity = 0;
    this._lastTs = null;
    this._setScrolling(false);
  }

  /**
   * Why: The .scrolling class is set on scrollTarget so that hover flicker is suppressed.
   * @purity non-pure
   * @param {boolean} active
   */
  _setScrolling(active) {
    if (!this._scrollTarget) return;
    this._scrollTarget.classList.toggle("scrolling", active);
  }

  /**
   * @purity non-pure
   * @param {number} ts
   */
  _loop(ts) {
    if (this._lastTs !== null) {
      const dt = Math.min(ts - this._lastTs, 50); // Why: A long gap between frames would make a large step, so the step is capped at 50 ms.

      if (this._keyHeld) {
        this._velocity = Math.min(
          this._velocity + this._cfg.acceleration * dt,
          this._cfg.maxSpeed,
        );
      } else {
        // Why: Friction is normalised to 60 fps so behaviour is frame-rate independent.
        this._velocity *= Math.pow(this._cfg.friction, dt / 16.67);
      }

      if (this._velocity > 0.005) {
        const target = this._scrollTarget || window;
        target.scrollBy(0, this._direction * this._velocity * dt);
      } else {
        this._velocity = 0;
        this._rafId = null;
        this._lastTs = null;
        this._setScrolling(false);
        return;
      }
    }

    this._lastTs = ts;
    this._rafId = requestAnimationFrame(this._loop);
  }
}
