import type EventTurn from "./EventTurn.ts";
import type { WorkFailed } from "./EventTurn.ts";

/**
 * Spec: 3.3, AT-EVQ.
 * Summary: The class shall be the one way into the state machines of a component: it queues each event, and hands it to the component as a transition of its own.
 */
export default class EventDispatcher<EventName extends string, Input = null> {
  declare _turn: EventTurn;
  declare _step: (event: EventName, input: Input | null) => void;

  /**
   * @param step - looks the event up in the component's table and runs the cell
   * @purity non-pure
   */
  constructor(turn: EventTurn, step: (event: EventName, input: Input | null) => void) {
    this._turn = turn;
    this._step = step;
  }

  /**
   * Summary: The method shall queue the event and return at once, before the event is handled.
   * @param then - runs when the event and all that came from it are done; what reads their result belongs here
   * @param failed - runs once when any of them, or then, threw (EventTurn.add)
   * @purity non-pure
   */
  post(event: EventName, input: Input | null = null, then?: () => void, failed?: WorkFailed) {
    /** @purity non-pure */
    this._turn.add(() => this._turn.transit(() => this._step(event, input)), then, failed);
  }
}
