// Spec: INV-81 (4), INV-104.
// Why: The rules for a dropped file, pasted text and the launch file sit in one place because the receiver
// (boot.js) uses them before the core runs and UIController after.

import { APP_ID_PREFIX } from "./libraryNames.js";

/** Spec: CON-01. */
export const FILE_SYSTEM_HANDLE_SUPPORTED =
  typeof DataTransferItem !== "undefined" &&
  typeof DataTransferItem.prototype.getAsFileSystemHandle === "function";

/**
 * Summary: The function shall leave a paste into a text field other than the top editor to that field.
 * @purity semi-pure-immutable
 * @param {(EventTarget & {tagName?: string})|null} target
 * @param {HTMLElement|null} editor - the top editor
 * @returns {boolean}
 */
export function isOtherField(target, editor) {
  return (target?.tagName === "TEXTAREA" || target?.tagName === "INPUT") && target !== editor;
}

/**
 * Summary: The function shall return true when the top editor is empty and the text is not blank, and the caller checks the initial view.
 * @purity pure
 * @param {string} editorValue
 * @param {string|null|undefined} text
 * @returns {boolean}
 */
export function pasteStartsDocument(editorValue, text) {
  return editorValue.trim() === "" && Boolean(text) && /** @type {string} */ (text).trim() !== "";
}

/**
 * Spec: CON-01.
 * Why: The handle is asked for at once, inside the drop, and a handle that cannot be had is caught here, so
 * that the awaits before it is used leave no rejection unhandled.
 * @purity non-pure
 * @param {DataTransferItem|undefined} item
 * @param {boolean} supported - FILE_SYSTEM_HANDLE_SUPPORTED
 * @returns {Promise<FileSystemHandle|null>|null}
 */
export function dropHandlePromise(item, supported) {
  return supported && typeof item?.getAsFileSystemHandle === "function"
    ? Promise.resolve(item.getAsFileSystemHandle()).catch(() => null)
    : null;
}

/**
 * Spec: INV-104, SC-29.
 * Summary: The PowerShell launcher shall put its file in a copy of the page under this id, in place of the launch slot.
 */
export const LAUNCH_BLOCK_ID = `${APP_ID_PREFIX}launch-file`;

/**
 * Spec: INV-104 (4).
 * Summary: The function shall return true for a <script type="text/plain"> with the launch id right under <head>.
 * Why: A document never stands in for the block.
 * @purity semi-pure-immutable
 * @param {Element|null} element
 * @param {HTMLHeadElement|null} head
 * @returns {element is HTMLScriptElement}
 */
export function isLaunchBlock(element, head) {
  return element?.tagName === "SCRIPT" && /** @type {HTMLScriptElement} */ (element).type === "text/plain" && element.id === LAUNCH_BLOCK_ID && element.parentNode === head;
}

/**
 * Spec: INV-105.
 * Summary: The function shall return the name (data-name), the full path on the PC (data-path, for [Save]) and the bytes (the text), all Base64, or null when one cannot be decoded or the name is empty.
 * Why: A block without data-path comes from an older launcher and gives the path null.
 * @purity semi-pure-immutable
 * @param {Element} block
 * @returns {{name: string, path: string|null, bytes: Uint8Array<ArrayBuffer>}|null}
 */
export function readLaunchBlock(block) {
  try {
    const name = utf8Of(block.getAttribute("data-name") ?? "");
    if (name === "") return null;
    const pathText = block.getAttribute("data-path");
    const path = pathText === null ? null : utf8Of(pathText) || null;
    return { name, path, bytes: base64Bytes(block.textContent ?? "") };
  } catch {
    return null;
  }
}

/**
 * Summary: The function shall throw on a bad character or bad UTF-8.
 * @purity pure
 * @param {string} base64
 * @returns {string}
 */
function utf8Of(base64) {
  return new TextDecoder("utf-8", { fatal: true }).decode(base64Bytes(base64));
}

/**
 * Summary: The function shall throw (atob does) on a character outside Base64.
 * @purity pure
 * @param {string} base64
 * @returns {Uint8Array<ArrayBuffer>}
 */
function base64Bytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
