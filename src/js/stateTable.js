// Spec: 3.3, 11-c, 11-d, 11-e, 11-f, 11-g.
// Why: The helpers are pure because they only build frozen values.

/**
 * @typedef {Readonly<{to: string, actions: ReadonlyArray<string>, guard?: string}>} Transition
 * @typedef {Transition|ReadonlyArray<Transition>} TableEntry
 */

/**
 * @purity pure
 * @param {string} to - next state
 * @param {string[]} actions
 * @param {string} [guard]
 * @returns {Transition}
 */
export function cell(to, actions, guard) {
  /** @type {{to: string, actions: ReadonlyArray<string>, guard?: string}} */
  const transition = { to, actions: Object.freeze(actions) };
  if (guard) transition.guard = guard;
  return Object.freeze(transition);
}

/**
 * Summary: The function shall return the cell for each current state in the order of states, where null means no change.
 * @purity pure
 * @param {string[]} states
 * @param {Array<TableEntry|null>} cells
 * @returns {Readonly<Record<string, TableEntry|null>>}
 */
export function row(states, cells) {
  /** @type {Record<string, TableEntry|null>} */
  const byState = {};
  for (let index = 0; index < states.length; index++) byState[states[index]] = cells[index] ?? null;
  return Object.freeze(byState);
}

/**
 * Spec: 11-b.
 * Summary: The function shall accept a last alternative with no guard ("else").
 * @purity pure
 * @param {...Transition} cells - made with cell()
 * @returns {ReadonlyArray<Transition>}
 */
export function choice(...cells) {
  return Object.freeze(cells);
}

/**
 * Summary: The function shall return the first alternative whose guard is true, where an alternative without a guard always matches, or null.
 * @purity pure
 * @param {TableEntry|null} entry - a cell, a choice() or null
 * @param {(guard: string) => boolean} isGuardTrue
 * @returns {Transition|null}
 */
export function selectCell(entry, isGuardTrue) {
  if (!entry) return null;
  const alternatives = Array.isArray(entry) ? entry : [entry];
  return alternatives.find((c) => !c.guard || isGuardTrue(c.guard)) ?? null;
}
