import { describe, it, expect, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import SaveConflictDialog from "../js/classes/SaveConflictDialog.ts";
import { CONFIG } from "../js/config.ts";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { formatDateTime } from "../js/textTransforms.ts";

// Spec: INV-111.
// Why: AT-SCD-01..06 run the save conflict modal on the real modal of src/index.html.

const here = dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = readExpandedIndexHtml(resolve(here, "../.."));
const M = CONFIG.messages.edit.saveConflict;

function setup(messages = M) {
  const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
  const modal = document.importNode(doc.getElementById("saveConflictModal") as HTMLElement, true);
  document.body.appendChild(modal);
  const dialog = new SaveConflictDialog(modal, messages);
  const el = (id: string) => modal.querySelector(`#${id}`);
  return { dialog, modal, el };
}

const isOpen = (modal: Node) => (modal as HTMLElement).style.display === "block";
const T1 = new Date(2026, 10, 13, 14, 5, 0).getTime();
const T2 = new Date(2026, 10, 13, 14, 31, 9).getTime();

afterEach(() => {
  document.body.innerHTML = "";
});

describe("SaveConflictDialog (INV-111)", () => {
  it("AT-SCD-01 should show for changed the title, the body and both file times, as the owner ruled (JGQA F2 = a)", async () => {
    const t = setup();
    const asked = t.dialog.ask({ reason: "changed", baselineTime: T1, diskTime: T2 });
    expect(isOpen(t.modal)).toBe(true);
    expect((t.el("saveConflictTitle") as Element).textContent).toBe("This file changed after you opened it");
    expect((t.el("saveConflictBody") as Element).textContent).toBe(
      "Another app or tab wrote this file after GRSMD read it. If you overwrite it, you lose those changes.",
    );
    expect((t.el("saveConflictBaselineTime") as Element).textContent).toBe(`File time when GRSMD read or saved it: ${formatDateTime(T1)}`);
    expect((t.el("saveConflictDiskTime") as Element).textContent).toBe(`File time now: ${formatDateTime(T2)}`);
    expect(formatDateTime(T1)).toBe("2026-11-13 14:05:00");
    expect((t.el("saveConflictOverwriteBtn") as Element).textContent).toBe("Overwrite");
    expect((t.el("saveConflictCancelBtn") as Element).textContent).toBe("Cancel");
    (t.el("saveConflictCancelBtn") as HTMLElement).click();
    await expect(asked).resolves.toBe(false);
  });

  it("AT-SCD-02 should show for unreadable its own title and body, with an unknown time reading unknown", async () => {
    const t = setup();
    const asked = t.dialog.ask({ reason: "unreadable", baselineTime: null, diskTime: null });
    expect((t.el("saveConflictTitle") as Element).textContent).toBe("GRSMD can't check this file");
    expect((t.el("saveConflictBody") as Element).textContent).toBe(
      "GRSMD can't read the file now, so it can't tell if another app changed it. If you overwrite it, you may lose changes.",
    );
    expect((t.el("saveConflictBaselineTime") as Element).textContent).toBe("File time when GRSMD read or saved it: unknown");
    expect((t.el("saveConflictDiskTime") as Element).textContent).toBe("File time now: unknown");
    (t.el("saveConflictCancelBtn") as HTMLElement).click();
    await asked;
  });

  it("AT-SCD-03 should start the focus on Cancel and make the modal an alertdialog with its title and body (JGQA F3 = a)", async () => {
    const t = setup();
    const asked = t.dialog.ask({ reason: "changed", baselineTime: T1, diskTime: T2 });
    expect(document.activeElement).toBe(t.el("saveConflictCancelBtn"));
    expect((t.modal as Element).getAttribute("role")).toBe("alertdialog");
    expect((t.modal as Element).getAttribute("aria-modal")).toBe("true");
    expect((t.modal as Element).getAttribute("aria-labelledby")).toBe("saveConflictTitle");
    expect((t.modal as Element).getAttribute("aria-describedby")).toBe("saveConflictBody");
    (t.el("saveConflictCancelBtn") as HTMLElement).click();
    await asked;
  });

  it.each([
    ["Overwrite", (t: ReturnType<typeof setup>) => (t.el("saveConflictOverwriteBtn") as HTMLElement).click(), true],
    ["Cancel", (t: ReturnType<typeof setup>) => (t.el("saveConflictCancelBtn") as HTMLElement).click(), false],
    ["Esc", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), false],
    ["a click outside the content", (t: ReturnType<typeof setup>) => t.modal.dispatchEvent(new MouseEvent("click", { bubbles: true })), false],
  ])("AT-SCD-04 should answer and close the modal for %s with %s", async (_name, act, answer) => {
    const t = setup();
    const asked = t.dialog.ask({ reason: "changed", baselineTime: T1, diskTime: T2 });
    act(t);
    await expect(asked).resolves.toBe(answer);
    expect(isOpen(t.modal)).toBe(false);
  });

  it("AT-SCD-05 should answer false a question still open when a new one comes", async () => {
    const t = setup();
    const first = t.dialog.ask({ reason: "changed", baselineTime: T1, diskTime: T2 });
    const second = t.dialog.ask({ reason: "unreadable", baselineTime: null, diskTime: null });
    await expect(first).resolves.toBe(false);
    (t.el("saveConflictOverwriteBtn") as HTMLElement).click();
    await expect(second).resolves.toBe(true);
  });

  it.each([
    ["changed", "changedTitle", "changedBody"],
    ["unreadable", "unreadableTitle", "unreadableBody"],
  ] as const)("AT-SCD-06 (INV-19) should show markup in a text of the modal as written and make no element of it, for %s", async (reason, title, body) => {
    // Why: The app's own texts hold no markup, so only texts with markup show whether the modal reads them as HTML.
    const evil = (part: string) => `<img src="x" alt="${part}"> <b>${part}</b>`;
    const t = setup({ ...M, [title]: evil("title"), [body]: evil("body"), baselineTime: () => evil("before"), diskTime: () => evil("now") });
    const asked = t.dialog.ask({ reason, baselineTime: T1, diskTime: T2 });
    for (const [id, part] of [["saveConflictTitle", "title"], ["saveConflictBody", "body"], ["saveConflictBaselineTime", "before"], ["saveConflictDiskTime", "now"]]) {
      expect((t.el(id) as Element).textContent, id).toBe(evil(part));
      expect((t.el(id) as Element).children, id).toHaveLength(0);
    }
    (t.el("saveConflictCancelBtn") as HTMLElement).click();
    await asked;
  });
});
