// Spec: INV-117.
import { describe, expect, it } from "vitest";
import { CONFIG } from "../js/config.ts";
import { drawnImageWidth, imageWidthAtStep, imageZoomRange, isImageFitLimited, nextImageZoomStep } from "../js/imageFit.ts";

describe("Image fit and zoom arithmetic", () => {
  it.each([
    [960, 480, 2400, 1200, 960],
    [960, 706, 1000, 3000, 235.333333],
    [300, 200, 300, 200, 300],
    [960, 706, 1000, 8000, 88.25],
  ])("AT-IFT-20 should measure the drawn width in a %i by %i box for a %i by %i image", (boxWidth, boxHeight, naturalWidth, naturalHeight, expected) => {
    expect(drawnImageWidth(boxWidth, boxHeight, naturalWidth, naturalHeight)).toBeCloseTo(expected, 5);
  });

  it("AT-IFT-21 should distinguish fitting from written sizes and subpixel differences", () => {
    expect(isImageFitLimited(960, 1600, 2400)).toBe(true);
    expect(isImageFitLimited(200, 200, 512)).toBe(false);
    expect(isImageFitLimited(959.25, 960, 2400)).toBe(false);
    expect(isImageFitLimited(0, 2400, 2400)).toBe(false);
  });

  it("AT-IFT-22 should use equal positive steps and clamp both ends", () => {
    const usual = imageZoomRange(960, 2400, CONFIG.zoom);
    const wide = imageZoomRange(960, 6000, CONFIG.zoom);
    const tall = imageZoomRange(88.25, 1000, CONFIG.zoom);
    expect(imageWidthAtStep(1, usual)).toBe(1056);
    expect(imageWidthAtStep(-1, usual)).toBe(864);
    expect(imageWidthAtStep(nextImageZoomStep(-5, -1, usual), usual)).toBe(480);
    expect(imageWidthAtStep(nextImageZoomStep(40, 1, wide), wide)).toBe(6000);
    expect(imageWidthAtStep(nextImageZoomStep(1, -1, wide), wide)).toBe(960);
    expect(imageWidthAtStep(1, tall)).toBeCloseTo(111.04375, 5);
  });
});
