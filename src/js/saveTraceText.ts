// Spec: INV-109.
// Summary: The module shall make the words of the save log from values only.

import { PICKER_EXTENSION } from "./fileNames.ts";

// Why: Edge and Opera also carry "Chrome/", and Chrome on iOS carries "Safari/",
// so the more specific tokens are tried first.
const BROWSER_TOKENS = ["EdgA", "EdgiOS", "Edg", "OPR", "FxiOS", "Firefox", "CriOS", "Chrome"];

const MESSAGE_MAX_CHARS = 200;

const HIDDEN_MESSAGE = "<hidden>"; // Spec: INV-109 (4).

/**
 * Summary: The function shall return a text like "Edg/156.0.4314.58", "Safari/<Version>" for Safari, and "unknown" otherwise.
 * @purity pure
 */
export function browserOf(userAgent: string): string {
  const ua = String(userAgent ?? "");
  for (const token of BROWSER_TOKENS) {
    const match = new RegExp(`\\b${token}/([0-9.]+)`).exec(ua);
    if (match) return `${token}/${match[1]}`;
  }
  const safari = /\bVersion\/([0-9.]+).*\bSafari\//.exec(ua);
  return safari ? `Safari/${safari[1]}` : "unknown";
}

/**
 * Summary: The function shall return the first extension a save dialog's types offer, or that of a file name, and "none" without one.
 * @purity pure
 */
export function fileTypeOf(typesOrName: { description?: string; accept?: Record<string, string[]> }[] | string): string {
  if (typeof typesOrName === "string") {
    const match = /(\.[A-Za-z0-9+]{1,15})$/.exec(typesOrName);
    return match ? match[1].toLowerCase() : "none";
  }
  const first = Object.values(typesOrName?.[0]?.accept ?? {})[0]?.[0];
  return typeof first === "string" && PICKER_EXTENSION.test(first) ? first.toLowerCase() : "none";
}

/**
 * @purity pure
 * @returns ASCII letters, digits and "_" only
 */
export function errorNameOf(error: unknown): string {
  const name = String((error as { name?: unknown } | null | undefined)?.name ?? "").replace(/[^A-Za-z0-9_]/g, "");
  return name || "Error";
}

/**
 * Spec: INV-109 (4).
 * Summary: The function shall write the message in ASCII (\u escapes for other characters, apostrophes for quotes) with the file names replaced and at most MESSAGE_MAX_CHARS characters kept, or only HIDDEN_MESSAGE when it still holds a path character ("\", "/" or "~").
 * @purity pure
 */
export function cleanMessage(message: unknown, names: string[] = []): string {
  let text = String(message ?? "");
  for (const name of names) text = text.split(name).join("<name>");
  if (/[\\/~]/.test(text)) return HIDDEN_MESSAGE;
  text = text
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/"/g, "'")
    .replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return text.length > MESSAGE_MAX_CHARS ? `${text.slice(0, MESSAGE_MAX_CHARS)}...` : text;
}

export type SaveTraceLike = {
  addName: (name: string) => void;
  ok: (step: string) => void;
  fail: (step: string, error: unknown) => void;
  permission: (state: string) => void;
};

/**
 * Spec: INV-109 (6).
 * Summary: LocalFileAccess shall use it when a trace cannot be made.
 * @purity pure
 */
export function silentTrace(): SaveTraceLike {
  const nothing = () => undefined;
  return { addName: nothing, ok: nothing, fail: nothing, permission: nothing };
}
