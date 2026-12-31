// Spec: INV-80 (1), INV-91.

import SourceFileRenderer from "../../js/classes/SourceFileRenderer.ts";
import { CONFIG } from "../../js/config.ts";

/** Summary: The function shall return the real reader of the code lines that a test puts into a preview by itself. */
export function codeViewOf(preview: HTMLElement): SourceFileRenderer {
  return new SourceFileRenderer(CONFIG, preview, null, false, () => {});
}
