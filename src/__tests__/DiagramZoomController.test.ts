import { describe, it, expect } from "vitest";
import DiagramZoomController from "../js/classes/DiagramZoomController.ts";
import { CONFIG } from "../js/config.ts";
import { nextZoomScale, zoomStyle } from "../js/diagramZoom.ts";

const limits = { step: 0.1, min: 0.5, max: 2 };

describe("AT-DZC-01 the zoom rules are pure functions (FS-09, R7 functional core)", () => {
  it("should go one step in or out, rounded to hundredths and kept inside the limits", () => {
    expect(nextZoomScale(1.1, 1, limits)).toBe(1.2);
    expect(nextZoomScale(1, -1, limits)).toBe(0.9);
    expect(nextZoomScale(2, 1, limits)).toBe(2);
    expect(nextZoomScale(0.5, -1, limits)).toBe(0.5);
  });

  it("should give the styles back at scale 1, and set the width from the base width at another scale", () => {
    const cleared = { width: "", height: "", flexShrink: "" };
    expect(zoomStyle(1, 200, "", "IMG")).toEqual({ ...cleared, maxWidth: "" });
    expect(zoomStyle(1, null, null, "IMG")).toEqual({ ...cleared, maxWidth: "100%" });
    expect(zoomStyle(1, null, null, "svg")).toEqual({ ...cleared, maxWidth: "" });
    expect(zoomStyle(1.5, 200, "", "svg")).toEqual({ maxWidth: "none", width: "300px", height: "auto", flexShrink: "0" });
    expect(zoomStyle(1.5, 201, "", "svg")?.width).toBe("302px");
    expect(zoomStyle(1.5, null, "", "svg")).toBeNull();
  });

  it("should write the styles when a diagram is zoomed, and give its own styles back when it is zoomed to 1.0 again", () => {
    const controller = new DiagramZoomController(document.createElement("div"));
    const image = document.createElement("img");
    image.style.maxWidth = "80%";
    image.getBoundingClientRect = () => ({ width: 201 }) as DOMRect;
    const styles = () => [image.style.maxWidth, image.style.width, image.style.height, image.style.flexShrink];

    controller.zoom(image, 1);
    expect(styles()).toEqual(["none", `${Math.round(201 * (1 + CONFIG.zoom.step))}px`, "auto", "0"]);
    controller.zoom(image, -1);
    expect(styles()).toEqual(["80%", "", "", ""]);
  });
});
