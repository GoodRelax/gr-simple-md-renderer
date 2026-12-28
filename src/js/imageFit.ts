// Spec: INV-117, 5.25.
// Summary: The module shall calculate the drawn width and the steps of image zoom.

type ZoomLimits = { min: number; max: number; step: number; imageSteps: number };

type ImageZoomRange = {
  baseWidth: number;
  upperWidth: number;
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
export function isImageFitLimited(drawnWidth: number, writtenWidth: number, naturalWidth: number): boolean {
  return drawnWidth > 0 && drawnWidth + 1 < Math.min(writtenWidth, naturalWidth);
}

/** Spec: INV-117. @purity pure */
export function imageZoomRange(baseWidth: number, naturalWidth: number, limits: ZoomLimits): ImageZoomRange {
  return {
    baseWidth,
    upperWidth: Math.max(baseWidth * limits.max, naturalWidth),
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
  if (step === range.lowerStep) return range.baseWidth * range.lowerScale;
  if (step === range.upperStep) return range.upperWidth;
  if (step < 0) return range.baseWidth * (1 + step * range.lowerScaleStep);
  return range.baseWidth + (range.upperWidth - range.baseWidth) * step / range.upperStep;
}
