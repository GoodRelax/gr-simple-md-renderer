// Spec: INV-81.
// Summary: The module shall read Base64.

import { charCodesOf } from "./ranges.ts";

/**
 * Summary: The function shall throw (atob does) on a character outside Base64.
 * @purity pure
 */
export function base64Bytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(charCodesOf(atob(base64)));
}

/**
 * Summary: The function shall throw on a bad character or bad UTF-8.
 * @purity pure
 */
export function textFromBase64(base64: string): string {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(base64Bytes(base64));
}
