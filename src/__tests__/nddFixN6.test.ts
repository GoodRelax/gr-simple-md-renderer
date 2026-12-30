// Spec: AT-NF6, INV-148, 11-w.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JsonWindowLayer from "../js/classes/JsonWindowLayer.ts";
import type { LayerInput } from "../js/classes/JsonWindowLayer.ts";
import CaretGapMeter from "../js/classes/CaretGapMeter.ts";
import CodeEditor from "../js/classes/CodeEditor.ts";
import CodeEditHistory from "../js/classes/CodeEditHistory.ts";
import { CONFIG } from "../js/config.ts";
import { jsonEditDraft, jsonPieces } from "../js/jsonTokens.ts";
import { lineStarts } from "../js/nearScreenRange.ts";

type State = JsonWindowLayer["_currentJsonLayerState"];
type Trigger = LayerInput["event"];
type Crossing = [State, Trigger, State, string[], ("error" | "cannotFollowEdit")?];

const crossings: Crossing[] = [
  ["waitingForDraw", "drawRequested", "checking", ["clearRows", "startCheck"]],
  ["checking", "drawRequested", "checking", ["cancelCheck", "clearRows", "startCheck"]],
  ["windowed", "drawRequested", "checking", ["clearRows", "startCheck"]],
  ["alignmentOff", "drawRequested", "checking", ["clearRows", "startCheck"]],
  ["failed", "drawRequested", "checking", ["clearRows", "startCheck"]],

  ["waitingForDraw", "textEdited", "waitingForDraw", ["indexLines"]],
  ["checking", "textEdited", "waitingForDraw", ["cancelCheck", "indexLines"]],
  ["windowed", "textEdited", "windowed", ["patchRows", "schedulePaint"]],
  ["windowed", "textEdited", "waitingForDraw", ["indexLines", "showPlainText"], "cannotFollowEdit"],
  ["alignmentOff", "textEdited", "waitingForDraw", ["indexLines"]],
  ["failed", "textEdited", "waitingForDraw", ["indexLines"]],

  ["waitingForDraw", "alignmentPassed", "waitingForDraw", [], "error"],
  ["checking", "alignmentPassed", "windowed", ["removeHint", "keepPieces", "paintRows", "showColors", "tellColorsShown"]],
  ["windowed", "alignmentPassed", "windowed", [], "error"],
  ["alignmentOff", "alignmentPassed", "alignmentOff", [], "error"],
  ["failed", "alignmentPassed", "failed", [], "error"],

  ["waitingForDraw", "alignmentExceeded", "waitingForDraw", [], "error"],
  ["checking", "alignmentExceeded", "alignmentOff", ["removeHint", "keepPieces", "tellColorsOff"]],
  ["windowed", "alignmentExceeded", "windowed", [], "error"],
  ["alignmentOff", "alignmentExceeded", "alignmentOff", [], "error"],
  ["failed", "alignmentExceeded", "failed", [], "error"],

  ["waitingForDraw", "hintTimerElapsed", "waitingForDraw", []],
  ["checking", "hintTimerElapsed", "checking", ["showHint"]],
  ["windowed", "hintTimerElapsed", "windowed", []],
  ["alignmentOff", "hintTimerElapsed", "alignmentOff", []],
  ["failed", "hintTimerElapsed", "failed", []],

  ["waitingForDraw", "layoutChanged", "waitingForDraw", []],
  ["checking", "layoutChanged", "waitingForDraw", ["cancelCheck"]],
  ["windowed", "layoutChanged", "windowed", ["renewPositions", "schedulePaint"]],
  ["alignmentOff", "layoutChanged", "alignmentOff", []],
  ["failed", "layoutChanged", "failed", []],

  ["waitingForDraw", "viewScrolled", "waitingForDraw", []],
  ["checking", "viewScrolled", "checking", []],
  ["windowed", "viewScrolled", "windowed", ["paintRows"]],
  ["alignmentOff", "viewScrolled", "alignmentOff", []],
  ["failed", "viewScrolled", "failed", []],

  ["waitingForDraw", "paintTimerElapsed", "waitingForDraw", []],
  ["checking", "paintTimerElapsed", "checking", []],
  ["windowed", "paintTimerElapsed", "windowed", ["paintRows"]],
  ["alignmentOff", "paintTimerElapsed", "alignmentOff", []],
  ["failed", "paintTimerElapsed", "failed", []],

  ["waitingForDraw", "stepFailed", "waitingForDraw", [], "error"],
  ["checking", "stepFailed", "failed", ["cancelCheck", "showPlainText", "tellColorsFailed"]],
  ["windowed", "stepFailed", "failed", ["showPlainText", "tellColorsFailed"]],
  ["alignmentOff", "stepFailed", "alignmentOff", [], "error"],
  ["failed", "stepFailed", "failed", []],

  ["waitingForDraw", "layerStopped", "stopped", ["cancelCheck", "dropLayer"]],
  ["checking", "layerStopped", "stopped", ["cancelCheck", "dropLayer"]],
  ["windowed", "layerStopped", "stopped", ["cancelCheck", "dropLayer"]],
  ["alignmentOff", "layerStopped", "stopped", ["cancelCheck", "dropLayer"]],
  ["failed", "layerStopped", "stopped", ["cancelCheck", "dropLayer"]],

  ["stopped", "drawRequested", "stopped", []],
  ["stopped", "textEdited", "stopped", []],
  ["stopped", "alignmentPassed", "stopped", []],
  ["stopped", "alignmentExceeded", "stopped", []],
  ["stopped", "hintTimerElapsed", "stopped", []],
  ["stopped", "layoutChanged", "stopped", []],
  ["stopped", "viewScrolled", "stopped", []],
  ["stopped", "paintTimerElapsed", "stopped", []],
  ["stopped", "stepFailed", "stopped", []],
  ["stopped", "layerStopped", "stopped", []],
];

const { highlightMaxChars, jsonColorMaxChars, jsonPieceChars } = CONFIG.codeEdit;
const text = "0\n" + " ".repeat(highlightMaxChars);
const host = () => ({
  highlight: vi.fn(() => null),
  isJson: () => true,
  canFold: () => true,
  onFold: vi.fn(),
  onTextChanged: vi.fn(),
  onTextSettled: vi.fn(),
  onLayoutChanged: vi.fn(),
  onAlignmentChanged: vi.fn(),
});

let root: HTMLElement;
let layer: JsonWindowLayer | null;
let editor: CodeEditor | null;

beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement("div");
  document.body.append(root);
  layer = null;
  editor = null;
});

afterEach(() => {
  layer?.stop();
  editor?.stop();
  root.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function makeLayer() {
  const code = document.createElement("code");
  const input = document.createElement("textarea");
  root.append(code, input);
  layer = new JsonWindowLayer({
    root, input, code, preview: root, info: null, colors: null,
    meter: new CaretGapMeter(root), host: host(), checked: vi.fn(),
    composition: vi.fn(), fitWidth: vi.fn(),
  });
  layer.index(text);
  return layer;
}

function finish<T>(work: Generator<void, T>): T {
  let result = work.next();
  while (!result.done) result = work.next();
  return result.value;
}

describe("AT-NF6 JSON layer transitions (11-w)", () => {
  for (const [source, event, target, actions, branch] of crossings) {
    it(`AT-NF6-01 should reach ${target} after ${event} in ${source} for ${branch ?? "the normal crossing"}`, () => {
      const current = makeLayer();
      current._currentJsonLayerState = source;
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const ran: string[] = [];
      const runAction = vi.spyOn(current, "_runTransitionAction").mockImplementation((action) => {
        expect(current._currentJsonLayerState).toBe(target);
        ran.push(action);
      });
      try {
        const edited = branch === "cannotFollowEdit" ? "0" : "1" + text.slice(1);
        current._post({ event, text: edited, change: null } as unknown as LayerInput);
        expect(current._currentJsonLayerState).toBe(target);
        expect(ran).toEqual(actions);
        expect(errors.mock.calls).toEqual(branch === "error" ? [[`Unexpected JSON layer event ${event} in ${source}`]] : []);
      } finally {
        runAction.mockRestore();
        if (current._currentJsonLayerState === "stopped") current._turn.run(() => current._dropLayer());
        else current.stop();
        layer = null;
      }
      const step = vi.spyOn(current, "_step");
      document.dispatchEvent(new Event("scroll"));
      expect(step).not.toHaveBeenCalled();
    });
  }

  it("AT-NF6-02 should leave a check running for unchanged text and cancel its timer on stop", () => {
    const current = makeLayer();
    current.draw((line) => line * 20, 20, 0);
    const step = vi.spyOn(current, "_step");
    expect(current.edit(text, null)).toBe(false);
    expect(step).not.toHaveBeenCalled();
    expect(current._currentJsonLayerState).toBe("checking");
    current.stop();
    expect(step.mock.calls.map(([{ event }]) => event)).toEqual(["layerStopped"]);
    step.mockClear();
    layer = null;
    vi.runAllTimers();
    document.dispatchEvent(new Event("scroll"));
    expect(step).not.toHaveBeenCalled();
    expect(current._parts.checked).not.toHaveBeenCalled();
  });

  it("AT-NF6-03 should decide both length boundaries and a long bidirectional row before changing pieces", () => {
    const pieces = new Map();
    const old = { text, starts: lineStarts(text), pieces, heads: null };
    const draft = (next: string) => jsonEditDraft(old, next, null, 1, CONFIG.codeEdit);
    expect(draft(" ".repeat(highlightMaxChars))).toBeNull();
    expect(draft(" ".repeat(highlightMaxChars + 1))).not.toBeNull();
    expect(draft(" ".repeat(jsonColorMaxChars))).not.toBeNull();
    expect(draft(" ".repeat(jsonColorMaxChars + 1))).toBeNull();
    expect(draft("1\n\u05d0" + " ".repeat(highlightMaxChars))).toBeNull();
    expect(pieces.size).toBe(0);
    expect(old.starts).toEqual([0, 2]);
  });

  it.each(["preparation", "painting"])("AT-NF6-04 should show plain text and retry after a failure during %s", (phase) => {
    const callbacks = host();
    const reasons: Array<string | null> = [];
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const history = new CodeEditHistory({ now: () => 0, limit: 10, pauseMs: 1000 });
    history.reset(text, 0, 0);
    const current = new CodeEditor(root, callbacks);
    editor = current;
    callbacks.onAlignmentChanged.mockImplementation(() => reasons.push(current.plainReason));
    const fail = () => { throw new Error("private document content"); };
    if (phase === "preparation") vi.spyOn(CaretGapMeter.prototype, "checkJson").mockImplementationOnce(fail);
    else vi.spyOn(JsonWindowLayer.prototype, "_paint").mockImplementationOnce(fail);
    current.start(text, history);
    vi.runAllTimers();
    expect(reasons).toEqual(["failed"]);
    expect(current.isPlain).toBe(true);
    expect(root.querySelector(".code-edit-json-pending.code-edit-plain")).not.toBeNull();
    expect(current.input?.value).toBe(text);
    expect(JSON.stringify(errors.mock.calls)).not.toContain("private document content");
    current.recolor();
    expect(current.plainReason).toBe("failed");
    vi.runAllTimers();
    expect(reasons).toEqual(["failed", null]);
    expect(root.querySelector(".code-edit-json-pending")).toBeNull();
    expect(root.querySelector(".code-edit-json-row")?.textContent).toBe("0");
  });

  it("AT-NF6-05 should keep the previous spacing and positions through an interrupted measurement", () => {
    const meter = new CaretGapMeter(root);
    const value = "x".repeat(jsonPieceChars * 20);
    const pieces = finish(jsonPieces(value, false, jsonPieceChars));
    expect(finish(meter._jsonGap(value, pieces, 0, 1, 0))).toBe(0);
    const positions = pieces.xPx;
    const known = meter._jsonGaps.get(pieces);
    expect(positions).toEqual(pieces.cuts);
    expect(known).toEqual({ spacingPx: 0, gap: 0 });
    const interrupted = meter._jsonGap(value, pieces, 1, 1, 0.01);
    expect(interrupted.next().done).toBe(false);
    expect(pieces.xPx).toBe(positions);
    expect(meter._jsonGaps.get(pieces)).toBe(known);
    interrupted.return(0);
    expect(pieces.xPx.at(-1)).toBe(value.length);
    const short = finish(jsonPieces("x".repeat(1200), false, jsonPieceChars));
    expect(finish(meter._jsonGap(short.value, short, 1, 1, 0.02))).toBe(0);
    expect(short.xPx).toHaveLength(short.cuts.length);
    expect(meter._jsonGaps.get(short)).toEqual({ spacingPx: 0.02, gap: 0 });
  });

  it("AT-NF6-06 should keep existing colors and paint newly visible lines after zooming out without scrolling", () => {
    const current = makeLayer();
    current.index("0\n1\n" + " ".repeat(highlightMaxChars));
    const lineHeightPx = (window.innerHeight + CONFIG.codeEdit.nearScreenPx.vertical) * 0.75;
    vi.spyOn(current._parts.meter, "measureJsonScale").mockReturnValueOnce(2).mockReturnValue(1);
    current.draw((line) => line * lineHeightPx, lineHeightPx, 1);
    vi.runAllTimers();
    expect(current.readLineTop(1)).toBe(lineHeightPx);
    expect(current.findVisibleLine(2)).toBeNull();
    const row = current.findVisibleLine(0)?.el;
    const nextHeightPx = lineHeightPx + 1;
    const read = vi.fn((line: number) => line * nextHeightPx);
    current.invalidateCheck(read, nextHeightPx, 3);
    expect(read).not.toHaveBeenCalled();
    expect(current._scale).toBe(1);
    expect(current.readLineTop(1)).toBe(nextHeightPx);
    expect(current.findVisibleLine(0)?.el).toBe(row);
    expect(root.classList.contains("code-edit-json-pending")).toBe(false);
    vi.runAllTimers();
    expect(row?.style.top).toBe("3px");
    expect(current.findVisibleLine(2)?.el.textContent).toBe("1");
    expect(current._parts.checked).toHaveBeenCalledTimes(1);
  });

  it("AT-NF6-08 should leave the failing step before handling its failure and skip the remaining actions", () => {
    const current = makeLayer();
    const ran: string[] = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
    current._currentJsonLayerState = "checking";
    const step = current._step.bind(current);
    vi.spyOn(current, "_step").mockImplementation((input) => {
      try {
        step(input);
      } finally {
        ran.push(`left ${input.event}`);
      }
    });
    const runAction = vi.spyOn(current, "_runTransitionAction").mockImplementation((action) => {
      ran.push(action);
      if (action === "paintRows") throw new Error("paint");
    });
    try {
      current._post({ event: "alignmentPassed" } as LayerInput);
    } finally {
      runAction.mockRestore();
    }
    expect(ran).toEqual([
      "removeHint", "keepPieces", "paintRows", "left alignmentPassed",
      "showPlainText", "tellColorsFailed", "left stepFailed",
    ]);
    expect(current._currentJsonLayerState).toBe("failed");
  });

  it("AT-NF6-09 should cancel a pending paint independently of the next draw check", () => {
    const current = makeLayer();
    current.draw((line) => line * 20, 20, 0);
    vi.runAllTimers();
    const step = vi.spyOn(current, "_step");
    expect(current.edit("1" + text.slice(1), null)).toBe(true);
    vi.runAllTimers();
    expect(step.mock.calls.map(([{ event }]) => event)).toEqual(["textEdited", "paintTimerElapsed"]);
    expect(current.findVisibleLine(0)?.el.textContent).toBe("1");

    step.mockClear();
    expect(current.edit("2" + text.slice(1), null)).toBe(true);
    current.draw((line) => line * 20, 20, 0);
    vi.runAllTimers();
    expect(step.mock.calls.map(([{ event }]) => event)).toEqual(["textEdited", "drawRequested", "alignmentPassed"]);
    expect(current.findVisibleLine(0)?.el.textContent).toBe("2");
  });
});
