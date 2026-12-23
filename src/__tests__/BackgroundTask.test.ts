// Spec: INV-127, INV-128, 11-j, AT-BGT-01, AT-BGT-02, AT-BGT-03, AT-BGT-04, AT-BGT-05, AT-BGT-06, AT-BGT-07, AT-BGT-08, AT-BGT-09, AT-BGT-10, AT-BGT-11, AT-BGT-12, AT-BGT-13, AT-BGT-14, AT-BGT-16, AT-BGT-17, AT-SRCH-04.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import hljs from "highlight.js/lib/common";
import type { HighlightResult } from "highlight.js";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import { BACKGROUND_TASK_STATES, backgroundTaskStateMachine } from "../js/classes/BackgroundTask.ts";
import { runTask } from "../js/backgroundTasks.ts";
import { startScriptWorker } from "../js/scriptWorker.ts";
import { CONFIG } from "../js/config.ts";
import { fakeBackground, refusedBackground } from "./helpers/fakeWorker.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import type { FakeWorker } from "./helpers/fakeWorker.ts";
import type { FindTask, ReplaceResult } from "../js/backgroundTasks.ts";
import type { TextMatch } from "../js/textSearch.ts";
import type { Outcome } from "../js/classes/BackgroundTask.ts";
import type { Transition } from "../js/stateTable.ts";

const LIMIT_MS = 2000;
const TASK: FindTask = { kind: "find", text: "a cat", source: "c.t", flags: "gm", limit: 10 };

const WEBKIT = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15";
const CHROME = "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";

function inBrowser<T>(userAgent: string, work: () => T): T {
  vi.stubGlobal("navigator", { userAgent });
  try {
    return work();
  } finally {
    vi.unstubAllGlobals();
  }
}

/** Summary: The function shall return the places that the search finds, in any case of the letters. */
const startsOf = (text: string, source: string) =>
  (runTask({ kind: "find", text, source, flags: "gim", limit: 100 }, null) as TextMatch[]).map((m) => m.index);
const replaced = (text: string, source: string, template: string, starts: number[] | null, before: number[] = []) =>
  runTask({ kind: "replace", text, source, flags: "gim", template, starts, before }, null) as ReplaceResult;

// Why: The table is written out here once more, so a change of the code's table alone fails.
const STOP = "stopWorker";
const REPLACED: [string, string[]] = ["starting", [STOP, "answerCanceled", "startWorker"]];
const TABLE: Record<string, ([to: string, actions: string[]] | null)[]> = {
  taskRequested: [["starting", ["startWorker"]], REPLACED, REPLACED],
  workerStarted: [null, ["running", ["sendTask"]], null],
  taskAnswered: [null, null, ["idle", [STOP, "answerDone"]]],
  taskFailed: [null, null, ["idle", [STOP, "answerFailed"]]],
  workerFailed: [null, ["idle", [STOP, "answerUnavailable"]], ["idle", [STOP, "answerFailed"]]],
  limitPassed: [null, ["idle", [STOP, "answerUnavailable"]], ["idle", [STOP, "answerTooSlow"]]],
  taskCanceled: [null, ["idle", [STOP, "answerCanceled"]], ["idle", [STOP, "answerCanceled"]]],
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Summary: The function shall return a background task in a state, with the worker and the outcomes of its first task. */
function inState(state: string) {
  const { task, workers } = fakeBackground("waits");
  const outcomes: Outcome<unknown>[] = [];
  if (state !== "idle") void task.run(TASK, LIMIT_MS).then((o) => outcomes.push(o));
  if (state === "running") workers[0].send({ kind: "started" });
  expect(task._currentBackgroundTaskState).toBe(state);
  return { task, workers, outcomes };
}

describe("BackgroundTask (11-j)", () => {
  it("AT-BGT-01 should have the table of the spec in the code, and move and act in every cell as it says", async () => {
    expect(BACKGROUND_TASK_STATES).toEqual(["idle", "starting", "running"]);
    expect(Object.keys(backgroundTaskStateMachine)).toEqual(Object.keys(TABLE));
    let cells = 0;
    for (const [event, row] of Object.entries(TABLE)) {
      for (const [i, expected] of row.entries()) {
        const state = BACKGROUND_TASK_STATES[i];
        const cell = backgroundTaskStateMachine[event][state] as Transition | null;
        expect(cell && [cell.to, [...cell.actions]], `${event} in ${state}`).toEqual(expected);
        const { task, workers } = inState(state);
        const actions: string[] = [];
        const original = task._runTransitionAction.bind(task);
        vi.spyOn(task, "_runTransitionAction").mockImplementation((action, input) => {
          actions.push(action);
          original(action, input);
        });
        const request = { task: TASK, limitMs: LIMIT_MS, settle: vi.fn() };
        task._dispatch(event, event === "taskRequested" ? { request } : {});
        expect(actions, `${event} in ${state}`).toEqual(expected?.[1] ?? []);
        expect(task._currentBackgroundTaskState).toBe(expected?.[0] ?? state);
        expect(task.isBusy()).toBe((expected?.[0] ?? state) !== "idle");
        expect(workers.filter((w) => !w.isEnded)).toHaveLength(task.isBusy() ? 1 : 0); // Why: A worker never outlives its task.
        task.cancel();
        cells++;
      }
    }
    expect(cells).toBe(21);
  });

  it("AT-BGT-02 should have the transitions of the table in the diagram of the spec", () => {
    expect(diagramTransitions("11-j").filter((t) => !t.startsWith("[*]")).sort()).toEqual(tableTransitions(backgroundTaskStateMachine).sort());
  });

  it("AT-BGT-03 should give the whole result of a task done, end the worker and release its blob URL", async () => {
    const { task, workers } = fakeBackground();
    await expect(task.run(TASK, LIMIT_MS)).resolves.toEqual({ kind: "done", value: [{ index: 2, 0: "cat" }] });
    expect(workers[0]).toMatchObject({ isEnded: true, released: 1 });
    expect(task.isBusy()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("AT-BGT-04 should count the time limit from the start of the work, end as tooSlow with the worker ended, and change nothing at a late answer", async () => {
    const { task, workers, outcomes } = inState("starting");
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 500); // Why: The start of the worker is not the task's time.
    expect(outcomes).toEqual([]);
    workers[0].send({ kind: "started" });
    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
    expect(outcomes).toEqual([]);
    expect(workers[0].isEnded).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(outcomes).toEqual([{ kind: "tooSlow" }]);
    expect(workers[0]).toMatchObject({ isEnded: true, released: 1 });
    workers[0].answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(outcomes).toHaveLength(1);
    expect(task.isBusy()).toBe(false);
  });

  it("AT-BGT-05 should end as unavailable without a worker (a throw, an error before the start and a silent one), and keep the error from the console", async () => {
    await expect(refusedBackground().run(TASK, LIMIT_MS)).resolves.toEqual({ kind: "unavailable" });
    const failing = inState("starting");
    expect(failing.workers[0].fail()).toHaveBeenCalledTimes(1);
    const silent = inState("starting");
    await vi.advanceTimersByTimeAsync(CONFIG.background.startLimitMs + 1);
    expect([failing.outcomes, silent.outcomes]).toEqual([[{ kind: "unavailable" }], [{ kind: "unavailable" }]]);
    expect(silent.workers[0].isEnded).toBe(true);
  });

  it("AT-BGT-16 (11-j) should handle workerFailed after the transition of taskRequested, not inside it, and before run returns, when no worker can be made", async () => {
    const task = refusedBackground();
    const log: string[] = [];
    const original = task._runTransitionAction.bind(task);
    vi.spyOn(task, "_runTransitionAction").mockImplementation((action, input) => {
      log.push(`${action} begins`);
      original(action, input);
      log.push(`${action} ends`);
    });
    const outcome = task.run(TASK, LIMIT_MS);
    expect(log).toEqual(["startWorker begins", "startWorker ends", "stopWorker begins", "stopWorker ends", "answerUnavailable begins", "answerUnavailable ends"]);
    expect([task.isBusy(), vi.getTimerCount()]).toEqual([false, 0]);
    expect(await outcome).toEqual({ kind: "unavailable" });
  });

  it.each(["terminate", "release"])("AT-BGT-17 (11-j) should answer the task, and start the next one, also when %s throws at the end of the worker", async (step) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { task, workers, outcomes } = inState("running");
    /** Summary: The function shall make the step of the newest worker throw. */
    const breakStep = () => {
      const fail = () => {
        throw new Error("the text");
      };
      if (step === "terminate") vi.spyOn(workers[workers.length - 1], "terminate").mockImplementation(fail);
      else Object.defineProperty(workers[workers.length - 1], "released", { get: fail });
    };
    breakStep();
    const second = task.run(TASK, LIMIT_MS);
    await vi.advanceTimersByTimeAsync(0);
    expect([outcomes, workers.length, task._currentBackgroundTaskState]).toEqual([[{ kind: "canceled" }], 2, "starting"]);
    breakStep();
    workers[1].send({ kind: "started" });
    workers[1].answer();
    await expect(second).resolves.toMatchObject({ kind: "done" });
    expect([task.isBusy(), vi.getTimerCount()]).toEqual([false, 0]);
    expect(logged.mock.calls).toEqual([1, 2].map(() => ['The background worker of a "find" task could not be stopped:', "Error"]));
    logged.mockRestore();
  });

  it("AT-BGT-06 should end as failed when the work throws, and when a worker dies at work", async () => {
    const { task } = fakeBackground("answers", null);
    await expect(task.run({ kind: "color", text: "x", language: "js" }, LIMIT_MS)).resolves.toEqual({ kind: "failed" });
    const { workers, outcomes } = inState("running");
    workers[0].fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(outcomes).toEqual([{ kind: "failed" }]);
  });

  it("AT-BGT-07 should stop the task at work at another task or at cancel, and not take a message of the old worker for an answer to the new one", async () => {
    const { task, workers, outcomes } = inState("running");
    const second = task.run({ ...TASK, text: "two cats" }, LIMIT_MS);
    expect(workers.map((w: FakeWorker) => w.isEnded)).toEqual([true, false]);
    workers[1].send({ kind: "started" });
    workers[0].answer();
    expect(task.isBusy()).toBe(true);
    workers[1].answer();
    await expect(second).resolves.toEqual({ kind: "done", value: [{ index: 4, 0: "cat" }] });
    expect(outcomes).toEqual([{ kind: "canceled" }]);
    const third = task.run(TASK, LIMIT_MS);
    task.cancel();
    await expect(third).resolves.toEqual({ kind: "canceled" });
    expect(workers[2].isEnded).toBe(true);
  });

  it("AT-BGT-08 should give the same colors as highlight.js in the page, and the same matches and replacements as textSearch", () => {
    const code = "const a = /x/; // note\n";
    expect(runTask({ kind: "color", text: code, language: "javascript" }, new HljsColorizer())).toMatchObject({ html: hljs.highlight(code, { language: "javascript" }).value });
    expect(runTask({ kind: "find", text: "a\nb\nc", source: "^", flags: "gm", limit: 2 }, null)).toEqual([{ index: 0, 0: "" }, { index: 2, 0: "" }]);
    const replace = { kind: "replace", text: "cat cot", source: "c(.)t", flags: "gim", template: "[$1]" } as const;
    expect(runTask({ ...replace, starts: null }, null)).toEqual({ text: "[a] [o]", count: 2, moved: 0 });
    expect(runTask({ ...replace, starts: [4] }, null)).toEqual({ text: "cat [o]", count: 1, moved: 0 });
  });

  it("AT-BGT-10 (INV-128 (2)) should throw when WebKit's engine gives up and answers no match, for find and for replace all, but not for a no match that went through the text, however long it took, nor for another engine, which is not asked", () => {
    const { exec } = RegExp.prototype;
    let isGivingUp = false;
    let now = 0;
    const execs = vi.spyOn(RegExp.prototype, "exec").mockImplementation(function (this: RegExp, text: string) {
      if (isGivingUp && this.source.includes("x")) return null; // Why: Every walk over the slow place gives up, the check's too.
      return Reflect.apply(exec, this, [text]) as RegExpExecArray | null;
    });
    const run = (userAgent: string, giveUp: boolean, task: Parameters<typeof runTask>[0]) => () => {
      isGivingUp = giveUp;
      vi.stubGlobal("navigator", { userAgent });
      vi.stubGlobal("performance", { now: () => (now += 700) }); // Why: Each exec looks slow, and the time tells nothing.
      return runTask(task, null);
    };
    const find = { kind: "find", text: "ax a", source: "x", flags: "gm", limit: 5 } as const;
    const none = { kind: "find", text: "ax a", source: "x(?=b)", flags: "gm", limit: 5 } as const;
    try {
      expect(run(WEBKIT, true, find)).toThrow("gave up");
      expect(run(WEBKIT, true, { kind: "replace", text: "xa", source: "x", flags: "gm", template: "y", starts: null })).toThrow("gave up");
      expect([run(WEBKIT, false, find)(), run(WEBKIT, false, none)()]).toEqual([[{ index: 1, 0: "x" }], []]);
      const atEnd = { kind: "find", text: "a\n", source: "^", flags: "gm", limit: 5 } as const; // Why: The empty match at the end leaves the place past the text.
      expect(run(WEBKIT, false, atEnd)()).toEqual([{ index: 0, 0: "" }, { index: 2, 0: "" }]);
      expect(run(WEBKIT, false, { ...atEnd, kind: "replace", template: "> ", starts: null })()).toEqual({ text: "> a\n> ", count: 2, moved: 0 });
      expect(run(CHROME, true, find)()).toEqual([]);
    } finally {
      execs.mockRestore();
    }
  });

  it("AT-BGT-12 (INV-128 (3)) should run the expression of a replace only at the places the search found, so that it ends when the search did, and replace as the browser's own replace does, both with and without places", () => {
    const text = "cat\n\ncot cut\n";
    for (const [source, template] of [["c(.)t", "[$1|$&|$`]"], ["^", "> "], ["(?<=c.)t", "$<x>T"], ["c(?<v>.)t", "$<v>$$$10"]]) {
      const task = { kind: "replace", text, source, flags: "gim", template } as const;
      const found = runTask({ kind: "find", text, source, flags: "gim", limit: 100 }, null) as { index: number }[];
      const expected = { text: text.replace(new RegExp(source, "gim"), template), count: found.length, moved: 0 };
      const exec = vi.spyOn(RegExp.prototype, "exec");
      const got = runTask({ ...task, starts: found.map((m) => m.index) }, null);
      const runsAtPlaces = exec.mock.contexts.filter((re) => (re as RegExp).source === new RegExp(source).source).length;
      exec.mockRestore();
      const withoutPlaces = [WEBKIT, CHROME].map((userAgent) => inBrowser(userAgent, () => runTask({ ...task, starts: null }, null)));
      expect([got, ...withoutPlaces], source).toEqual([expected, expected, expected]);
      expect(runsAtPlaces, source).toBe(found.length);
    }
  });

  it("AT-BGT-15 (INV-128 (3), INV-46) should say how far the replacements before a current match in the middle moved it, and still run the expression once at each match", () => {
    const text = "cat cot cut cot";
    const exec = vi.spyOn(RegExp.prototype, "exec");
    const got = replaced(text, "c(.)t", "[$1$1$`]", [8, 12], [0, 4]);
    const runs = exec.mock.contexts.filter((re) => (re as RegExp).source === "c(.)t").length;
    exec.mockRestore();
    expect(got.text).toBe(text.replace(/c(.)t/g, "[$1$1$`]"));
    expect(got.text.slice(8 + got.moved)).toBe("[uucat cot ] [oocat cot cut ]");
    expect([got.count, runs]).toEqual([4, 4]);
  });

  it("AT-BGT-13 (INV-128 (3)) should give the browser's replace an expression with the exec of every expression, which the browser runs fast, for a replace with no places (10,000 matches or more), watch each match only in WebKit, and count with no limit", () => {
    const text = "x".repeat(10050);
    for (const userAgent of [CHROME, WEBKIT]) {
      const replace = vi.spyOn(String.prototype, "replace");
      const result = inBrowser(userAgent, () => replaced(text, "x", "$&y", null));
      const given = replace.mock.calls.map(([pattern]) => pattern as unknown).filter((pattern) => pattern instanceof RegExp && pattern.source === "x");
      replace.mockRestore();
      expect(result).toEqual({ text: "xy".repeat(10050), count: 10050, moved: 0 });
      expect(given.map((pattern) => Object.hasOwn(pattern as RegExp, "exec")), userAgent).toEqual([userAgent === WEBKIT]);
    }
  });

  it("AT-BGT-14 (INV-128 (2)(3)) should fail the task when WebKit's engine gives up in the middle of the replace itself, after a walk that went well, so that no text that is replaced only in part comes back", async () => {
    const { exec, replace } = { exec: RegExp.prototype.exec, replace: String.prototype.replace };
    let runsLeft = Infinity;
    vi.stubGlobal("navigator", { userAgent: WEBKIT });
    const spies = [
      vi.spyOn(String.prototype, "replace").mockImplementation(function (this: string, ...args: unknown[]) {
        runsLeft = 2;
        return Reflect.apply(replace, this, args) as string;
      }),
      vi.spyOn(RegExp.prototype, "exec").mockImplementation(function (this: RegExp, text: string) {
        if (this.source.includes("x") && runsLeft-- <= 0) return null; // Why: From the third match on, every walk gives up, the check's too.
        return Reflect.apply(exec, this, [text]) as RegExpExecArray | null;
      }),
    ];
    let outcome: unknown;
    try {
      const { task, workers } = fakeBackground("waits");
      const running = task.run({ kind: "replace", text: "x x x", source: "x", flags: "gim", template: "y", starts: null }, LIMIT_MS);
      workers[0].send({ kind: "started" });
      workers[0].answer();
      outcome = await running;
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(outcome).toEqual({ kind: "failed" });
  });

  it.each([
    ["(b)", "abc", "[$10]"], // Why: With one group, $10 is $1 and a 0.
    ["(b)", "abc", "[$<x>]"], // Why: With no named group, $<x> stays.
    ["(?<x>b)", "abc", "[$<x>|$<y>]"],
    ["(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)(k)", "abcdefghijk", "[$11|$10|$1x]"],
    ["(b)", "abc", "[$01|$00|$0]"],
    ["(b)", "abc", "[$`|$']"],
    ["(?<first>\\w+) (\\w+)?", "John ", "$$-$&-$1-$2-$<first>-$3-$<none>"],
    ["(\\w+)", "a b", "plain $ $<first $"],
  ])("AT-SRCH-04a (INV-80 (5)) should expand the template as String.replace does it, for one match and for all, for /%s/ in %j with %j", (source, text, template) => {
    const all = text.replace(new RegExp(source, "gim"), template);
    const starts = startsOf(text, source);
    expect(replaced(text, source, template, starts.slice(0, 1)).text).toBe(text.replace(new RegExp(source, "im"), template));
    expect([starts, null].map((at) => replaced(text, source, template, at))).toEqual(Array(2).fill({ text: all, count: starts.length, moved: 0 }));
    // Why: Each match can be the current one, and the text is the same whichever it is.
    for (let at = 1; at < starts.length; at++) {
      const moved = replaced(text, source, template, starts.slice(0, at)).text.length - text.length;
      expect([starts.slice(at), null].map((rest) => replaced(text, source, template, rest, starts.slice(0, at)))).toEqual(Array(2).fill({ text: all, count: starts.length, moved }));
    }
  });

  it("AT-SRCH-04b (INV-80 (5)) should replace one match where it is, so that ^ and a look-behind see the text around it", () => {
    expect(replaced("x\nx", "^x", "y", startsOf("x\nx", "^x").slice(1)).text).toBe("x\ny");
    expect(replaced("ab cb ab", "(?<=a)b", "[$&]", startsOf("ab cb ab", "(?<=a)b").slice(1)).text).toBe("ab cb a[b]");
  });

  it("AT-BGT-11 (INV-127 (2)) should throw when highlight.js caught an error of the engine and returned plain text, so that the user is told", () => {
    vi.spyOn(hljs, "highlight").mockReturnValue({ value: "x", errorRaised: new Error("too much recursion") } as HighlightResult);
    expect(() => runTask({ kind: "color", text: "x", language: "csharp" }, new HljsColorizer())).toThrow("gave up");
  });

  it("AT-BGT-09 should make the worker from one blob of the checked scripts in their order, and release the URL when the browser refuses it", async () => {
    const made: Blob[] = [];
    const revoked: string[] = [];
    vi.stubGlobal("URL", { createObjectURL: (b: Blob) => `blob:${made.push(b)}`, revokeObjectURL: (u: string) => void revoked.push(u) });
    const started = vi.fn();
    vi.stubGlobal("Worker", class {
      constructor(url: string) {
        started(url);
      }
    });
    const { release } = startScriptWorker(["first()", "second() // end"]);
    expect(started).toHaveBeenCalledWith("blob:1");
    expect(made[0].type).toBe("text/javascript");
    expect(new TextDecoder().decode(await made[0].arrayBuffer())).toBe("first()\n;\nsecond() // end");
    expect(revoked).toEqual([]);
    release();
    expect(revoked).toEqual(["blob:1"]);
    vi.stubGlobal("Worker", class {
      constructor() {
        throw new Error("refused");
      }
    });
    expect(() => startScriptWorker(["x"])).toThrow("refused");
    expect(revoked).toEqual(["blob:1", "blob:2"]);
  });
});
