// Spec: 5.15.3, INV-74, INV-144.
// Why: Each button inlines its SVG so an ID in the document cannot change the drawing.

const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';

export const paletteIcons: Readonly<Record<string, string>> = Object.freeze({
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
});

export const blockRangeIcons = Object.freeze({
  delete: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/></svg>`,
  cut: `<svg viewBox="0 0 24 24" ${STROKE}><circle cx="6.5" cy="17.5" r="3"/><circle cx="17.5" cy="17.5" r="3"/><path d="M8.6 15.4L19 3.5M15.4 15.4L5 3.5"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="8.5" y="8" width="11.5" height="13" rx="1.5"/><path d="M15.5 8V4.5A1.5 1.5 0 0 0 14 3H5.5A1.5 1.5 0 0 0 4 4.5V15a1.5 1.5 0 0 0 1.5 1.5h3"/></svg>`,
  check: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M5 12.5l4.5 4.5L19 7.5" stroke-width="2.2"/></svg>`,
});

/** @purity pure */
const edgeIcon = (path: string) => `<svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 16 16" fill="currentColor"><path d="${path}"/></svg>`;

export const indexEdgeIcons = Object.freeze({
  top: edgeIcon("M1 2h14v2H1z M1 14l7-8 7 8z"),
  bottom: edgeIcon("M1 2h14l-7 8z M1 12h14v2H1z"),
});
