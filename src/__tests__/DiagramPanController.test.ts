import { describe, it, expect, afterEach } from "vitest";
import DiagramPanController from "../js/classes/DiagramPanController.ts";

// Spec: PRT-U20.
// Why: WebKit sends no mouseup when the pressed element left the DOM, as when a click on a diagram opens its code, and a plain mouse move must not go on with that pan.

let preview: HTMLDivElement;
afterEach(() => {
  preview?.remove();
  document.body.style.cursor = "";
});

function setup() {
  preview = document.createElement("div");
  const diagram = document.createElement("div");
  diagram.className = "mermaid";
  const svg = document.createElement("span");
  diagram.append(svg);
  preview.append(diagram);
  document.body.append(preview);
  const pan = new DiagramPanController(preview);
  return { pan, diagram, svg };
}

const mouse = (target: EventTarget, type: string, { x = 0, y = 0, buttons = 1 } = {}) =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons }));

describe("AT-PAN DiagramPanController", () => {
  it("AT-PAN-01 should pan the preview by the way of a drag with the button held", () => {
    const { pan, svg } = setup();
    mouse(svg, "mousedown", { x: 10, y: 100 });
    mouse(document, "mousemove", { x: 10, y: 60 });
    expect(pan._currentPanGestureState).toBe("panning");
    expect(preview.scrollTop).toBe(40);
    mouse(document, "mouseup", { x: 10, y: 60, buttons: 0 });
    expect(pan.panState).toBe(null);
    expect(document.body.style.cursor).toBe("");
  });

  it("AT-PAN-02 should end the pan without moving anything at a move with no button held (no mouseup came)", () => {
    const { pan, svg, diagram } = setup();
    mouse(svg, "mousedown", { x: 10, y: 100 });
    mouse(document, "mousemove", { x: 10, y: 60 });
    expect(pan._currentPanGestureState).toBe("panning");
    svg.remove(); // Why: WebKit sends no mouseup for an element that left the DOM.
    const before = { scrollTop: preview.scrollTop, cursor: diagram.style.cursor };
    expect(before.cursor).toBe("grabbing");
    let scrolled = false;
    Object.defineProperty(preview, "scrollTop", { configurable: true, get: () => 0, set: () => (scrolled = true) });
    mouse(document, "mousemove", { x: 10, y: -80, buttons: 0 });
    expect(scrolled).toBe(false);
    expect(pan.panState).toBe(null);
    expect(diagram.style.cursor).toBe("");
    expect(document.body.style.cursor).toBe("");
  });

  it("AT-PAN-04 should start the pan past activationThresholdPx (utils.isBeyondDragThreshold), and not at exactly 5 px", () => {
    const { pan, svg } = setup();
    mouse(svg, "mousedown", { x: 10, y: 100 });
    mouse(document, "mousemove", { x: 13, y: 104 }); // Why: The 3-4-5 triangle makes exactly the threshold.
    expect(pan._currentPanGestureState).toBe("pressed");
    mouse(document, "mousemove", { x: 13, y: 105 });
    expect(pan._currentPanGestureState).toBe("panning");
  });

  it("AT-PAN-03 should end the pan at a pointerup or a pointercancel too", () => {
    const { pan, svg } = setup();
    for (const end of ["pointerup", "pointercancel"]) {
      mouse(svg, "mousedown", { x: 10, y: 100 });
      expect(pan.panState).not.toBe(null);
      document.dispatchEvent(new Event(end, { bubbles: true }));
      expect(pan.panState, end).toBe(null);
    }
  });
});

describe("AT-PAN-06 the release of a pan on a link is no press on the link (3.5)", () => {
  it("should stop the click of the pan only, and let a click without a pan, the next press and Enter (detail 0, or detail 1 with an empty pointerType in Firefox) go on", () => {
    const { diagram } = setup();
    const link = document.createElement("a");
    diagram.append(link);
    const click = (detail: number, pointerType = "mouse") => {
      const event = new PointerEvent("click", { bubbles: true, cancelable: true, detail, pointerType });
      link.dispatchEvent(event);
      return event.defaultPrevented;
    };
    mouse(link, "mousedown", { x: 10, y: 100 });
    mouse(document, "mouseup", { x: 12, y: 100, buttons: 0 });
    expect(click(1)).toBe(false);
    mouse(link, "mousedown", { x: 10, y: 100 });
    mouse(document, "mousemove", { x: 10, y: 60 });
    mouse(document, "mouseup", { x: 10, y: 60, buttons: 0 });
    expect(click(0, "")).toBe(false);
    expect(click(1, "")).toBe(false);
    expect(click(1)).toBe(true);
    mouse(link, "mousedown", { x: 10, y: 100 });
    mouse(document, "mouseup", { x: 10, y: 100, buttons: 0 });
    expect(click(1)).toBe(false);
  });
});
