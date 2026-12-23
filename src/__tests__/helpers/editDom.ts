import { vi } from "vitest";

/** Why: jsdom reports offsetX and offsetY as clientX and clientY. */
export function pointer(
  el: EventTarget,
  type: string,
  { x = 10, y = 10, pointerType = "mouse", button = 0, pointerId = 1 } = {},
): PointerEvent {
  const e = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: x,
    clientY: y,
    pointerType,
    button,
    pointerId,
  });
  el.dispatchEvent(e);
  return e;
}

/** Summary: The function shall send a pointerdown on downEl, and then a pointerup on upEl moved by (dx, dy). */
export function tap(downEl: EventTarget, { upEl = downEl, dx = 0, dy = 0, pointerType = "mouse", button = 0 } = {}) {
  pointer(downEl, "pointerdown", { x: 10, y: 10, pointerType, button });
  pointer(upEl, "pointerup", { x: 10 + dx, y: 10 + dy, pointerType, button });
}

/** Summary: The function shall send a keydown and return the event, whose defaultPrevented tells whether a handler took it. */
export function keydown(el: EventTarget, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
}

/** Summary: The function shall count the listeners that each target gets and gives up, until restore() or vi.restoreAllMocks() ends the count. */
export function trackListeners() {
  const add = vi.spyOn(EventTarget.prototype, "addEventListener");
  const remove = vi.spyOn(EventTarget.prototype, "removeEventListener");
  const key = (args: unknown[]) => {
    const opt = args[2];
    const capture = typeof opt === "boolean" ? opt : Boolean((opt as AddEventListenerOptions | undefined)?.capture);
    return `${args[0]}|${capture}`;
  };
  /** Why: A listener is the same one when its type, function and capture are the same. */
  function active(match: (target: EventTarget) => boolean): number {
    const live: { target: EventTarget; fn: unknown; key: string }[] = [];
    const events: { order: number; kind: "add" | "remove"; target: EventTarget; args: unknown[] }[] = [];
    add.mock.calls.forEach((args, i) => events.push({ order: add.mock.invocationCallOrder[i], kind: "add", target: add.mock.contexts[i] as EventTarget, args }));
    remove.mock.calls.forEach((args, i) => events.push({ order: remove.mock.invocationCallOrder[i], kind: "remove", target: remove.mock.contexts[i] as EventTarget, args }));
    events.sort((a, b) => a.order - b.order);
    for (const ev of events) {
      if (!match(ev.target)) continue;
      const found = live.findIndex((l) => l.target === ev.target && l.fn === ev.args[1] && l.key === key(ev.args));
      if (ev.kind === "add" && found < 0) live.push({ target: ev.target, fn: ev.args[1], key: key(ev.args) });
      if (ev.kind === "remove" && found >= 0) live.splice(found, 1);
    }
    return live.length;
  }
  return { active, restore: () => { add.mockRestore(); remove.mockRestore(); } };
}
