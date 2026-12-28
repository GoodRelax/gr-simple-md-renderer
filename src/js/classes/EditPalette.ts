import { CONFIG } from "../config.ts";
import { cancelFrame, isInsideBox, nextFrame } from "../utils.ts";
import { clamp } from "../clamp.ts";
import { cell, row, choice, selectCell } from "../stateTable.ts";
import type { TableEntry, Transition } from "../stateTable.ts";
import EventDispatcher from "./EventDispatcher.ts";
import EventTimer from "./EventTimer.ts";
import type EventTurn from "./EventTurn.ts";
import { isBeyondDragThreshold, isPointerlessClick } from "../pointerInput.ts";
import { isImeKey } from "../keyInput.ts";
import { readPaletteViewport, placeSubPalette } from "../subPalettePlacement.ts";

/** Summary: The type shall hold one button of the palette, a sub-palette or a menu (stateKey: the key of setButtonStates(); null = always enabled; without an icon the button shows its label). */
type PaletteItem = {
  id?: string;
  command: string;
  arg?: string;
  popover?: string;
  label: string;
  icon?: string;
  stateKey: string | null;
};

/** Summary: The type shall hold what a palette button does when it is pressed and released. */
type PaletteButtonInfo = { command: string; arg: string | undefined; stateKey: string | null; popover: string | null; isEnabled: boolean };

/** Summary: The type shall hold which buttons can work now, by their state key, and the alignment of the column of now (5.15.5). */
export type PaletteButtonStates = {
  bold?: boolean;
  italic?: boolean;
  format?: boolean;
  textColor?: boolean;
  linkPaste?: boolean;
  linkRemove?: boolean;
  insertTable?: boolean;
  insertMermaid?: boolean;
  deleteBlock?: boolean;
  undo?: boolean;
  insertRow?: boolean;
  insertColumn?: boolean;
  rowDelete?: boolean;
  columnDelete?: boolean;
  tableOptions?: boolean;
  insertInlineMath?: boolean;
  insertMathBox?: boolean;
  alignment?: "left" | "center" | "right" | "none" | null;
};

type PopoverDef = {
  id: string;
  label: string;
  isSubPalette?: boolean;
  openState: string;
  runEvent: string;
  items?: PaletteItem[];
  rows?: PaletteItem[][];
};

/** Summary: The port shall hold what the palette asks of the application (implemented by UIController). */
type EditPaletteHost = {
  turn: EventTurn;
  runCommand: (command: string, arg?: string) => void;
  onPopoverOpened?: (key: string) => void;
};

/** Summary: The type shall hold the input of one 11-d event (a press carries all of it). */
type PaletteGestureInput = {
  pointerId?: number;
  x?: number;
  y?: number;
  button?: HTMLElement | null;
  el?: Element;
  pointerType?: string;
  time?: number;
};

/** Summary: The type shall hold the input of one 11-f event (the command of a popover item). */
type PaletteDisplayInput = { command?: string; arg?: string };

/** Summary: The type shall hold the input of a press, as the actions that follow it read it. */
type PaletteGestureFull = {
  pointerId: number;
  x: number;
  y: number;
  button: HTMLElement | null;
  el: Element;
  pointerType: string;
  time: number;
};

/** Summary: The type shall hold the pointer gesture being handled. */
type PaletteGesture = {
  pointerId: number;
  button: HTMLElement | null;
  el: Element;
  start: { x: number; y: number };
  offset: { x: number; y: number } | null;
  pointerType: string;
  time: number;
};

/** Summary: The type shall hold the last grip press released as a tap. */
type PaletteGripTap = { pointerType: string; time: number; count: number };

/** Summary: The type shall map an event and a current state to a cell. */
type PaletteStateMachine = Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>>;

// Spec: 11-d.
const IDLE = "idle";
const PRESS = "pressingButton";
const GRIP = "pressingGrip";
const DRAG = "draggingPalette";
const LONG = "longPressHandled";
const END = "[*]";

// Spec: 11-f.
const HIDDEN = "hidden";
const EXPANDED = "expanded";
const MERMAID_OPEN = "mermaidPaletteOpen";
const FORMAT_OPEN = "formatPaletteOpen";
const TABLE_OPEN = "tablePaletteOpen";
const MINIMIZED = "minimized";
const MINIMIZED_WITH_MERMAID = "minimizedWithMermaid";
const MINIMIZED_WITH_FORMAT = "minimizedWithFormat";
const MINIMIZED_WITH_TABLE = "minimizedWithTable";
const SAVE_AS_OPEN = "saveAsMenuOpen";
const PAPER_OPEN = "paperMenuOpen";

const L = CONFIG.messages.palette;

const POPOVER_GAP_PX = 4;
const MINIMIZED_CLASS = "edit-palette-minimized";
const UNSAVED_CLASS = "edit-palette-unsaved";
const CODE_CLASS = "edit-palette-code";
const PRINT_AWAITED_CLASS = "is-print-awaited";
// Spec: INV-85.
// Why: Owner ruling NE-2 keeps only these buttons in the code editor's palette.
const CODE_COMMANDS = new Set(["save", "saveAs", "undo", "redo", "find"]);

const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';

// Spec: 5.15.3.
// Why: Each button inlines its icon (no <use>, no external reference), so a
// user-written id="i-bold" in the preview cannot change it.
const ICONS: Record<string, string> = {
  bold: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"><path d="M7 5h5.5a3.5 3.5 0 0 1 0 7H7zM7 12h6.5a3.5 3.5 0 0 1 0 7H7z"/></svg>',
  italic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M11 5h7M6 19h7M15 5l-6 14"/></svg>',
  format: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M6.5 16L12 3.5 17.5 16M8.6 11.5h6.8"/><path d="M4 20.5h16" stroke-width="2.6"/></svg>`,
  table: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M3.5 9.5h17M3.5 14.2h17M9.2 5v14M14.8 5v14"/></svg>',
  row: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="3.5" y="3" width="17" height="10" rx="1.5"/><path d="M3.5 8h17M9.2 3v10M14.8 3v10M12 15.5v6M9 18.5h6"/></svg>`,
  rowDelete: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="3.5" y="3" width="17" height="10" rx="1.5"/><path d="M3.5 8h17M9.2 3v10M14.8 3v10M8.5 18.5h7"/></svg>`,
  col: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="3" y="3.5" width="10" height="17" rx="1.5"/><path d="M8 3.5v17M3 9.2h10M3 14.8h10M15.5 12h6M18.5 9v6"/></svg>`,
  colDelete: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="3" y="3.5" width="10" height="17" rx="1.5"/><path d="M8 3.5v17M3 9.2h10M3 14.8h10M15 12h7"/></svg>`,
  deleteBlock: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6M14 10v6"/></svg>`,
  mermaid: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-4h12v4"/></svg>`,
  save: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/></svg>`,
  saveas: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M11.5 20H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10l3 3v3.5"/><path d="M8 4v5h7V4M8 20v-6h4"/><path d="M14 21l.7-2.8 4.8-4.8a1.4 1.4 0 0 1 2 2l-4.8 4.8z"/></svg>`,
  grip: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>',
  seq: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="2.5" y="2.5" width="7" height="4" rx="1"/><rect x="14.5" y="2.5" width="7" height="4" rx="1"/><path d="M6 6.5v15M18 6.5v15" stroke-dasharray="2 2"/><path d="M6 11h11.5M15.5 9l2 2-2 2M18 17H6.5M8.5 15l-2 2 2 2"/></svg>`,
  state: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="2.5" y="3.5" width="9" height="6" rx="3"/><rect x="12.5" y="14.5" width="9" height="6" rx="3"/><path d="M11.5 6.5h5a3 3 0 0 1 3 3v3M17.5 10.5l2 2 2-2M12.5 17.5h-5a3 3 0 0 1-3-3v-3M2.5 13.5l2-2 2 2"/></svg>`,
  submenu: '<svg class="edit-palette-submenu" viewBox="0 0 6 6" fill="currentColor"><path d="M6 0v6H0z"/></svg>',
  class: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="7" y="2.5" width="10" height="9" rx="1"/><path d="M7 5.5h10M7 8.5h10"/><rect x="2.5" y="16" width="7" height="5.5" rx="1"/><rect x="14.5" y="16" width="7" height="5.5" rx="1"/><path d="M12 11.5l-1.7 2.6h3.4z"/><path d="M12 14.1v.4M6 16v-1.5h12V16"/></svg>`,
  undo: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>`,
  redo: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg>`,
  find: `<svg viewBox="0 0 24 24" ${STROKE}><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/></svg>`,
  colorNone: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M6.5 18L12 5.5 17.5 18M8.6 13.5h6.8M4 21L20 3"/></svg>`,
  colorSwatch: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="12" cy="12" r="7"/></svg>',
  linkPaste: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></svg>`,
  linkRemove: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/><path d="M4 4l16 16"/></svg>`,
  alignLeft: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M4 6h16M4 10h10M4 14h16M4 18h10"/></svg>`,
  alignCenter: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M4 6h16M7 10h10M4 14h16M7 18h10"/></svg>`,
  alignRight: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M4 6h16M10 10h10M4 14h16M10 18h10"/></svg>`,
  alignNone: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M3 12h4M10 12h4M17 12h4"/></svg>`,
  mathInline: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M17 5H7l5.5 7L7 19h10"/></svg>`,
  mathBox: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M15.5 8h-7l4 4-4 4h7"/></svg>`,
};

/** @purity pure */
const paper = (size: string, label: string): PaletteItem => ({ command: "savePdf", arg: size, label, stateKey: null });

// Spec: 5.15.1, 11-f.
// Summary: Panels with separate rows shall have rows instead of items.
const POPOVERS: Record<string, PopoverDef> = {
  // Spec: INV-116.
  saveAs: {
    id: "paletteSaveAsMenu",
    label: L.saveAsMenu,
    openState: SAVE_AS_OPEN,
    runEvent: "saveAsButtonRun",
    items: [
      { command: "saveAs", label: L.markdownFile, stateKey: null },
      { command: "openPopover", popover: "paper", label: L.pdfFile, stateKey: null },
    ],
  },
  paper: {
    id: "palettePaperMenu",
    label: L.paperMenu,
    openState: PAPER_OPEN,
    runEvent: "pdfButtonRun",
    rows: [
      [paper("A4 portrait", L.a4Portrait), paper("A4 landscape", L.a4Landscape)],
      [paper("A3 portrait", L.a3Portrait), paper("A3 landscape", L.a3Landscape)],
    ],
  },
  mermaid: {
    id: "paletteMermaidMenu",
    label: L.mermaidMenu,
    isSubPalette: true,
    openState: MERMAID_OPEN,
    runEvent: "mermaidButtonRun",
    items: [
      { command: "insertMermaid", arg: "flowchart", label: L.flowchart, icon: "mermaid", stateKey: "insertMermaid" },
      { command: "insertMermaid", arg: "sequence", label: L.sequence, icon: "seq", stateKey: "insertMermaid" },
      { command: "insertMermaid", arg: "state", label: L.state, icon: "state", stateKey: "insertMermaid" },
      { command: "insertMermaid", arg: "class", label: L.class, icon: "class", stateKey: "insertMermaid" },
    ],
  },
  format: {
    id: "paletteFormatMenu",
    label: L.format,
    isSubPalette: true,
    openState: FORMAT_OPEN,
    runEvent: "formatButtonRun",
    rows: [
      [
        { id: "paletteColorRed", command: "textColor", arg: "red", label: L.colorRed, icon: "colorSwatch", stateKey: "textColor" },
        { id: "paletteColorBlue", command: "textColor", arg: "blue", label: L.colorBlue, icon: "colorSwatch", stateKey: "textColor" },
        { id: "paletteColorGreen", command: "textColor", arg: "green", label: L.colorGreen, icon: "colorSwatch", stateKey: "textColor" },
        { id: "paletteColorNone", command: "textColor", arg: "none", label: L.colorNone, icon: "colorNone", stateKey: "textColor" },
        { id: "paletteLinkPaste", command: "linkPaste", label: L.linkPaste, icon: "linkPaste", stateKey: "linkPaste" },
        { id: "paletteLinkRemove", command: "linkRemove", label: L.linkRemove, icon: "linkRemove", stateKey: "linkRemove" },
      ],
      [
        // Why: Owner ruling 2026-10-25: inline math, and the three math boxes in one press.
        { id: "paletteInlineMath", command: "insertInlineMath", label: L.inlineMath, icon: "mathInline", stateKey: "insertInlineMath" },
        { id: "paletteMathBox", command: "insertMathBox", label: L.mathBox, icon: "mathBox", stateKey: "insertMathBox" },
      ],
    ],
  },
  table: {
    id: "paletteTableMenu",
    label: L.table,
    isSubPalette: true,
    openState: TABLE_OPEN,
    runEvent: "tableButtonRun",
    items: [
      { id: "paletteInsertTable", command: "insertTable", label: L.insertTable, icon: "table", stateKey: "insertTable" },
      { id: "paletteRow", command: "insertRow", label: L.insertRow, icon: "row", stateKey: "insertRow" },
      { id: "paletteRowDelete", command: "rowDelete", label: L.rowDelete, icon: "rowDelete", stateKey: "rowDelete" },
      { id: "paletteColumn", command: "insertColumn", label: L.insertColumn, icon: "col", stateKey: "insertColumn" },
      { id: "paletteColumnDelete", command: "columnDelete", label: L.columnDelete, icon: "colDelete", stateKey: "columnDelete" },
      { id: "paletteAlignLeft", command: "alignColumn", arg: "left", label: L.alignLeft, icon: "alignLeft", stateKey: "tableOptions" },
      { id: "paletteAlignCenter", command: "alignColumn", arg: "center", label: L.alignCenter, icon: "alignCenter", stateKey: "tableOptions" },
      { id: "paletteAlignRight", command: "alignColumn", arg: "right", label: L.alignRight, icon: "alignRight", stateKey: "tableOptions" },
      { id: "paletteAlignNone", command: "alignColumn", arg: "none", label: L.alignNone, icon: "alignNone", stateKey: "tableOptions" },
    ],
  },
};

const GESTURE_STATES = [IDLE, PRESS, GRIP, DRAG, LONG];
/** @purity pure */
const gestureTransitions = (...cells: (TableEntry | null)[]) => row(GESTURE_STATES, cells);

/**
 * Spec: 11-d.
 * Summary: The cell "[*]" shall end the gesture handling (hidden).
 */
export const paletteGestureStateMachine: PaletteStateMachine = Object.freeze({
  enabledButtonPressed: gestureTransitions(cell(PRESS, ["forgetGripTap", "capturePointer"])),
  disabledButtonPressed: gestureTransitions(cell(DRAG, ["forgetGripTap", "capturePointer", "rememberOffset"])),
  disabledPopoverButtonPressed: gestureTransitions(cell(IDLE, ["forgetGripTap"])),
  gripPressed: gestureTransitions(cell(GRIP, ["capturePointer", "rememberOffset", "startLongPressTimer"])),
  gapPressed: gestureTransitions(cell(DRAG, ["forgetGripTap", "capturePointer", "rememberOffset"])),
  popoverGapPressed: gestureTransitions(cell(IDLE, ["forgetGripTap"])),
  pointerPressedOutsidePalette: gestureTransitions(cell(IDLE, ["forgetGripTap"])),
  pointerMoved: gestureTransitions(
    null,
    null,
    cell(DRAG, ["cancelLongPressTimer", "forgetGripTap", "movePaletteClamped"], "hasMovedBeyondThreshold"),
    cell(DRAG, ["movePaletteClamped"]),
    null,
  ),
  longPressElapsed: gestureTransitions(null, null, cell(LONG, ["forgetGripTap", "requestMinimizeToggle"])),
  gripDoubleClicked: gestureTransitions(cell(IDLE, ["forgetGripTap", "requestMinimizeToggle"], "isSecondMouseGripTap")),
  pointerLeftPressedButton: gestureTransitions(
    null,
    choice(cell(DRAG, ["rememberOffset"], "isPaletteButton"), cell(IDLE, ["releasePointer"])),
  ),
  pointerReleasedInsideButton: gestureTransitions(null, cell(IDLE, ["runButtonCommand"])),
  pointerReleased: gestureTransitions(
    null,
    cell(IDLE, []),
    choice(
      cell(IDLE, ["cancelLongPressTimer", "forgetGripTap", "requestMinimizeToggle"], "isQuickSecondGripTap"),
      cell(IDLE, ["cancelLongPressTimer", "rememberGripTap"]),
    ),
    cell(IDLE, []),
    cell(IDLE, []),
  ),
  pointerCanceled: gestureTransitions(null, cell(IDLE, []), cell(IDLE, ["cancelLongPressTimer", "forgetGripTap"]), cell(IDLE, []), cell(IDLE, [])),
  displayHidden: gestureTransitions(
    cell(END, ["forgetGripTap", "releaseListeners"]),
    cell(END, ["forgetGripTap", "releasePointer", "releaseListeners"]),
    cell(END, ["cancelLongPressTimer", "forgetGripTap", "releasePointer", "releaseListeners"]),
    cell(END, ["forgetGripTap", "releasePointer", "releaseListeners"]),
    cell(END, ["forgetGripTap", "releasePointer", "releaseListeners"]),
  ),
});

const DISPLAY_STATES = [
  HIDDEN, EXPANDED, MERMAID_OPEN, FORMAT_OPEN, TABLE_OPEN,
  MINIMIZED, MINIMIZED_WITH_MERMAID, MINIMIZED_WITH_FORMAT, MINIMIZED_WITH_TABLE,
  SAVE_AS_OPEN, PAPER_OPEN,
];
/** @purity pure */
const displayTransitions = (...cells: (TableEntry | null)[]) => row(DISPLAY_STATES, cells);
/** @purity pure */
const popoverSwitchTransition = (state: string) => cell(state, ["closePopover", "openPopover"]);
/** @purity pure */
const minimizeSubPalette = (state: string) => cell(state, ["closePopover", "keepGripPosition"]);
/** @purity pure */
const expandWithSubPalette = (state: string) => cell(state, ["keepGripPosition", "openPopover", "clampIntoViewport"]);
const minimize = minimizeSubPalette(MINIMIZED);
const hideWithMenu = cell(HIDDEN, ["endEditLook", "closePopover", "sendDisplayHidden"]);
const hideMinimized = cell(HIDDEN, ["endEditLook", "restoreExpandedLayout", "sendDisplayHidden"]);
const menuClosed = cell(EXPANDED, ["closePopover"]);
const menuItemRun = cell(EXPANDED, ["closePopover", "runItemCommand"]);
const minimizedWithoutPanel = cell(MINIMIZED, []);
const withoutMinimized = [null, null, null, null];
const switchToMermaid = popoverSwitchTransition(MERMAID_OPEN);
const switchToFormat = popoverSwitchTransition(FORMAT_OPEN);
const switchToTable = popoverSwitchTransition(TABLE_OPEN);
const switchToSaveAs = popoverSwitchTransition(SAVE_AS_OPEN);
/** Spec: INV-145. @purity pure */
const subPaletteItemRun = (state: string) => cell(state, ["runItemCommand"]);
/** @purity pure */
const resizeTransition = (state: string) => cell(state, ["clampIntoViewport"]);
const closeOpenMenu = displayTransitions(null, null, null, null, null, ...withoutMinimized, menuClosed, menuClosed);

/** Spec: 11-f. */
export const paletteDisplayStateMachine: PaletteStateMachine = Object.freeze({
  paletteShown: displayTransitions(cell(EXPANDED, ["startEditLook", "placeAtBottomRight"])),
  paletteHidden: displayTransitions(
    null,
    cell(HIDDEN, ["endEditLook", "sendDisplayHidden"]),
    hideWithMenu, hideWithMenu, hideWithMenu,
    hideMinimized, hideMinimized, hideMinimized, hideMinimized,
    hideWithMenu, hideWithMenu,
  ),
  minimizeToggled: displayTransitions(
    null,
    cell(MINIMIZED, ["keepGripPosition"]),
    minimizeSubPalette(MINIMIZED_WITH_MERMAID),
    minimizeSubPalette(MINIMIZED_WITH_FORMAT),
    minimizeSubPalette(MINIMIZED_WITH_TABLE),
    cell(EXPANDED, ["keepGripPosition", "clampIntoViewport"]),
    expandWithSubPalette(MERMAID_OPEN),
    expandWithSubPalette(FORMAT_OPEN),
    expandWithSubPalette(TABLE_OPEN),
    minimize, minimize,
  ),
  mermaidButtonRun: displayTransitions(
    null, cell(MERMAID_OPEN, ["openPopover"]), menuClosed, switchToMermaid, switchToMermaid,
    ...withoutMinimized, switchToMermaid, switchToMermaid,
  ),
  formatButtonRun: displayTransitions(
    null, cell(FORMAT_OPEN, ["openPopover"]), switchToFormat, menuClosed, switchToFormat,
    ...withoutMinimized, switchToFormat, switchToFormat,
  ),
  tableButtonRun: displayTransitions(
    null, cell(TABLE_OPEN, ["openPopover"]), switchToTable, switchToTable, menuClosed,
    ...withoutMinimized, switchToTable, switchToTable,
  ),
  saveAsButtonRun: displayTransitions(
    null, cell(SAVE_AS_OPEN, ["openPopover"]), switchToSaveAs, switchToSaveAs, switchToSaveAs,
    ...withoutMinimized, menuClosed, menuClosed,
  ),
  pdfButtonRun: displayTransitions(null, null, null, null, null, ...withoutMinimized, popoverSwitchTransition(PAPER_OPEN)),
  popoverItemRun: displayTransitions(
    null, null, subPaletteItemRun(MERMAID_OPEN), subPaletteItemRun(FORMAT_OPEN), subPaletteItemRun(TABLE_OPEN),
    ...withoutMinimized, menuItemRun, menuItemRun,
  ),
  popoverEscapePressed: closeOpenMenu,
  pointerPressedOutsidePalette: closeOpenMenu,
  closePanelRequested: displayTransitions(
    null, null, menuClosed, menuClosed, menuClosed,
    null, minimizedWithoutPanel, minimizedWithoutPanel, minimizedWithoutPanel,
    menuClosed, menuClosed,
  ),
  visibleAreaChanged: displayTransitions(
    null,
    resizeTransition(EXPANDED),
    resizeTransition(MERMAID_OPEN),
    resizeTransition(FORMAT_OPEN),
    resizeTransition(TABLE_OPEN),
    resizeTransition(MINIMIZED),
    resizeTransition(MINIMIZED_WITH_MERMAID),
    resizeTransition(MINIMIZED_WITH_FORMAT),
    resizeTransition(MINIMIZED_WITH_TABLE),
    resizeTransition(SAVE_AS_OPEN),
    resizeTransition(PAPER_OPEN),
  ),
});

/**
 * Why: A mouse is left to the browser's dblclick (the OS double-click time), ruling PD1, PD2.
 * @purity semi-pure-immutable
 * @param limits - CONFIG.edit
 */
export function isQuickSecondGripTap(
  lastTap: { pointerType: string; time: number } | null,
  press: { pointerType: string; time: number },
  limits: { paletteDoubleTapMs: number } = CONFIG.edit,
): boolean {
  const isSameTouch = lastTap && press.pointerType !== "mouse" && lastTap.pointerType === press.pointerType;
  if (!isSameTouch) return false;
  const interval = press.time - lastTap.time;
  return interval >= 0 && interval <= limits.paletteDoubleTapMs;
}

/**
 * Spec: 5.15.1.
 * Summary: mod shall be the primary modifier shown in the tooltips ("Ctrl", or "Cmd" on Apple platforms), and secondSaveAs the second key of Save as, or null where there is none.
 * @purity semi-pure-immutable
 */
function paletteRows(mod: string, secondSaveAs: string | null): Array<Array<PaletteItem | "grip">> {
  return [
    [
      "grip",
      { id: "paletteBold", command: "bold", label: L.bold(mod), icon: "bold", stateKey: "bold" },
      { id: "paletteItalic", command: "italic", label: L.italic(mod), icon: "italic", stateKey: "italic" },
      { id: "paletteFormat", command: "openPopover", popover: "format", label: L.format, icon: "format", stateKey: "format" },
      { id: "paletteMermaid", command: "openPopover", popover: "mermaid", label: L.mermaid, icon: "mermaid", stateKey: "insertMermaid" },
    ],
    [
      { id: "paletteTable", command: "openPopover", popover: "table", label: L.table, icon: "table", stateKey: null },
      { id: "paletteDeleteBlock", command: "deleteBlock", label: L.deleteBlock(mod), icon: "deleteBlock", stateKey: "deleteBlock" },
      { id: "paletteUndo", command: "undo", label: L.undo(mod), icon: "undo", stateKey: "undo" },
      { id: "paletteSave", command: "save", label: L.save(mod), icon: "save", stateKey: null },
      { id: "paletteSaveAs", command: "saveAs", popover: "saveAs", label: L.saveAs(mod, secondSaveAs), icon: "saveas", stateKey: null },
    ],
  ];
}

/**
 * Spec: INV-35.
 * Why: The state is aria-disabled, not the disabled attribute, because a
 * disabled palette button still gets the pointer events that move the palette.
 * @purity semi-pure-mutable
 */
function isPaletteButtonDisabled(button: HTMLElement): boolean {
  return button.getAttribute("aria-disabled") === "true";
}

// Section: non-pure

/**
 * Why: setButtonStates runs on every selection change, so an attribute is set
 * only when its value changes.
 * @purity non-pure
 */
function setAttributeIfChanged(el: Element, name: string, value: string) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** @purity non-pure */
function createButton(id: string | null | undefined, label: string, iconHtml: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  if (id) button.id = id;
  button.className = "edit-palette-btn";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.tabIndex = -1; // Spec: INV-53.
  button.innerHTML = iconHtml; // Why: The markup is static, from ICONS only.
  return button;
}

/**
 * Spec: 5.15, 11-d, 11-f, INV-53.
 * Why: The elements are known by reference only, never looked up by id, because the user's HTML in the preview can hold the same id.
 * Summary: runCommand() shall get an arg only for insertMermaid (a CONFIG.edit.mermaidSamples key), textColor (red / blue / green / none) and alignColumn (left / center / right / none).
 * Summary: When a panel opens, the palette shall notify the host so that it can set its button states.
 */
export default class EditPalette {
  declare host: EditPaletteHost;
  declare _gestureEvents: EventDispatcher<string, PaletteGestureInput>;
  declare _displayEvents: EventDispatcher<string, PaletteDisplayInput>;
  declare _currentPaletteGestureState: string;
  declare _currentPaletteDisplayState: string;
  declare _gesture: PaletteGesture | null;
  declare _longPressTimer: EventTimer;
  declare _gripTap: PaletteGripTap | null;
  declare _buttons: Map<HTMLElement, PaletteButtonInfo>;
  declare _openers: Record<string, HTMLElement>;
  declare _popovers: Record<string, HTMLElement>;
  declare _root: HTMLDivElement;
  declare _rows: HTMLElement[];
  declare _status: HTMLDivElement;
  declare _codeButtons: HTMLButtonElement[];
  declare _onPointerMove: (e: PointerEvent) => void;
  declare _onPointerUp: (e: PointerEvent) => void;
  declare _onPointerCancel: (e: PointerEvent) => void;
  declare _onDocumentPointerDown: (e: PointerEvent) => void;
  declare _onDocumentClick: (e: MouseEvent) => void;
  declare _onDocumentKeyDown: (e: KeyboardEvent) => void;
  declare _onResize: () => void;
  declare _cornerFrame: number;
  declare _dueButtonStates: (() => PaletteButtonStates) | null;
  declare _lastBox: { width: number; height: number; right: number; bottom: number } | null;
  declare _grip: HTMLDivElement | null;

  /**
   * @param platform - isApple: show Cmd instead of
   *   Ctrl in the tooltips (INV-14 platform test, done by the caller)
   * @purity non-pure
   */
  constructor(host: EditPaletteHost, { isApple = false }: { isApple?: boolean } = {}) {
    this.host = host;
    this._gestureEvents = new EventDispatcher(host.turn, (event: string, input: PaletteGestureInput | null) => this._stepGesture(event, input ?? {}));
    this._displayEvents = new EventDispatcher(host.turn, (event: string, input: PaletteDisplayInput | null) => this._stepDisplay(event, input ?? {}));
    this._currentPaletteGestureState = IDLE;
    this._currentPaletteDisplayState = HIDDEN;
    this._gesture = null;
    /** @purity non-pure */
    this._longPressTimer = new EventTimer(host.turn, () => this.dispatch("longPressElapsed"));
    this._gripTap = null;
    this._cornerFrame = 0;
    this._dueButtonStates = null; // Summary: The field shall hold how to work out the button states that were asked for while the palette was hidden, or null.
    this._lastBox = null;
    this._grip = null;
    this._buttons = new Map();
    this._openers = {}; // Summary: The field shall hold the opener button of each popover key.
    this._popovers = {};

    const mod = isApple ? L.modifier.apple : L.modifier.other;
    this._status = this._buildStatus();
    this._root = this._buildRoot(paletteRows(mod, isApple ? null : CONFIG.secondSaveAsKey.label));
    // Why: NE-2: Redo and Find are the code editor's only, so they stay out of the
    // palette in Markdown mode and its layout is as it was (setMode).
    this._codeButtons = [
      { id: "paletteRedo", command: "redo", label: L.redo(mod), icon: "redo", stateKey: "redo" },
      { id: "paletteFind", command: "find", label: L.find(mod), icon: "find", stateKey: null },
    ].map((item) => this._buildButton(item, null));

    for (const [key, def] of Object.entries(POPOVERS)) this._popovers[key] = this._buildPopover(def);

    const { turn } = host;
    this._onPointerMove = turn.entry((e: PointerEvent) => this._handlePointerMove(e));
    this._onPointerUp = turn.entry((e: PointerEvent) => this._handlePointerUp(e));
    this._onPointerCancel = turn.entry((e: PointerEvent) => this._handlePointerCancel(e));
    this._onDocumentPointerDown = turn.entry((e: PointerEvent) => this._handleDocumentPointerDown(e));
    /** Spec: INV-145. @purity non-pure */
    this._onDocumentClick = turn.entry((e: MouseEvent) => {
      if (isPointerlessClick(e)) this._closeSubPaletteForOutsideButton(e.target);
    });
    this._onDocumentKeyDown = turn.entry((e: KeyboardEvent) => this._handleDocumentKeyDown(e));
    this._onResize = turn.entry(() => this.dispatchDisplay("visibleAreaChanged"));
    const onPointerDown = turn.entry((e: PointerEvent) => this._handlePointerDown(e));
    const onContextMenu = turn.entry((e: Event) => e.preventDefault()); // Spec: INV-68.
    for (const el of this._containers()) {
      el.addEventListener("pointerdown", onPointerDown);
      el.addEventListener("contextmenu", onContextMenu);
    }
    // Spec: INV-68.
    // Why: The listener sits on the palette, not the grip: the grip press captures
    // the pointer on the palette, so the browser sends the dblclick there.
    this._root.addEventListener("dblclick", turn.entry(() => this.dispatch("gripDoubleClicked")));

    document.body.append(...this._containers());
  }

  // Section: semi-pure-mutable: public API (spec 3.2)

  /** @purity semi-pure-mutable */
  isShown(): boolean {
    return this._currentPaletteDisplayState !== HIDDEN;
  }

  /**
   * Spec: 11-f.
   * @purity semi-pure-mutable
   */
  openPopoverKey(): string | null {
    return this._findOpenPopoverKey();
  }

  /** Spec: INV-145 (9). @purity semi-pure-mutable */
  hasOpenSubPalette(): boolean {
    const key = this._findOpenPopoverKey();
    return key !== null && POPOVERS[key].isSubPalette === true;
  }

  /** Spec: 11-f. @purity semi-pure-mutable */
  isSubPaletteKept(): boolean {
    return this.hasOpenSubPalette() || this._currentPaletteDisplayState.startsWith("minimizedWith");
  }

  /**
   * Spec: 11-f.
   * @purity semi-pure-mutable
   */
  isMinimized(): boolean {
    return this._currentPaletteDisplayState.startsWith(MINIMIZED);
  }

  /**
   * Spec: INV-36.
   * @purity semi-pure-mutable
   */
  isPaletteNode(node: Node | null): boolean {
    return Boolean(node) && this._containers().some((el) => el.contains(node));
  }

  // Section: semi-pure-mutable: 11-d actions and guards

  /** @purity semi-pure-mutable */
  _isGestureGuardTrue(guard: string, input: PaletteGestureFull): boolean {
    switch (guard) {
      case "hasMovedBeyondThreshold":
        return isBeyondDragThreshold((this._gesture as PaletteGesture).start, input);
      case "isPaletteButton":
        return this._root.contains((this._gesture as PaletteGesture).button);
      case "isQuickSecondGripTap":
        return isQuickSecondGripTap(this._gripTap, this._gesture as PaletteGesture);
      case "isSecondMouseGripTap":
        // Why: The browser's dblclick (the OS double-click time) comes from any part of
        // the palette, so it counts only when both presses were mouse taps on the grip (ruling PD2).
        return this._gripTap?.pointerType === "mouse" && this._gripTap.count >= 2;
      default:
        throw new Error(`Unknown palette gesture guard: ${guard}`);
    }
  }

  /**
   * Spec: INV-116 (5).
   * Why: The code editor's [Save as] saves at once: its file has one kind.
   * @purity semi-pure-mutable
   */
  _opensPopover(button: HTMLElement, { popover, command }: PaletteButtonInfo): boolean {
    const isOpener = popover !== null && this._openers[popover] === button;
    return isOpener && !(command === "saveAs" && this._root.classList.contains(CODE_CLASS));
  }

  // Section: semi-pure-mutable: 11-f actions

  /**
   * @purity semi-pure-mutable
   * @returns the popover key of a display state
   */
  _popoverKeyOf(state: string): string | null {
    return Object.keys(POPOVERS).find((key) => POPOVERS[key].openState === state) ?? null;
  }

  /** @purity semi-pure-mutable */
  _findOpenPopoverKey(): string | null {
    return this._popoverKeyOf(this._currentPaletteDisplayState);
  }

  // Section: semi-pure-mutable: pointer (11-d)

  /** @purity semi-pure-mutable */
  _buttonAt(node: EventTarget | null): HTMLButtonElement | null {
    const button = node instanceof Element ? node.closest("button") : null;
    return button && this._buttons.has(button) ? button : null;
  }

  // Section: semi-pure-mutable: layout

  // Spec: INV-32, INV-37.

  /** @purity semi-pure-mutable */
  _containers(): HTMLElement[] {
    return [this._root, ...Object.values(this._popovers)];
  }

  /**
   * @purity semi-pure-mutable
   */
  _position() {
    const rect = this._root.getBoundingClientRect();
    return { left: rect.left, top: rect.top };
  }

  // Section: non-pure: public API (spec 3.2)

  /**
   * Spec: INV-32, 3.3.
   * Summary: The method shall ask for the palette and return at once; the palette shows as the next piece of the turn.
   * @param failed - runs when the palette could not be shown, and is then hidden still
   * @purity non-pure
   */
  show(failed?: () => void) {
    this._displayEvents.post("paletteShown", {}, undefined, failed);
  }

  /**
   * Spec: 3.3.
   * Summary: The method shall ask the palette to go and return at once; the palette goes as the next piece of the turn.
   * @param failed - runs when the palette could not be hidden, and is then shown still
   * @purity non-pure
   */
  hide(failed?: () => void) {
    this._displayEvents.post("paletteHidden", {}, undefined, failed);
  }

  /**
   * Spec: 5.15.5, 11-f.
   * Summary: The method shall read a missing key as false, and mark the pressed alignment button for alignment (aria-pressed).
   * @purity non-pure
   */
  setButtonStates(states: PaletteButtonStates) {
    this._dueButtonStates = null;
    for (const [button, info] of this._buttons) {
      info.isEnabled = info.stateKey === null || Boolean((states as Record<string, unknown>)[info.stateKey]);
      const canClose = button.getAttribute("aria-expanded") === "true";
      setAttributeIfChanged(button, "aria-disabled", String(!info.isEnabled && !canClose));
      if (info.command === "alignColumn") setAttributeIfChanged(button, "aria-pressed", String(states.alignment === info.arg));
    }
  }

  /**
   * Spec: INV-51, 5.15.5.
   * Summary: The method shall show the button states that createStates works out, and while the palette is hidden work out nothing and remember it until the palette shows.
   * Why: So no caller asks whether the palette is shown, and a palette that comes back never shows the states of before.
   * @purity non-pure
   */
  followButtonStates(createStates: () => PaletteButtonStates) {
    if (this.isShown()) this.setButtonStates(createStates());
    else this._dueButtonStates = createStates;
  }

  /** @purity non-pure */
  _showDueButtonStates() {
    if (this._dueButtonStates) this.followButtonStates(this._dueButtonStates);
  }

  /** @purity non-pure */
  setStatusText(text: string) {
    if (this._status.textContent === text) return;
    this._status.textContent = text;
    if (!this.isShown() || this._cornerFrame) return;
    // Spec: INV-32, PRT-U16.
    // Why: The text can change the size of the shown palette (an empty document
    // gets its status right after show), and the bottom-right corner keeps its margin.
    // Why: The check runs in the next frame, when the layout is done anyway, because
    // reading it here, inside a commit, forced a layout of the whole preview.
    /** @purity non-pure */
    this._cornerFrame = nextFrame(this.host.turn.entry(() => {
      this._cornerFrame = 0;
      this._keepCorner();
    }));
  }

  /**
   * Spec: INV-68.
   * @purity non-pure
   */
  setUnsaved(isUnsaved: boolean) {
    this._root.classList.toggle(UNSAVED_CLASS, isUnsaved);
  }

  /**
   * Spec: INV-116 (4).
   * Summary: The method shall show that the print window is still to come (style.css gives the page the cursor of a wait).
   * @purity non-pure
   */
  showWaiting(isWaiting: boolean) {
    const opener = this._openers.saveAs;
    if (isWaiting) opener.setAttribute("aria-busy", "true");
    else opener.removeAttribute("aria-busy");
    document.body.classList.toggle(PRINT_AWAITED_CLASS, isWaiting);
  }

  /**
   * Spec: INV-85 (4), 11-f.
   * Why: Owner ruling NE-2 decided the buttons of the code editor's palette.
   * @purity non-pure
   */
  setMode(mode: "markdown" | "code") {
    const isCode = mode === "code";
    if (isCode === this._root.classList.contains(CODE_CLASS)) return;
    this.dispatchDisplay("closePanelRequested");
    this._root.classList.toggle(CODE_CLASS, isCode);
    // Spec: INV-116 (5).
    // Why: The code editor's [Save as] opens nothing, so it does not say that it could.
    if (isCode) this._openers.saveAs.removeAttribute("aria-expanded");
    else this._openers.saveAs.setAttribute("aria-expanded", "false");
    let save: HTMLElement | null = null;
    let undo: HTMLElement | null = null;
    for (const [button, { command }] of this._buttons) {
      if (!this._root.contains(button)) continue;
      button.hidden = isCode && !CODE_COMMANDS.has(command);
      if (command === "save") save = button;
      if (command === "undo") undo = button;
    }
    const [firstRow, secondRow] = this._rows;
    const saveAs = this._openers.saveAs;
    if (isCode) {
      firstRow.append(save!, saveAs, undo!, ...this._codeButtons);
    } else {
      secondRow.append(undo!, save!, saveAs);
      for (const button of this._codeButtons) button.remove();
    }
  }

  /**
   * Spec: 11-d, 3.3.
   * Summary: The method shall queue the event and return at once.
   * @purity non-pure
   * @param input -
   *   A press (the *Pressed events) always carries pointerType and time
   *   (performance.now()); _handlePointerDown fills them in.
   */
  dispatch(event: string, input: PaletteGestureInput = {}) {
    if (!paletteGestureStateMachine[event]) throw new Error(`Unknown palette gesture event: ${event}`);
    this._gestureEvents.post(event, input);
  }

  /**
   * Spec: 11-f, 3.3.
   * Summary: The method shall queue the event and return at once.
   * @purity non-pure
   * @param input - the popover item (popoverItemRun)
   */
  dispatchDisplay(event: string, input: PaletteDisplayInput = {}) {
    if (!paletteDisplayStateMachine[event]) throw new Error(`Unknown palette display event: ${event}`);
    this._displayEvents.post(event, input);
  }

  /**
   * Spec: 11-d.
   * Summary: A "-" cell shall change nothing.
   * Why: An action that throws ends the gesture, because the next touch has another pointerId, so its events would be dropped until the palette is hidden.
   * @purity non-pure
   */
  _stepGesture(event: string, input: PaletteGestureInput) {
    const next = selectCell(paletteGestureStateMachine[event][this._currentPaletteGestureState], (guard) => this._isGestureGuardTrue(guard, input as PaletteGestureFull));
    if (!next) return;
    let to = IDLE;
    try {
      for (const action of next.actions) this._runGestureAction(action, input as PaletteGestureFull);
      if (next.to !== END) to = next.to;
    } finally {
      this._currentPaletteGestureState = to;
      if (to === IDLE) this._gesture = null;
    }
  }

  /**
   * Spec: 11-f.
   * Summary: A "-" cell shall change nothing.
   * Why: When the palette cannot be shown or hidden, it stays as it was, so that the edit mode (11-c paletteShowFailed, paletteHideFailed) fits what is on screen.
   * @purity non-pure
   */
  _stepDisplay(event: string, input: PaletteDisplayInput) {
    const from = this._currentPaletteDisplayState;
    const next = paletteDisplayStateMachine[event][from] as Transition | null;
    if (!next) return;
    this._currentPaletteDisplayState = next.to;
    try {
      for (const action of next.actions) this._runDisplayAction(action, { from, to: next.to, input });
    } catch (error) {
      if (event === "paletteShown" || event === "paletteHidden") this._undoMove(from);
      throw error;
    }
    // Why: The states are a piece of their own, so an error in them does not keep the palette hidden.
    if (this._dueButtonStates && this.isShown()) this.host.turn.add(() => this._showDueButtonStates());
    // Spec: 5.15.5.
    // Why: The host is told after the move, because it may set the button states of the open popover.
    const opened = this._popoverKeyOf(next.to);
    if (opened && opened !== this._popoverKeyOf(from)) this.host.turn.add(() => this.host.onPopoverOpened?.(opened));
  }

  /**
   * @param from - the state before the palette was to show or hide
   * @purity non-pure
   */
  _undoMove(from: string) {
    this._currentPaletteDisplayState = from;
    if (from === HIDDEN) {
      this._endEditLook();
      this._releaseListeners();
    } else {
      this._startEditLook();
    }
  }

  // Section: non-pure: 11-d actions and guards

  /** @purity non-pure */
  _runGestureAction(action: string, input: PaletteGestureFull) {
    switch (action) {
      case "capturePointer":
        this._capturePointer(input);
        break;
      case "rememberOffset": {
        const position = this._position();
        (this._gesture as PaletteGesture).offset = { x: input.x - position.left, y: input.y - position.top };
        break;
      }
      case "movePaletteClamped":
        this._placeAt(input.x - ((this._gesture as PaletteGesture).offset as { x: number; y: number }).x, input.y - ((this._gesture as PaletteGesture).offset as { x: number; y: number }).y);
        break;
      case "startLongPressTimer":
        this._longPressTimer.start(CONFIG.edit.paletteLongPressMs);
        break;
      case "cancelLongPressTimer":
        this._longPressTimer.stop();
        break;
      case "requestMinimizeToggle":
        this.dispatchDisplay("minimizeToggled");
        break;
      case "rememberGripTap":
        this._rememberGripTap(this._gesture as PaletteGesture);
        break;
      case "forgetGripTap":
        this._gripTap = null;
        break;
      case "runButtonCommand":
        this._runButton((this._gesture as PaletteGesture).button as HTMLElement);
        break;
      case "releasePointer":
        this._releasePointer();
        break;
      case "releaseListeners":
        this._releaseListeners();
        break;
      default:
        throw new Error(`Unknown palette gesture action: ${action}`);
    }
  }

  /** @purity non-pure */
  _capturePointer({ pointerId, button = null, el, x, y, pointerType, time }: PaletteGestureFull) {
    this._gesture = { pointerId, button, el, start: { x, y }, offset: null, pointerType, time };
    try {
      el.setPointerCapture?.(pointerId);
    } catch {
      // Why: An inactive pointer id (synthetic events) cannot be captured.
    }
  }

  /** @purity non-pure */
  _releasePointer() {
    try {
      this._gesture?.el.releasePointerCapture?.(this._gesture.pointerId);
    } catch {
      // Why: The pointer is already released, so there is nothing to release.
    }
  }

  /**
   * Summary: The method shall note a tap on the grip, and count the taps in a row with the same kind of pointer.
   * @purity non-pure
   */
  _rememberGripTap({ pointerType, time }: PaletteGesture) {
    const count = this._gripTap?.pointerType === pointerType ? this._gripTap.count + 1 : 1;
    this._gripTap = { pointerType, time, count };
  }

  /**
   * Spec: INV-34.
   * Why: The command moves other state machines, so it runs after this transition, still within the pointerup (INV-69).
   * @purity non-pure
   */
  _runButton(button: HTMLElement) {
    const info = this._buttons.get(button);
    if (!info || isPaletteButtonDisabled(button)) return;
    if (this._opensPopover(button, info)) {
      this.dispatchDisplay(POPOVERS[info.popover as string].runEvent);
    } else if (!this._root.contains(button)) {
      if (info.popover === this._findOpenPopoverKey()) {
        this.dispatchDisplay("popoverItemRun", { command: info.command, arg: info.arg });
      }
    } else {
      if (this.hasOpenSubPalette()) this.dispatchDisplay("closePanelRequested");
      this.host.turn.add(() => this.host.runCommand(info.command));
    }
  }

  // Section: non-pure: 11-f actions

  /** @purity non-pure */
  _runDisplayAction(
    action: string,
    { from, to, input }: { from: string; to: string; input: PaletteDisplayInput },
  ) {
    switch (action) {
      case "startEditLook":
        this._startEditLook();
        break;
      case "endEditLook":
        this._endEditLook();
        break;
      case "sendDisplayHidden":
        this.dispatch("displayHidden");
        break;
      case "placeAtBottomRight": {
        const rect = this._root.getBoundingClientRect();
        const margin = CONFIG.edit.paletteMarginPx;
        const view = readPaletteViewport();
        this._placeAt(view.right - rect.width - margin, view.bottom - rect.height - margin);
        break;
      }
      case "closePopover":
        this._setPopoverOpen(this._popoverKeyOf(from), false);
        break;
      case "openPopover":
        this._setPopoverOpen(this._popoverKeyOf(to), true);
        break;
      case "restoreExpandedLayout":
        this._root.classList.remove(MINIMIZED_CLASS);
        break;
      case "keepGripPosition": {
        // Why: The layout switches between the minimized and the expanded one of the
        // next state, then the palette moves so that the grip stays where it was.
        const gripBefore = (this._grip as HTMLElement).getBoundingClientRect();
        this._root.classList.toggle(MINIMIZED_CLASS, this.isMinimized());
        const after = (this._grip as HTMLElement).getBoundingClientRect();
        const position = this._position();
        this._placeAt(position.left + gripBefore.left - after.left, position.top + gripBefore.top - after.top);
        break;
      }
      case "clampIntoViewport": {
        const position = this._position();
        this._placeAt(position.left, position.top);
        break;
      }
      case "runItemCommand":
        this.host.turn.add(() => this.host.runCommand(input.command as string, input.arg));
        break;
      default:
        throw new Error(`Unknown palette display action: ${action}`);
    }
  }

  /**
   * Spec: INV-41, INV-49.
   * Summary: The method shall give the page the look of the edit mode, put the palette on it, and listen to the presses, keys and sizes of the page.
   * @purity non-pure
   */
  _startEditLook() {
    document.body.classList.add("edit-mode");
    this._root.hidden = false;
    document.addEventListener("pointermove", this._onPointerMove);
    document.addEventListener("pointerup", this._onPointerUp);
    document.addEventListener("pointercancel", this._onPointerCancel);
    document.addEventListener("pointerdown", this._onDocumentPointerDown, true);
    document.addEventListener("click", this._onDocumentClick, true);
    document.addEventListener("keydown", this._onDocumentKeyDown, true);
    window.addEventListener("resize", this._onResize);
    window.visualViewport?.addEventListener("resize", this._onResize);
    window.visualViewport?.addEventListener("scroll", this._onResize);
  }

  /** @purity non-pure */
  _endEditLook() {
    cancelFrame(this._cornerFrame);
    this._cornerFrame = 0;
    this._root.hidden = true;
    document.body.classList.remove("edit-mode");
  }

  /** @purity non-pure */
  _releaseListeners() {
    document.removeEventListener("pointermove", this._onPointerMove);
    document.removeEventListener("pointerup", this._onPointerUp);
    document.removeEventListener("pointercancel", this._onPointerCancel);
    document.removeEventListener("pointerdown", this._onDocumentPointerDown, true);
    document.removeEventListener("click", this._onDocumentClick, true);
    document.removeEventListener("keydown", this._onDocumentKeyDown, true);
    window.removeEventListener("resize", this._onResize);
    window.visualViewport?.removeEventListener("resize", this._onResize);
    window.visualViewport?.removeEventListener("scroll", this._onResize);
  }

  /** @purity non-pure */
  _setPopoverOpen(key: string | null, open: boolean) {
    if (!key) return;
    const el = this._popovers[key];
    el.hidden = !open;
    // Why: The papers open from .pdf, whose box is closed then, so [Save as] stands for both boxes.
    const openers = key === "paper" ? [this._openers.paper, this._openers.saveAs] : [this._openers[key]];
    for (const opener of openers) opener.setAttribute("aria-expanded", String(open));
    if (POPOVERS[key].isSubPalette) {
      const opener = this._openers[key];
      const wasDisabled = this._buttons.get(opener)?.isEnabled === false;
      setAttributeIfChanged(opener, "aria-disabled", String(wasDisabled && !open));
      if (open) {
        const { left, top } = this._position();
        this._placeAt(left, top);
      }
    } else if (open) this._placePopover(el);
  }

  // Section: non-pure: pointer (11-d)

  /** @purity non-pure */
  _handlePointerDown(e: PointerEvent) {
    e.preventDefault(); // Spec: INV-36.
    if (!this.isShown() || e.button !== 0) return;
    const inPopover = e.currentTarget !== this._root;
    const button = this._buttonAt(e.target);
    const input = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      button,
      el: (button ?? e.currentTarget) as Element,
      pointerType: e.pointerType || "mouse",
      time: performance.now(),
    };
    let event;
    if (button && !isPaletteButtonDisabled(button)) event = "enabledButtonPressed";
    else if (button) event = inPopover ? "disabledPopoverButtonPressed" : "disabledButtonPressed";
    else if (inPopover) event = "popoverGapPressed";
    else event = (this._grip as HTMLElement).contains(e.target as Node | null) ? "gripPressed" : "gapPressed";
    this.dispatch(event, input);
  }

  /** @purity non-pure */
  _handlePointerMove(e: PointerEvent) {
    const input = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
    if (this._currentPaletteGestureState === IDLE) {
      this.dispatch("pointerMoved", input);
      return;
    }
    if (e.pointerId !== (this._gesture as PaletteGesture).pointerId) return;
    // Why: The press is outside the button by coordinates, not by pointerleave, because of the pointer capture.
    const left = this._currentPaletteGestureState === PRESS && !isInsideBox((this._gesture as PaletteGesture).button as HTMLElement, e);
    this.dispatch(left ? "pointerLeftPressedButton" : "pointerMoved", input);
  }

  /** @purity non-pure */
  _handlePointerUp(e: PointerEvent) {
    if (this._currentPaletteGestureState !== IDLE && e.pointerId !== (this._gesture as PaletteGesture).pointerId) return;
    const inside = this._currentPaletteGestureState === PRESS && isInsideBox((this._gesture as PaletteGesture).button as HTMLElement, e);
    this.dispatch(inside ? "pointerReleasedInsideButton" : "pointerReleased");
  }

  /** @purity non-pure */
  _handlePointerCancel(e: PointerEvent) {
    if (this._currentPaletteGestureState !== IDLE && e.pointerId !== (this._gesture as PaletteGesture).pointerId) return;
    this.dispatch("pointerCanceled");
  }

  /** @purity non-pure */
  _handleDocumentPointerDown(e: PointerEvent) {
    if (this.isPaletteNode(e.target as Node | null)) return;
    // Spec: INV-68.
    // Why: The gesture machine gets the event too, because a press anywhere but the grip breaks a grip double tap.
    this.dispatch("pointerPressedOutsidePalette");
    this.dispatchDisplay("pointerPressedOutsidePalette");
    if (e.button === 0) this._closeSubPaletteForOutsideButton(e.target);
  }

  /** Spec: INV-145. @purity non-pure */
  _closeSubPaletteForOutsideButton(target: EventTarget | null) {
    if (!this.isSubPaletteKept()) return;
    const button = target instanceof Element ? target.closest("button") : null;
    const isOutsideButton = button && !this.isPaletteNode(button) && !button.closest("#preview");
    if (isOutsideButton) this.dispatchDisplay("closePanelRequested");
  }

  /**
   * Spec: INV-14 (3), INV-53, 5.11.
   * Why: Esc is left alone during IME composition, because it cancels the conversion there.
   * Why: The repeat must be consumed even after the menu closes, so it cannot dismiss the next layer.
   * @purity non-pure
   */
  _handleDocumentKeyDown(e: KeyboardEvent) {
    if (e.key !== "Escape" || isImeKey(e)) return;
    const key = this._findOpenPopoverKey();
    const isMenuOpen = key !== null && !POPOVERS[key].isSubPalette;
    if (!e.repeat && !isMenuOpen) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) this.dispatchDisplay("popoverEscapePressed");
  }

  // Section: non-pure: layout

  /**
   * Why: The size may have changed since the last placement, so the bottom-right corner is kept where that placement left it.
   * @purity non-pure
   */
  _keepCorner() {
    const last = this._lastBox;
    if (!this.isShown() || !last) return;
    const rect = this._root.getBoundingClientRect();
    if (rect.width === last.width && rect.height === last.height) return;
    this._placeAt(last.right - rect.width, last.bottom - rect.height);
  }

  /** @purity non-pure */
  _placeAt(left: number, top: number) {
    const rect = this._root.getBoundingClientRect();
    const view = readPaletteViewport();
    const x = clamp(left, view.left, view.right - rect.width);
    const y = clamp(top, view.top, view.bottom - rect.height);
    this._root.style.left = `${x}px`;
    this._root.style.top = `${y}px`;
    const right = x + rect.width;
    const bottom = y + rect.height;
    this._lastBox = { width: rect.width, height: rect.height, right, bottom };
    const key = this._findOpenPopoverKey();
    if (!key) return;
    const panel = this._popovers[key];
    if (panel.hidden) return;
    if (POPOVERS[key].isSubPalette) {
      placeSubPalette(panel, { left: x, top: y, right, bottom }, view, POPOVER_GAP_PX);
    } else this._placePopover(panel);
  }

  /** @purity non-pure */
  _placePopover(popover: HTMLElement) {
    const paletteRect = this._root.getBoundingClientRect();
    const popoverRect = popover.getBoundingClientRect();
    let left = paletteRect.right + POPOVER_GAP_PX;
    let { top } = paletteRect;
    if (left + popoverRect.width > window.innerWidth) left = paletteRect.left - POPOVER_GAP_PX - popoverRect.width;
    // Spec: INV-37 (3).
    if (left < 0) {
      left = paletteRect.right - popoverRect.width;
      top = paletteRect.top - POPOVER_GAP_PX - popoverRect.height;
      if (top < 0) top = paletteRect.bottom + POPOVER_GAP_PX;
    }
    popover.style.left = `${clamp(left, 0, window.innerWidth - popoverRect.width)}px`;
    popover.style.top = `${clamp(top, 0, window.innerHeight - popoverRect.height)}px`;
  }

  // Section: non-pure: building

  /**
   * Summary: The method shall return the palette with its rows and the status line under them, hidden.
   * @purity non-pure
   */
  _buildRoot(rows: Array<Array<PaletteItem | "grip">>): HTMLDivElement {
    const root = document.createElement("div");
    root.id = "editPalette";
    root.className = "edit-palette";
    root.setAttribute("role", "toolbar");
    root.setAttribute("aria-label", L.root);
    root.style.position = "fixed";
    root.hidden = true;
    this._rows = rows.map((items) => this._buildRow(items));
    root.append(...this._rows, this._status);
    return root;
  }

  /** @purity non-pure */
  _buildStatus(): HTMLDivElement {
    const status = document.createElement("div");
    status.id = "paletteStatus";
    status.className = "edit-palette-status";
    status.setAttribute("aria-live", "polite");
    return status;
  }

  /** @purity non-pure */
  _buildRow(items: Array<PaletteItem | "grip">): HTMLElement {
    const rowEl = document.createElement("div");
    rowEl.className = "edit-palette-row";
    for (const item of items) {
      if (item === "grip") {
        const grip = document.createElement("div");
        grip.id = "paletteGrip";
        grip.className = "edit-palette-grip";
        grip.title = L.grip;
        grip.setAttribute("aria-label", grip.title);
        grip.innerHTML = ICONS.grip;
        this._grip = grip;
        rowEl.appendChild(grip);
        continue;
      }
      rowEl.appendChild(this._buildButton(item, null));
    }
    return rowEl;
  }

  /**
   * @param popover - the popover that holds the button; null: the palette holds it
   * @purity non-pure
   */
  _buildButton(item: PaletteItem, popover: string | null): HTMLButtonElement {
    const button = createButton(item.id, item.label, item.icon ? ICONS[item.icon] : item.label);
    if (!item.icon) button.classList.add("edit-palette-text");
    const isEnabled = item.stateKey === null;
    button.setAttribute("aria-disabled", String(!isEnabled));
    if (item.command === "alignColumn") button.setAttribute("aria-pressed", "false");
    this._buttons.set(button, { command: item.command, arg: item.arg, stateKey: item.stateKey, popover: item.popover ?? popover, isEnabled });
    if (item.popover) {
      this._openers[item.popover] = button;
      button.insertAdjacentHTML("beforeend", ICONS.submenu);
      // Why: Only aria-expanded is set: aria-haspopup="true" means a menu, and the
      // popover is a toolbar.
      button.setAttribute("aria-expanded", "false");
    }
    return button;
  }

  /** @purity non-pure */
  _buildPopover(def: PopoverDef): HTMLElement {
    const popover = document.createElement("div");
    popover.id = def.id;
    popover.className = "edit-palette-popover";
    if (def.isSubPalette) popover.classList.add("edit-palette-sub-palette");
    popover.setAttribute("role", "toolbar"); // Spec: INV-14.
    popover.setAttribute("aria-label", def.label);
    popover.style.position = "fixed";
    popover.hidden = true;
    const key = Object.keys(POPOVERS).find((k) => POPOVERS[k] === def) as string;
    if (def.rows) popover.classList.add("edit-palette-popover-rows");
    for (const items of def.rows ?? [def.items as PaletteItem[]]) {
      let parent = popover;
      if (def.rows) {
        parent = document.createElement("div");
        parent.className = "edit-palette-popover-row";
        popover.appendChild(parent);
      }
      for (const item of items) {
        const button = this._buildButton(item, key);
        if (item.icon === "colorSwatch") button.classList.add("edit-palette-swatch", `edit-palette-swatch-${item.arg}`);
        parent.appendChild(button);
      }
    }
    return popover;
  }
}
