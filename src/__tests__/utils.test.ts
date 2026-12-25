import { describe, it, expect, beforeEach, vi } from "vitest";
import { escapeHtml, formatDateTime } from "../js/textTransforms.ts";
import { applyTheme, systemTheme, placeIn, isTypingTarget, usesMoveKey, setToastContainer, showToast, showActionToast, isInActionToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { isBeyondDragThreshold, isPointerlessClick, enabledDiagramControls } from "../js/pointerInput.ts";
import { isApplePlatform, isImeKey } from "../js/keyInput.ts";

describe("AT-PAN-07 isBeyondDragThreshold (INV-29, INV-68, INV-74 (2), 3.5 diagram pan: the one rule of a tap versus a drag)", () => {
  it("should be past only beyond activationThresholdPx (Euclidean), and not at exactly the threshold", () => {
    expect(CONFIG.pan.activationThresholdPx).toBe(5);
    const from = { x: 10, y: 20 };
    expect(isBeyondDragThreshold(from, { x: 10, y: 20 })).toBe(false);
    expect(isBeyondDragThreshold(from, { x: 15, y: 20 })).toBe(false); // Why: The distance is exactly 5 px.
    expect(isBeyondDragThreshold(from, { x: 13, y: 24 })).toBe(false); // Why: The 3-4-5 triangle makes exactly 5 px on a slant.
    expect(isBeyondDragThreshold(from, { x: 7, y: 16 })).toBe(false);
    expect(isBeyondDragThreshold(from, { x: 15.01, y: 20 })).toBe(true);
    expect(isBeyondDragThreshold(from, { x: 13, y: 25 })).toBe(true);
    expect(isBeyondDragThreshold(from, { x: 10, y: 14 })).toBe(true);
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
  ])("should tell a click without a pointer from a press: %s", (_name, event, expected) => {
    expect(isPointerlessClick(event as PointerEvent)).toBe(expected);
  });
});

describe("AT-PAN-05 INV-16, INV-16b: which diagram controllers main.ts makes for the pointers", () => {
  it.each([
    [{ fine: true, anyCoarse: false }, { zoomAndCopy: true, pan: true }], // Why: A PC with a mouse or a trackpad only.
    [{ fine: true, anyCoarse: true }, { zoomAndCopy: true, pan: false }], // Why: A PC with a touch screen.
    [{ fine: false, anyCoarse: true }, { zoomAndCopy: false, pan: false }], // Why: A phone or a tablet.
    [{ fine: false, anyCoarse: false }, { zoomAndCopy: false, pan: false }], // Why: A device with no pointer.
  ])("should make for the pointers %j the controllers %j", (pointers, expected) => {
    expect(enabledDiagramControls(pointers)).toEqual(expected);
  });
});

describe("AT-UTL-01 FS-01, FS-03: escapeHtml", () => {
  it("should escape < and >", () => {
    expect(escapeHtml("<div>")).toBe("&lt;div&gt;");
  });

  it("should escape &", () => {
    expect(escapeHtml("foo & bar")).toBe("foo &amp; bar");
  });

  it("should escape double quotes", () => {
    expect(escapeHtml('"hello"')).toBe("&quot;hello&quot;");
  });

  it("should escape single quotes", () => {
    expect(escapeHtml("'hello'")).toBe("&#39;hello&#39;");
  });

  it("should return an empty string for empty input", () => {
    expect(escapeHtml("")).toBe("");
  });

  it("should not escape normal text", () => {
    expect(escapeHtml("hello world")).toBe("hello world");
  });

  it("should escape all special chars together", () => {
    expect(escapeHtml(`<a href="x" title='y'>&`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;",
    );
  });
});

describe("AT-UTL-02 FS-03, spec 5.9: formatDateTime", () => {
  it("should format epoch 0 as YYYY-MM-DD HH:MM:SS", () => {
    const result = formatDateTime(0);
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it("should format a known timestamp in local time", () => {
    const ts = new Date(2024, 5, 15, 12, 30, 45).getTime();
    const result = formatDateTime(ts);
    expect(result).toBe("2024-06-15 12:30:45");
  });
});

describe("AT-UTL-04 FS-06: applyTheme", () => {
  beforeEach(() => {
    document.body.className = "";
  });

  it("should add the class 'dark' for the dark theme", () => {
    applyTheme("dark");
    expect(document.body.classList.contains("dark")).toBe(true);
  });

  it("should remove the class 'dark' for the light theme", () => {
    document.body.classList.add("dark");
    applyTheme("light");
    expect(document.body.classList.contains("dark")).toBe(false);
  });

  it("should change nothing for the light theme on a body that is light already", () => {
    applyTheme("light");
    expect(document.body.classList.contains("dark")).toBe(false);
  });
});

describe("AT-UTL-05 INV-12, FS-06: systemTheme", () => {
  it.each([["dark", true], ["light", false]])("should return the theme of the OS: %s", (theme, isOsDark) => {
    // Why: jsdom has no matchMedia.
    window.matchMedia = (query) => ({
      matches: query === "(prefers-color-scheme: dark)" && isOsDark,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
    expect(systemTheme()).toBe(theme);
  });
});

describe("AT-UTL-10 CON-03 placeIn: the place of an element for a console line", () => {
  it("should count in the block of the preview, take the id that the app wrote, and give 0 for an element out of the preview", () => {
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
    [{ userAgentData: { platform: "Windows" }, platform: "MacIntel" }, false], // Why: userAgentData wins over platform.
    [{ userAgentData: { platform: "" }, platform: "MacIntel" }, true], // Why: An empty platform of userAgentData says nothing, so platform decides.
    [{ platform: "MacIntel" }, true],
    [{ platform: "iPhone" }, true],
    [{ platform: "iPad" }, true],
    [{ platform: "Win32" }, false],
    [{ platform: "Linux x86_64" }, false],
    [{}, false],
    [undefined, false],
  ])("should judge the platform of %j as Apple: %s", (nav, expected) => {
    expect(isApplePlatform(nav as Parameters<typeof isApplePlatform>[0])).toBe(expected);
  });
});

describe("AT-UTL-07 isTypingTarget (INV-14; also INV-74 (1): one check for both, review L5)", () => {
  it("should be true for an input, a textarea, a contenteditable element and the inside of a toolbar, and false for the rest", () => {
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
    // Why: jsdom has no isContentEditable, and a browser sets it.
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isTypingTarget(editable)).toBe(true);
    expect(isTypingTarget(toolbar.firstChild as Element)).toBe(true);
    expect(isTypingTarget(button)).toBe(false);
    expect(isTypingTarget(select)).toBe(false); // Why: INV-14 does not list a select.
    expect(isTypingTarget(null)).toBe(false);
    box.remove();
  });

  it("AT-UTL-13 (INV-14 (8), INV-78 (2)) should tell the controls that take a key that else moves the page", () => {
    const box = document.createElement("div");
    box.innerHTML = '<input type="range"><input type="radio"><select></select><input type="checkbox"><button>b</button><a href="#x">a</a>';
    const takersOf = (key: string) => [...box.children, null].map((element) => usesMoveKey(element, key));
    for (const key of ["ArrowUp", "ArrowDown"]) expect(takersOf(key), key).toEqual([true, true, true, false, false, false, false]);
    for (const key of ["PageUp", "PageDown", "Home", "End"]) expect(takersOf(key), key).toEqual([true, false, true, false, false, false, false]);
    expect(takersOf(" ")).not.toContain(true);
  });

  it("should count in the preview only what takes letters: no role that a document writes, and no box to tick", () => {
    const preview = document.createElement("div");
    preview.id = "preview";
    preview.innerHTML = '<input><input type="search"><textarea></textarea><input type="checkbox"><input type="radio"><input type="button"><input readonly><div role="toolbar"><button>b</button></div>';
    document.body.append(preview);
    expect([...preview.children].map((child) => isTypingTarget(child.firstElementChild ?? child))).toEqual([true, true, true, false, false, false, false, false]);
    preview.remove();
  });
});

describe("AT-UTL-11 isImeKey (INV-27, INV-28, INV-64)", () => {
  it.each([
    ["take", "a press while a word is composed", { isComposing: true, keyCode: 27 }, true],
    ["take", "a press with the key code of the IME, when the browser tells no composition", { isComposing: false, keyCode: 229 }, true],
    ["leave", "Esc without a composition", { isComposing: false, keyCode: 27 }, false],
    ["leave", "a press that tells neither", {}, false],
  ])("AT-UTL-11 should say to %s %s", (_answer, _press, event, isTaken) => {
    expect(isImeKey(event)).toBe(isTaken);
  });
});

describe("AT-UTL-08 showActionToast (INV-108)", () => {
  it("should show the text and one button that runs the action once and removes the toast, and remove the toast after the time too", () => {
    vi.useFakeTimers();
    try {
      const container = document.createElement("div");
      document.body.appendChild(container);
      setToastContainer(container);
      const action = vi.fn();
      showActionToast("Not saved.", "Download", action, 10000);
      const toast = container.querySelector(".toast.toast-action") as Element;
      expect((toast.querySelector("span") as HTMLSpanElement).textContent).toBe("Not saved.");
      const button = toast.querySelector("button.toast-action-btn") as HTMLButtonElement;
      expect(button.type).toBe("button");
      expect(button.textContent).toBe("Download");
      // Why: A mouse press keeps the selection and the focus (INV-108 (4)), and the click still runs the action.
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
      setToastContainer(null);
      expect(() => showActionToast("x", "y", action, 10)).not.toThrow(); // Why: The page has no toast container now.
    } finally {
      vi.useRealTimers();
    }
  });

  it("should tell in isInActionToast the toast with a button and what is inside it (text nodes too) from everything else", () => {
    const toast = document.createElement("div");
    toast.className = "toast toast-action";
    toast.innerHTML = "<span>Not saved.</span><button>Download</button>";
    const plain = document.createElement("div");
    plain.className = "toast";
    const container = document.createElement("div");
    document.body.append(container);
    setToastContainer(container);
    document.body.append(toast);
    expect(isInActionToast(toast)).toBe(false); // Why: It is not among the toasts of the app.
    container.append(toast, plain);
    expect(isInActionToast(toast)).toBe(true);
    expect(isInActionToast(toast.querySelector("button"))).toBe(true);
    expect(isInActionToast((toast.querySelector("span") as HTMLSpanElement).firstChild)).toBe(true);
    expect(isInActionToast(plain)).toBe(false);
    expect(isInActionToast(document.body)).toBe(false);
    expect(isInActionToast(null)).toBe(false);
    container.remove();
    setToastContainer(null);
  });

  it("AT-UTL-12 (INV-140 (2)) should show a toast in the element given at the start, whatever the page holds later", () => {
    const [container, later] = [document.createElement("div"), document.createElement("div")];
    container.id = later.id = "toastContainer";
    setToastContainer(container);
    document.body.append(later, container);
    showToast("Saved.", 1000);
    showActionToast("Not saved.", "Download", () => {}, 1000);
    expect(Array.from(container.children, (toast) => toast.firstChild?.textContent)).toEqual(["Saved.", "Not saved."]);
    expect(later.children).toHaveLength(0);
    later.remove();
    container.remove();
    setToastContainer(null);
  });

  it("should let the toast with a button take the press in style.css (the container passes presses through)", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve, dirname } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css/style.css"), "utf8");
    expect(css).toMatch(/\.toast-action\s*\{[^}]*pointer-events:\s*auto/);
  });
});
