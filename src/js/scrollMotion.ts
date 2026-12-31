// Spec: SC-06.
// Summary: The module shall compute the motion of a scroll from numbers only.

export type ScrollConfig = { acceleration: number; maxSpeed: number; friction: number; reducedMotionStepPx: number };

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
