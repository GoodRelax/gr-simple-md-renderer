// Spec: INV-24.
// Summary: The module shall make the value that tells how a save ended.

import type { SaveRequest, SaveOutcome } from "./savingPorts.ts";

/**
 * Spec: INV-44, INV-89 (10).
 * Summary: The function shall tell with isMadeUtf8 that a file read in another encoding was written in UTF-8.
 * @purity pure
 */
export function outcomeOf(request: SaveRequest, status: SaveOutcome["status"], message: string | null): SaveOutcome {
  const isWritten = status === "saved" || status === "downloadStarted";
  const isMadeUtf8 = isWritten && request.session.fileEncoding !== "utf-8";
  return {
    status,
    documentId: request.session.documentId,
    session: request.session,
    location: request.location,
    message,
    ...(isMadeUtf8 ? { isMadeUtf8 } : {}),
  };
}
