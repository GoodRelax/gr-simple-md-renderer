// @vitest-environment jsdom
// Spec: 11-q, INV-144.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DocumentIndex from "../js/classes/DocumentIndex.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import type { IndexStageInput, IndexStageState } from "../js/indexStageTransitions.ts";

const crossings: [IndexStageState, IndexStageInput, IndexStageState, string[]][] = [
  ["unavailable", "stageAdvanceRequested", "unavailable", []],
  ["off", "stageAdvanceRequested", "full", ["buildList", "showPanel", "watchPreview", "startFollowing", "syncPager"]],
  ["full", "stageAdvanceRequested", "current", ["forgetList", "showCurrentLine", "syncPager"]],
  ["current", "stageAdvanceRequested", "off", ["stopFollowing", "hidePanel"]],
  ["unavailable", "closeRequested", "unavailable", []],
  ["off", "closeRequested", "off", []],
  ["full", "closeRequested", "off", ["forgetList", "stopFollowing", "hidePanel"]],
  ["current", "closeRequested", "off", ["stopFollowing", "hidePanel"]],
  ["unavailable", "indexBecameUnavailable", "unavailable", []],
  ["off", "indexBecameUnavailable", "unavailable", ["forgetOutline"]],
  ["full", "indexBecameUnavailable", "unavailable", ["forgetList", "stopFollowing", "hidePanel", "forgetOutline"]],
  ["current", "indexBecameUnavailable", "unavailable", ["stopFollowing", "hidePanel", "forgetOutline"]],
  ["unavailable", "indexBecameAvailable", "off", []],
  ["off", "indexBecameAvailable", "off", []],
  ["full", "indexBecameAvailable", "full", []],
  ["current", "indexBecameAvailable", "current", []],
  ["unavailable", "outlineReplaced", "unavailable", ["keepOutline"]],
  ["off", "outlineReplaced", "off", ["keepOutline"]],
  ["full", "outlineReplaced", "full", ["keepOutline", "buildList", "watchPreview", "askSync"]],
  ["current", "outlineReplaced", "current", ["keepOutline", "askSync"]],
  ["unavailable", "codeTextChanged", "unavailable", []],
  ["off", "codeTextChanged", "off", ["forgetPlaces"]],
  ["full", "codeTextChanged", "full", ["forgetPlaces", "buildList", "askSync"]],
  ["current", "codeTextChanged", "current", ["forgetPlaces", "askSync"]],
  ["unavailable", "layoutChanged", "unavailable", []],
  ["off", "layoutChanged", "off", []],
  ["full", "layoutChanged", "full", ["askSync"]],
  ["current", "layoutChanged", "current", ["askSync"]],
  ["unavailable", "headingPaged", "unavailable", []],
  ["off", "headingPaged", "off", []],
  ["full", "headingPaged", "full", ["markEntryToReveal", "askSync"]],
  ["current", "headingPaged", "current", ["askSync"]],
  ["unavailable", "stepFailed", "unavailable", ["hidePanel"]],
  ["off", "stepFailed", "off", ["hidePanel"]],
  ["full", "stepFailed", "off", ["hidePanel", "stopFollowing", "forgetList"]],
  ["current", "stepFailed", "off", ["hidePanel", "stopFollowing", "forgetList"]],
];

function createIndex() {
  const button = document.createElement("button");
  const panel = document.createElement("nav");
  const column = document.createElement("div");
  const preview = document.createElement("div");
  column.append(panel);
  document.body.append(button, column, preview);
  return new DocumentIndex({ button, panel, column, preview }, new ScrollMemento(preview), { emptyText: "No headings" }, () => []);
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("AT-NF3-01 (11-q) should select the next stage and run the ordered actions for every crossing", () => {
  const report = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const [source, event, target, actions] of crossings) {
    const index = createIndex();
    try {
      if (source !== "unavailable") index.setAvailable(true);
      if (source === "full" || source === "current") index.show();
      if (source === "current") index.cycle();
      const run = vi.spyOn(index, "_runStageAction");
      const crossing = `${source} / ${event}`;
      expect(index._currentIndexStageState, crossing).toBe(source);
      index._postStage(event);
      expect(run.mock.calls.map(([action]) => action), crossing).toEqual(actions);
      expect(index._currentIndexStageState, crossing).toBe(target);
      const isShown = target === "full" || target === "current";
      const isAvailable = target !== "unavailable";
      expect(index.isShown(), crossing).toBe(isShown);
      expect(index.isAvailable(), crossing).toBe(isAvailable);
      expect(index.button.disabled, crossing).toBe(!isAvailable);
      expect(index.panel.hidden, crossing).toBe(!isShown);
      expect(index.button.getAttribute("data-stage"), crossing).toBe(isShown ? target : null);
      expect(index.button.getAttribute("aria-expanded"), crossing).toBe(String(isShown));
    } finally {
      index.setAvailable(false);
      index.column.remove();
      index.button.remove();
      index.preview.remove();
    }
  }
  expect(report).not.toHaveBeenCalled();
});

it("AT-NF3-05 (11-q) should close the Index when a step throws, and open it at the next press", () => {
  const report = vi.spyOn(console, "error").mockImplementation(() => {});
  const index = createIndex();
  try {
    index.preview.innerHTML = '<div class="md-block"><h1>Title</h1></div>';
    index.setAvailable(true);
    vi.spyOn(index, "_build").mockImplementationOnce(() => { throw new TypeError("Title"); });
    index.cycle();
    expect([index._currentIndexStageState, index.isShown(), index.panel.hidden, index.button.getAttribute("aria-expanded")]).toEqual(["off", false, true, "false"]);
    expect(report.mock.calls).toEqual([["The Index failed at stageAdvanceRequested in off:", "TypeError"]]);
    index.cycle();
    expect([index._currentIndexStageState, index.panel.hidden, index.panel.querySelectorAll(".index-entry").length]).toEqual(["full", false, 1]);

    vi.spyOn(index, "_forgetList").mockImplementation(() => { throw new RangeError("Title"); });
    index.cycle();
    expect([index._currentIndexStageState, index.panel.hidden]).toEqual(["off", true]);
    expect(report.mock.calls.slice(1)).toEqual([["The Index failed at stageAdvanceRequested in full:", "RangeError"], ["The Index failed at stepFailed in current:", "RangeError"]]);
  } finally {
    vi.restoreAllMocks();
    index.setAvailable(false);
  }
});

it("AT-NF3-06 (11-q) should throw for an action that the class does not know", () => {
  expect(() => createIndex()._runStageAction("buildLists", null)).toThrow("Unknown Index stage action: buildLists");
});

it("AT-NF3-02 (INV-144 (6)) should keep pending entry reveals only in Full and discard them on outline replacement", () => {
  const index = createIndex();
  try {
    index.preview.innerHTML = '<div class="md-block"><h1>First</h1></div><div class="md-block"><h2>Second</h2></div>';
    vi.spyOn(index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    const reveal = vi.spyOn(index._paging.bar, "reveal");
    index.setAvailable(true);
    index.page(1, { destination: 1 });
    expect(index._paging.revealAt).toBeNull();
    index.show();
    expect(reveal).not.toHaveBeenCalled();

    index.page(1, { destination: 1 });
    expect(index._paging.revealAt).toBe(index.preview.scrollTop);
    index.setCodeOutline(null);
    expect(index._paging.revealAt).toBeNull();

    index.page(1, { destination: 1 });
    expect(index._paging.revealAt).toBe(index.preview.scrollTop);
    index.cycle();
    expect(index._paging.revealAt).toBeNull();
    index.page(1, { destination: 1 });
    expect(index._paging.revealAt).toBeNull();

    const step = vi.spyOn(index, "_stepStage");
    index.panel.querySelector<HTMLButtonElement>("#indexCurrentBtn")?.click();
    expect(step.mock.calls.map(([event]) => event)).toEqual(["layoutChanged"]);
    index.hide();
    index.show();
    expect(reveal).not.toHaveBeenCalled();
  } finally {
    index.setAvailable(false);
  }
});

it("AT-NF3-03 (INV-144 (8)) should synchronize pending outline records and share jump measurements with the pager", () => {
  const index = createIndex();
  const { headings } = index._paging;
  index.preview.innerHTML = '<div class="md-block"><h1>Title</h1></div>';
  const heading = index.preview.querySelector("h1")!;
  const refresh = vi.spyOn(index, "refreshAfterLayout");
  headings.syncOutline();
  heading.textContent = "New title";
  expect(headings.hasHeadings()).toBe(true);
  expect(headings.indexOf(heading)).toBe(0);
  expect(headings.read().heading?.label).toBe("Title");
  expect(refresh).not.toHaveBeenCalled();
  headings.syncOutline();
  expect(headings.read().heading?.label).toBe("New title");
  expect(refresh).toHaveBeenCalledTimes(1);

  let heightPx = 16;
  const box = vi.spyOn(heading, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 8, 50, heightPx));
  vi.spyOn(index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
  index.preview.scrollTop = 20;
  expect(headings.jumpTo(0)).toBe(true);
  heightPx = 32;
  box.mockClear();
  const positions = headings.syncOutline({ isPaging: true });
  expect(headings._jump).toBeNull();
  expect(headings.read(positions).heading?.label).toBe("New title");
  expect(box).toHaveBeenCalledTimes(1);
  headings.setCodeOutline(null);
});

it("AT-NF3-04 (11-q) should finish the active transition before handling a layout event posted by an action", () => {
  const index = createIndex();
  try {
    index.setAvailable(true);
    const run = vi.spyOn(index, "_runStageAction");
    vi.spyOn(index, "_build").mockImplementation(() => {
      index.refreshAfterLayout();
      expect(index.panel.hidden).toBe(true);
    });
    index.show();
    expect(run.mock.calls.map(([action]) => action)).toEqual([
      "buildList", "showPanel", "watchPreview", "startFollowing", "syncPager", "askSync",
    ]);
    expect(index.panel.hidden).toBe(false);
  } finally {
    index.setAvailable(false);
  }
});
