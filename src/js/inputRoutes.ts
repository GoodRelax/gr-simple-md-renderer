// Spec: 5.11, 3.3.
// Why: Nobody asks a part for its state to choose where a key or a button goes; the parts are offered it in a fixed order, and each looks into its own table only.

/** Summary: The type shall name the parts that take inputs: the view kind (11-i), the code editor (11-h), the block editor (11-c), a render that something opens after (11-k), and the windows. */
export type InputPart = "view" | "codeEdit" | "blockEdit" | "renderWait" | "commandWindow" | "findWindow" | "spellWindow" | "indexWindow";

/**
 * Spec: 5.11.
 * Summary: The table shall give for each input the parts in the order in which they are offered it; the first whose table has a cell for it takes it, and no other gets it.
 */
export const INPUT_ROUTES = Object.freeze({
  // Spec: INV-52.
  // Why: Until the block that is about to open has opened, a typed letter is not a shortcut (owner ruling D5).
  oneKeyPressed: ["renderWait"],
  scrollKeyPressed: ["view"],
  renderRequested: ["view"],
  editRequested: ["view"],
  fileSaveRequested: ["view"],
  reloadRequested: ["view"],
  textPasted: ["view"],
  picturePastedOutsideBlock: ["view"],
  pagePressed: ["view"],
  pageDoubleClicked: ["view"],
  // Why: The palette handles its menus before the page routes Esc. Sub-palettes stay open (INV-145).
  escapePressed: ["commandWindow", "blockEdit", "findWindow", "spellWindow", "indexWindow"],
  findKeyPressed: ["codeEdit", "blockEdit"],
  undoRequested: ["codeEdit", "blockEdit"],
  redoRequested: ["codeEdit", "blockEdit"],
  undoKeyPressedInEditor: ["blockEdit"],
  formatKeyPressed: ["blockEdit"],
  cellBelowRequested: ["blockEdit"],
  tableOperationRequested: ["blockEdit"],
  deleteBlockRequested: ["blockEdit"],
  blockRangeCopyRequested: ["blockEdit"],
  blockRangeCutRequested: ["blockEdit"],
  blockRangeDeleteRequested: ["blockEdit"],
}) satisfies Readonly<Record<string, ReadonlyArray<InputPart>>>;

export type RoutedInput = keyof typeof INPUT_ROUTES;
