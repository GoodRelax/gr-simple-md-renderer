// Spec: INV-117, 5.25.
// Summary: The module shall calculate the drawn width and the steps of image zoom.

type ZoomLimits = { min: number; max: number; step: number; imageSteps: number };

type ImageZoomRange = {
  baseWidthPx: number;
  upperWidthPx: number;
  upperStep: number;
  lowerStep: number;
  lowerScale: number;
  lowerScaleStep: number;
};

/** Spec: INV-117. @purity pure */
export function drawnImageWidth(boxWidth: number, boxHeight: number, naturalWidth: number, naturalHeight: number): number {
  if (naturalHeight <= 0) return 0;
  return Math.min(boxWidth, boxHeight * naturalWidth / naturalHeight);
}

/** Spec: INV-117. @purity pure */
export function isImageFitLimited(drawnWidthPx: number, uncappedWidthPx: number, naturalWidthPx: number): boolean {
  return drawnWidthPx > 0 && drawnWidthPx + 1 < Math.min(uncappedWidthPx, naturalWidthPx);
}

/** Spec: INV-117. @purity pure */
export function imageZoomRange(baseWidthPx: number, naturalWidthPx: number, limits: ZoomLimits): ImageZoomRange {
  return {
    baseWidthPx,
    upperWidthPx: Math.max(baseWidthPx * limits.max, naturalWidthPx),
    upperStep: limits.imageSteps,
    lowerStep: -Math.round((1 - limits.min) / limits.step),
    lowerScale: limits.min,
    lowerScaleStep: limits.step,
  };
}

/** Spec: INV-117. @purity pure */
export function nextImageZoomStep(step: number, direction: -1 | 1, range: ImageZoomRange): number {
  return Math.max(range.lowerStep, Math.min(range.upperStep, step + direction));
}

/** Spec: INV-117. @purity pure */
export function imageWidthAtStep(step: number, range: ImageZoomRange): number {
  if (step === range.lowerStep) return range.baseWidthPx * range.lowerScale;
  if (step === range.upperStep) return range.upperWidthPx;
  if (step < 0) return range.baseWidthPx * (1 + step * range.lowerScaleStep);
  return range.baseWidthPx + (range.upperWidthPx - range.baseWidthPx) * step / range.upperStep;
}
