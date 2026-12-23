import type EventTurn from "../../js/classes/EventTurn.ts";

/**
 * Summary: The function shall return the part with each method as an entry of the queue, as the browser calls it through its handlers, and so for the named parts it holds.
 * Why: A test calls the methods from outside, where the work they queue would have no turn to run in (EventTurn.add throws).
 */
export function inTurn<Part extends object>(part: Part, turn: EventTurn, held: ReadonlyArray<string> = []): Part {
  return new Proxy(part, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value === "function") return Object.assign((...args: unknown[]) => turn.run(() => value.apply(target, args)), value);
      return value && held.includes(String(key)) ? inTurn(value, turn) : value;
    },
  });
}
