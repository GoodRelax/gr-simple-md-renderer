// Spec: 11-g.
// Summary: The module shall name the states of an on-demand library, and tell which ones are the last.

export const NOT_ARRIVED = "notArrived";

export const ARRIVED = "arrived";

export const READY = "ready";

export const FAILED = "failed";

/** Spec: 11-g (1). */
export const LIBRARY_STATES = Object.freeze([NOT_ARRIVED, ARRIVED, READY, FAILED]) as string[];

/**
 * @purity pure
 * @returns ready or failed: the library will not change any more
 */
export function isFinal(state: string): boolean {
  return state === READY || state === FAILED;
}
