import { describe, it, expect, vi, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import ModalController from "../js/classes/ModalController.ts";
import HelpLanguageSwitch from "../js/classes/HelpLanguageSwitch.ts";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";

// Spec: SC-16, FS-10, 5.11.

const here = dirname(fileURLToPath(import.meta.url));
// Why: The help lives in src/help (one file per language); the page as the build sees it has it back (AT-MRO-09).
const INDEX_HTML = readExpandedIndexHtml(resolve(here, "../.."));

function makeModal() {
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.innerHTML =
    '<div class="modal-content"><button type="button" class="close-btn" aria-label="Close">x</button>' +
    '<button type="button" data-help-lang="ja">Japanese</button></div>';
  document.body.appendChild(modal);
  return modal;
}

/** Summary: The function shall attach a real modal of src/index.html (#helpModal or #promptModal) to the page. */
function realModal(id: string) {
  const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
  const modal = document.importNode(doc.getElementById(id) as HTMLElement, true);
  document.body.appendChild(modal);
  return modal;
}

/** Summary: The function shall put a button behind the modal, like [?] and [Clear]. */
function pageButton(id: string) {
  const button = document.createElement("button");
  button.id = id;
  document.body.prepend(button);
  return button;
}

function press(target: Element, key: string, init = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** Why: A browser delivers Tab to the focused element. */
const tab = (init = {}) => press(document.activeElement ?? document.body, "Tab", init);

describe("ModalController keys and focus (AT-HLP-07..11)", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    while (cleanups.length) (cleanups.pop() as () => void)();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  /** Summary: The function shall listen as the shortcuts of UIController do (on the document, in the bubble phase), and return the keys that reach it. */
  function appListener() {
    const seen: string[] = [];
    const listener = (e: KeyboardEvent) => {
      if (!e.defaultPrevented) seen.push(e.key);
    };
    document.addEventListener("keydown", listener);
    cleanups.push(() => document.removeEventListener("keydown", listener));
    return seen;
  }

  function setup(modal = makeModal()) {
    const dispose = ModalController.setupModal(modal, [modal.querySelector(".close-btn") as HTMLElement]);
    cleanups.push(dispose);
    return modal;
  }

  it("AT-HLP-07a should keep a one-key shortcut from the app while the modal is open, let it through with Ctrl / Cmd / Alt, and let all through when the modal is closed", () => {
    const modal = setup();
    const seen = appListener();
    ModalController.show(modal);
    for (const key of ["c", "d", "l", "r", "n", "e", "ArrowDown", "ArrowUp"]) press(document.body, key);
    press(modal.querySelector("[data-help-lang]") as HTMLElement, "c");
    expect(seen).toEqual([]);
    press(document.body, "s", { ctrlKey: true });
    press(document.body, "s", { metaKey: true });
    press(document.body, "c", { altKey: true });
    expect(seen).toEqual(["s", "s", "c"]);
    ModalController.hide(modal);
    press(document.body, "c");
    expect(seen).toEqual(["s", "s", "c", "c"]);
  });

  it("AT-HLP-07b should keep the default of a key that the modal stops (Enter and Space on its buttons still work)", () => {
    const modal = setup();
    ModalController.show(modal);
    expect(press(modal.querySelector("[data-help-lang]") as HTMLElement, "Enter").defaultPrevented).toBe(false);
    expect(press(modal.querySelector("[data-help-lang]") as HTMLElement, " ").defaultPrevented).toBe(false);
  });

  it("AT-HLP-08a should close the open modal at Esc, and keep that Esc from the app (no escapePressed behind it)", () => {
    const modal = setup();
    const seen = appListener();
    ModalController.show(modal);
    expect(ModalController.isOpen(modal)).toBe(true);
    press(document.body, "Escape");
    expect(ModalController.isOpen(modal)).toBe(false);
    expect(modal.style.display).toBe("none");
    expect(seen).toEqual([]);
    // Why: With the modal closed, Esc is the app's again.
    press(document.body, "Escape");
    expect(seen).toEqual(["Escape"]);
  });

  it("AT-HLP-08b should react only in the open modal, and leave a second modal that is closed out of the way", () => {
    const help = setup();
    const prompt = setup();
    ModalController.show(prompt);
    press(document.body, "Escape");
    expect(ModalController.isOpen(prompt)).toBe(false);
    expect(ModalController.isOpen(help)).toBe(false);
  });

  it("AT-HLP-09 should close the help and the prompt at a click on their real close buttons", () => {
    for (const id of ["helpModal", "promptModal"]) {
      const modal = setup(realModal(id) as HTMLDivElement);
      ModalController.show(modal);
      (modal.querySelector(".close-btn") as HTMLElement).click();
      expect(ModalController.isOpen(modal), id).toBe(false);
    }
  });

  it("AT-HLP-10a should move the focus on open to the pressed language button (help) or the close button (prompt), and on close back to the opener", () => {
    const helpBtn = pageButton("helpBtn");
    const help = setup(realModal("helpModal") as HTMLDivElement);
    new HelpLanguageSwitch(help, "en-US");
    helpBtn.focus();
    ModalController.show(help, helpBtn);
    expect(document.activeElement).toBe(help.querySelector('[data-help-lang="en"]'));
    press(document.activeElement as HTMLElement, "Escape");
    expect(document.activeElement).toBe(helpBtn);

    const prompt = setup(realModal("promptModal") as HTMLDivElement);
    ModalController.show(prompt, helpBtn);
    expect(document.activeElement).toBe(prompt.querySelector(".close-btn"));
    (prompt.querySelector(".close-btn") as HTMLElement).click();
    expect(document.activeElement).toBe(helpBtn);
  });

  it("AT-HLP-10b should close the modal and return the focus at a click outside the content too, and leave no focus in the hidden modal", () => {
    const helpBtn = pageButton("helpBtn");
    const help = setup(realModal("helpModal") as HTMLDivElement);
    new HelpLanguageSwitch(help, "ja-JP");
    ModalController.show(help, helpBtn);
    expect(document.activeElement).toBe(help.querySelector('[data-help-lang="ja"]'));
    help.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(ModalController.isOpen(help)).toBe(false);
    expect(help.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).toBe(helpBtn);
  });

  it("AT-HLP-11a should move Tab and Shift+Tab round inside the open modal, and never to the page behind it", () => {
    pageButton("clearBtn");
    const helpBtn = pageButton("helpBtn");
    const help = setup(realModal("helpModal") as HTMLDivElement);
    new HelpLanguageSwitch(help, "en-US");
    ModalController.show(help, helpBtn);
    const shown = [...help.querySelectorAll("button, a[href], details > summary")].filter((el) => !el.closest("[hidden]"));
    // Why: The heading of the folded Licenses takes the focus too (HT-1), and it is the last one in the English body.
    expect((shown.at(-1) as Element).tagName).toBe("SUMMARY");
    // Why: The order is English, Japanese, close, and then the links of the English body.
    expect(shown.slice(0, 3).map((el) => (el as HTMLElement).dataset.helpLang ?? el.className)).toEqual(["en", "ja", "close-btn"]);
    const visited = [];
    for (let i = 0; i < shown.length + 2; i++) {
      const event = tab();
      expect(event.defaultPrevented).toBe(true);
      visited.push(document.activeElement);
    }
    expect(visited.every((el) => help.contains(el) && !(el as Element).closest("[hidden]"))).toBe(true);
    expect(visited[shown.length - 1]).toBe(shown[0]); // Why: After the last one comes the first.
    (shown[0] as HTMLElement).focus();
    tab({ shiftKey: true });
    expect(document.activeElement).toBe(shown[shown.length - 1]);
    // Why: A focus that was left behind the modal must come back in at Tab.
    helpBtn.focus();
    tab();
    expect(help.contains(document.activeElement)).toBe(true);
    // Why: With the modal closed, Tab is the browser's again.
    ModalController.hide(help);
    expect(tab().defaultPrevented).toBe(false);
  });

  it("AT-HLP-11b should move Tab through the shown body only after a switch of the language", () => {
    const help = setup(realModal("helpModal") as HTMLDivElement);
    const sw = new HelpLanguageSwitch(help, "en-US");
    ModalController.show(help);
    sw.setLanguage("ja");
    const jaLinks = [...help.querySelectorAll('.help-body[lang="ja"] a[href]')];
    const visited = new Set();
    for (let i = 0; i < 20; i++) {
      tab();
      visited.add(document.activeElement);
    }
    for (const a of jaLinks) expect(visited.has(a)).toBe(true);
    for (const el of visited) expect((el as Element).closest('.help-body[lang="en"]')).toBeNull();
  });

  it("should return a function from setupModal that removes its key listener", () => {
    const modal = makeModal();
    const dispose = ModalController.setupModal(modal, []);
    const spy = vi.spyOn(document, "removeEventListener");
    dispose();
    expect(spy).toHaveBeenCalledWith("keydown", expect.any(Function), true);
    ModalController.show(modal);
    const seen = appListener();
    press(document.body, "c");
    expect(seen).toEqual(["c"]);
  });

  it("AT-HLP-13 (INV-89) should call onHide once each time the open modal closes, however it closes, and not for a closed one", () => {
    const modal = makeModal();
    const hidden: string[] = [];
    cleanups.push(ModalController.setupModal(modal, [modal.querySelector(".close-btn") as HTMLElement], () => hidden.push(modal.style.display)));
    ModalController.hide(modal); // Why: This modal is not open, so its hiding is no closing.
    expect(hidden).toEqual([]);
    ModalController.show(modal);
    (modal.querySelector(".close-btn") as HTMLElement).click();
    ModalController.show(modal);
    press(document.body, "Escape");
    ModalController.show(modal);
    modal.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    // Why: The call comes after the modal is hidden.
    expect(hidden).toEqual(["none", "none", "none"]);
  });

  it("AT-HLP-23 should give the keys to More details over the help, and close it first at Esc (focus to its entry), and then the help (focus to [?]) (HT-3)", () => {
    const helpBtn = pageButton("helpBtn");
    const help = setup(realModal("helpModal") as HTMLDivElement);
    const guide = setup(realModal("guideModal") as HTMLDivElement);
    new HelpLanguageSwitch(help, "ja");
    new HelpLanguageSwitch(guide, "ja");
    ModalController.show(help, helpBtn);
    const entry = help.querySelector('.help-body[lang="ja"] [data-open-guide]') as HTMLElement;
    entry.focus();
    ModalController.show(guide, entry);
    expect(document.activeElement).toBe(guide.querySelector('[data-help-lang="ja"]'));
    for (let i = 0; i < 5; i++) {
      tab();
      expect(guide.contains(document.activeElement)).toBe(true);
    }
    const seen = appListener();
    press(document.activeElement as HTMLElement, "e");
    expect(seen).toEqual([]);
    press(document.activeElement as HTMLElement, "Escape");
    expect(ModalController.isOpen(guide)).toBe(false);
    expect(ModalController.isOpen(help)).toBe(true);
    expect(document.activeElement).toBe(entry);
    press(document.activeElement as HTMLElement, "Escape");
    expect(ModalController.isOpen(help)).toBe(false);
    expect(document.activeElement).toBe(helpBtn);
  });

  it("AT-HLP-17 should leave the keys to the top modal when a modal under it is closed", () => {
    const lower = setup(makeModal());
    const upper = setup(makeModal());
    ModalController.show(lower);
    ModalController.show(upper);
    ModalController.hide(lower);
    press(document.body, "Escape");
    expect(ModalController.isOpen(upper)).toBe(false);
    // Why: With nothing open, Esc is the page's again.
    const event = press(document.body, "Escape");
    expect(event.defaultPrevented).toBe(false);
  });
});
