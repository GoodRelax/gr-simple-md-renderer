import { CONFIG } from "./config.js";

/**
 * @param {string} str
 * @returns {string}
 * @purity pure
 */
export function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * @param {number} ms
 * @returns {string}
 * @purity semi-pure-immutable
 */
export function formatDateTime(ms) {
  const d = new Date(ms);
  /** @type {(n: number) => string} */
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

/**
 * @param {Date} date
 * @returns {string}
 * @purity semi-pure-immutable
 */
export function formatTime(date) {
  /** @type {(n: number) => string} */
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * @param {string} msg
 * @param {number} durationMs
 * @purity non-pure
 */
export function showToast(msg, durationMs) {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = msg;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), durationMs);
}

/**
 * Spec: INV-108.
 * Why: onAction runs inside the click, a new user activation; a mouse press on
 * the button keeps the selection and the focus where they are (an open block
 * editor, a block range; INV-108 (4)), as the range bar does.
 * @param {string} msg
 * @param {string} actionLabel
 * @param {() => void} onAction
 * @param {number} durationMs
 * @purity non-pure
 */
export function showActionToast(msg, actionLabel, onAction, durationMs) {
  const container = document.getElementById("toastContainer");
  if (!container) return;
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
  container.appendChild(toast);
  setTimeout(() => toast.remove(), durationMs);
}

/**
 * Spec: INV-108 (4).
 * Why: A press inside a toast with a button is no press outside, so it must not close an open block
 * editor or a block range.
 * @param {Node|null} node
 * @returns {boolean}
 * @purity semi-pure-mutable
 */
export function isInActionToast(node) {
  const el = node?.nodeType === 1 ? /** @type {Element} */ (node) : node?.parentElement;
  return Boolean(el?.closest?.(".toast-action"));
}

/**
 * @param {'light'|'dark'} theme
 * @purity non-pure
 */
export function applyTheme(theme) {
  if (theme === "dark") {
    document.body.classList.add("dark");
  } else {
    document.body.classList.remove("dark");
  }
}

/**
 * @returns {'light'|'dark'}
 * @purity semi-pure-mutable
 */
export function systemTheme() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/**
 * @purity non-pure
 */
export function applySystemTheme() {
  applyTheme(systemTheme());
}

/**
 * Summary: The function shall resolve true once the element's size stays the same for CONFIG.rendering.stabilityDebounce, and false after the timeout.
 * Why: The caller restores the scroll position only after the layout settles.
 * @param {HTMLElement} element
 * @param {number} timeout
 * @returns {Promise<boolean>}
 * @purity non-pure
 */
export async function waitForDOMStability(
  element,
  timeout = CONFIG.rendering.stabilityTimeout,
) {
  /** @purity non-pure */
  return new Promise((resolve) => {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let resizeTimer;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timeoutTimer;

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

/**
 * @param {ParentNode|ParentNode[]} roots
 * @param {string} selector
 * @returns {Element[]}
 * @purity semi-pure-mutable
 */
export function queryAllIn(roots, selector) {
  const list = Array.isArray(roots) ? roots : [roots];
  return list.flatMap((root) => [...root.querySelectorAll(selector)]);
}

/**
 * @param {HTMLElement} block
 * @param {HTMLElement} newElement
 * @purity non-pure
 */
export function replaceCodeBlock(block, newElement) {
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
 * @param {{userAgentData?: {platform?: string}, platform?: string}} nav - navigator
 * @returns {boolean}
 */
export function isApplePlatform(nav) {
  const platform = nav?.userAgentData?.platform;
  if (platform) return platform === "macOS";
  return /Mac|iPhone|iPad/.test(nav?.platform ?? "");
}

/**
 * Spec: INV-14 (2), INV-58, INV-59, INV-60.
 * Why: AltGr arrives as Ctrl+Alt, so any Alt press is no shortcut.
 * Why: Russian and other layouts give no Latin event.key, so event.code (KeyS)
 * gives the letter there.
 * Why: A repeat still has its letter, so the caller stops its default and runs
 * nothing (owner ruling, 2026-10-21).
 * @purity pure
 * @param {{key: string, code?: string, ctrlKey: boolean, metaKey: boolean,
 *   altKey: boolean, isComposing?: boolean, keyCode?: number}} e
 * @param {boolean} isApple
 * @returns {string|null} "a" to "z"
 */
export function shortcutLetter(e, isApple) {
  const primary = isApple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!primary || e.altKey || e.isComposing || e.keyCode === 229) return null;
  const key = typeof e.key === "string" ? e.key.toLowerCase() : "";
  if (/^[a-z]$/.test(key)) return key;
  const m = /^Key([A-Z])$/.exec(e.code ?? "");
  return m ? m[1].toLowerCase() : null;
}

/**
 * Why: jsdom has no requestAnimationFrame, so a short timer stands in there.
 * Why: Frame and timer ids start at 1, so a caller keeps 0 for "none asked for".
 * @purity non-pure
 * @param {() => void} cb
 * @returns {number}
 */
export function nextFrame(cb) {
  return typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : setTimeout(cb, 16);
}

/**
 * Spec: INV-14, INV-74 (1).
 * Why: The role is checked as written (ruling T2).
 * @purity semi-pure-mutable
 * @param {Element|null} el - the focused element
 * @returns {boolean}
 */
export function isTypingTarget(el) {
  if (!el) return false;
  if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return true;
  if (/** @type {HTMLElement} */ (el).isContentEditable) return true;
  return typeof el.closest === "function" && el.closest('[role="toolbar"]') !== null;
}

/**
 * Spec: INV-29, INV-68, INV-74 (2).
 * Why: Every tap versus drag (opening a block, the palette's grip, the release
 * of a block range drag, the diagram pan) uses this one rule, so the rule is in one place; each caller
 * decides whether a move that went past and came back still counts.
 * @purity pure
 * @param {{x: number, y: number}} from - where the press started
 * @param {{x: number, y: number}} to - where the pointer is now
 * @returns {boolean}
 */
export function isPastActivation(from, to) {
  return Math.hypot(to.x - from.x, to.y - from.y) > CONFIG.pan.activationThresholdPx;
}

/**
 * Spec: INV-16, INV-16b.
 * @purity pure
 * @param {{fine: boolean, anyCoarse: boolean}} pointers - "(pointer: fine)"
 *   and "(any-pointer: coarse)" matched
 * @returns {{zoomAndCopy: boolean, pan: boolean}}
 */
export function diagramControllersFor({ fine, anyCoarse }) {
  return { zoomAndCopy: fine, pan: fine && !anyCoarse };
}

/**
 * @purity non-pure
 * @param {number} id - from nextFrame
 */
export function cancelFrame(id) {
  if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id);
  else clearTimeout(id);
}
