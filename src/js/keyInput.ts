// Spec: INV-14.
// Summary: The module shall tell what a pressed key or an input event means on each platform.

import { CONFIG } from "./config.ts";
import type { PageDirection } from "./headingPager.ts";

/** Spec: INV-14, INV-117. @purity semi-pure-immutable */
export function zoomKeyStep(event: KeyboardEvent): "in" | "out" | "reset" | null {
  const isReserved = event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || isImeKey(event);
  if (isReserved) return null;
  switch (event.key) {
    case "+": return "in";
    case "-": return "out";
    case "0": return "reset";
    default: return null;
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

/** @purity pure */
export function isHistoryInput(e: InputEvent): boolean {
  return e.inputType === "historyUndo" || e.inputType === "historyRedo";
}

/**
 * Summary: The function shall tell whether a key press belongs to the IME: a word is being composed, or the browser gives the key code of the IME (229).
 * @purity semi-pure-immutable
 */
export function isImeKey(e: { isComposing?: boolean; keyCode?: number }): boolean {
  return e.isComposing === true || e.keyCode === 229;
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

/** Spec: INV-144, 5.11. @purity pure */
export function headingPageKey(e: KeyboardEvent, isApple: boolean): { direction: PageDirection; isPageKey: boolean } | null {
  if (e.shiftKey || isImeKey(e)) return null;
  const hasModifier = e.ctrlKey || e.altKey || e.metaKey;
  if (e.key === "PageUp" || e.key === "PageDown") {
    return hasModifier ? null : { direction: e.key === "PageUp" ? -1 : 1, isPageKey: true };
  }
  const hasPagingModifier = !e.metaKey && (isApple ? e.altKey && !e.ctrlKey : e.ctrlKey && !e.altKey);
  const hasUnusablePagingModifier = !hasPagingModifier || (!isApple && e.getModifierState("AltGraph"));
  if (hasUnusablePagingModifier) return null;
  if (e.key === "ArrowUp") return { direction: -1, isPageKey: false };
  if (e.key === "ArrowDown") return { direction: 1, isPageKey: false };
  return null;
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
