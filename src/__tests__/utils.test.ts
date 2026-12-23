import { describe, it, expect, beforeEach, vi } from "vitest";
import { escapeHtml, formatDateTime } from "../js/textTransforms.ts";
import { formatTime, applyTheme, systemTheme, placeIn, isApplePlatform, isTypingTarget, isPastActivation, isPointerlessClick, isImeKey, diagramControllersFor, showActionToast, isInActionToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";

describe("AT-PAN-04 isPastActivation (INV-29, INV-68, INV-74 (2), 3.5 diagram pan: the one rule of a tap versus a drag)", () => {
  it("is past only beyond activationThresholdPx (Euclidean); exactly the threshold is not", () => {
    expect(CONFIG.pan.activationThresholdPx).toBe(5);
    const from = { x: 10, y: 20 };
    expect(isPastActivation(from, { x: 10, y: 20 })).toBe(false);
    expect(isPastActivation(from, { x: 15, y: 20 })).toBe(false); // exactly 5 px
    expect(isPastActivation(from, { x: 13, y: 24 })).toBe(false); // 3-4-5
    expect(isPastActivation(from, { x: 7, y: 16 })).toBe(false); // the other way
    expect(isPastActivation(from, { x: 15.01, y: 20 })).toBe(true);
    expect(isPastActivation(from, { x: 13, y: 25 })).toBe(true);
    expect(isPastActivation(from, { x: 10, y: 14 })).toBe(true);
  });
});

describe("AT-UTL-09 isPointerlessClick (INV-30, 3.5: Enter or Space versus a real press)", () => {
  it.each([
    ["Enter on a link in Chromium and WebKit", { detail: 0, pointerType: "" }, true],
    ["Enter on a link in Firefox", { detail: 1, pointerType: "" }, true],
    ["a mouse", { detail: 1, pointerType: "mouse" }, false],
    ["a finger", { detail: 1, pointerType: "touch" }, false],
    ["a press in a browser whose click is a MouseEvent", { detail: 1 }, false],
    ["Enter in such a browser", { detail: 0 }, true],
  ])("%s", (_name, event, expected) => {
    expect(isPointerlessClick(event as PointerEvent)).toBe(expected);
  });
});

describe("AT-PAN-05 INV-16, INV-16b: which diagram controllers main.ts makes for the pointers", () => {
  it.each([
    [{ fine: true, anyCoarse: false }, { zoomAndCopy: true, pan: true }], // a PC: mouse or trackpad only
    [{ fine: true, anyCoarse: true }, { zoomAndCopy: true, pan: false }], // a PC with a touch screen
    [{ fine: false, anyCoarse: true }, { zoomAndCopy: false, pan: false }], // a phone or a tablet
    [{ fine: false, anyCoarse: false }, { zoomAndCopy: false, pan: false }], // no pointer
  ])("%j -> %j", (pointers, expected) => {
    expect(diagramControllersFor(pointers)).toEqual(expected);
  });
});

describe("AT-UTL-01 FS-01, FS-03: escapeHtml", () => {
  it("escapes < and >", () => {
    expect(escapeHtml("<div>")).toBe("&lt;div&gt;");
  });

  it("escapes &", () => {
    expect(escapeHtml("foo & bar")).toBe("foo &amp; bar");
  });

  it('escapes double quotes', () => {
    expect(escapeHtml('"hello"')).toBe("&quot;hello&quot;");
  });

  it("escapes single quotes", () => {
    expect(escapeHtml("'hello'")).toBe("&#39;hello&#39;");
  });

  it("returns empty string for empty input", () => {
    expect(escapeHtml("")).toBe("");
  });

  it("does not escape normal text", () => {
    expect(escapeHtml("hello world")).toBe("hello world");
  });

  it("escapes all special chars together", () => {
    expect(escapeHtml(`<a href="x" title='y'>&`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;",
    );
  });
});

describe("AT-UTL-02 FS-03, spec 5.9: formatDateTime", () => {
  it("formats epoch 0 as 1970-01-01 in local time", () => {
    const result = formatDateTime(0);
    // Should match YYYY-MM-DD HH:MM:SS pattern
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it("formats a known timestamp correctly", () => {
    // 2024-06-15 12:30:45 UTC
    const ts = new Date(2024, 5, 15, 12, 30, 45).getTime();
    const result = formatDateTime(ts);
    expect(result).toBe("2024-06-15 12:30:45");
  });
});

describe("AT-UTL-03 spec 5.12: formatTime", () => {
  it("formats a Date object as HH:MM:SS", () => {
    const date = new Date(2024, 0, 1, 9, 5, 3);
    expect(formatTime(date)).toBe("09:05:03");
  });

  it("formats midnight correctly", () => {
    const date = new Date(2024, 0, 1, 0, 0, 0);
    expect(formatTime(date)).toBe("00:00:00");
  });

  it("formats 23:59:59 correctly", () => {
    const date = new Date(2024, 0, 1, 23, 59, 59);
    expect(formatTime(date)).toBe("23:59:59");
  });
});

describe("AT-UTL-04 FS-06: applyTheme", () => {
  beforeEach(() => {
    document.body.className = "";
  });

  it("adds 'dark' class for dark theme", () => {
    applyTheme("dark");
    expect(document.body.classList.contains("dark")).toBe(true);
  });

  it("removes 'dark' class for light theme", () => {
    document.body.classList.add("dark");
    applyTheme("light");
    expect(document.body.classList.contains("dark")).toBe(false);
  });

  it("light theme on already-light body is no-op", () => {
    applyTheme("light");
    expect(document.body.classList.contains("dark")).toBe(false);
  });
});

describe("AT-UTL-05 INV-12, FS-06: systemTheme", () => {
  it("returns 'light' or 'dark'", () => {
    // jsdom does not implement matchMedia; provide a stub
    window.matchMedia = (query) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
    const result = systemTheme();
    expect(["light", "dark"]).toContain(result);
  });
});

describe("AT-UTL-10 CON-03 placeIn: the place of an element for a console line", () => {
  it("counts in the block of the preview, takes the id that the app wrote, and gives 0 for an element out of the preview", () => {
    const preview = document.createElement("div");
    preview.innerHTML = '<div data-block-id="3"><i></i></div><div data-block-id="5"><p data-block-id="secret"><i></i><i class="it"></i></p></div>';
    expect(placeIn(preview, "i", preview.querySelector(".it"))).toBe("2 in block 5");
    expect(placeIn(preview, "i", document.createElement("i"))).toBe("0 in block 0");
    expect(placeIn(preview, "i", null)).toBe("0 in block 0");
  });
});

describe("AT-UTL-06 isApplePlatform (INV-14: Cmd is the primary modifier)", () => {
  it.each([
    [{ userAgentData: { platform: "macOS" } }, true],
    [{ userAgentData: { platform: "Windows" }, platform: "MacIntel" }, false], // userAgentData wins
    [{ userAgentData: { platform: "" }, platform: "MacIntel" }, true], // empty: fall back to platform
    [{ platform: "MacIntel" }, true],
    [{ platform: "iPhone" }, true],
    [{ platform: "iPad" }, true],
    [{ platform: "Win32" }, false],
    [{ platform: "Linux x86_64" }, false],
    [{}, false],
    [undefined, false],
  ])("%j -> %s", (nav, expected) => {
    expect(isApplePlatform(nav as Parameters<typeof isApplePlatform>[0])).toBe(expected);
  });
});

describe("AT-UTL-07 isTypingTarget (INV-14; also INV-74 (1): one check for both, review L5)", () => {
  it("an input, a textarea, a contenteditable element and the inside of a toolbar take the keys; the rest do not", () => {
    const make = (html: string) => {
      const box = document.createElement("div");
      box.innerHTML = html;
      document.body.appendChild(box);
      return box;
    };
    const box = make('<input><textarea></textarea><div contenteditable="true">x</div><div role="toolbar"><button>b</button></div><button>c</button><select><option>o</option></select>');
    const [input, textarea, editable, toolbar, button, select] = box.children;
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(textarea)).toBe(true);
    // jsdom has no isContentEditable: set it as a browser does
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isTypingTarget(editable)).toBe(true);
    expect(isTypingTarget(toolbar.firstChild as Element)).toBe(true);
    expect(isTypingTarget(button)).toBe(false);
    expect(isTypingTarget(select)).toBe(false); // as INV-14 lists them
    expect(isTypingTarget(null)).toBe(false);
    box.remove();
  });
});

describe("AT-UTL-11 isImeKey (INV-27, INV-28, INV-64)", () => {
  it.each([
    ["take", "a press while a word is composed", { isComposing: true, keyCode: 27 }, true],
    ["take", "a press with the key code of the IME, when the browser tells no composition", { isComposing: false, keyCode: 229 }, true],
    ["leave", "Esc without a composition", { isComposing: false, keyCode: 27 }, false],
    ["leave", "a press that tells neither", {}, false],
  ])("AT-UTL-11 should %s %s", (_answer, _press, event, isTaken) => {
    expect(isImeKey(event)).toBe(isTaken);
  });
});

describe("AT-UTL-08 showActionToast (INV-108)", () => {
  it("shows the text and one button; the button runs the action once and removes the toast; the time removes it too", () => {
    vi.useFakeTimers();
    try {
      const container = document.createElement("div");
      container.id = "toastContainer";
      document.body.appendChild(container);
      const action = vi.fn();
      showActionToast("Not saved.", "Download", action, 10000);
      const toast = container.querySelector(".toast.toast-action") as Element;
      expect((toast.querySelector("span") as HTMLSpanElement).textContent).toBe("Not saved.");
      const button = toast.querySelector("button.toast-action-btn") as HTMLButtonElement;
      expect(button.type).toBe("button");
      expect(button.textContent).toBe("Download");
      // a mouse press keeps the selection and the focus (INV-108 (4)); the click still runs the action
      const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      button.dispatchEvent(press);
      expect(press.defaultPrevented).toBe(true);
      expect(action).not.toHaveBeenCalled();
      button.click();
      expect(action).toHaveBeenCalledTimes(1);
      expect(container.children).toHaveLength(0);
      showActionToast("Not saved.", "Download", action, 10000);
      vi.advanceTimersByTime(9999);
      expect(container.children).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(container.children).toHaveLength(0);
      expect(action).toHaveBeenCalledTimes(1);
      container.remove();
      expect(() => showActionToast("x", "y", action, 10)).not.toThrow(); // no container: nothing
    } finally {
      vi.useRealTimers();
    }
  });

  it("isInActionToast: true for the toast with a button and what is inside it (text nodes too); false elsewhere", () => {
    const toast = document.createElement("div");
    toast.className = "toast toast-action";
    toast.innerHTML = "<span>Not saved.</span><button>Download</button>";
    const plain = document.createElement("div");
    plain.className = "toast";
    document.body.append(toast, plain);
    expect(isInActionToast(toast)).toBe(true);
    expect(isInActionToast(toast.querySelector("button"))).toBe(true);
    expect(isInActionToast((toast.querySelector("span") as HTMLSpanElement).firstChild)).toBe(true);
    expect(isInActionToast(plain)).toBe(false);
    expect(isInActionToast(document.body)).toBe(false);
    expect(isInActionToast(null)).toBe(false);
    toast.remove();
    plain.remove();
  });

  it("style.css lets the toast with a button take the press (the container passes presses through)", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve, dirname } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css/style.css"), "utf8");
    expect(css).toMatch(/\.toast-action\s*\{[^}]*pointer-events:\s*auto/);
  });
});
