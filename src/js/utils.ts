import { CONFIG } from "./config.ts";
import { charCodesOf } from "./ranges.ts";
import { trimUrlWhitespace } from "./urlEnds.ts";

// Summary: The variable shall hold the element that shows the toasts, or null before the start.
let toastContainer: HTMLElement | null = null;

/**
 * Spec: INV-140 (2).
 * Why: The element is taken once at the start, because an element of a document can have the same id later.
 * @purity non-pure
 */
export function setToastContainer(element: HTMLElement | null) {
  toastContainer = element;
}

/** @purity non-pure */
export function showToast(msg: string, durationMs: number) {
  if (!toastContainer) return;
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = msg;
  toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), durationMs);
}

/**
 * Spec: INV-108.
 * Why: onAction runs inside the click, a new user activation; a mouse press on
 * the button keeps the selection and the focus where they are (an open block
 * editor, a block range; INV-108 (4)), as the range bar does.
 * @purity non-pure
 */
export function showActionToast(msg: string, actionLabel: string, onAction: () => void, durationMs: number) {
  if (!toastContainer) return;
  const toast = document.createElement("div");
  toast.className = "toast toast-action";
  const text = document.createElement("span");
  text.textContent = msg;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "toast-action-btn";
  button.textContent = actionLabel;
  /** @purity non-pure */
  button.addEventListener("mousedown", (e) => e.preventDefault()); // Why: Only the press keeps the focus; the click still comes.
  /** @purity non-pure */
  button.addEventListener("click", () => {
    toast.remove();
    onAction();
  });
  toast.append(text, button);
  toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), durationMs);
}

/**
 * Spec: INV-108 (4).
 * Why: A press inside a toast with a button is no press outside, so it must not close an open block
 * editor or a block range.
 * Why: A document can use the same class, so only what is in the element of the toasts counts.
 * @purity semi-pure-mutable
 */
export function isInActionToast(node: Node | null): boolean {
  const el = node?.nodeType === 1 ? (node as Element) : node?.parentElement;
  const toast = el?.closest(".toast-action") ?? null;
  return toast !== null && Boolean(toastContainer?.contains(toast));
}

/**
 * Spec: CON-03, 5.17.2.
 * Summary: The function shall name the place of an element for a console line: its number among those of its block that match selector, and the id of the block, both 0 for an element out of the preview.
 * Why: An open editor takes the content of its block out of the page, so a number counted over the whole page would change.
 * @purity semi-pure-mutable
 */
export function placeIn(preview: Element, selector: string, element: Element | null): string {
  let block = element as HTMLElement | null;
  while (block && block.parentElement !== preview) block = block.parentElement;
  const number = block ? [...block.querySelectorAll(selector)].indexOf(element as Element) + 1 : 0;
  return `${number} in block ${Number(block?.dataset.blockId ?? 0)}`;
}

/** @purity non-pure */
export function applyTheme(theme: 'light' | 'dark') {
  if (theme === "dark") {
    document.body.classList.add("dark");
  } else {
    document.body.classList.remove("dark");
  }
}

/** @purity semi-pure-mutable */
export function systemTheme(): 'light' | 'dark' {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/**
 * Summary: The function shall resolve true once the element's size stays the same for CONFIG.rendering.stabilityDebounce, and false after the timeout.
 * Why: The caller restores the scroll position only after the layout settles.
 * @purity non-pure
 */
export async function waitForDOMStability(
  element: HTMLElement,
  timeout: number = CONFIG.rendering.stabilityTimeout,
): Promise<boolean> {
  /** @purity non-pure */
  return new Promise((resolve) => {
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

    /** @purity non-pure */
    const resizeObserver = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      /** @purity non-pure */
      resizeTimer = setTimeout(() => {
        cleanup();
        resolve(true);
      }, CONFIG.rendering.stabilityDebounce);
    });

    /** @purity non-pure */
    const cleanup = () => {
      resizeObserver.disconnect();
      clearTimeout(resizeTimer);
      clearTimeout(timeoutTimer);
    };

    resizeObserver.observe(element);

    /** @purity non-pure */
    timeoutTimer = setTimeout(() => {
      cleanup();
      console.warn(
        "DOM stability timeout after",
        timeout,
        "ms (continuing anyway)",
      );
      resolve(false);
    }, timeout);
  });
}

/** @purity semi-pure-mutable */
export function queryAllIn(roots: ParentNode | ParentNode[], selector: string): Element[] {
  const list = Array.isArray(roots) ? roots : [roots];
  return list.flatMap((root) => [...root.querySelectorAll(selector)]);
}

/** @purity non-pure */
export function replaceCodeBlock(block: HTMLElement, newElement: HTMLElement) {
  const pre = block.parentElement;
  if (pre && pre.tagName === "PRE") {
    pre.replaceWith(newElement);
  } else {
    block.replaceWith(newElement);
  }
}

/**
 * Spec: INV-14.
 * @purity pure
 * @param nav - navigator
 */
export function isApplePlatform(nav: { userAgentData?: { platform?: string }; platform?: string }): boolean {
  const platform = nav?.userAgentData?.platform;
  if (platform) return platform === "macOS";
  return /Mac|iPhone|iPad/.test(nav?.platform ?? "");
}

/**
 * Spec: INV-140 (6).
 * Summary: The function shall return an attribute of an element while the HTML of a document is cleaned.
 * Why: Before its fields are cleaned, a form gives its field named "getAttribute" in the place of its own method, and the block could not be read. DOMPurify itself takes away a form that hides the parts it uses (attributes, setAttribute, removeAttribute, nodeName, namespaceURI), and then the names of the fields that hide any other part.
 * @purity semi-pure-mutable
 */
export const attributeBeforeCleaning = (element: Element, name: string): string | null => Element.prototype.getAttribute.call(element, name);

export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
export const MATHML_NAMESPACE = "http://www.w3.org/1998/Math/MathML";

/**
 * Summary: The function shall tell whether a key press belongs to the IME: a word is being composed, or the browser gives the key code of the IME (229).
 * @purity semi-pure-immutable
 */
export function isImeKey(e: { isComposing?: boolean; keyCode?: number }): boolean {
  return e.isComposing === true || e.keyCode === 229;
}

/**
 * Spec: INV-14 (2), INV-58, INV-59, INV-60.
 * Why: AltGr arrives as Ctrl+Alt, so any Alt press is no shortcut.
 * Why: Russian and other layouts give no Latin event.key, so event.code (KeyS)
 * gives the letter there.
 * Why: A repeat still has its letter, so the caller stops its default and runs
 * nothing (owner ruling, 2026-10-21).
 * @purity pure
 * @returns "a" to "z"
 */
export function shortcutLetter(e: {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
}, isApple: boolean): string | null {
  const primary = isApple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const isTypingKey = e.altKey || isImeKey(e);
  if (!primary || isTypingKey) return null;
  const key = typeof e.key === "string" ? e.key.toLowerCase() : "";
  if (/^[a-z]$/.test(key)) return key;
  const m = /^Key([A-Z])$/.exec(e.code ?? "");
  return m ? m[1].toLowerCase() : null;
}

/**
 * Spec: INV-118 (5)(6).
 * Summary: The function shall tell whether a key goes to the cell below in a table: Enter with the primary modifier alone.
 * @purity semi-pure-immutable
 */
export function isCellBelowKey(e: KeyboardEvent, isApple: boolean): boolean {
  const hasPrimaryAlone = !e.altKey && !e.shiftKey && (isApple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
  return e.key === "Enter" && hasPrimaryAlone && !isImeKey(e);
}

/**
 * Spec: INV-58, INV-14 (2).
 * Why: With AltGr a layout types letters (Polish AltGr+S), and the browser gives Ctrl+Alt for it, so a press with AltGraph, or with any other letter, is left to the typing.
 * Why: On Apple platforms Option types letters too, and no key of GRSMD there but the fold keys uses it.
 * @purity semi-pure-mutable
 */
export function isSecondSaveAsKey(e: KeyboardEvent, isApple: boolean): boolean {
  const { key, ctrlKey, altKey, shiftKey } = CONFIG.secondSaveAsKey;
  if (isApple || isImeKey(e)) return false;
  const hasItsModifiers = e.ctrlKey === ctrlKey && e.altKey === altKey && e.shiftKey === shiftKey && !e.metaKey;
  if (!hasItsModifiers) return false;
  return e.key.toLowerCase() === key && !e.getModifierState("AltGraph");
}

/** @purity pure */
function urlOrNull(address: string, baseUrl?: string): URL | null {
  try {
    return new URL(address, baseUrl);
  } catch {
    return null;
  }
}

/**
 * Spec: INV-126.
 * Summary: The function shall return true for a link address that names a place in the document (#x).
 * @purity pure
 */
export function isAnchorLink(href: string): boolean {
  return trimUrlWhitespace(href).startsWith("#");
}

/**
 * Spec: INV-126.
 * Summary: The function shall return the place in the document (#x) that a link address names, also when it is written with the whole address of the page, or null.
 * Why: The browser would follow such an address inside the page, and move the focus to a part of the app that has the name (INV-140 (4)).
 * @purity pure
 * @param pageUrl - of the page
 */
export function anchorOfLink(href: string, pageUrl: string): string | null {
  if (isAnchorLink(href)) return href;
  const [target, page] = [urlOrNull(href), new URL(pageUrl)];
  if (!target?.href.includes("#")) return null;
  const place = target.hash || "#";
  target.hash = page.hash = "";
  return target.href === page.href ? place : null;
}

/**
 * Spec: INV-124.
 * Summary: The function shall return true for a link address that leads to another place next to the page itself (b.md, ../a/, /a.md, ?q, an empty address), and false for a place in the document (#x), an address with a scheme, and another site (//host/x).
 * Why: On a file: page //host/x names a folder of the network, which fails like any other relative link.
 * @purity pure
 * @param href - as written in the document
 * @param baseUrl - of the page
 */
export function isRelativeLink(href: string, baseUrl: string): boolean {
  if (isAnchorLink(href)) return false;
  const target = urlOrNull(href, baseUrl);
  if (!target || urlOrNull(href)?.href === target.href) return false;
  return target.protocol === "file:" || target.host === new URL(baseUrl).host;
}

/**
 * Spec: INV-124 (2).
 * Summary: The function shall return the last name in the path of a link address, decoded and without characters that show nothing, or "" when the path has no name.
 * @purity pure
 */
export function linkedFileName(href: string): string {
  const path = trimUrlWhitespace(href).split(/[?#]/)[0];
  const name = path.split(/[\\/]/).filter((part) => !/^\.*$/.test(part)).at(-1) ?? "";
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    // Why: A name with a stray % is shown as written.
  }
  return decoded.replace(/\p{C}/gu, "").trim();
}

/**
 * Why: jsdom has no requestAnimationFrame, so a short timer stands in there.
 * Why: Frame and timer ids start at 1, so a caller keeps 0 for "none asked for".
 * @purity non-pure
 */
export function nextFrame(cb: () => void): number {
  return typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : setTimeout(cb, 16);
}

// Summary: The constant shall name the types of an input that takes no text.
const UNTYPED_INPUTS = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);

/**
 * Summary: The function shall tell whether an input or a textarea takes the letters that the user types.
 * @purity semi-pure-mutable
 */
function canTakeText(field: HTMLInputElement | HTMLTextAreaElement): boolean {
  return !field.readOnly && !UNTYPED_INPUTS.has(field.type);
}

/**
 * Spec: INV-14, INV-74 (1).
 * Why: The role is checked only outside the preview, where the bars of the app stand, because a document can write any role.
 * @purity semi-pure-mutable
 * @param el - the focused element
 */
export function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  const isInPreview = typeof el.closest === "function" && el.closest("#preview") !== null;
  if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return !isInPreview || canTakeText(el as HTMLInputElement);
  if ((el as HTMLElement).isContentEditable) return true;
  return !isInPreview && typeof el.closest === "function" && el.closest('[role="toolbar"]') !== null;
}

const VALUE_JUMP_KEYS = new Set(["PageUp", "PageDown", "Home", "End"]);

/**
 * Spec: INV-14 (8), INV-78 (2).
 * Summary: The function shall tell whether an element changes its own value by a key that else moves the page: a slider or a select by the arrow keys, PageUp, PageDown, Home and End, and a radio button by the arrow keys only.
 * @purity semi-pure-mutable
 * @param el - the focused element
 */
export function usesMoveKey(el: Element | null, key: string): boolean {
  const kind = el?.tagName === "INPUT" ? (el as HTMLInputElement).type : el?.tagName;
  const hasSteps = kind === "range" || kind === "SELECT";
  if (key.startsWith("Arrow")) return hasSteps || kind === "radio";
  return hasSteps && VALUE_JUMP_KEYS.has(key);
}

/**
 * Spec: INV-29, INV-68, INV-74 (2).
 * Why: Every tap versus drag (opening a block, the palette's grip, the release
 * of a block range drag, the diagram pan) uses this one rule, so the rule is in one place; each caller
 * decides whether a move that went past and came back still counts.
 * @purity pure
 * @param from - where the press started
 * @param to - where the pointer is now
 */
export function isBeyondDragThreshold(from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) > CONFIG.pan.activationThresholdPx;
}

/**
 * Spec: INV-34, 11-n.
 * Summary: The function shall tell whether a pointer or a finger is inside the box of an element.
 * Why: While a press is held, the browser sends its events to the element where it began, wherever the pointer is.
 * @purity semi-pure-mutable
 */
export function isInsideBox(element: Element, at: { clientX: number; clientY: number }): boolean {
  const box = element.getBoundingClientRect();
  return at.clientX >= box.left && at.clientX <= box.right && at.clientY >= box.top && at.clientY <= box.bottom;
}

/**
 * Spec: INV-30, 3.5.
 * Summary: The function shall return true for the click that Enter, Space or a script makes, and false for the click of a mouse, a finger or a pen.
 * Why: Firefox gives Enter on a link the detail 1 of a real press, and only its pointerType is empty (measured 2026-12-21). An old browser whose click has no pointerType at all is judged by the detail alone.
 * @purity pure
 */
export function isPointerlessClick(e: MouseEvent): boolean {
  return e.detail === 0 || (e as PointerEvent).pointerType === "";
}

/**
 * Spec: INV-16, INV-16b.
 * @purity pure
 * @param pointers - "(pointer: fine)"
 *   and "(any-pointer: coarse)" matched
 */
export function enabledDiagramControls(
  { fine, anyCoarse }: { fine: boolean; anyCoarse: boolean },
): { zoomAndCopy: boolean; pan: boolean } {
  return { zoomAndCopy: fine, pan: fine && !anyCoarse };
}

/**
 * @purity non-pure
 * @param id - from nextFrame
 */
export function cancelFrame(id: number) {
  if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id);
  else clearTimeout(id);
}

/**
 * Summary: The function shall throw (atob does) on a character outside Base64.
 * @purity pure
 */
export function base64Bytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(charCodesOf(atob(base64)));
}
