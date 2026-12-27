import { describe, it, expect, vi, afterEach } from "vitest";

// Why: Chrome and Edge give a file handle with a drop (CON-01), and jsdom has none.
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));

import { JSDOM } from "jsdom";
import LibraryLoader from "../js/classes/LibraryLoader.ts";
import { installBoot } from "../js/boot.ts";
import { LIBRARY_NAMES, DATA_ID_PREFIX } from "../js/libraryNames.ts";
import { LAZY_LIBRARIES, DATA_ID_PREFIX as BUILD_DATA_ID_PREFIX, arrivalNote } from "../../tools/fastStartup.mjs";
import type { Library } from "../js/libraryNames.ts";
import type { EarlyInput } from "../js/classes/LibraryLoader.ts";
import type { DiagramSendingPort, LibraryHost } from "../js/renderingPorts.ts";

/** Summary: The type shall be the window of the test's page, with the globals that the libraries' data blocks set. */
type TestWindow = Window & typeof globalThis & { marks: string[]; runs?: number; tried?: number; hijacked?: unknown };

/** Why: jsdom has no User Timing marks, so a list stands in (window.marks). */
function withMarks(window: TestWindow) {
  window.marks = [];
  window.performance.mark = (name: string) => window.marks.push(name) as unknown as PerformanceMark;
}

/**
 * Summary: The function shall return a page that runs its scripts, with the receiver in it, as the built file has it before the core runs.
 * Why: Libraries come as data blocks added later, each followed by its arrival note (run as the file's own script).
 */
async function page(body = "", { provided = {} } = {}) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${body}</body></html>`, { runScripts: "dangerously" });
  const window = dom.window as TestWindow;
  withMarks(window);
  installBoot(window);
  // Why: The file is parsed before the loader is made here, and the loader is told the file is still being parsed (as in the built page), so a test sends parsingEnded by hand when it needs it.
  if (window.document.readyState === "loading") await new Promise((r) => window.document.addEventListener("DOMContentLoaded", r));
  Object.defineProperty(window.document, "readyState", { value: "loading", configurable: true });
  for (const [name, lib] of Object.entries(provided)) window.__grsmdBoot.provide(name, lib as Library);
  const idleTasks: (() => void)[] = [];
  const loader = new LibraryLoader(window.__grsmdBoot, window.document, { idle: (task) => idleTasks.push(task) });
  /** Summary: The function shall add the data block of a library, then (by default) its arrival note. */
  const addData = (name: string, code = `__grsmdBoot.provide(${JSON.stringify(name)}, { name: ${JSON.stringify(name)}, runs: (window.runs = (window.runs || 0) + 1) });`, arrive = true) => {
    const data = window.document.createElement("script");
    data.type = "text/plain";
    data.id = `${DATA_ID_PREFIX}${name}`;
    data.textContent = code;
    window.document.body.append(data);
    if (arrive) runNote(name);
    return data;
  };
  /** Why: The build writes the note after the data block. */
  const runNote = (name: string) => {
    const note = window.document.createElement("script");
    note.textContent = arrivalNote(name);
    window.document.body.append(note);
  };
  const runIdle = () => {
    const task = idleTasks.shift();
    if (task) task();
    return task !== undefined;
  };
  return { window, loader, addData, runNote, runIdle, idleTasks };
}

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LibraryLoader (INV-81 (2), spec 5.17.2)", () => {
  it("AT-FAST-01 should give the loader and the build one list of the names and the data id (O2 order)", () => {
    expect(LAZY_LIBRARIES.map((l) => l.name)).toEqual(LIBRARY_NAMES);
    expect(LIBRARY_NAMES).toEqual(["mermaid", "hljs", "katex", "plantuml"]);
    expect(BUILD_DATA_ID_PREFIX).toBe(DATA_ID_PREFIX);
    expect(DATA_ID_PREFIX).toBe("grsmd-lib-");
  });

  it("AT-FAST-02 should run at once, and once, data that arrived first when it is needed (get), and remove its data block and script (11-g)", async () => {
    const { window, loader, addData } = await page();
    addData("hljs");
    expect(loader.isArrived("hljs")).toBe(true);
    expect(loader.libraryState("hljs")).toBe("arrived");
    expect(loader.peek("hljs")).toBeNull();
    const got = loader.get("hljs");
    expect(loader.libraryState("hljs")).toBe("ready"); // Why: The library is ready in the same task.
    const lib = loader.peek("hljs");
    expect(lib).toEqual({ name: "hljs", runs: 1 });
    await expect(got).resolves.toBe(lib);
    expect(loader.get("hljs")).toBe(got);
    loader.dispatch("hljs", "libraryRequested");
    expect(window.runs).toBe(1);
    expect(window.document.querySelectorAll('script[type="text/plain"]')).toHaveLength(0);
  });

  it("AT-FAST-03 should run nothing when data not yet in is needed, and settle get() when it has arrived and run (an idle turn)", async () => {
    const { window, loader, addData, runNote, runIdle } = await page();
    const got = loader.get("katex");
    expect(loader.get("katex")).toBe(got);
    expect(loader.libraryState("katex")).toBe("notArrived");
    expect(loader.isFailed("katex")).toBe(false);
    // Why: The data block is parsed but its arrival note has not run yet.
    addData("katex", undefined, false);
    await flush();
    expect(window.runs).toBeUndefined();
    runNote("katex");
    expect(window.runs).toBeUndefined(); // Why: Nothing on screen waits for it, so it waits for the next idle turn.
    expect(runIdle()).toBe(true);
    await expect(got).resolves.toEqual({ name: "katex", runs: 1 });
    expect(window.runs).toBe(1);
  });

  it("AT-FAST-04 should take a library that does not hand itself over (blocked or failing) as failed (logged once), reject get() and run nothing when needed again", async () => {
    const { window, loader, addData } = await page();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    addData("mermaid", "window.tried = (window.tried || 0) + 1; /* provides nothing */");
    const got = loader.get("mermaid");
    expect(loader.isFailed("mermaid")).toBe(true);
    await expect(got).rejects.toThrow(/mermaid could not run/);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]).toEqual(["Library mermaid could not run:", "Error"]); // Spec: CON-03.
    loader.dispatch("mermaid", "libraryRequested");
    await expect(loader.get("mermaid")).rejects.toThrow(/mermaid could not run/);
    expect(window.tried).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("AT-FAST-05 should fail the same way for an arrival without its data block", async () => {
    const { loader, runNote } = await page();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    runNote("plantuml"); // Why: The element before the note is not the block.
    await expect(loader.get("plantuml")).rejects.toThrow(/plantuml could not run/);
    expect(error.mock.calls[0]).toEqual(["Library plantuml could not run:", "Error"]); // Spec: CON-03.
    expect(loader.isFailed("plantuml")).toBe(true);
  });

  it("AT-FAST-06 should take a library the page provides (the dev server) as ready from the start, with no data block", async () => {
    const lib = { dev: true };
    const { loader } = await page("", { provided: { mermaid: lib } });
    expect(loader.libraryState("mermaid")).toBe("ready");
    expect(loader.isArrived("mermaid")).toBe(true);
    expect(loader.peek("mermaid")).toBe(lib);
    await expect(loader.get("mermaid")).resolves.toBe(lib);
  });

  it("AT-FAST-07 should run each library in its own idle time, in order, after it arrives (owner ruling 2026-10-25, 11-g requestIdleTurn)", async () => {
    const { window, loader, addData, runIdle, idleTasks } = await page();
    const loaded: [name: string, runs: number][] = [];
    loader.connect({ isShownWithout: () => false, handToRenderers: (name: string, lib: unknown) => loaded.push([name, (lib as { runs: number }).runs]), redrawShownWithout() {}, showFailure() {} } as unknown as LibraryHost, { runWaitingPlantUml() {} } as unknown as DiagramSendingPort);
    loader.dispatchPage("coreStarted", {});
    addData("mermaid");
    expect(idleTasks).toHaveLength(1);
    expect(window.runs).toBeUndefined();
    expect(runIdle()).toBe(true); // Why: mermaid runs in an idle time of its own.
    expect(loaded).toEqual([["mermaid", 1]]);
    // Why: hljs is not in yet, so the next turn sends nothing.
    expect(runIdle()).toBe(true);
    expect(loaded).toHaveLength(1);
    expect(runIdle()).toBe(false);
    addData("hljs");
    runIdle();
    expect(loaded.map((l) => l[0])).toEqual(["mermaid", "hljs"]);
    // Why: katex runs meanwhile because a render needed it.
    addData("katex");
    loader.dispatch("katex", "libraryRequested");
    addData("plantuml");
    while (runIdle()) await flush();
    expect(loaded.map((l) => l[0])).toEqual(["mermaid", "hljs", "katex", "plantuml"]);
    expect(window.runs).toBe(4);
    expect(loader.currentPageStartupState).toBe("answering"); // Why: The libraries settled, and this host answers no held box.
  });

  it("AT-FAST-08 should skip a library that failed and go on in idle turns", async () => {
    const { loader, addData, runIdle } = await page();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const loaded: string[] = [];
    loader.connect({ isShownWithout: () => false, handToRenderers: (name: string) => loaded.push(name), redrawShownWithout() {}, showFailure() {} } as unknown as LibraryHost, { runWaitingPlantUml() {} } as unknown as DiagramSendingPort);
    addData("mermaid", "/* nothing */");
    addData("hljs");
    addData("katex");
    addData("plantuml");
    while (runIdle()) await flush();
    expect(loaded).toEqual(["hljs", "katex", "plantuml"]);
    expect(loader.isFailed("mermaid")).toBe(true);
  });

  it("AT-FAST-44 should run the real block and not a document's element with a data block's id, which stays, and run nothing else (C1)", async () => {
    // Why: The preview shows a document before the libraries arrived, and its text is a script the CSP would allow (an arrival note).
    const doc =
      '<div id="preview"><span id="grsmd-lib-katex">__grsmdBoot.arrive("hljs")</span>' +
      '<script type="text/plain" id="grsmd-lib-mermaid">window.hijacked = true</script></div>';
    const { window, loader, addData } = await page(doc);
    addData("katex");
    addData("mermaid");
    loader.dispatch("katex", "libraryRequested");
    loader.dispatch("mermaid", "libraryRequested");
    expect(loader.peek("katex")).toEqual({ name: "katex", runs: 1 });
    expect(loader.peek("mermaid")).toEqual({ name: "mermaid", runs: 2 });
    expect(window.hijacked).toBeUndefined();
    expect([...window.__grsmdBoot.arrived].sort()).toEqual(["katex", "mermaid"]); // Why: "hljs" is not among them.
    expect(loader.libraryState("hljs")).toBe("notArrived");
    expect(window.marks.filter((m: string) => m.startsWith("grsmd-arrived-"))).toEqual(["grsmd-arrived-katex", "grsmd-arrived-mermaid"]);
    expect(window.document.querySelector("#preview span")?.textContent).toBe('__grsmdBoot.arrive("hljs")');
    expect(window.document.querySelector("#preview script")).not.toBeNull();
  });

  it("AT-FAST-45 should keep in arrive() only a text/plain script with the library's own id as its data block (C1)", async () => {
    const { window } = await page();
    const boot = window.__grsmdBoot;
    const make = (tag: string, attrs: { id: string } | { type: string; id: string }) => {
      const el = window.document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };
    boot.arrive("hljs", make("span", { id: "grsmd-lib-hljs" }));
    boot.arrive("katex", make("script", { id: "grsmd-lib-katex" })); // Why: With no type the script would run.
    boot.arrive("mermaid", make("script", { type: "text/plain", id: "grsmd-lib-hljs" })); // Why: This is another library's id.
    boot.arrive("plantuml", null);
    expect(boot.data.size).toBe(0);
    const real = make("script", { type: "text/plain", id: "grsmd-lib-plantuml" });
    boot.arrive("plantuml", real);
    expect(boot.data.get("plantuml")).toBe(real);
  });

  // Why: A document with a diagram, opened before the file was all in (an early drop, the launcher of INV-104), made mermaid put its tooltip at the end of <body>, between the KaTeX data and its note: KaTeX then failed with "no data block for katex" and the math was not drawn.
  it("AT-FAST-60 (INV-81 (2)) should skip in arrive() elements the page put between a data block and its note", async () => {
    const { window } = await page();
    const boot = window.__grsmdBoot;
    const body = window.document.body;
    const data = window.document.createElement("script");
    data.type = "text/plain";
    data.id = "grsmd-lib-katex";
    body.append(data);
    const tooltip = window.document.createElement("div");
    tooltip.className = "mermaidTooltip";
    const other = window.document.createElement("span");
    body.append(tooltip, other);
    boot.arrive("katex", other); // Why: This is the note's previous element.
    expect(boot.data.get("katex")).toBe(data);
  });

  it("AT-FAST-61 (INV-81 (2)) should stop in arrive() at the first <script> before the note, so that an earlier block never stands in", async () => {
    const { window } = await page();
    const boot = window.__grsmdBoot;
    const body = window.document.body;
    const data = window.document.createElement("script");
    data.type = "text/plain";
    data.id = "grsmd-lib-katex";
    const run = window.document.createElement("script");
    run.type = "text/plain";
    run.id = "grsmd-lib-hljs";
    const tooltip = window.document.createElement("div");
    body.append(data, run, tooltip);
    boot.arrive("katex", tooltip);
    expect(boot.data.has("katex")).toBe(false);
  });
});

describe("boot.ts, the receiver before the core (INV-81 (4))", () => {
  function receiver() {
    const dom = new JSDOM('<!doctype html><html><body><textarea id="editor"></textarea><input id="findInput"></body></html>', { runScripts: "dangerously" });
    withMarks(dom.window as unknown as TestWindow);
    installBoot(dom.window);
    return dom.window as TestWindow;
  }
  function drop(window: TestWindow, files: { name: string }[], handle: string | null) {
    const event = new window.Event("drop", { bubbles: true, cancelable: true });
    const calls: string[] = [];
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files,
        items: files.map(() => ({
          getAsFileSystemHandle: () => {
            calls.push("handle");
            return Promise.resolve(handle);
          },
        })),
      },
    });
    window.document.dispatchEvent(event);
    return { event, calls };
  }
  function paste(window: TestWindow, target: EventTarget, text: string) {
    const event = new window.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
    target.dispatchEvent(event);
    return event;
  }

  it("AT-FAST-09 should never open the file on a drop, and keep the last file with its handle asked for inside the event (CON-01)", async () => {
    const window = receiver();
    const over = new window.Event("dragover", { bubbles: true, cancelable: true });
    window.document.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    const first = drop(window, [{ name: "a.md" }], null);
    const second = drop(window, [{ name: "b.md" }], "handle-b");
    expect(first.event.defaultPrevented && second.event.defaultPrevented).toBe(true);
    expect(second.calls).toEqual(["handle"]);
    const early = window.__grsmdBoot.takeEarlyInput() as Extract<EarlyInput, { kind: "drop" }>;
    expect(early.kind).toBe("drop");
    expect(early.file.name).toBe("b.md");
    await expect(early.handlePromise).resolves.toBe("handle-b");
  });

  it("AT-FAST-10 should stop a drop with no file (text) and not keep it", () => {
    const window = receiver();
    const { event } = drop(window, [], null);
    expect(event.defaultPrevented).toBe(true);
    expect(window.__grsmdBoot.takeEarlyInput()).toBeNull();
  });

  it("AT-FAST-73 (INV-21 (17)) should leave a drag of text over a text field to the browser, and stop one that brings a file or goes over the rest of the page", () => {
    const window = receiver();
    const isStopped = (type: string, target: EventTarget, types: string[]) => {
      const event = new window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: { types, files: [], items: [] } });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const editor = window.document.getElementById("editor") as HTMLElement;
    for (const type of ["dragover", "drop"]) {
      expect([type, isStopped(type, editor, ["text/plain"]), isStopped(type, editor, ["Files"]), isStopped(type, window.document.body, ["text/uri-list"])]).toEqual([type, false, true, true]);
    }
  });

  it("AT-FAST-11 should keep a paste into the empty editor (or the page), and leave a paste into a filled editor or another field alone", () => {
    const window = receiver();
    const editor = window.document.getElementById("editor") as HTMLElement;
    const other = window.document.getElementById("findInput") as HTMLElement;
    expect(paste(window, other, "query").defaultPrevented).toBe(false);
    expect(paste(window, window.document.body, "  ").defaultPrevented).toBe(false);
    expect(paste(window, editor, "# Pasted").defaultPrevented).toBe(true);
    expect(window.__grsmdBoot.takeEarlyInput()).toEqual({ kind: "paste", text: "# Pasted" });
    const window2 = receiver();
    (window2.document.getElementById("editor") as HTMLTextAreaElement).value = "typed";
    expect(paste(window2, window2.document.body, "x").defaultPrevented).toBe(false);
    expect(window2.__grsmdBoot.takeEarlyInput()).toBeNull();
  });

  it("AT-FAST-12 should hand over once in takeEarlyInput and remove the listeners (the core handles what comes after)", () => {
    const window = receiver();
    drop(window, [{ name: "a.md" }], null);
    expect((window.__grsmdBoot.takeEarlyInput() as Extract<EarlyInput, { kind: "drop" }>).file.name).toBe("a.md");
    expect(window.__grsmdBoot.takeEarlyInput()).toBeNull();
    const { event } = drop(window, [{ name: "c.md" }], null);
    expect(event.defaultPrevented).toBe(false);
    expect(window.__grsmdBoot.takeEarlyInput()).toBeNull();
  });

  it("AT-FAST-13 should record the arrival, mark it and tell the loader in arrive(), and keep the library in provide()", () => {
    const window = receiver();
    const boot = window.__grsmdBoot;
    const told: string[] = [];
    boot.onArrive = (name: string) => told.push(name);
    boot.arrive("hljs", null);
    boot.provide("hljs", { x: 1 } as unknown as Library);
    expect([...boot.arrived]).toEqual(["hljs"]);
    expect(told).toEqual(["hljs"]);
    expect(boot.provided.get("hljs")).toEqual({ x: 1 });
    expect(window.marks).toEqual(["grsmd-arrived-hljs"]);
  });
});
