import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import EventTurn from "../js/classes/EventTurn.ts";
import { connectedDrawing } from "./helpers/connectedDrawing.ts";
import type { DrawingSide } from "../js/drawingSide.ts";
import { themeStateMachine } from "../js/classes/ChangeTheme.ts";
import ApplicationState from "../js/classes/ApplicationState.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import { listFiles } from "./helpers/listFiles.ts";
import { readOriginal } from "../../tools/specTables.mjs";
import { viewPortOf } from "./helpers/viewPort.ts";
import type { MachineTransition, StateMachine } from "../../tools/specTables.mjs";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import type MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import type PlantUMLRenderer from "../js/classes/PlantUMLRenderer.ts";
import type ScrollMemento from "../js/classes/ScrollMemento.ts";
import type SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";

// Spec: 11-m, AT-TSM.
// Summary: The tests shall reach every cell of the 2 x 2 table of the original (spec/data/state-machines.json) through requestTheme, and judge the page by the class of its body.

type Theme = "light" | "dark";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const original = (readOriginal(root, "states").doc.stateMachines as StateMachine[]).find((m) => m.name === "themeStateMachine") as StateMachine;
const CELLS = original.transitions.filter((t: MachineTransition) => t.source !== "initial");

let state: ApplicationState;
let drawing: DrawingSide;

const shownTheme = (): Theme => (document.body.classList.contains("dark") ? "dark" : "light");

beforeEach(() => {
  state = new ApplicationState();
  drawing = connectedDrawing(
    state,
    {} as MarkdownRenderer,
    {} as MermaidRenderer,
    {} as PlantUMLRenderer,
    {} as ScrollMemento,
    viewPortOf(document.createElement("div")),
    {} as SourceFileRenderer,
    new EventTurn(),
  );
});

afterEach(() => {
  document.body.className = "";
});

describe("AT-TSM 11-m theme: 2 events x 2 states", () => {
  it("should start in light (appStarted)", () => {
    expect(state.currentThemeState).toBe("light");
  });

  it("should cover 4 cells, with no '-' in the table", () => {
    expect(new Set(CELLS.map((c) => `${c.source} x ${c.trigger}`)).size).toBe(4);
    expect(original.unhandled ?? []).toEqual([]);
  });

  it.each(CELLS)("should go from $source to $target on $trigger and show the theme", ({ source, trigger, target, effect }) => {
    drawing.theme.requestTheme(source as Theme);
    drawing.theme.requestTheme(trigger.replace("ThemeRequested", "") as Theme);
    expect(state.currentThemeState).toBe(target);
    expect(effect).toEqual(["showTheme"]);
    expect(shownTheme()).toBe(target);
  });
});

describe("AT-TSM the table of the code matches the spec (11-m)", () => {
  it("11-b: should show in the spec diagram exactly the transitions of the table", () => {
    expect(diagramTransitions("11-m")).toEqual(tableTransitions(themeStateMachine));
  });

  it("should write and show the theme only by requestTheme", () => {
    const js = resolve(root, "src/js");
    const uses = listFiles(js, /\.ts$/).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/(?<!function )(?<!this\.)\b(setTheme|applyTheme)\((?=\w*\)?;)/g)].map((m) => `${relative(js, file).replace(/\\/g, "/")}: ${m[1]}`),
    );
    expect(uses.sort()).toEqual([
      "classes/ChangeTheme.ts: applyTheme",
      "classes/ChangeTheme.ts: setTheme",
    ]);
    const source = readFileSync(resolve(js, "classes/ChangeTheme.ts"), "utf8");
    const method = /\r?\n {2}requestTheme\([\s\S]*?\r?\n {2}\}/.exec(source)?.[0];
    expect(method).toContain(".setTheme(");
    expect(method).toContain(".applyTheme(");
  });
});
