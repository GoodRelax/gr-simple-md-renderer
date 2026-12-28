import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { AstNode } from "./helpers/runtimeAst.ts";
import type { MockInstance } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { isAstNode, parseRuntimeAst } from "./helpers/runtimeAst.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import EventDispatcher from "../js/classes/EventDispatcher.ts";

// Spec: 3.3, AT-EVQ.

const LIMIT = 100;
const LIMIT_AFTER_FAILURE = 20;

let turn: EventTurn;
let log: string[];
let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  turn = new EventTurn();
  log = [];
  // Why: A turn writes its second and later errors there.
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const note = (line: string) => () => void log.push(line);
const fail = (line: string) => () => {
  log.push(line);
  throw new Error(line);
};

describe("AT-EVQ the queue of events: order", () => {
  it("AT-EVQ-01 should return from add() before the work runs, and from run() after all of it ran", () => {
    turn.run(() => {
      turn.add(note("work"));
      log.push("handler ends");
    });
    log.push("run returned");
    expect(log).toEqual(["handler ends", "work", "run returned"]);
  });

  it("AT-EVQ-02 should run what a piece adds right behind it, in the order of adding, before what waited already", () => {
    turn.run(() => {
      turn.add(() => {
        log.push("a");
        turn.add(() => {
          log.push("a1");
          turn.add(note("a1x"));
        });
        turn.add(note("a2"));
      });
      turn.add(note("b"));
    });
    expect(log).toEqual(["a", "a1", "a1x", "a2", "b"]);
  });

  it("AT-EVQ-03 should run then when the work and all that came from it are done, and what then adds before the next work", () => {
    turn.run(() => {
      turn.add(
        () => {
          log.push("a");
          turn.add(note("from a"));
        },
        () => {
          log.push("then of a");
          turn.add(note("from then"));
        },
      );
      turn.add(note("b"));
    });
    expect(log).toEqual(["a", "from a", "then of a", "from then", "b"]);
  });

  it("AT-EVQ-04 should run the handler of an entry in the middle of a piece at once, and its work with that of the piece (focus() that fires focusin)", () => {
    turn.run(() => {
      turn.add(() => {
        turn.add(note("before"));
        turn.run(() => {
          log.push("inner handler");
          turn.add(note("inner work"));
        });
        turn.add(note("after"));
        log.push("piece ends");
      });
      turn.add(note("last"));
    });
    expect(log).toEqual(["inner handler", "piece ends", "before", "inner work", "after", "last"]);
  });

  it("AT-EVQ-05 should run the end listener once per outermost turn, after everything, and run the work it adds too", () => {
    turn.setEndListener(() => {
      log.push("end");
      turn.add(note("from the end listener"));
    });
    turn.run(() => {
      turn.run(note("inner"));
      turn.add(note("work"));
    });
    expect(log).toEqual(["inner", "work", "end", "from the end listener"]);
  });

  it("AT-EVQ-06 should run any tree of works depth first, with each then right after its own tree (200 random trees)", () => {
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    type Tree = { name: string; children: Tree[]; follower: Tree | null };
    let made = 0;
    const tree = (depth: number): Tree => {
      const name = `w${made++}`;
      const children = depth === 0 ? [] : Array.from({ length: Math.floor(random() * 3) }, () => tree(depth - 1));
      return { name, children, follower: depth > 0 && random() < 0.4 ? tree(depth - 1) : null };
    };
    const orderOf = ({ name, children, follower }: Tree): string[] => [name, ...children.flatMap(orderOf), ...(follower ? orderOf(follower) : [])];
    const workOf = ({ name, children }: Tree) => () => {
      log.push(name);
      for (const child of children) addTree(child);
    };
    const addTree = (t: Tree) => turn.add(workOf(t), t.follower ? workOf(t.follower) : undefined);
    // Why: The follower of a follower is not in the reach of add(), so the trees leave it out.
    const cut = (t: Tree): Tree => ({ ...t, children: t.children.map(cut), follower: t.follower && { ...cut(t.follower), follower: null } });
    for (let i = 0; i < 200; i++) {
      const t = cut(tree(3));
      log = [];
      turn.run(() => addTree(t));
      expect(log).toEqual(orderOf(t));
    }
  });
});

describe("AT-EVQ the queue of events: entries", () => {
  it("AT-EVQ-21 should give what the handler returns from run() and entry(), also in the middle of a turn, and hand the arguments of entry() on", () => {
    turn.setEndListener(note("end"));
    const sum = turn.entry((a: number, b: number) => {
      turn.add(note(`work of ${a} + ${b}`));
      return a + b;
    });
    expect(turn.run(() => sum(1, 2) + sum(3, 4))).toBe(10);
    expect(log).toEqual(["work of 1 + 2", "work of 3 + 4", "end"]);
    expect(sum(5, 6)).toBe(11);
  });

  it("AT-EVQ-28 should run what follows a failed entry in a turn of its own, with the arguments, and throw the first error", () => {
    const failed = (name: string) => turn.add(note(`failed ${name}`));
    const good = turn.entry((_name: string) => 1, failed);
    expect([good("a"), log]).toEqual([1, []]);
    const bad = turn.entry((_name: string) => {
      turn.add(() => {
        throw new Error("in the queue");
      });
    }, failed);
    expect(() => bad("b")).toThrow("in the queue");
    expect(log).toEqual(["failed b"]);
  });

  it("AT-EVQ-28b should throw the error of the handler also when what follows it throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const both = turn.entry(() => {
      throw new Error("first");
    }, () => {
      throw new Error("second");
    });
    expect(both).toThrow("first");
  });

  // Summary: The files shall be those whose parts post events to the queue of the page.
  // Why: The parts of the code document come with their own step.
  const PARTS = ["UIController", "ViewModeChrome", "BlockClipboard", "UnsavedMark", "PaletteButtonRefresh", "PaletteCommands", "DocumentSaving", "SwitchDocument", "DocumentOpening", "KeyboardShortcuts", "TopEditor", "BlockEditController", "BlockTextarea", "BlockTextareaSpellMarks", "TableCellEditor", "BlockRangeSelection", "BlockGapInsert", "EditPalette", "DocumentFind", "OpenLinkedDocument", "HelpPress", "SpellPanel"];
  // Summary: The map shall give the arguments that are handlers, by the name of the function that takes them.
  const TAKES_HANDLER: Record<string, number[]> = { addEventListener: [1], setTimeout: [0], nextFrame: [0], requestFrame: [0], then: [0, 1], catch: [0], finally: [0] };

  /** Summary: The function shall list the handlers of a source that the browser, a timer or a promise calls, and that are no entries, by their line. */
  function handlersOutsideTheQueue(source: string): string[] {
    const program = parseRuntimeAst(source);
    const nodes: AstNode[] = [];
    const visit = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(visit);
      if (!isAstNode(value)) return;
      nodes.push(value);
      Object.values(value).forEach(visit);
    };
    visit(program);
    const text = (node: AstNode) => source.slice(node.start, node.end);
    // Why: A function that gives a constant only turns an answer into another one, so it can post nothing.
    const isConstant = (node: AstNode) => node.type === "ArrowFunctionExpression" && (node.body.type === "Literal" || (node.body.type === "BlockStatement" && node.body.body.length === 0));
    const isEntry = (node: AstNode) => node.type === "CallExpression" && /\bturn\.entry$/.test(text(node.callee));
    const given = new Map<string, AstNode>();
    for (const node of nodes) {
      if (node.type === "AssignmentExpression") given.set(text(node.left), node.right);
      if (node.type === "VariableDeclarator" && node.init) given.set(text(node.id), node.init);
    }
    const nameOf = (callee: AstNode) => (callee.type === "MemberExpression" ? text(callee.property) : text(callee));
    return nodes.flatMap((node) => {
      if (node.type !== "CallExpression" || !Object.hasOwn(TAKES_HANDLER, nameOf(node.callee))) return [];
      const handlers = TAKES_HANDLER[nameOf(node.callee)].map((at) => node.arguments[at] as AstNode | undefined);
      const isOutside = (handler: AstNode | undefined) => {
        if (!handler) return false;
        const meant = given.get(text(handler).replace(/ as \w+$/, "")) ?? handler;
        return !isConstant(meant) && !isEntry(meant);
      };
      if (!handlers.some(isOutside)) return [];
      return [`${source.slice(0, node.start).split("\n").length}: ${text(node).split("\n")[0]}`];
    });
  }

  it("AT-EVQ-22a should find a handler that is no entry, as a function, a field and a constant", () => {
    const source = [
      'el.addEventListener("click", () => this.hide());',
      'this._onKey = (e) => e;',
      'el.addEventListener("keydown", this._onKey);',
      "const later = () => go();",
      "setTimeout(later, 0);",
      "promise.then(() => go());",
      'this._onClick = this.host.turn.entry(() => go());',
      'el.addEventListener("click", this._onClick, true);',
      "promise.then(() => true);",
      "nextFrame(this.turn.entry(() => go()));",
      "promise.then(this.turn.entry(() => go()), () => go());",
      "promise.catch(() => go());",
      "promise.finally(() => go());",
    ].join("\n");
    expect(handlersOutsideTheQueue(source).map((line) => Number(line.split(":")[0]))).toEqual([1, 3, 5, 6, 11, 12, 13]);
  });

  it.each(PARTS)("AT-EVQ-22b should make every handler that the browser, a timer or a promise calls an entry of the queue in %s (code after an await is not seen)", (name) => {
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), `../js/classes/${name}.ts`), "utf8");
    expect(handlersOutsideTheQueue(source)).toEqual([]);
  });
});

describe("AT-EVQ the queue of events: what follows a work that fails", () => {
  // Summary: The map shall give the place of the arguments then and failed, by the name of the function that takes them.
  const TAKES_THEN: Record<string, [then: number, failed: number | null]> = { add: [1, 2], post: [2, 3], dispatch: [2, 3], dispatchDisplay: [2, 3], answerAfter: [1, null] };
  // Why: Other objects have methods of these names too (classList.add, libraries.dispatch).
  const QUEUE = /^this$|[tT]urn$|[eE]vents$|blockEdit$/;
  const NEVER: [then: number, failed: null] = [Infinity, null];
  const CLASSES = resolve(dirname(fileURLToPath(import.meta.url)), "../js/classes");

  /** Summary: The function shall list the calls of a source that give a then and no failed, as the text of the then or, for a long one, its first line. */
  function thensWithoutFailed(source: string): string[] {
    const found: string[] = [];
    const text = (node: AstNode) => source.slice(node.start, node.end).split("\n")[0];
    const visit = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(visit);
      if (!isAstNode(value)) return;
      if (value.type === "CallExpression" && value.callee.type === "MemberExpression") {
        const name = text(value.callee.property);
        const [then, failed] = QUEUE.test(text(value.callee.object)) && Object.hasOwn(TAKES_THEN, name) ? TAKES_THEN[name] : NEVER;
        const isAlone = value.arguments.length > then && (failed === null || value.arguments.length <= failed);
        if (isAlone) found.push(text(value.arguments[then]));
      }
      Object.values(value).forEach(visit);
    };
    visit(parseRuntimeAst(source));
    return found;
  }

  it("AT-EVQ-26a (3.3) should find a then that has no failed", () => {
    const source = [
      "this.turn.add(work, follow);",
      "this.turn.add(work, follow, failed);",
      "this.turn.add(work);",
      "this.blockEdit.dispatch(event, null, () => this.hide());",
      "this.blockEdit.dispatch(event, null, follow, failed);",
      "this._events.post(event, input, then);",
      "this.turn.answerAfter(work, draw);",
    ].join("\n");
    expect(thensWithoutFailed(source)).toEqual(["follow", "() => this.hide()", "then", "draw"]);
  });

  // Summary: The map shall list each then that needs no failed, with the reason.
  const NEEDS_NO_FAILED: Record<string, Record<string, string>> = {
    BlockEditController: {
      "() => this._queueInOrder(rest)": "the rest of the works is to be dropped after one that threw",
      "showGap": "no gap line shows, and the next press shows it",
      "noteOpened": "nothing opened",
    },
    DiagramPanController: { then: "click suppression depends on ending the pan successfully, and the turn reports a failure" },
    EventTurn: { "() => resolve(follow())": "answerAfter leaves the error to run()" },
    KeyboardShortcuts: { pageAfterCommit: "a failed commit drops the jump, and the event turn reports the error" },
    TopEditor: { render: "nothing is rendered, and the text stays in #editor with its mark" },
    UIController: {
      follow: "what follows a palette that did not move is nothing",
    },
  };

  it("AT-EVQ-26b (3.3) should give every then a failed, or a reason in this file why it needs none", () => {
    const files = readdirSync(CLASSES).filter((name) => name.endsWith(".ts"));
    const found = files.flatMap((file) => thensWithoutFailed(readFileSync(resolve(CLASSES, file), "utf8")).map((then) => `${file.replace(".ts", "")}: ${then}`));
    const known = Object.entries(NEEDS_NO_FAILED).flatMap(([file, thens]) => Object.keys(thens).map((then) => `${file}: ${then}`));
    expect([...new Set(found)].sort()).toEqual(known.sort());
  });
});

describe("AT-EVQ the queue of events: errors", () => {
  it("AT-EVQ-07 should drop then, run failed, go on with the others and throw the first error from run() at the end, after an error in the work or in what came from it", () => {
    const run = () =>
      turn.run(() => {
        turn.add(() => turn.add(fail("first")), note("never"), note("failed"));
        turn.add(fail("second"), note("never"));
        turn.add(note("other"));
      });
    expect(run).toThrow("first");
    expect(log).toEqual(["first", "failed", "second", "other"]);
  });

  it("AT-EVQ-08a should run failed of the same work once, and drop the then of what it came from, after an error in then", () => {
    const run = () => turn.run(() => turn.add(() => turn.add(note("inner"), fail("then of inner"), note("failed of inner")), note("never"), note("failed")));
    expect(run).toThrow("then of inner");
    expect(log).toEqual(["inner", "then of inner", "failed of inner", "failed"]);
  });

  it("AT-EVQ-08b should run failed of the same work once too, after an error in what then added", () => {
    expect(() => turn.run(() => turn.add(note("work"), () => turn.add(fail("from then")), note("failed")))).toThrow("from then");
    expect(log).toEqual(["work", "from then", "failed"]);
  });

  it("AT-EVQ-08c should not run failed again after an error in failed itself", () => {
    expect(() => turn.run(() => turn.add(fail("work"), undefined, fail("failed")))).toThrow("work");
    expect(log).toEqual(["work", "failed"]);
  });

  it("AT-EVQ-09 should still run the work added before and the end listener after an error in the handler, and start the next turn clean", () => {
    turn.setEndListener(note("end"));
    const run = () =>
      turn.run(() => {
        turn.add(note("work"));
        throw new Error("handler");
      });
    expect(run).toThrow("handler");
    expect(log).toEqual(["work", "end"]);
    expect(() => turn.run(() => turn.add(note("next")))).not.toThrow();
  });

  it("AT-EVQ-10 should throw when work is added outside a turn, so that a missing run() shows at once", () => {
    expect(() => turn.add(note("work"))).toThrow("outside a turn");
    turn.run(() => {});
    expect(() => turn.add(note("work"))).toThrow("outside a turn");
    expect(log).toEqual([]);
  });

  it("AT-EVQ-11 should end a loop of works at the limit with one error, and start the next turn clean", () => {
    let count = 0;
    const loop = () => {
      count++;
      turn.add(loop);
      turn.add(loop);
    };
    expect(() => turn.run(loop)).toThrow("Too many pieces of work");
    expect(count).toBe(LIMIT + 1); // Why: The handler itself is one more.
    const works = Array.from({ length: LIMIT }, (_, i) => note(String(i)));
    expect(() => turn.run(() => works.forEach((work) => turn.add(work)))).not.toThrow();
    expect(log).toHaveLength(LIMIT);
  });
});

describe("AT-EVQ the queue of events: after the limit, and more than one error", () => {
  const loop = () => turn.add(loop);

  it("AT-EVQ-18a should still run failed of the dropped work, what it adds, what the failed of its parent adds and what the end listener adds when the limit is passed", () => {
    turn.setEndListener(() => turn.add(note("from the end listener")));
    const run = () =>
      turn.run(() => {
        turn.add(loop, note("never"), () => turn.add(note("from failed of the loop")));
        turn.add(note("dropped"), note("never"), () => turn.add(note("from failed of the dropped")));
      });
    expect(run).toThrow("Too many pieces of work");
    expect(log).toEqual(["from failed of the loop", "from failed of the dropped", "from the end listener"]);
  });

  it("AT-EVQ-18b should end a loop in failed, and one in the end listener, too", () => {
    let count = 0;
    const retry = () => {
      count++;
      turn.add(fail("again"), undefined, retry);
    };
    expect(() => turn.run(() => turn.add(fail("first"), undefined, retry))).toThrow("first");
    expect(count).toBe(LIMIT_AFTER_FAILURE + 1);
    turn.setEndListener(loop);
    expect(() => turn.run(() => {})).toThrow("Too many pieces of work");
  });

  it("AT-EVQ-19 (CON-03) should throw the first of more than one error, and write the others to the console by their names only", () => {
    const run = () =>
      turn.run(() => {
        turn.add(fail("text of the document"));
        turn.add(() => {
          throw new TypeError("text of the document");
        });
      });
    expect(run).toThrow("text of the document");
    expect(consoleError.mock.calls).toEqual([["Error 2 of 2 in one turn of the event queue:", "TypeError"]]);
  });
});

describe("AT-EVQ the queue of events: what follows a work, as a promise, and errors the user was told of", () => {
  it("AT-EVQ-24a (3.3) should answer with what follows the work, once all that came from the work is done", async () => {
    const work = () => {
      log.push("work");
      turn.add(note("from the work"));
    };
    const answer = turn.run(() =>
      turn.answerAfter(work, () => {
        log.push("follow");
        return Promise.resolve(7);
      }),
    );
    expect(log).toEqual(["work", "from the work", "follow"]);
    expect(await answer).toBe(7);
  });

  it("AT-EVQ-24b (3.3) should throw the error of the work from run() and drop what follows it", () => {
    expect(() => turn.run(() => turn.answerAfter(fail("work"), note("follow")))).toThrow("work");
    expect(log).toEqual(["work"]);
  });

  it("AT-EVQ-25a (3.3) should not throw the errors of a work from run() when its failed answers true, and drop its then", () => {
    const failed = vi.fn(() => true);
    const work = () => {
      turn.add(fail("first"));
      turn.add(fail("second"));
    };
    turn.run(() => turn.add(work, note("then"), failed));
    expect(log).toEqual(["first", "second"]);
    expect(failed.mock.calls).toEqual([[new Error("first")]]);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("AT-EVQ-25b (3.3) should still throw the errors of the other works, and those of failed itself, when a failed answers true", () => {
    const failed = () => {
      turn.add(fail("in failed"));
      return true;
    };
    const handler = () => {
      turn.add(fail("told"), undefined, () => true);
      turn.add(fail("told too"), undefined, failed);
      turn.add(fail("not told"));
    };
    expect(() => turn.run(handler)).toThrow("in failed");
    expect(consoleError.mock.calls).toEqual([["Error 2 of 2 in one turn of the event queue:", "Error"]]);
  });
});

describe("AT-EVQ the guards of a transition, and EventDispatcher", () => {
  it("AT-EVQ-14 should throw when a transition starts in the middle of another one, and free the guard again after an error", () => {
    expect(() => turn.transit(() => turn.transit(note("inner")))).toThrow("In the middle of a transition: a transition");
    expect(log).toEqual([]);
    turn.transit(note("next"));
    expect(log).toEqual(["next"]);
  });

  it("AT-EVQ-15 should throw when a value to show is asked for in the middle of a transition, also from an entry that the transition fired, and not between transitions", () => {
    const ask = () => turn.checkBetweenTransitions("the button states");
    expect(() => turn.transit(ask)).toThrow("In the middle of a transition: the button states");
    expect(() => turn.transit(() => turn.run(ask))).toThrow("the button states");
    turn.setEndListener(ask);
    expect(() => turn.run(() => turn.add(ask))).not.toThrow();
  });

  it("AT-EVQ-16 should queue the event of post() with its input as one transition, and handle an event posted by a transition after it (run to completion)", () => {
    let state = "closed";
    const door = new EventDispatcher<"knocked" | "opened", string>(turn, (event, input) => {
      log.push(`${event} ${input ?? "-"} in ${state}`);
      if (event !== "knocked") return;
      door.post("opened");
      state = "opening";
    });
    turn.run(() => {
      door.post("knocked", "twice", note("then"));
      log.push("posted");
    });
    expect(log).toEqual(["posted", "knocked twice in closed", "opened - in opening", "then"]);
  });

  it("AT-EVQ-17 should run failed in place of then when a transition throws, and handle the later events", () => {
    const step = vi.fn((event: "good" | "bad") => {
      if (event === "bad") throw new Error("bad");
    });
    const dispatcher = new EventDispatcher<"good" | "bad">(turn, step);
    const run = () =>
      turn.run(() => {
        dispatcher.post("bad", null, note("never"), note("failed"));
        dispatcher.post("good", null, note("then of good"));
      });
    expect(run).toThrow("bad");
    expect(log).toEqual(["failed", "then of good"]);
    expect(step.mock.calls.map(([event]) => event)).toEqual(["bad", "good"]);
  });
});
