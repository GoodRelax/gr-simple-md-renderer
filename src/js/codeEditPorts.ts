// Spec: SC-27, 5.16.7.
// Summary: The module shall hold the ports of the editing of a code document, types only, which the parts of the screen implement or call.
// Why: The use cases of the code document and the editor on the screen share these types, so neither imports the other for a type.

// Spec: INV-86 (2), INV-127 (4), INV-130.
// Summary: The type shall name why an edited text has no colors: "length" over the length limit, "longLine" where the colors stand off the characters of a long line, "slow" where the host turned them off for the time they take.
export type PlainReason = "length" | "longLine" | "slow";

export interface CodeEditorHost {
  highlight: (text: string, language?: string | null) => string | null;
  /** Spec: INV-127 (4). */
  isColoringOff?: (text: string) => boolean;
  canFold: () => boolean;
  onFold: (direction: "fold" | "unfold") => void;
  onTextChanged: (text: string) => void;
  onTextSettled: () => void;
}
