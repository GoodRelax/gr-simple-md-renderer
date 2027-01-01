// Spec: 11-x, INV-80, INV-128.

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { readOriginal, stateMachineDiagram } from "../../tools/specTables.mjs";
import type { StateMachine } from "../../tools/specTables.mjs";
import FindReplacement from "../js/classes/FindReplacement.ts";
import type { ReplaceEvent, SearchToReplace } from "../js/classes/FindReplacement.ts";
import { CONFIG } from "../js/config.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import { findReplaceStateMachine } from "../js/findReplaceTransitions.ts";
import type { FindReplaceInput, FindReplaceState } from "../js/findReplaceTransitions.ts";
import { tableTransitions } from "./helpers/specDiagram.ts";

type Branch = { guard: string; target: FindReplaceState | "ignore" | "error"; actions: string[] };
type Crossing = Branch | Branch[];
const branch = (guard: string, target: Branch["target"], ...actions: string[]): Branch => ({ guard, target, actions });
const ignore = branch("", "ignore");
const error = branch("", "error");
const count = branch("", "idle", "showCount");
const drop = branch("", "idle", "dropWork");
const done = branch("", "idle");
const repeat = [
  branch("isPlainPress", "awaitingCommit", "takePress", "commitOpenEdits"),
  branch("isRegexPress", "ignore"),
];
const step = [branch("isSearchStale", "idle", "dropWork", "navigateMatches"), branch("isSearchCurrent", "ignore")];
const plainStep = (state: FindReplaceState) => [
  branch("isPlainPress", state, "queueStep"),
  branch("isRegexPress", "ignore"),
];
const states: FindReplaceState[] = [
  "idle", "awaitingCommit", "searching", "computing", "awaitingWriteCommit", "awaitingRedraw", "findingNextMatch",
];
const rows: Record<FindReplaceInput, Crossing[]> = {
  replacePressed: [
    [branch("canReplace", "awaitingCommit", "takePress", "commitOpenEdits"), branch("cannotReplace", "ignore")],
    ignore, ignore, ignore, ignore, repeat, repeat,
  ],
  editsCommitted: [
    ignore, branch("", "searching", "findMatches"), error, error,
    [branch("isPlaceCurrent", "awaitingRedraw", "writeText"), branch("isPlaceChanged", "idle", "leaveStale")],
    ignore, ignore,
  ],
  commitRefused: [
    ignore, branch("", "idle", "leaveStaleIfUnsearched"), error, error, count, ignore, ignore,
  ],
  matchesFound: [
    ignore, ignore,
    [
      branch("hasMatchToReplace", "computing", "computeReplacement"),
      branch("hasOnlyNextMatch", "idle", "goToFirstMatch"),
      branch("hasNoMatch", "idle", "showCount"),
    ],
    ignore, ignore, ignore, branch("", "idle", "goToNextMatch"),
  ],
  searchStopped: [ignore, ignore, count, ignore, ignore, ignore, count],
  replacementComputed: [
    ignore, ignore, ignore,
    [
      branch("isPlaceChanged", "idle", "leaveStale"),
      branch("isPlaceCurrent&&isCommitDue", "awaitingWriteCommit", "commitOpenEdits"),
      branch("", "awaitingRedraw", "writeText"),
    ],
    ignore, ignore, ignore,
  ],
  computingStopped: [
    ignore, ignore, ignore, branch("", "idle", "tellReplaceStopped", "showCount"), ignore, ignore, ignore,
  ],
  replacedTextDrawn: [
    ignore, ignore, ignore, ignore, ignore,
    [branch("isMoveDue", "findingNextMatch", "findMatches"), branch("isNoMoveDue", "idle")],
    ignore,
  ],
  stepPressed: [
    branch("", "idle", "queueStep"),
    plainStep("awaitingCommit"),
    plainStep("searching"),
    plainStep("computing"),
    plainStep("awaitingWriteCommit"),
    plainStep("awaitingRedraw"),
    plainStep("findingNextMatch"),
  ],
  stepRequested: [branch("", "idle", "navigateMatches"), step, step, step, step, step, step],
  findChanged: [ignore, drop, drop, drop, drop, done, drop],
  documentReplaced: [ignore, drop, drop, drop, drop, done, drop],
  stepFailed: [ignore, drop, drop, drop, drop, drop, drop],
};

const cases = (Object.keys(rows) as FindReplaceInput[]).flatMap((event) =>
  states.flatMap((state, index) => [rows[event][index]].flat().map((expected) => ({ event, state, ...expected }))),
);

describe("Find replacement (11-x)", () => {
  it.each(cases)("AT-NF7-01 should handle $event in $state for $guard", ({ event, state, guard, target, actions }) => {
    const conditions = { query: "cat", isRegex: guard === "isRegexPress" || guard === "isPlaceCurrent&&isCommitDue", matchesCase: false };
    const press = { conditions, template: "dog", editor: null, documentId: null, isAll: guard === "isNoMoveDue" };
    const incoming = { ...press, conditions: { ...conditions, isRegex: !conditions.isRegex } };
    const write = { original: "cat", offset: 0, after: 3, replaced: { text: "dog", count: 1, moved: 0 } };
    const search = {
      canReplace: () => guard !== "cannotReplace",
      isShown: () => true,
      isTypingElsewhere: () => false,
      readTarget: () => ({ editor: null, documentId: null }),
      readConditions: () => conditions,
      readText: () => guard === "isPlaceChanged" ? "edited" : "cat",
      readSearch: () => ({ current: guard === "hasOnlyNextMatch" ? -1 : 0, matches: guard === "hasNoMatch" ? [] : [{ index: 0, 0: "cat" }] }),
    } as unknown as SearchToReplace;
    const replacement = new FindReplacement(search, { turn: new EventTurn(), beforeReplace: vi.fn(), toast: vi.fn() }, CONFIG.messages.find, { run: vi.fn(), cancel: vi.fn() });
    Object.assign(replacement, { _currentFindReplaceState: state, _press: state === "idle" ? null : press });
    const ran: string[] = [];
    const expectedState = target === "ignore" || target === "error" ? state : target;
    vi.spyOn(replacement, "_runAction").mockImplementation((action) => {
      expect(replacement._currentFindReplaceState).toBe(expectedState);
      ran.push(action);
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // Why: One input that holds what every event has serves all crossings; the press is left out, because in idle there is none.
      replacement.post({ event, incoming, write, isSearchStale: guard === "isSearchStale" } as unknown as ReplaceEvent);
      expect(replacement._currentFindReplaceState).toBe(expectedState);
      expect(ran).toEqual(actions);
      expect(logged.mock.calls).toEqual(target === "error" ? [[`Unexpected replacement event ${event} in ${state}`]] : []);
      if (expectedState === "idle") expect(replacement._press).toBeNull();
    } finally {
      logged.mockRestore();
    }
  });

  it("AT-NF7-02 should match the original and cover all 112 alternatives of the 91 crossings", () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
    const { doc } = readOriginal(root, "states");
    const original = (doc.stateMachines as StateMachine[]).find(({ xSection }) => xSection === "11-x")!;
    const diagram = stateMachineDiagram(original).slice(2).map((line) => line.trim()).sort();
    expect(tableTransitions(findReplaceStateMachine)).toEqual(diagram);
    expect(Object.keys(findReplaceStateMachine).sort()).toEqual(Object.keys(rows).sort());
    expect(Object.values(rows).map((row) => row.length)).toEqual(Array(13).fill(7));
    expect(cases).toHaveLength(112);
  });

  it("AT-NF7-13 (11-x) should drop a late result of a press whose editor closed before any refresh", () => {
    const conditions = { query: "cat", isRegex: true, matchesCase: false };
    const press = { conditions, template: "dog", editor: {}, documentId: null, isAll: false };
    const search = { readTarget: () => ({ editor: null, documentId: null }), leaveStale: () => {} } as unknown as SearchToReplace;
    const replacement = new FindReplacement(search, { turn: new EventTurn(), beforeReplace: vi.fn(), toast: vi.fn() }, CONFIG.messages.find, { run: vi.fn(), cancel: vi.fn() });
    Object.assign(replacement, { _currentFindReplaceState: "findingNextMatch", _press: press });
    const ran: string[] = [];
    vi.spyOn(replacement, "_runAction").mockImplementation((action) => void ran.push(action));
    replacement.post({ event: "matchesFound", press, next: { after: 0, finish: null }, revision: null });
    expect(ran).toEqual(["dropWork"]);
    expect(replacement._currentFindReplaceState).toBe("idle");
  });
});
