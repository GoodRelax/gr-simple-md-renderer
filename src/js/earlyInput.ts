// Spec: INV-81 (4), INV-104.
// Why: The rules for a dropped file, pasted text and the launch file sit in one place because the receiver
// (boot.ts) uses them before the core runs and UIController after.

import { APP_ID_PREFIX } from "./libraryNames.ts";
import { base64Bytes, textFromBase64 } from "./base64.ts";
import { errorNameForLog } from "./textTransforms.ts";
import type { LauncherAddress } from "./launcherLink.ts";

/** Spec: CON-01. */
export const FILE_SYSTEM_HANDLE_SUPPORTED =
  typeof DataTransferItem !== "undefined" &&
  typeof DataTransferItem.prototype.getAsFileSystemHandle === "function";

/**
 * Spec: INV-104, SC-29.
 * Summary: The PowerShell launcher shall put its file in a copy of the page under this id, in place of the launch slot.
 */
export const LAUNCH_BLOCK_ID = `${APP_ID_PREFIX}launch-file`;

/**
 * Summary: The function shall leave a paste into a text field other than the top editor to that field.
 * @purity semi-pure-immutable
 * @param editor - the top editor
 */
export function isOtherField(target: (EventTarget & { tagName?: string }) | null, editor: HTMLElement | null): boolean {
  return (target?.tagName === "TEXTAREA" || target?.tagName === "INPUT") && target !== editor;
}

/**
 * Spec: INV-21 (17).
 * Summary: The function shall return true for a drag that carries no file over a text field of the page that the user can write in, which the browser handles itself: it moves the text.
 * Why: Over the rest of the page, and over a field that takes no text now, the browser is stopped as for a file, because it can leave the page for a dropped link.
 * @purity semi-pure-immutable
 */
export function isTextDragOverField(e: DragEvent): boolean {
  const drag = e.dataTransfer;
  const hasFile = Boolean(drag?.types?.includes("Files") || drag?.files?.length);
  const field = e.target as Partial<HTMLInputElement> | null;
  const isTextField = field?.tagName === "TEXTAREA" || field?.tagName === "INPUT";
  const isWritable = isTextField && !field.readOnly && !field.disabled;
  return !hasFile && isWritable;
}

/**
 * Spec: INV-104 (4).
 * Summary: The function shall return true for a <script type="text/plain"> with the launch id right under <head>.
 * Why: A document never stands in for the block.
 * @purity semi-pure-immutable
 */
export function isLaunchBlock(element: Element | null, head: HTMLHeadElement | null): element is HTMLScriptElement {
  return element?.tagName === "SCRIPT" && (element as HTMLScriptElement).type === "text/plain" && element.id === LAUNCH_BLOCK_ID && element.parentNode === head;
}

/**
 * Spec: INV-149 (7).
 * Summary: The function shall return the way from the folder of the links to the folder of the file (data-link-folder, Base64), or undefined when the launcher opens no links.
 * Why: An older launcher gives none, and the file itself opens without it.
 * @purity semi-pure-immutable
 */
function linkedFolderNames(block: Element): string[] | undefined {
  const value = block.getAttribute("data-link-folder");
  if (value === null) return undefined;
  try {
    const way = textFromBase64(value);
    return way === "" ? [] : way.split("/");
  } catch {
    return undefined;
  }
}

/**
 * Spec: INV-105, INV-150.
 * @purity semi-pure-immutable
 */
export function readLaunchBlock(block: Element): {
  name: string;
  path: string | null;
  bytes: Uint8Array<ArrayBuffer>;
  lastModified: number | null;
  launchLink: LauncherAddress | null;
} | null {
  try {
    const name = textFromBase64(block.getAttribute("data-name") ?? "");
    if (name === "") return null;
    const pathText = block.getAttribute("data-path");
    const path = pathText === null ? null : textFromBase64(pathText) || null;
    const time = block.getAttribute("data-last-modified") ?? "";
    const lastModified = /^\d{1,15}$/.test(time) ? Number(time) : null;
    const portText = block.getAttribute("data-link-port") ?? "";
    const port = /^\d+$/.test(portText) ? Number(portText) : 0;
    const key = block.getAttribute("data-link-key") ?? "";
    const proof = block.getAttribute("data-link-proof") ?? "";
    const isLinkValid = port >= 1 && port <= 65535 && [key, proof].every((text) => /^[0-9a-f]{64}$/.test(text));
    const launchLink = isLinkValid ? { port, key, proof, folderNames: linkedFolderNames(block) } : null;
    return { name, path, bytes: base64Bytes(block.textContent ?? ""), lastModified, launchLink };
  } catch {
    return null;
  }
}

/**
 * Spec: INV-125.
 * Summary: The function shall return the file: URL of the GRSMD.html that the launcher copied (data-grsmd-url, Base64), or null when there is none or it is no file: URL.
 * Why: An older launcher gives none, and the file itself opens without it.
 * @purity semi-pure-immutable
 */
export function readGrsmdUrl(block: Element): string | null {
  try {
    const url = new URL(textFromBase64(block.getAttribute("data-grsmd-url") ?? ""));
    return url.protocol === "file:" ? url.href : null;
  } catch {
    return null;
  }
}

// Section: non-pure

/**
 * Spec: INV-149.
 * Summary: The function shall take the one-use channel name out of the address before the core runs and cut the connection to the opening window.
 * Why: A normal page fragment belongs to the page and must stay there.
 * @purity non-pure
 */
export function takeLinkedChannel(win: Window): BroadcastChannel | null {
  const fragment = win.location.hash;
  if (!/^#grsmd-link-[0-9a-f]{32}$/.test(fragment)) return null;
  try {
    win.history.replaceState(win.history.state, "", win.location.href.split("#")[0]);
    win.opener = null;
    return new BroadcastChannel(fragment.slice(1));
  } catch (error) {
    console.error("Linked channel opening failed", errorNameForLog(error));
    win.opener = null;
    return null;
  }
}

/**
 * Spec: CON-01.
 * Why: The handle is asked for at once, inside the drop, and a handle that cannot be had is caught here, so
 * that the awaits before it is used leave no rejection unhandled.
 * @purity non-pure
 * @param supported - FILE_SYSTEM_HANDLE_SUPPORTED
 */
export function requestDroppedHandle(
  item: DataTransferItem | null,
  supported: boolean,
): Promise<FileSystemHandle | null> | null {
  return supported && typeof item?.getAsFileSystemHandle === "function"
    ? Promise.resolve(item.getAsFileSystemHandle()).catch(() => null)
    : null;
}
