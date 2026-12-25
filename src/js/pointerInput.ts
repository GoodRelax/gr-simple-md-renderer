// Spec: INV-29.
// Summary: The module shall tell a press from a drag, a click without a pointer, what keeps a press for itself, and what the pointers of the device allow.

import { CONFIG } from "./config.ts";

/**
 * Spec: INV-29, INV-68, INV-74 (2).
 * Why: Every tap versus drag (opening a block, the palette's grip, the release
 * of a block range drag, the diagram pan) uses this one rule, so the rule is in one place; each caller
 * decides whether a move that went past and came back still counts.
 * @purity pure
 * @param from - where the press started
 * @param to - where the pointer is now
 */
export function isBeyondDragThreshold(from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) > CONFIG.pan.activationThresholdPx;
}

/**
 * Spec: INV-30, 3.5.
 * Summary: The function shall return true for the click that Enter, Space or a script makes, and false for the click of a mouse, a finger or a pen.
 * Why: Firefox gives Enter on a link the detail 1 of a real press, and only its pointerType is empty (measured 2026-12-21). An old browser whose click has no pointerType at all is judged by the detail alone.
 * @purity pure
 */
export function isPointerlessClick(e: MouseEvent): boolean {
  return e.detail === 0 || (e as PointerEvent).pointerType === "";
}

/**
 * Spec: INV-16, INV-16b.
 * @purity pure
 * @param pointers - "(pointer: fine)"
 *   and "(any-pointer: coarse)" matched
 */
export function enabledDiagramControls(
  { fine, anyCoarse }: { fine: boolean; anyCoarse: boolean },
): { zoomAndCopy: boolean; pan: boolean } {
  return { zoomAndCopy: fine, pan: fine && !anyCoarse };
}

/**
 * Summary: The function shall tell whether the press became a drag: the point is past the threshold, or an earlier move was (BlockEditController looks at the release only).
 * @purity pure
 */
export function isDragFrom(press: { x: number; y: number; isDrag: boolean }, point: { clientX: number; clientY: number }): boolean {
  return press.isDrag || isBeyondDragThreshold(press, { x: point.clientX, y: point.clientY });
}

// Spec: INV-29.
// Why: The list is kept as written in the spec, because user HTML may contain the same classes and roles, and they stay excluded; the editor and the palette are recognized by reference.
// Why: A text field works by the press (it takes the focus), the others by the click that follows it (INV-30).
export const CLICK_CONTROL_SELECTOR = "a, button, summary, [role=button], .external-image-placeholder, .plantuml-pending, .diagram-copy-btn";

export const OPEN_EXCLUDED_SELECTOR = `${CLICK_CONTROL_SELECTOR}, input, textarea, select`;
