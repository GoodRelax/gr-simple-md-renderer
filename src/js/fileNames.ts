// Spec: SC-27.
// Summary: The module shall read the extension of a file name, and tell which ones the save dialog takes.

/** @purity pure */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}

// Why: The save dialog accepts only such an extension as a file type (NE-8); others are offered as "all files" only.
export const PICKER_EXTENSION = /^\.[A-Za-z0-9+]{1,15}$/;
