import { CONFIG } from "./config.ts";

// Summary: The variable shall hold the element that shows the toasts, or null before the start.
let toastContainer: HTMLElement | null = null;

/**
 * Spec: INV-140 (6).
 * Summary: The function shall return an attribute of an element while the HTML of a document is cleaned.
 * Why: Before its fields are cleaned, a form gives its field named "getAttribute" in the place of its own method, and the block could not be read. DOMPurify itself takes away a form that hides the parts it uses (attributes, setAttribute, removeAttribute, nodeName, namespaceURI), and then the names of the fields that hide any other part.
 * @purity semi-pure-mutable
 */
export const attributeBeforeCleaning = (element: Element, name: string): string | null => Element.prototype.getAttribute.call(element, name);

export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
export const MATHML_NAMESPACE = "http://www.w3.org/1998/Math/MathML";

// Summary: The constant shall name the types of an input that takes no text.
const UNTYPED_INPUTS = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);

const VALUE_JUMP_KEYS = new Set(["PageUp", "PageDown", "Home", "End"]);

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

/** @purity semi-pure-mutable */
export function systemTheme(): 'light' | 'dark' {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/** @purity semi-pure-mutable */
export function queryAllIn(roots: ParentNode | ParentNode[], selector: string): Element[] {
  const list = Array.isArray(roots) ? roots : [roots];
  return list.flatMap((root) => [...root.querySelectorAll(selector)]);
}

/**
 * Spec: INV-14, INV-74 (1), INV-146.
 * Why: The role is checked only outside the preview, where the bars of the app stand, because a document can write any role.
 * @purity semi-pure-mutable
 * @param el - the focused element
 * @param includePageControls - also count toolbar contents and all fields outside the preview
 */
export function isTypingTarget(el: Element | null, includePageControls = true): boolean {
  if (!el) return false;
  const isInPreview = typeof el.closest === "function" && el.closest("#preview") !== null;
  const countsPageControls = includePageControls && !isInPreview;
  if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return countsPageControls || canTakeText(el as HTMLInputElement);
  if ((el as HTMLElement).isContentEditable) return true;
  return countsPageControls && typeof el.closest === "function" && el.closest('[role="toolbar"]') !== null;
}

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
 * Spec: INV-144, 5.11.
 * Why: A palette button can page even though the toolbar keeps the one-letter shortcuts.
 * @purity semi-pure-mutable
 */
export function keepsPageKey(el: Element | null, key: string): boolean {
  if (usesMoveKey(el, key)) return true;
  if (el?.tagName === "INPUT" || el?.tagName === "TEXTAREA") return canTakeText(el as HTMLInputElement | HTMLTextAreaElement);
  return (el as HTMLElement | null)?.isContentEditable === true;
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
 * Summary: The function shall tell whether an input or a textarea takes the letters that the user types.
 * @purity semi-pure-mutable
 */
function canTakeText(field: HTMLInputElement | HTMLTextAreaElement): boolean {
  return !field.readOnly && !UNTYPED_INPUTS.has(field.type);
}

// Section: non-pure

/**
 * Spec: INV-140 (2).
 * Why: The element is taken once at the start, because an element of a document can have the same id later.
 * @purity non-pure
 */
export function setToastContainer(element: HTMLElement | null) {
  toastContainer = element;
}

/** Spec: INV-147. @purity non-pure */
export function showToast(msg: string, durationMs: number, prepare?: (toast: HTMLElement) => void) {
  if (!toastContainer) return;
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = msg;
  prepare?.(toast);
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

/** @purity non-pure */
export function applyTheme(theme: 'light' | 'dark') {
  if (theme === "dark") {
    document.body.classList.add("dark");
  } else {
    document.body.classList.remove("dark");
  }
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
 * Why: jsdom has no requestAnimationFrame, so a short timer stands in there.
 * Why: Frame and timer ids start at 1, so a caller keeps 0 for "none asked for".
 * @purity non-pure
 */
export function nextFrame(cb: () => void): number {
  return typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : setTimeout(cb, 16);
}

/**
 * @purity non-pure
 * @param id - from nextFrame
 */
export function cancelFrame(id: number) {
  if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id);
  else clearTimeout(id);
}
