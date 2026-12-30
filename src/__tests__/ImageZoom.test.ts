// Spec: INV-14, INV-16, INV-16b, INV-19, INV-29, INV-117.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DiagramPanController from "../js/classes/DiagramPanController.ts";
import DiagramZoomController from "../js/classes/DiagramZoomController.ts";
import ImageZoom from "../js/classes/ImageZoom.ts";
import ImageZoomControls from "../js/classes/ImageZoomControls.ts";
import { confineElement } from "../js/documentConfine.ts";
import { keydown } from "./helpers/editDom.ts";

let preview: HTMLElement | null = null;
let zoom: ImageZoom | null = null;
let finePointer: PointerQuery | null = null;
const imageLayouts = new WeakMap<Element, [number, number]>();

beforeEach(
  /** Spec: INV-117. @purity non-pure */
  () => {
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      /** Spec: INV-117. @purity semi-pure-mutable */
      (element, pseudo) => {
        const layout = imageLayouts.get(element);
        if (!layout) return computed(element, pseudo);
        const [width, height] = layout;
        return { width: `${width}px`, height: `${height}px`, boxSizing: "content-box" } as CSSStyleDeclaration;
      },
    );
  },
);

afterEach(
  /** Spec: INV-117. @purity non-pure */
  () => {
    finePointer?.change(false);
    zoom?.dispose();
    preview?.remove();
    finePointer = null;
    zoom = null;
    preview = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  },
);

function mount() {
  const root = document.createElement("div");
  document.body.append(root);
  preview = root;
  return root;
}

/** Spec: INV-117. @purity non-pure */
function picture(parent: HTMLElement, natural: [number, number] = [2400, 1200], drawn: [number, number] = [960, 480]) {
  const image = document.createElement("img");
  Object.defineProperties(image, {
    naturalWidth: { value: natural[0] },
    naturalHeight: { value: natural[1] },
    offsetWidth: { value: Math.round(drawn[0]) },
  });
  imageLayouts.set(image, drawn);
  parent.append(image);
  return image;
}

function wheel(target: EventTarget, deltaY = -1, ctrlKey = true) {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey, deltaY });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function doubleClick(target: EventTarget) {
  return !target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
}

function mouse(target: EventTarget, type: string, x: number, y: number, buttons: number) {
  return target.dispatchEvent(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX: x, clientY: y, buttons, detail: 1,
  }));
}

const frameWidth = (image: HTMLImageElement) =>
  image.closest<HTMLElement>(".grsmd-image-zoom-frame")?.style.getPropertyValue("--grsmd-image-zoom-width") ?? "";

/** Spec: INV-117. @purity non-pure */
function imageResizeEvents() {
  const observed = new Set<Element>();
  let deliver: ((entries: { target: Element }[]) => void) | null = null;
  vi.stubGlobal("ResizeObserver", class {
    /** Spec: INV-117. @purity non-pure */
    constructor(callback: NonNullable<typeof deliver>) { deliver = callback; }
    /** Spec: INV-117. @purity non-pure */
    observe(target: Element) { observed.add(target); }
    /** Spec: INV-117. @purity non-pure */
    unobserve(target: Element) { observed.delete(target); }
    /** Spec: INV-117. @purity non-pure */
    disconnect() { observed.clear(); }
  });
  /** Spec: INV-117. @purity non-pure */
  const notify = (target: Element) => {
    if (observed.has(target)) deliver?.([{ target }]);
  };
  return { observed, notify };
}

class PointerQuery extends EventTarget {
  declare matches: boolean;

  /** Spec: INV-16, INV-16b. @purity non-pure */
  constructor(matches: boolean) {
    super();
    this.matches = matches;
  }

  /** Spec: INV-16, INV-16b. @purity non-pure */
  change(matches: boolean) {
    this.matches = matches;
    this.dispatchEvent(new Event("change"));
  }
}

/** Spec: INV-16, INV-16b. @purity non-pure */
function pointerQueries(fineMatches: boolean, coarseMatches: boolean) {
  const fine = new PointerQuery(fineMatches);
  const coarse = new PointerQuery(coarseMatches);
  finePointer = fine;
  const queries = new Map([["(pointer: fine)", fine], ["(any-pointer: coarse)", coarse]]);
  vi.stubGlobal("matchMedia", (query: string) => queries.get(query));
  return { fine, coarse };
}

describe("Image zoom gestures", () => {
  it("AT-IFT-23 should cap a wheel session at natural width and return to its measured starting width", () => {
    const root = mount();
    const image = picture(root, [6000, 3000]);
    zoom = new ImageZoom(root);
    expect(wheel(image, -1, false)).toBe(false);
    expect(wheel(image)).toBe(true);
    expect(frameWidth(image)).toBe("1086px");
    for (const _step of Array.from({ length: 49 })) wheel(image);
    expect(frameWidth(image)).toBe("6000px");
    for (const _step of Array.from({ length: 39 })) wheel(image, 1);
    expect(frameWidth(image)).toBe("1086px");
    expect(wheel(image, 1)).toBe(true);
    expect(image.parentElement).toBe(root);
  });

  it("AT-IFT-39 should take the height of the top bar when the browser tells it, and read no layout in the middle of the start (INV-81)", () => {
    const { observed, notify } = imageResizeEvents();
    const root = mount();
    const topbar = document.createElement("div");
    const measured = vi.spyOn(topbar, "getBoundingClientRect").mockReturnValue({ height: 60 } as DOMRect);
    zoom = new ImageZoom(root, topbar);
    expect([measured.mock.calls.length, observed.has(topbar)]).toEqual([0, true]);
    notify(topbar);
    expect(root.style.getPropertyValue("--grsmd-image-topbar-height")).toBe("60px");
  });

  it("AT-IFT-40 should make the preview a size container only while the document has an image", async () => {
    const root = mount();
    zoom = new ImageZoom(root);
    const isMarked = () => root.classList.contains("grsmd-with-images");
    expect(isMarked()).toBe(false);
    const image = picture(root);
    await Promise.resolve();
    expect(isMarked()).toBe(true);
    image.remove();
    await Promise.resolve();
    expect(isMarked()).toBe(false);
  });

  it("AT-IFT-24 should leave ordinary images and excluded content to their existing gestures", () => {
    const root = mount();
    const small = picture(root, [300, 200], [300, 200]);
    const written = picture(root, [512, 512], [200, 200]);
    written.setAttribute("width", "200");
    const table = document.createElement("table");
    root.append(table);
    const cellImage = picture(table.insertRow().insertCell());
    const diagram = picture(root);
    diagram.className = "plantuml-diagram";
    const placeholder = document.createElement("span");
    placeholder.className = "external-image-placeholder";
    placeholder.tabIndex = 0;
    root.append(placeholder);
    zoom = new ImageZoom(root);
    for (const target of [small, written, cellImage, diagram, placeholder]) {
      expect(wheel(target)).toBe(false);
      expect(doubleClick(target)).toBe(false);
    }
    expect([small.tabIndex, written.tabIndex, cellImage.tabIndex, diagram.tabIndex, placeholder.tabIndex]).toEqual([-1, -1, -1, -1, 0]);
  });

  it("AT-IFT-25 should attach zoom after a replacement image loads and wrap its picture as a whole", async () => {
    const root = mount();
    const media = document.createElement("picture");
    const placeholder = document.createElement("span");
    const source = document.createElement("source");
    source.srcset = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
    media.append(source, placeholder);
    root.append(media);
    zoom = new ImageZoom(root);
    expect(wheel(placeholder)).toBe(false);
    const image = picture(media);
    placeholder.replaceWith(image);
    image.dispatchEvent(new Event("load"));
    expect(image.tabIndex).toBe(0);
    expect(wheel(image)).toBe(true);
    expect(frameWidth(image)).toBe("1056px");
    expect(media.firstElementChild).toBe(source);
    expect(image.parentElement).toBe(media);
    expect(doubleClick(image)).toBe(true);
    expect(media.parentElement).toBe(root);
    expect(doubleClick(image)).toBe(true);
    expect(frameWidth(image)).toBe("");
    await Promise.resolve();
    expect(image.tabIndex).toBe(0);
  });

  it("AT-IFT-26 should keep focus through both frame moves and leave modified keys and typing alone", () => {
    const root = mount();
    const image = picture(root);
    const editor = document.createElement("textarea");
    root.append(editor);
    zoom = new ImageZoom(root);
    expect(image.tabIndex).toBe(0);
    image.focus();
    expect(keydown(image, "=").defaultPrevented).toBe(false);
    expect(keydown(image, "+", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(keydown(image, "-", { metaKey: true }).defaultPrevented).toBe(false);
    expect(keydown(image, "0", { altKey: true }).defaultPrevented).toBe(false);
    expect(keydown(image, "+", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(frameWidth(image)).toBe("1056px");
    expect(document.activeElement).toBe(image);
    expect(keydown(image, "-").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(image);
    expect(keydown(image, "-").defaultPrevented).toBe(true);
    expect(frameWidth(image)).toBe("864px");
    expect(keydown(image, "0").defaultPrevented).toBe(true);
    expect(frameWidth(image)).toBe("");
    expect(document.activeElement).toBe(image);
    editor.focus();
    for (const key of ["+", "-", "0"]) {
      expect(keydown(editor, key).defaultPrevented).toBe(false);
      expect(keydown(image, key).defaultPrevented).toBe(false);
    }
  });

  it("AT-IFT-27 should restore a held block at its fitted size and keep the zoom across resize", async () => {
    const root = mount();
    const block = document.createElement("p");
    const image = picture(block);
    root.append(block);
    zoom = new ImageZoom(root);
    wheel(image);
    window.dispatchEvent(new Event("resize"));
    expect(frameWidth(image)).toBe("1056px");
    const saved = [...block.childNodes];
    const held = document.createDocumentFragment();
    const editor = document.createElement("textarea");
    editor.className = "md-block-editor";
    block.replaceChildren(editor);
    held.append(...saved);
    await Promise.resolve();
    block.replaceChildren(held);
    await Promise.resolve();
    expect(image.parentElement).toBe(block);
    expect(frameWidth(image)).toBe("");
    expect(image.tabIndex).toBe(0);
  });

  it("AT-IFT-28 should pan an enlarged image past the threshold and cancel the link click from that drag", () => {
    const root = mount();
    const link = document.createElement("a");
    link.href = "#target";
    root.append(link);
    const image = picture(link);
    const imageZoom = new ImageZoom(root);
    zoom = imageZoom;
    const pan = new DiagramPanController(root, (target) => imageZoom.findScrollContainerAt(target), undefined, {
      canScrollBoxVertically: false,
    });
    wheel(image);
    const frame = imageZoom.findScrollContainerAt(image) as HTMLElement;
    mouse(image, "mousedown", 20, 20, 1);
    mouse(document, "mousemove", 17, 16, 1);
    expect(pan._currentPanGestureState).toBe("pressed");
    mouse(document, "mousemove", 9, 10, 1);
    expect(frame.scrollLeft).toBe(11);
    expect(root.scrollTop).toBe(10);
    mouse(document, "mouseup", 9, 10, 0);
    expect(mouse(image, "click", 9, 10, 0)).toBe(false);
    mouse(image, "mousedown", 20, 20, 1);
    mouse(document, "mouseup", 20, 20, 0);
    expect(mouse(image, "click", 20, 20, 0)).toBe(true);
  });

  it("AT-IFT-29 should retain a written maximum for the screen and paper caps", () => {
    const root = mount();
    const image = picture(root);
    image.style.setProperty("max-width", "75%", "important");
    confineElement(image, new Set());
    expect(image.style.maxWidth).toBe("75%");
    expect(image.style.getPropertyValue("--grsmd-image-max-width")).toBe("75%");
  });

  it("AT-IFT-34 should leave browser zoom available when a transform shrinks only the visual rectangle",
    /** Spec: INV-117. @purity non-pure */
    () => {
      const root = mount();
      root.style.transform = "scale(0.5)";
      const image = picture(root, [400, 200], [400, 200]);
      image.getBoundingClientRect =
        /** Spec: INV-117. @purity pure */
        () => ({ width: 200, height: 100 }) as DOMRect;
      zoom = new ImageZoom(root);
      expect(image.tabIndex).toBe(-1);
      expect(wheel(image)).toBe(false);
      expect(frameWidth(image)).toBe("");
    },
  );

  it("AT-IFT-35 should omit direct and nested variables from the fit caps",
    /** Spec: INV-117, INV-139. @purity non-pure */
    () => {
      const image = picture(mount());
      image.style.maxWidth = "var(--optional-limit, none)";
      image.style.maxHeight = "min(400px, var(--optional-height, none))";
      confineElement(image, new Set());
      expect(image.style.getPropertyValue("--grsmd-image-max-width")).toBe("");
      expect(image.style.getPropertyValue("--grsmd-image-max-height")).toBe("");
    },
  );
});

describe("Image zoom availability", () => {
  it("AT-IFT-36 should add and remove the Tab stop when only the surrounding box resizes",
    /** Spec: INV-117 (6). @purity non-pure */
    async () => {
      const sizes = imageResizeEvents();
      const root = mount();
      const box = document.createElement("div");
      box.style.width = "600px";
      root.append(box);
      const image = picture(box, [500, 200], [500, 200]);
      const other = picture(root);
      zoom = new ImageZoom(root);
      expect(sizes.observed).toEqual(new Set([image, other]));
      expect(image.hasAttribute("tabindex")).toBe(false);

      const styles = vi.mocked(window.getComputedStyle);
      styles.mockClear();
      box.style.width = "300px";
      imageLayouts.set(image, [300, 120]);
      sizes.notify(image);
      expect(image.tabIndex).toBe(0);
      expect(styles.mock.calls.map(([element]) => element)).toEqual([image]);

      box.style.width = "600px";
      imageLayouts.set(image, [500, 200]);
      sizes.notify(image);
      expect(image.hasAttribute("tabindex")).toBe(false);
      image.remove();
      await Promise.resolve();
      expect(sizes.observed.has(image)).toBe(false);
    },
  );

  it("AT-IFT-37 should start and stop image zoom when the fine pointer changes",
    /** Spec: INV-16, INV-117. @purity non-pure */
    () => {
      const { fine } = pointerQueries(false, true);
      const root = mount();
      const image = picture(root);
      const written = picture(root);
      written.tabIndex = 4;
      const listeners = vi.spyOn(root, "addEventListener");
      new ImageZoomControls(root);
      expect(listeners).not.toHaveBeenCalled();
      expect(image.hasAttribute("tabindex")).toBe(false);
      expect(wheel(image)).toBe(false);

      fine.change(true);
      expect(image.tabIndex).toBe(0);
      expect(written.tabIndex).toBe(0);
      image.focus();
      expect(keydown(image, "+").defaultPrevented).toBe(true);
      expect(frameWidth(image)).toBe("1056px");
      expect(wheel(written)).toBe(true);
      const held = document.createDocumentFragment();
      held.append(written.parentElement as HTMLElement);

      fine.change(false);
      root.append(held);
      expect(image.parentElement).toBe(root);
      expect(written.parentElement).toBe(root);
      expect(image.hasAttribute("tabindex")).toBe(false);
      expect(written.tabIndex).toBe(4);
      written.focus();
      expect(keydown(written, "+").defaultPrevented).toBe(false);
      expect(wheel(image)).toBe(false);
      expect(doubleClick(image)).toBe(false);

      fine.change(true);
      expect(image.tabIndex).toBe(0);
      expect(wheel(image)).toBe(true);
      expect(frameWidth(image)).toBe("1056px");
    },
  );

  it("AT-IFT-38 should follow coarse pointer changes for image drag and keep startup diagram controls",
    /** Spec: INV-16, INV-16b, INV-117. @purity non-pure */
    () => {
      const { fine, coarse } = pointerQueries(true, false);
      const root = mount();
      const image = picture(root);
      const diagram = document.createElement("div");
      diagram.className = "mermaid";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      diagram.append(svg);
      root.append(diagram);
      new ImageZoomControls(root);
      new DiagramZoomController(root);
      const diagramListeners = new window.AbortController();
      new DiagramPanController(root, undefined, diagramListeners.signal);

      try {
        wheel(image);
        const frame = image.parentElement as HTMLElement;
        expect(mouse(image, "mousedown", 20, 20, 1)).toBe(false);
        mouse(document, "mousemove", 9, 10, 1);
        expect(frame.scrollLeft).toBe(11);
        coarse.change(true);
        expect(frame.style.cursor).toBe("");
        expect(frameWidth(image)).toBe("1056px");
        mouse(document, "mouseup", 9, 10, 0);
        expect(mouse(image, "click", 9, 10, 0)).toBe(false);
        expect(mouse(image, "click", 9, 10, 0)).toBe(true);
        expect(mouse(image, "mousedown", 20, 20, 1)).toBe(true);
        mouse(document, "mousemove", 6, 6, 1);
        expect(frame.scrollLeft).toBe(11);

        coarse.change(false);
        expect(mouse(image, "mousedown", 20, 20, 1)).toBe(false);
        mouse(document, "mouseup", 20, 20, 0);
        fine.change(false);
        expect(diagram.tabIndex).toBe(0);
        expect(wheel(svg)).toBe(true);
        expect(mouse(svg, "mousedown", 20, 20, 1)).toBe(false);
        mouse(document, "mouseup", 20, 20, 0);
      } finally {
        diagramListeners.abort();
      }
    },
  );
});

it.each(["render", "reset", "disable"])("AT-NF4-03 (11-s) should end the drag and consume its click after %s removes the image frame", async (removal) => {
  const { fine } = pointerQueries(true, false);
  const root = mount();
  const link = document.createElement("a");
  root.append(link);
  const image = picture(link);
  new ImageZoomControls(root);
  wheel(image);
  const frame = image.parentElement as HTMLElement;
  mouse(image, "mousedown", 20, 20, 1);
  mouse(document, "mousemove", 9, 10, 1);
  expect(frame.style.cursor).toBe("grabbing");
  expect(root.scrollTop).toBe(10);

  if (removal === "render") link.replaceChildren();
  else if (removal === "reset") doubleClick(image);
  else fine.change(false);
  await Promise.resolve();

  expect(frame.isConnected).toBe(false);
  expect(frame.style.cursor).toBe("");
  expect(document.body.style.cursor).toBe("");
  mouse(document, "mousemove", 0, 0, 1);
  expect(root.scrollTop).toBe(10);
  mouse(document, "mouseup", 0, 0, 0);
  expect(mouse(link, "click", 0, 0, 0)).toBe(false);
  mouse(link, "mousedown", 0, 0, 1);
  expect(mouse(link, "click", 0, 0, 0)).toBe(true);
});

it("AT-NF4-04 (11-r) should keep focus outside the Tab order while the fit is free", () => {
  const sizes = imageResizeEvents();
  const root = mount();
  const image = picture(root);
  const other = picture(root);
  zoom = new ImageZoom(root);
  image.focus();
  imageLayouts.set(image, [2400, 1200]);
  sizes.notify(image);
  expect(document.activeElement).toBe(image);
  expect(image.getAttribute("tabindex")).toBe("-1");
  expect(wheel(image)).toBe(false);
  other.focus();
  expect(image.hasAttribute("tabindex")).toBe(false);
});

describe("Diagram zoom keys", () => {
  it("AT-IFT-30 should give drawn diagrams focus and leave loading diagrams and modified keys alone", async () => {
    const root = mount();
    const mermaid = document.createElement("div");
    mermaid.className = "mermaid mermaid-loading";
    root.append(mermaid);
    new DiagramZoomController(root);
    expect(mermaid.tabIndex).toBe(-1);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.getBoundingClientRect = () => ({ width: 200 }) as DOMRect;
    mermaid.replaceChildren(svg);
    mermaid.classList.remove("mermaid-loading");
    await Promise.resolve();
    expect(mermaid.tabIndex).toBe(0);
    mermaid.focus();
    expect(keydown(mermaid, "+", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(keydown(mermaid, "+").defaultPrevented).toBe(true);
    expect(svg.style.width).toBe("220px");
    expect(keydown(mermaid, "-").defaultPrevented).toBe(true);
    expect(svg.style.width).toBe("");
    keydown(mermaid, "+");
    expect(keydown(mermaid, "0").defaultPrevented).toBe(true);
    expect(svg.style.width).toBe("");
    expect(document.activeElement).toBe(mermaid);

    const plantuml = document.createElement("div");
    plantuml.className = "plantuml-wrapper";
    const image = picture(plantuml, [300, 200], [300, 200]);
    image.className = "plantuml-diagram";
    image.getBoundingClientRect =
      /** Spec: INV-117. @purity pure */
      () => ({ width: 300, height: 200 }) as DOMRect;
    root.append(plantuml);
    image.dispatchEvent(new Event("load"));
    expect(plantuml.tabIndex).toBe(0);
    plantuml.focus();
    expect(keydown(plantuml, "-").defaultPrevented).toBe(true);
    expect(image.style.width).toBe("270px");
  });
});
