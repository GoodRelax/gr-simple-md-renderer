// Spec: INV-149, 5.32.
// Summary: The module shall turn a relative Markdown address into the names to walk inside a chosen folder.

import { UNCLEAR_NAME } from "./documentFolder.ts";
import { trimUrlWhitespace } from "./urlEnds.ts";

export type LinkedPath = { names: string[] } | { reason: "outside" | "unsupportedType" | "unsafeName" | "rootPath" };

const COPY_URL = /^(file:\/\/.*\/)grsmd-launch-\d{8}T\d{6}Z-[0-9a-f]{32}\.html$/;

// Why: Lowercasing in isMarkdownFileName also maps the Kelvin sign to k.
/** @purity pure */
const isLinkedMarkdown = (name: string) => /\.(?:md|markdown)$/i.test(name);

/**
 * Spec: INV-149.
 * Summary: The function shall accept one unambiguous file or folder name, already decoded.
 * @purity pure
 */
export function isLinkedName(name: unknown): name is string {
  return typeof name === "string" && name !== "" && !UNCLEAR_NAME.test(name) && !/[<>?"*|\u007f-\u009f]/.test(name);
}

/**
 * Spec: INV-149.
 * Summary: The function shall check the names of a linked document, including names received from another tab.
 * @purity pure
 */
export function isLinkedDocumentPath(names: unknown): names is string[] {
  if (!Array.isArray(names) || !names.length) return false;
  for (const name of names) {
    if (!isLinkedName(name)) return false;
  }
  return isLinkedMarkdown(names[names.length - 1]);
}

/**
 * Spec: INV-149.
 * Summary: The function shall resolve the path from the current document, dropping the query and fragment, and stop at the first step outside the chosen folder.
 * Why: Splitting before decoding keeps an encoded separator from turning one name into several.
 * @param current - the folder names alone or the full path through the current file
 * @purity pure
 */
export function linkedFilePath(current: readonly string[] | { folderNames: readonly string[] }, href: string): LinkedPath {
  const path = trimUrlWhitespace(href).split(/[?#]/)[0];
  if (path.startsWith("//") || path.includes("\\")) return { reason: "unsafeName" };
  if (path.startsWith("/")) return { reason: "rootPath" };
  if (!path || path.endsWith("/")) return { reason: "unsupportedType" };
  let parts: string[];
  try {
    parts = path.split("/").map(decodeURIComponent);
  } catch {
    return { reason: "unsafeName" };
  }
  for (const part of parts) {
    if (part === "." || part === "..") continue;
    if (!isLinkedName(part)) return { reason: "unsafeName" };
  }
  const leaf = parts[parts.length - 1];
  if (!isLinkedMarkdown(leaf)) return { reason: "unsupportedType" };
  const names = "folderNames" in current ? current.folderNames.slice() : current.slice(0, -1);
  if (!names.every(isLinkedName)) return { reason: "unsafeName" };
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") {
      if (!names.length) return { reason: "outside" };
      names.pop();
    } else {
      names.push(part);
    }
  }
  return { names };
}

/**
 * Why: The launcher and the browser can write one letter of a folder in two ways.
 * @purity pure
 */
function copyFolderOf(url: string): string | null {
  const folder = COPY_URL.exec(url)?.[1];
  try {
    return folder === undefined ? null : decodeURIComponent(folder).toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Spec: INV-149 (7), 5.32.5.
 * Summary: The function shall tell whether the address is a page of the launcher in the same folder as the page of the launcher that asks.
 * @purity pure
 */
export function isCopyBeside(url: string, pageUrl: string): boolean {
  const folder = copyFolderOf(url);
  return folder !== null && folder === copyFolderOf(pageUrl);
}

/**
 * Spec: INV-149, INV-105.
 * Summary: The function shall give the launch file's parent as a native path, keeping the separator of a drive root.
 * @purity pure
 */
export function launchFolderPath(fullPath: string): string {
  const last = Math.max(fullPath.lastIndexOf("\\"), fullPath.lastIndexOf("/"));
  if (last < 0) return "";
  const atRoot = last === 0 || (last === 2 && fullPath[1] === ":");
  return fullPath.slice(0, atRoot ? last + 1 : last);
}
