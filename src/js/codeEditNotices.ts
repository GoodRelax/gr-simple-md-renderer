// Spec: 5.16.7, SC-27.
// Summary: The module shall show what the user is told about the code document: the text of a notice, and the lines that an encoding cannot write.
import { CONFIG } from "./config.ts";
import { unencodableMessage } from "./unencodableText.ts";
import type { CodeNotice } from "./codeEditPorts.ts";

/**
 * Summary: The function shall return the text of a notice.
 * @purity semi-pure-immutable
 */
export function textOfNotice(notice: CodeNotice): string {
  const texts = CONFIG.messages.codeEdit;
  switch (notice) {
    case "foldJsonOnly":
    case "foldInvalid":
    case "nothingToFold":
    case "nothingToUnfold":
    case "slowEdit":
      return texts[notice];
    case "colorsOffByLength":
      return texts.colorsOff(CONFIG.codeEdit.highlightMaxChars / 1024);
    case "colorsOffByLongLine":
      return texts.colorsOffLongLine;
    case "savedMarkdownInUtf8":
      return texts.savedMarkdownUtf8;
    case "saveFailed":
      return CONFIG.messages.edit.saveFailed;
  }
}

/**
 * Spec: INV-90 (3).
 * Summary: The function shall tell which lines (1-based) the encoding cannot write (SaveOutcomePort).
 * @purity non-pure
 */
export function alertUnencodable(encoding: string, lines: readonly number[]) {
  window.alert(unencodableMessage(encoding, lines));
}
