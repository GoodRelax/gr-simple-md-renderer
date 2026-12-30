// Spec: 3.3, 11-c, 11-d, 11-e, 11-f, 11-g.
// Why: The helpers are pure because they only build frozen values.

export type Transition = Readonly<{ to: string; actions: ReadonlyArray<string>; guard?: string }>;

/**
 * Spec: 11-b.
 * Why: An event that cannot come in a state is told to the console, while null is an event that the state lets go.
 */
export const UNEXPECTED = "unexpected";

export type TableEntry = Transition | ReadonlyArray<Transition> | typeof UNEXPECTED;

/** Summary: The type shall hold a state machine whose rows are the events and whose columns are the states. */
export type StateTable = Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>>;

/**
 * @purity pure
 * @param to - next state
 */
export function cell(to: string, actions: string[], guard?: string): Transition {
  const transition: { to: string; actions: ReadonlyArray<string>; guard?: string } = { to, actions: Object.freeze(actions) };
  if (guard) transition.guard = guard;
  return Object.freeze(transition);
}

/**
 * Summary: The function shall return the cell for each current state in the order of states, where null means that the event is ignored.
 * @purity pure
 */
export function row(states: string[], cells: Array<TableEntry | null>): Readonly<Record<string, TableEntry | null>> {
  return Object.freeze(Object.fromEntries(states.map((state, index) => [state, cells[index] ?? null])));
}

/**
 * Spec: 11-b.
 * Summary: The function shall accept a last alternative with no guard ("else").
 * @purity pure
 * @param cells - made with cell()
 */
export function choice(...cells: Transition[]): ReadonlyArray<Transition> {
  return Object.freeze(cells);
}

/**
 * Summary: The function shall return the first alternative whose guard is true, where an alternative without a guard always matches, or null when nothing changes.
 * @purity pure
 * @param entry - a cell, a choice(), null or UNEXPECTED
 */
export function selectCell(entry: TableEntry | null, isGuardTrue: (guard: string) => boolean): Transition | null {
  if (!entry || entry === UNEXPECTED) return null;
  const alternatives = Array.isArray(entry) ? entry : [entry];
  return alternatives.find((c) => !c.guard || isGuardTrue(c.guard)) ?? null;
}

/** Summary: The type shall be the inputs of a union that can have one of the events. */
type InputOf<Input extends { event: string }, Name extends string> = Input extends { event: infer Given } ? ([Given & Name] extends [never] ? never : Input) : never;

/**
 * Spec: 11-b.
 * Summary: The function shall return the input as the one of the events that an action runs for, and throw for the input of another event.
 * Why: The table names the actions of an event as text, so the type check alone cannot see that an action gets what it reads.
 * @purity pure
 */
export function inputOf<Input extends { event: string }, Name extends Input["event"]>(input: Input, ...events: Name[]): InputOf<Input, Name> {
  if (!events.some((event) => event === input.event)) throw new Error(`An action of ${events.join(", ")} ran for ${input.event}`);
  return input as InputOf<Input, Name>;
}
