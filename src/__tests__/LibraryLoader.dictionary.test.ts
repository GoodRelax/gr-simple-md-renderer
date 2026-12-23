import { describe, it, expect } from "vitest";
import { JSDOM } from "jsdom";
import LibraryLoader from "../js/classes/LibraryLoader.ts";
import { installBoot } from "../js/boot.ts";
import { DATA_ID_PREFIX, DICTIONARY_NAMES, LIBRARY_NAMES } from "../js/libraryNames.ts";
import { arrivalNote, LAZY_DICTIONARIES } from "../../tools/fastStartup.mjs";

/** Summary: The type shall be the window of the test's page, with the globals that the libraries' data blocks set. */
type TestWindow = Window & typeof globalThis & { runs?: number };

/** Summary: The function shall return a page with the receiver, still being parsed, and a loader on it. */
async function page({ provided = {} }: { provided?: object } = {}) {
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { runScripts: "dangerously" });
  const window = dom.window as TestWindow;
  window.performance.mark = () => ({}) as PerformanceMark;
  installBoot(window);
  if (window.document.readyState === "loading") await new Promise((r) => window.document.addEventListener("DOMContentLoaded", r));
  Object.defineProperty(window.document, "readyState", { value: "loading", configurable: true });
  for (const [name, lib] of Object.entries(provided)) window.__grsmdBoot.provide(name, lib);
  const idleTasks: (() => void)[] = [];
  const loader = new LibraryLoader(window.__grsmdBoot, window.document, { idle: (task) => idleTasks.push(task) });
  /** Summary: The function shall write a data block and its arrival note as the build writes them. */
  const addData = (name: string, code: string) => {
    const data = window.document.createElement("script");
    data.type = "text/plain";
    data.id = `${DATA_ID_PREFIX}${name}`;
    data.textContent = code;
    window.document.body.append(data);
    const note = window.document.createElement("script");
    note.textContent = arrivalNote(name);
    window.document.body.append(note);
  };
  /** Summary: The function shall tell the page that the file has been parsed. */
  const endParsing = () => {
    window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
    Object.defineProperty(window.document, "readyState", { value: "complete", configurable: true });
  };
  return { window, loader, addData, endParsing, idleTasks };
}

const DICTIONARY_CODE = '__grsmdBoot.provide("spell", { packed: "P", runs: (window.runs = (window.runs || 0) + 1) });';

describe("the dictionary's loading (INV-115 (2), spec 5.22.4)", () => {
  it("AT-SPL-01 should not count the dictionary as one of the libraries or hold the page from settling", async () => {
    expect(DICTIONARY_NAMES).toEqual(["spell"]);
    expect(LAZY_DICTIONARIES.map((d) => d.name)).toEqual(DICTIONARY_NAMES);
    expect(LIBRARY_NAMES).not.toContain("spell");
    const { loader, addData, endParsing } = await page();
    for (const name of LIBRARY_NAMES) addData(name, `__grsmdBoot.provide(${JSON.stringify(name)}, {});`);
    endParsing();
    for (const name of LIBRARY_NAMES) await loader.get(name);
    expect(loader.libraryState("spell")).toBeUndefined();
    // Why: the page's librariesSettled guard (11-g) holds with no dictionary run or arrived.
    expect(loader._areLibrariesSettled()).toBe(true);
  });

  it("AT-SPL-02 should not run data that arrives early (no idle turn)", async () => {
    const { window, addData, idleTasks } = await page();
    addData("spell", DICTIONARY_CODE);
    while (idleTasks.length > 0) (idleTasks.shift() as () => void)();
    expect(window.runs).toBeUndefined();
    expect(window.__grsmdBoot.data.has("spell")).toBe(true);
  });

  it("AT-SPL-03 should run the data once in runDictionary and give the same promise", async () => {
    const { window, loader, addData } = await page();
    addData("spell", DICTIONARY_CODE);
    const first = loader.runDictionary();
    expect(loader.runDictionary()).toBe(first);
    expect(((await first) as { packed: unknown }).packed).toBe("P");
    expect(window.runs).toBe(1);
    expect(window.document.getElementById(`${DATA_ID_PREFIX}spell`)).toBeNull();
  });

  it("AT-SPL-04 should go on with a run asked for before the data arrives when it arrives", async () => {
    const { window, loader, addData } = await page();
    const run = loader.runDictionary();
    expect(window.runs).toBeUndefined();
    addData("spell", DICTIONARY_CODE);
    expect(((await run) as { packed: unknown }).packed).toBe("P");
    expect(window.runs).toBe(1);
  });

  it("AT-SPL-05 should fail for data that never arrives or does not run, and give the same failure to later calls", async () => {
    const waiting = await page();
    const run = waiting.loader.runDictionary();
    waiting.endParsing();
    await expect(run).rejects.toThrow("spell did not arrive");
    await expect(waiting.loader.runDictionary()).rejects.toThrow("spell did not arrive");

    const late = await page();
    late.endParsing();
    await expect(late.loader.runDictionary()).rejects.toThrow("spell did not arrive");

    const broken = await page();
    broken.addData("spell", "/* provides nothing */");
    await expect(broken.loader.runDictionary()).rejects.toThrow("spell did not run");
    broken.addData("spell", DICTIONARY_CODE);
    await expect(broken.loader.runDictionary()).rejects.toThrow("spell did not run");
    expect(broken.window.runs).toBeUndefined();
  });
});
