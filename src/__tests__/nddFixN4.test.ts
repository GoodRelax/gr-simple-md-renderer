// Spec: 11-r, 11-s.

import { expect, it, vi } from "vitest";
import DiagramPanController from "../js/classes/DiagramPanController.ts";
import ImageZoom from "../js/classes/ImageZoom.ts";
import { CONFIG } from "../js/config.ts";
import { imageZoomRange } from "../js/imageFit.ts";
import type { imageZoomStateMachine } from "../js/imageZoomTransitions.ts";
import type { panGestureStateMachine } from "../js/panGestureTransitions.ts";

type ZoomScenario = "limited" | "free" | "freeFocused" | "freeWithTab" | "step" | "backToBase" | "atLimit";
type ZoomCrossing = [keyof typeof imageZoomStateMachine, string, ZoomScenario, string, string];

const zoomCrossings: ZoomCrossing[] = [
  ["sizeMeasured", "unfitted", "limited", "fitted", "addTabStop"],
  ["sizeMeasured", "unfitted", "free", "unfitted", ""],
  ["sizeMeasured", "fitted", "limited", "fitted", ""],
  ["sizeMeasured", "fitted", "freeFocused", "unfittedWithFocus", "leaveTabOrder"],
  ["sizeMeasured", "fitted", "free", "unfitted", "restoreTabStop"],
  ["sizeMeasured", "fitted", "freeWithTab", "unfitted", "restoreTabStop"],
  ["sizeMeasured", "zoomed", "free", "zoomed", ""],
  ["sizeMeasured", "unfittedWithFocus", "limited", "fitted", "addTabStop"],
  ["sizeMeasured", "unfittedWithFocus", "free", "unfittedWithFocus", ""],
  ["zoomStepRequested", "unfitted", "step", "unfitted", ""],
  ["zoomStepRequested", "fitted", "step", "zoomed", "takeInput addFrame applyStep"],
  ["zoomStepRequested", "fitted", "atLimit", "fitted", "takeInput"],
  ["zoomStepRequested", "zoomed", "backToBase", "fitted", "takeInput removeFrame measureSize"],
  ["zoomStepRequested", "zoomed", "step", "zoomed", "takeInput applyStep"],
  ["zoomStepRequested", "zoomed", "atLimit", "zoomed", "takeInput"],
  ["zoomStepRequested", "unfittedWithFocus", "step", "unfittedWithFocus", ""],
  ["zoomResetRequested", "unfitted", "free", "unfitted", ""],
  ["zoomResetRequested", "fitted", "limited", "fitted", "takeInput"],
  ["zoomResetRequested", "zoomed", "free", "fitted", "takeInput removeFrame measureSize"],
  ["zoomResetRequested", "unfittedWithFocus", "free", "unfittedWithFocus", ""],
  ["focusLeft", "unfitted", "free", "unfitted", ""],
  ["focusLeft", "fitted", "free", "fitted", ""],
  ["focusLeft", "zoomed", "free", "zoomed", ""],
  ["focusLeft", "unfittedWithFocus", "free", "unfitted", "restoreTabStop"],
  ["imageRemoved", "unfitted", "free", "unfitted", ""],
  ["imageRemoved", "fitted", "free", "unfitted", "restoreTabStop"],
  ["imageRemoved", "zoomed", "free", "unfitted", "removeFrame restoreTabStop"],
  ["imageRemoved", "unfittedWithFocus", "free", "unfitted", "restoreTabStop"],
  ["zoomDisabled", "unfitted", "free", "unfitted", ""],
  ["zoomDisabled", "fitted", "free", "unfitted", "restoreTabStop"],
  ["zoomDisabled", "zoomed", "free", "unfitted", "removeFrame restoreTabStop"],
  ["zoomDisabled", "unfittedWithFocus", "free", "unfitted", "restoreTabStop"],
];

it.each(zoomCrossings)("AT-NF4-01 (11-r) should handle %s in %s for %s", (name, currentImageZoomState, scenario, expectedState, actions) => {
  const preview = document.createElement("div");
  const image = document.createElement("img");
  const zoom = new ImageZoom(preview);
  const run = vi.spyOn(zoom, "_runTransitionAction").mockImplementation(() => {});
  const range = imageZoomRange(480, 960, CONFIG.zoom);
  const isZoomed = currentImageZoomState === "zoomed";
  const state = {
    currentImageZoomState,
    writtenTabIndex: scenario === "freeWithTab" ? "4" : null,
    frame: isZoomed ? document.createElement("span") : null,
    range: isZoomed ? range : null,
    step: isZoomed ? (scenario === "atLimit" ? range.upperStep : 1) : 0,
  };
  // Why: A zero upper step exercises the clamped first request, which the current zoom settings cannot produce.
  if (!isZoomed && scenario === "atLimit") state.range = { ...range, upperStep: 0 };
  zoom._images.set(image, state);
  preview.append(image);
  document.body.append(preview);
  try {
    if (scenario === "freeFocused" || scenario === "freeWithTab") {
      image.tabIndex = 0;
      image.focus();
    }
    zoom._post(name, {
      image,
      drawnWidthPx: scenario === "limited" || scenario === "step" ? 480 : 0,
      direction: scenario === "backToBase" ? "out" : "in",
    });
    expect(state.currentImageZoomState).toBe(expectedState);
    expect(run.mock.calls.map(([action]) => action).join(" ")).toBe(actions);
  } finally {
    zoom.dispose();
    preview.remove();
  }
});

type PanCrossing = [keyof typeof panGestureStateMachine, string, number, string, string];

const panCrossings: PanCrossing[] = [
  ["scrollBoxPressed", "idle", 0, "pressed", "keepPress"],
  ["scrollBoxPressed", "pressed", 0, "pressed", "keepPress"],
  ["scrollBoxPressed", "panning", 0, "pressed", "showRestCursor keepPress"],
  ["scrollBoxPressed", "panned", 0, "pressed", "keepPress"],
  ["otherPlacePressed", "idle", 0, "idle", ""],
  ["otherPlacePressed", "pressed", 0, "pressed", ""],
  ["otherPlacePressed", "panning", 0, "panning", ""],
  ["otherPlacePressed", "panned", 0, "idle", ""],
  ["pointerMoved", "idle", 6, "idle", ""],
  ["pointerMoved", "pressed", 6, "panning", "showGrabCursor scrollBox"],
  ["pointerMoved", "pressed", 5, "pressed", ""],
  ["pointerMoved", "panning", 0, "panning", "scrollBox"],
  ["pointerMoved", "panned", 6, "panned", ""],
  ["pressEnded", "idle", 0, "idle", ""],
  ["pressEnded", "pressed", 0, "idle", "forgetPress"],
  ["pressEnded", "panning", 0, "panned", "showRestCursor forgetPress"],
  ["pressEnded", "panned", 0, "panned", ""],
  ["scrollBoxRemoved", "idle", 0, "idle", ""],
  ["scrollBoxRemoved", "pressed", 0, "idle", "forgetPress"],
  ["scrollBoxRemoved", "panning", 0, "panned", "showRestCursor forgetPress"],
  ["scrollBoxRemoved", "panned", 0, "panned", ""],
  ["clickCame", "idle", 0, "idle", ""],
  ["clickCame", "pressed", 0, "pressed", ""],
  ["clickCame", "panning", 0, "panning", ""],
  ["clickCame", "panned", 0, "panned", "stopClick"],
];

it("AT-NF4-05 (11-r, 11-s) should throw for an action that the class does not know", () => {
  const image = document.createElement("img");
  const state = { currentImageZoomState: "fitted", writtenTabIndex: null, frame: null, range: null, step: 0 };
  const zoom = new ImageZoom(document.createElement("div"));
  expect(() => zoom._runTransitionAction("addFrames", { image, drawnWidthPx: 0 }, state, 0, null)).toThrow("Unknown image zoom action: addFrames");
  const pan = new DiagramPanController(document.createElement("div"), null, new window.AbortController().signal);
  expect(() => pan._runTransitionAction("keepPresses", null)).toThrow("Unknown pan action: keepPresses");
});

it.each(panCrossings)("AT-NF4-02 (11-s) should handle %s in %s for pointer x %i", (name, state, x, expectedState, actions) => {
  const preview = document.createElement("div");
  const container = document.createElement("div");
  const listeners = new window.AbortController();
  const pan = new DiagramPanController(preview, null, listeners.signal);
  const run = vi.spyOn(pan, "_runTransitionAction").mockImplementation(() => {});
  pan._currentPanGestureState = state;
  if (state === "pressed" || state === "panning") pan.panState = { container, startX: 0, startY: 0, lastX: 0, lastY: 0 };
  try {
    pan._post(name, { container, pointer: new MouseEvent("mousemove", { clientX: x, buttons: 1 }) });
    expect(pan._currentPanGestureState).toBe(expectedState);
    expect(run.mock.calls.map(([action]) => action).join(" ")).toBe(actions);
  } finally {
    pan._currentPanGestureState = "idle";
    listeners.abort();
  }
});

it.each(["diagram", "image frame", "preview"])("AT-NF4-03 (11-s) should end the pan before the pointer moves again when the %s is removed", async (removed) => {
  const preview = document.body.appendChild(document.createElement("div"));
  const container = preview.appendChild(document.createElement("div"));
  const isImage = removed === "image frame";
  container.className = isImage ? "grsmd-image-zoom-frame" : "mermaid";
  const listeners = new window.AbortController();
  const restCursor = document.body.style.cursor;
  const pan = new DiagramPanController(
    preview, isImage ? (target) => target.closest<HTMLElement>(".grsmd-image-zoom-frame") : null, listeners.signal,
    { canScrollBoxVertically: !isImage },
  );
  try {
    container.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, buttons: 1, clientX: 30, clientY: 30 }));
    document.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 20, clientY: 20 }));
    expect(pan._currentPanGestureState).toBe("panning");
    expect([container.style.cursor, document.body.style.cursor]).toEqual(["grabbing", "grabbing"]);
    expect([container.scrollLeft, preview.scrollTop]).toEqual([10, 10]);

    const removedElement = removed === "preview" ? preview : container;
    removedElement.remove();
    await Promise.resolve();
    expect(pan._currentPanGestureState).toBe("panned");
    expect(pan.panState).toBeNull();
    expect([container.style.cursor, document.body.style.cursor]).toEqual(["", ""]);

    document.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 10, clientY: 10 }));
    expect([container.scrollLeft, preview.scrollTop]).toEqual([10, 10]);
  } finally {
    pan._currentPanGestureState = "idle";
    listeners.abort();
    preview.remove();
    document.body.style.cursor = restCursor;
  }
});
