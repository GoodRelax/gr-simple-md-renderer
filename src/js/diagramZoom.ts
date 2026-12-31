// Spec: SC-11.
// Summary: The module shall compute the scale of a diagram and the styles for it.

type ZoomLimits = { step: number; min: number; max: number };

type ZoomStyle = { maxWidth: string; width: string; height: string; flexShrink: string };

/**
 * Summary: The function shall return the scale one step in or out from the current one, kept inside the limits and rounded to hundredths.
 * @param direction - +1 = zoom in, -1 = zoom out
 * @purity pure
 */
export function nextZoomScale(current: number, direction: number, limits: ZoomLimits): number {
  const raw = current + direction * limits.step;
  return Math.round(Math.max(limits.min, Math.min(limits.max, raw)) * 100) / 100;
}

/**
 * Summary: The function shall return the styles of a diagram at the scale, or null when a scale other than 1 has no base width.
 * @purity pure
 */
export function zoomStyle(
  scale: number,
  baseWidth: number | null,
  origMaxWidth: string | null,
  tagName: string,
): ZoomStyle | null {
  if (scale === 1.0) {
    return { maxWidth: origMaxWidth ?? (tagName === "IMG" ? "100%" : ""), width: "", height: "", flexShrink: "" };
  }
  if (baseWidth === null) return null;
  return { maxWidth: "none", width: `${Math.round(baseWidth * scale)}px`, height: "auto", flexShrink: "0" };
}
