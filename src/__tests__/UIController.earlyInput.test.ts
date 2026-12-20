import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    applySystemTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});
vi.mock("../js/config.ts", async () => ({
  ...(await vi.importActual("../js/config.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { setupApp, settle } from "./helpers/appStack.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { ReloadTarget } from "../js/classes/DocumentLifecycle.ts";

// INV-81 (4): the last drop or paste made before the core ran is handled by
// UIController as if it came now (boot.ts keeps it; main.ts hands it over).

let app: TestApp;

beforeEach(async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  app = await setupApp();
});

afterEach(() => {
  app?.teardown();
  vi.restoreAllMocks();
});

describe("UIController.receiveEarlyInput (INV-81 (4))", () => {
  it("AT-FAST-40 a .md file dropped early opens as a dropped file, with the handle asked for in the drop", async () => {
    const handle = { name: "early.md" } as FileSystemFileHandle;
    const file = new File(["# Early\n\nText.\n"], "early.md", { lastModified: 0 });
    await app.ui.receiveEarlyInput({ kind: "drop", file, handlePromise: Promise.resolve(handle) });
    await settle();
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Early");
    expect(app.documents.fileName()).toBe("early.md");
    expect((app.documents.reloadTarget() as ReloadTarget).location.fileHandle).toBe(handle);
  });

  it("AT-FAST-41 text pasted early starts a document when the view is still initial and the editor empty", async () => {
    await app.ui.receiveEarlyInput({ kind: "paste", text: "# Pasted\n" });
    await settle();
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Pasted");
  });

  it("AT-FAST-42 an early paste is dropped when the editor has text by then", async () => {
    app.elements.editor.value = "typed";
    await app.ui.receiveEarlyInput({ kind: "paste", text: "# Pasted\n" });
    await settle();
    expect(app.preview.querySelector("h1")).toBeNull();
  });
});
