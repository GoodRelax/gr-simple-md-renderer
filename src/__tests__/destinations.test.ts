import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  showActionToast: vi.fn(),
  waitForDOMStability: vi.fn(),
}));
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { INPUT_ROUTES } from "../js/inputRoutes.ts";
import { blockEditStateMachine, renderWaitStateMachine } from "../js/classes/BlockEditController.ts";
import { codeEditModeStateMachine } from "../js/classes/CodeEditController.ts";
import { viewStateMachine } from "../js/classes/RendererOrchestrator.ts";
import { SCREENS, destinationsOn, startPage, endPage } from "./helpers/destinations.ts";

// Why: The records in fixtures/destinations are the behavior of the page before the routing table of C4d; a change of a line is a change that a user can notice, so it needs a decision first.

const TIMEOUT_MS = 60_000;

beforeEach(startPage);
afterEach(endPage);

describe("AT-RTE where each key, button and event goes on each screen (INV-14, 5.11, 3.3)", () => {
  it.each(Object.entries(SCREENS))("AT-RTE-01 (INV-14) should send every input to the same part of the page as before on the screen: %s", async (name, openScreen) => {
    await expect(await destinationsOn(openScreen)).toMatchFileSnapshot(`fixtures/destinations/${name.replaceAll(/[, ]+/g, "-")}.txt`);
  }, TIMEOUT_MS);
});

describe("AT-RTE the routing table and who asks for a state (INV-14, 5.11, 3.3)", () => {
  // Why: A window has no state table; it takes an input while it is on screen.
  const TABLES: Record<string, Readonly<Record<string, unknown>>> = { view: viewStateMachine, codeEdit: codeEditModeStateMachine, blockEdit: blockEditStateMachine, renderWait: renderWaitStateMachine };
  const PAIRS = Object.entries(INPUT_ROUTES).flatMap(([event, parts]) => parts.filter((part) => part in TABLES).map((part) => [event, part] as const));

  it.each(PAIRS)("AT-RTE-02 (INV-14) should offer %s to %s only when its table has a row for it", (event, part) => {
    expect(TABLES[part]).toHaveProperty(event);
  });

  it("AT-RTE-03 (INV-14) should ask a part for its state only to show something, and in Reload", () => {
    // Why: UIController gave a part of its work to the other classes, so the rule goes with it.
    const source = ["UIController", "ViewModeChrome", "BlockClipboard", "UnsavedMark", "PaletteCommands", "DocumentSaving", "KeyboardShortcuts"].map((name) => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), `../js/classes/${name}.ts`), "utf8")).join("\n");
    const asking: string[] = [];
    let method = "";
    for (const line of source.split("\n")) {
      method = /^(?: {2}(?:async |static )?|function )(\w+)\(.*\{\r?$/.exec(line)?.[1] ?? method;
      const asked = /\.(isPreRenderState|isCodeViewActive|isEditing|isEditingTable|isSaving|isShown|isChangedSinceRender)\(/.exec(line);
      if (asked) asking.push(`${method}: ${asked[1]}`);
    }
    expect(asking).toEqual([
      "closeWindow: isShown", // Why: A window has no state table.
      // Why: These two choose a destination still; they change together with the opening of documents (RVF-97).
      "reloadDocument: isPreRenderState",
      "reloadDocument: isCodeViewActive",
      "_reloadCodeView: isCodeViewActive",
      "_reloadCodeView: isEditing",
      "_reloadCodeView: isEditing",
      "setupSelectionStates: isShown",
      "_topEditorHost: isEditing", // Why: #editor asks only after the handling of an input threw, when the tables gave no answer (INV-45 (9)).
      "pasteLink: isShown",
      "isDirty: isChangedSinceRender",
      "askButtonsNextFrame: isShown",
      "buttonStates: isEditing",
      "buttonStates: isEditing",
      "buttonStates: isEditingTable",
    ]);
  });
});
