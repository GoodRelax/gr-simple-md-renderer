type ScrollConfig = { acceleration: number; maxSpeed: number; friction: number; reducedMotionStepPx: number };

/** Why: A long gap between frames would make a large step, so the step is capped. */
const MAX_FRAME_MS = 50;
/** Why: Friction is normalised to 60 fps so behaviour is frame-rate independent. */
const FRICTION_FRAME_MS = 16.67;
const STOP_VELOCITY = 0.005;

/**
 * Summary: The function shall return the time step of a frame in milliseconds, capped.
 * @purity pure
 */
export function frameStepMs(ts: number, lastTs: number): number {
  return Math.min(ts - lastTs, MAX_FRAME_MS);
}

/**
 * Summary: The function shall return the velocity after one frame: faster up to the limit while the key is held, and slower by friction after it.
 * @purity pure
 */
export function nextVelocity(velocity: number, dt: number, isKeyHeld: boolean, config: ScrollConfig): number {
  if (isKeyHeld) return Math.min(velocity + config.acceleration * dt, config.maxSpeed);
  return velocity * Math.pow(config.friction, dt / FRICTION_FRAME_MS);
}

/**
 * Why: A held key never ends the motion: at the first step after a frame gap under 5 ms (a fast display, or Firefox's uneven frames) the speed is still below the limit.
 * @purity pure
 */
export function isMotionContinued(velocity: number, isKeyHeld: boolean): boolean {
  return isKeyHeld || velocity > STOP_VELOCITY;
}

/**
 * Summary: The class shall animate keyboard scrolling by a velocity-friction model, started by startScroll(dir) on keydown ArrowUp/Down, stopped by stopScroll() on keyup, and ended by destroy() on page leave or clear.
 * Summary: The class shall move one step at once for each startScroll(dir) instead while the reader asks for less motion (INV-119).
 */
export default class SmoothScrollEngine {
  declare _cfg: ScrollConfig;
  declare _prefersReducedMotion: () => boolean;
  declare _scrollTarget: HTMLElement | null;
  declare _velocity: number;
  declare _direction: number;
  declare _isKeyHeld: boolean;
  declare _rafId: number | null;
  declare _lastTs: number | null;

  /**
   * @param config - CONFIG.scroll reference
   * @param scrollTarget - element to scroll (defaults to window)
   * @param prefersReducedMotion - asked again at each key and frame, so a setting changed while the page is open counts at once
   * @purity non-pure
   */
  constructor(config: ScrollConfig, scrollTarget?: HTMLElement, prefersReducedMotion: () => boolean = () => false) {
    this._cfg = config;
    this._prefersReducedMotion = prefersReducedMotion;
    this._scrollTarget = scrollTarget || null;
    this._velocity = 0;
    this._direction = 0; // Summary: The field shall be +1 for down and -1 for up.
    this._isKeyHeld = false;
    this._rafId = null;
    this._lastTs = null;
    this._loop = this._loop.bind(this);
  }

  /**
   * Spec: INV-119.
   * Why: A held key repeats its keydown, so a step for each call keeps scrolling without a motion of our own.
   * @purity non-pure
   */
  startScroll(direction: number) {
    if (this._prefersReducedMotion()) {
      this.destroy();
      this._setScrolling(true); // Why: INV-18b holds until keyup, or the hover would flicker between the steps.
      (this._scrollTarget || window).scrollBy(0, direction * this._cfg.reducedMotionStepPx);
      return;
    }
    this._direction = direction;
    this._isKeyHeld = true;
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
    this._isKeyHeld = false;
    if (!this._rafId) this._setScrolling(false); // Why: The steps of INV-119 have no last frame that would do this.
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
   */
  _setScrolling(active: boolean) {
    if (!this._scrollTarget) return;
    this._scrollTarget.classList.toggle("scrolling", active);
  }

  /** @purity non-pure */
  _loop(ts: number) {
    // Spec: INV-119.
    // Why: The setting can be turned on while the view is moving.
    if (this._prefersReducedMotion()) {
      this.destroy();
      return;
    }
    if (this._lastTs !== null) {
      const dt = frameStepMs(ts, this._lastTs);
      this._velocity = nextVelocity(this._velocity, dt, this._isKeyHeld, this._cfg);

      if (isMotionContinued(this._velocity, this._isKeyHeld)) {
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
