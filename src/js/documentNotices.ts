// Spec: 5.16.7, INV-25, INV-26, SC-27.
// Summary: The module shall hold what the user is told about the code document and about the save of either document: the text of a notice, the text of each end of a save, and the lines that an encoding cannot write.
import { CONFIG } from "./config.ts";
import { unencodableMessage } from "./unencodableText.ts";
import type { CodeNotice } from "./codeEditPorts.ts";
import type { ToldEnd } from "./savingPorts.ts";

/**
 * Summary: The function shall return the toast of an end of a save.
 * @purity semi-pure-immutable
 */
export function textOfEnd(end: ToldEnd): string {
  const texts = CONFIG.messages.edit;
  if (end.event !== "writeFailed") return end.event === "fileWritten" ? texts.saved(end.fileName) : texts.downloadStarted(end.fileName);
  switch (end.reason) {
    case "activationLost":
      return texts.saveActivationLost;
    case "fileGone":
      return texts.saveNotFound;
    case "denied":
      return texts.saveDenied;
    case "failed":
      return texts.saveFailed;
  }
}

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
    case "jsonColorsOff": {
      const kb = CONFIG.codeEdit.jsonColorMaxChars / 1024;
      const limit = kb >= 1024 ? `${kb / 1024} MB` : `${kb} KB`;
      return texts.jsonColorsOff(limit);
    }
    case "colorsOffByLongLine":
      return texts.colorsOffLongLine;
    case "savedMarkdownInUtf8":
      return texts.savedMarkdownUtf8;
    case "saveFailed":
      return textOfEnd({ event: "writeFailed", reason: "failed" });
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
