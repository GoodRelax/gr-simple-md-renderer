import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DocumentSaving from "../js/classes/DocumentSaving.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import TellFullPathLinks from "../js/classes/TellFullPathLinks.ts";
import { CONFIG } from "../js/config.ts";
import * as utils from "../js/utils.ts";
import { fakeFileAccess } from "./helpers/fakeFs.ts";
import { createSavingDocuments } from "./helpers/uiMocks.ts";

const PATH = "C:/Users/Alice/notes.md";
const BODY = `[notes](${PATH})`;
const NOTICE = { documentId: 1, count: 1, path: PATH };
const messages = CONFIG.messages.save;

function setup(toast = vi.fn()) {
  const { saveMarkdownDocument } = createSavingDocuments(fakeFileAccess());
  const notices = saveMarkdownDocument._tellFullPathLinks;
  const saving = new DocumentSaving({
    turn: new EventTurn(),
    saveMarkdownDocument,
    refreshDirtyMark: vi.fn(),
    toast,
  } as unknown as ConstructorParameters<typeof DocumentSaving>[0]);
  const toasts = document.createElement("div");
  utils.setToastContainer(toasts);
  return { notices, saving, toasts };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  utils.setToastContainer(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AT-NF1 full-path notices (INV-147)", () => {
  it("AT-NF1-04 should retry the notice after the toast could not be appended", () => {
    const { notices, saving, toasts } = setup();
    vi.spyOn(toasts, "appendChild").mockImplementationOnce(() => {
      throw new Error("notice failed");
    });
    const result = { isApplied: true, told: null, fullPathLinks: NOTICE };
    expect(notices.makeNoticeOfSave(1, BODY)).toEqual(NOTICE);
    expect(() => saving.saveFinished(result)).toThrow("notice failed");
    expect(notices.makeNoticeOfSave(1, BODY)).toEqual(NOTICE);
    saving.saveFinished(result);
    expect(toasts.textContent).toBe(messages.fullPathLinks(1, PATH));
    expect(notices.makeNoticeOfSave(1, BODY)).toBeNull();
  });

  it("AT-NF1-05 should show and record the download notice after the outcome toast throws", () => {
    const toast = vi.fn().mockImplementationOnce(() => { throw new Error("download toast failed"); });
    const { notices, saving, toasts } = setup(toast);
    let download: (() => void) | null = null;
    vi.spyOn(utils, "showActionToast").mockImplementation((_message, _label, action) => {
      download = action;
    });
    const start = vi.fn(() => notices.makeNoticeOfSave(1, BODY));

    saving.offerDownload({ fileName: "notes.md", isMadeUtf8: true, start });
    expect(start).not.toHaveBeenCalled();
    expect(download).toThrow("download toast failed");
    expect(start).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenNthCalledWith(2, CONFIG.messages.codeEdit.savedMarkdownUtf8);
    expect(toasts.textContent).toBe(messages.fullPathLinks(1, PATH));
    expect(notices.makeNoticeOfSave(1, BODY)).toBeNull();
  });

  it("AT-NF1-06 should keep the highest reported count when an older notice is acknowledged", () => {
    const { notices } = setup();
    const older = notices.makeNoticeOfSave(1, BODY)!;
    const newer = notices.makeNoticeOfSave(1, `${BODY}\n\n${BODY}`)!;
    expect([older.count, newer.count]).toEqual([1, 2]);
    notices.noteTold(newer.documentId, newer.count);
    notices.noteTold(older.documentId, older.count);
    expect(notices.makeNoticeOfSave(1, `${BODY}\n\n${BODY}`)).toBeNull();
    expect(notices.makeNoticeOfSave(2, BODY)).toEqual({ ...NOTICE, documentId: 2 });
  });

  it("AT-NF1-07 should log only the error name when counting fails", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const notices = new TellFullPathLinks(() => { throw new TypeError(BODY); });
    expect(notices.makeNoticeOfSave(1, BODY)).toBeNull();
    expect(logged.mock.calls).toEqual([["Counting the full-path links of document 1 failed:", "TypeError"]]);
  });
});
