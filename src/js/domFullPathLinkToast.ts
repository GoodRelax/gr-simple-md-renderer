// Spec: INV-147.
// Summary: The module shall display the full-path link notice with consecutive spaces visible.

import { CONFIG } from "./config.ts";
import type { FullPathLinkNotice } from "./fullPathLinks.ts";
import { showToast } from "./utils.ts";

/** Spec: INV-147 (3). @purity semi-pure-mutable */
function preserveSpaces(toast: HTMLElement): void {
  toast.style.whiteSpace = "break-spaces";
}

/** Spec: INV-147 (3), INV-147 (6). @purity non-pure */
export function showFullPathLinkToast({ count, path }: FullPathLinkNotice): void {
  showToast(CONFIG.messages.save.fullPathLinks(count, path), CONFIG.codeView.toastDurationMs, preserveSpaces);
}
