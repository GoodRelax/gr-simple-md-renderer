import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { CodeEditSide } from "../js/classes/UIController.ts";
import { createCodeEdit } from "../js/codeEditWiring.ts";
import { codeEditModeStateMachine } from "../js/codeEditTransitions.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import { codeInTurn, leaveCode, openCode, readAgain, readCode, takeReloaded } from "./helpers/codeDocuments.ts";
import RunOneSave from "../js/classes/RunOneSave.ts";
import CodeEditor from "../js/classes/CodeEditor.ts";
import { fakeFileAccess } from "./helpers/fakeFs.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import type { Mock } from "vitest";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type CodeDocument from "../js/classes/CodeDocument.ts";
import type { CodeEditInputKind } from "../js/codeEditTransitions.ts";
import type { CodeEditorHost } from "../js/codeEditPorts.ts";
import type { Transition } from "../js/stateTable.ts";

// Spec: 11-h, INV-85.
// Why: The cells are reached through the calls that the screen makes and the state is judged from outside (the editor's DOM, the host's calls).

const VIEWING = "viewing";
const EDITING = "editing";
const STATES = [VIEWING, EDITING];
const JSON_TEXT = '{\n  "a": {\n    "b": 1\n  }\n}\n';

const TABLE: Record<string, Record<string, [to: string, actions: string[], guard?: string] | null>> = {
  editToggled: {
    [VIEWING]: [EDITING, ["dropViewFolds", "startEditor", "showCodePalette"], "canEdit"],
    [EDITING]: [VIEWING, ["keepEditedText", "stopEditor", "drawView", "hideCodePalette"]],
  },
  reloadStarted: {
    [VIEWING]: null,
    [EDITING]: [VIEWING, ["keepEditedText", "stopEditor", "hideCodePalette"]],
  },
  reloadArrived: { [VIEWING]: [VIEWING, []], [EDITING]: null },
  codePaletteShowFailed: { [VIEWING]: null, [EDITING]: [VIEWING, ["keepEditedText", "stopEditor", "drawView", "hideCodePalette"]] },
  undoRequested: { [VIEWING]: null, [EDITING]: [EDITING, ["undoStep"]] },
  redoRequested: { [VIEWING]: null, [EDITING]: [EDITING, ["redoStep"]] },
  findKeyPressed: { [VIEWING]: null, [EDITING]: [EDITING, ["openFind"]] },
  codeDocumentReplaced: {
    [VIEWING]: null,
    [EDITING]: [VIEWING, ["stopEditor", "hideCodePalette"]],
  },
};

let preview: HTMLDivElement;
let host: {
  openFind: Mock;
  toast: Mock;
  confirmOverwrite: Mock<() => Promise<boolean>>;
  confirmLossyWrite: Mock<() => boolean>;
  codeFileSaved: Mock;
  codeLanguageChanged: Mock;
  reopenAsMarkdown: Mock<() => Promise<void>>;
  codeEditModeChanged: Mock;
  showCodeText: Mock;
  codeTextChanged: Mock;
  codeTextSettled: Mock;
  codeLayoutChanged: Mock;
};
let codeEdit: CodeEditSide;
let ran: string[];
const turn = new EventTurn();

function makeController({ withFactory = true } = {}) {
  host = {
    openFind: vi.fn(),
    toast: vi.fn(),
    confirmOverwrite: vi.fn(async () => true),
    confirmLossyWrite: vi.fn(() => true),
    codeFileSaved: vi.fn(),
    codeLanguageChanged: vi.fn(),
    reopenAsMarkdown: vi.fn(async () => {}),
    codeEditModeChanged: vi.fn(),
    showCodeText: vi.fn(),
    codeTextChanged: vi.fn(),
    codeTextSettled: vi.fn(),
    codeLayoutChanged: vi.fn(),
  };
  const editing = withFactory ? { createEditor: (h: CodeEditorHost) => new CodeEditor(preview, h), highlight: () => null, now: () => 0 } : {};
  codeEdit = createCodeEdit(fakeFileAccess(), { askOpen: vi.fn(), askSaveEncoding: vi.fn() } as unknown as CodeFileDialog, { ...host, turn } as unknown as Parameters<typeof createCodeEdit>[2], new RunOneSave(), editing);
  ran = [];
  const mode = codeEdit.switchCodeEditMode;
  const original = mode._runTransitionAction.bind(mode);
  vi.spyOn(mode, "_runTransitionAction").mockImplementation((action) => {
    ran.push(action);
    return original(action);
  });
  codeEdit = codeInTurn(codeEdit, turn);
}

async function openJson(text = JSON_TEXT, name = "x.json") {
  const doc = await readCode(codeEdit, new File([text], name, { lastModified: 1 })) as CodeDocument;
  openCode(codeEdit, doc, null);
}

const textarea = () => preview.querySelector("#codeEditBody textarea.code-edit-input") as HTMLInputElement;

function observedState() {
  expect(codeEdit.editCodeText.isEditing()).toBe(textarea() !== null);
  return textarea() ? EDITING : VIEWING;
}

async function inState(state: string) {
  await openJson();
  codeEdit.foldOrUnfoldJson.fold("fold"); // Why: A fold of the view is dropped when editing starts.
  if (state === EDITING) {
    codeEdit.switchCodeEditMode.toggleEdit();
    const ta = textarea() as HTMLInputElement;
    ta.value = JSON_TEXT + "typed";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  for (const fn of Object.values(host)) fn.mockClear();
  ran = [];
}

async function fire(event: string) {
  if (event === "editToggled") codeEdit.switchCodeEditMode.toggleEdit();
  else if (event === "reloadStarted") codeEdit.switchCodeEditMode.stopEditing();
  else if (event === "codePaletteShowFailed") codeEdit.switchCodeEditMode.leaveWithoutPalette();
  else if (event !== "codeDocumentReplaced") codeEdit.switchCodeEditMode.take(event as CodeEditInputKind);
  else {
    const reader = codeEdit.readCodeFile.startReload();
    await readAgain(reader, new File(["[1]\n"], "x.json", { lastModified: 2 }));
    takeReloaded(codeEdit, reader);
  }
}

beforeEach(() => {
  preview = document.createElement("div");
  document.body.append(preview);
  makeController();
});

afterEach(() => {
  leaveCode(codeEdit);
  preview.remove();
  vi.restoreAllMocks();
});

const CELLS = Object.entries(TABLE).flatMap(([event, byState]) => STATES.map((state): [event: string, state: string, cell: (typeof byState)[string]] => [event, state, byState[state]]));

describe("AT-CEM 11-h code edit mode (INV-85): 8 events x 2 states", () => {
  it("should cover 16 cells, and hold in the code the table of this file", () => {
    expect(CELLS).toHaveLength(16);
    const fromCode: typeof TABLE = {};
    for (const [event, byState] of Object.entries(codeEditModeStateMachine)) {
      fromCode[event] = {};
      for (const state of STATES) {
        const entry = byState[state];
        const c: Transition | null = Array.isArray(entry) ? entry[0] : entry;
        fromCode[event][state] = c ? [c.to, [...c.actions], ...((c.guard ? [c.guard] : []) as [string])] : null;
      }
    }
    expect(fromCode).toEqual(TABLE);
    expect(Object.isFrozen(codeEditModeStateMachine)).toBe(true);
  });

  it.each(CELLS)("should follow the table cell for %s in %s", async (event, state, cell) => {
    await inState(state);
    expect(observedState()).toBe(state);
    const editedText = state === EDITING ? JSON_TEXT + "typed" : null;
    await fire(event);
    if (event === "codeDocumentReplaced") {
      expect([codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved(), codeEdit.editCodeText.undoState(), codeEdit.showCodeText.shownText()]).toEqual(["[1]\n", false, null, "[1]\n"]);
    }
    if (cell === null) {
      expect(ran).toEqual([]);
      expect(observedState()).toBe(state);
      expect([host.codeEditModeChanged.mock.calls, host.showCodeText.mock.calls]).toEqual([[], []]);
      return;
    }
    const [next, actions] = cell;
    expect(ran).toEqual(actions);
    expect(observedState()).toBe(next);
    expect(host.codeEditModeChanged.mock.calls).toEqual([
      ...(actions.includes("showCodePalette") ? [[true]] : []),
      ...(actions.includes("hideCodePalette") ? [[false]] : []),
    ]);
    expect(host.showCodeText.mock.calls).toEqual(actions.includes("drawView") ? [[editedText, true]] : []);
    if (actions.includes("startEditor")) expect(textarea().value).toBe(JSON_TEXT); // Why: Starting the editor drops the fold of the view.
    if (actions.includes("keepEditedText")) {
      expect([codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved()]).toEqual([editedText, true]);
    }
  });
});

describe("AT-CEM guards and other ways in (INV-85 (8))", () => {
  it("should do nothing on editToggled in viewing when canEdit is false (no document, or no editor factory)", async () => {
    codeEdit.switchCodeEditMode.toggleEdit();
    expect([observedState(), ran]).toEqual([VIEWING, []]);
    makeController({ withFactory: false });
    await openJson();
    ran = [];
    codeEdit.switchCodeEditMode.toggleEdit();
    expect([codeEdit.editCodeText.isEditing(), ran, host.codeEditModeChanged.mock.calls]).toEqual([false, [], []]);
  });

  it("should run the codeDocumentReplaced cells for another file and for close too", async () => {
    await inState(EDITING);
    await openJson("[2]\n", "y.json");
    expect(ran).toEqual(TABLE.codeDocumentReplaced[EDITING]?.[1]);
    expect([observedState(), codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.undoState()]).toEqual([VIEWING, "[2]\n", null]);
    ran = [];
    leaveCode(codeEdit);
    expect(ran).toEqual([]);
    expect([codeEdit.currentCodeDocument.document !== null, codeEdit.editCodeText.isUnsaved()]).toEqual([false, false]);
  });

  it("AT-CEM (INV-88, INV-80) should undo and redo the editor's step and open Find for the inputs it takes while editing", async () => {
    await inState(EDITING);
    expect([codeEdit.switchCodeEditMode.take("undoRequested"), textarea().value]).toEqual([true, JSON_TEXT]);
    expect([codeEdit.switchCodeEditMode.take("redoRequested"), textarea().value]).toEqual([true, JSON_TEXT + "typed"]);
    expect([codeEdit.switchCodeEditMode.take("findKeyPressed"), host.openFind.mock.calls.length]).toEqual([true, 1]);
  });

  it("AT-CEM (5.14.11) should let go of an editor that cannot stop, hide its palette and pass the error on", async () => {
    await inState(EDITING);
    vi.spyOn(codeEdit.openCodeEditor() as CodeEditor, "stop").mockImplementation(() => {
      throw new RangeError("mistake in the program");
    });
    expect(() => leaveCode(codeEdit)).toThrow(RangeError);
    expect([codeEdit.editCodeText.isEditing(), codeEdit.currentCodeDocument.document !== null, ran]).toEqual([false, false, ["stopEditor", "hideCodePalette"]]);
  });

  it("AT-CEM (3.3) should start the editor only after the transition that asks for it, and in the same turn", async () => {
    await inState(VIEWING);
    const seen: string[] = [];
    turn.run(() =>
      turn.add(() =>
        turn.transit(() => {
          codeEdit.switchCodeEditMode.toggleEdit();
          seen.push(observedState());
        }),
      ),
    );
    seen.push(observedState());
    expect(seen).toEqual([VIEWING, EDITING]);
  });

  it("should throw for an unknown guard or action (the table and the code cannot drift apart)", () => {
    expect(() => codeEdit.switchCodeEditMode._isGuardTrue("isNothing")).toThrow();
    expect(() => codeEdit.switchCodeEditMode._runTransitionAction("doNothing")).toThrow();
  });
});

describe("AT-CEM the codeEditModeStateMachine definition matches the spec (11-h, INV-85)", () => {
  it("11-b: should show in the spec diagram exactly the transitions of the table", () => {
    expect(diagramTransitions("11-h")).toEqual(tableTransitions(codeEditModeStateMachine));
  });
});
