import { describe, it, expect, vi, afterEach } from "vitest";
import DiagramCopyController from "../js/classes/DiagramCopyController.ts";
import { CONFIG } from "../js/config.ts";
import DompurifyDiagramSanitizer from "../js/classes/DompurifyDiagramSanitizer.ts";
import MermaidDrawer from "../js/classes/MermaidDrawer.ts";
import { imagePartsOf, plantUmlPartsOf } from "./helpers/consentParts.ts";
import { deferred } from "./helpers/fakeFs.ts";

// Spec: FS-09.
// Why: Only the added nodes are searched, because a scan of the whole preview on every change cost about 9 ms per commit on a 1 MB document.

const tick = () => new Promise((r) => setTimeout(r, 0));
let preview: HTMLDivElement;

afterEach(() => {
  preview?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function setup(paragraphs = 200) {
  preview = document.createElement("div");
  for (let i = 0; i < paragraphs; i++) {
    const p = document.createElement("p");
    p.textContent = `para ${i}`;
    preview.appendChild(p);
  }
  document.body.appendChild(preview);
  const { sending } = plantUmlPartsOf(preview, { encode: () => "ENCODED" });
  const { placeholders, images } = imagePartsOf(preview);
  const ctrl = new DiagramCopyController(preview, (diagram, format) => sending.refetchDiagram(diagram, format), (image) => placeholders.writtenUrlOf(image));
  return Object.assign(ctrl, { sending, placeholders, images });
}

async function renderAllowedPlantUml(ctrl: ReturnType<typeof setup>) {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  preview.innerHTML = '<pre><code class="language-plantuml">@startuml</code></pre>';
  const sent = ctrl.sending.runPlantUmlStep({ theme: "light", mode: "consent" });
  const wrapper = preview.querySelector(".plantuml-wrapper") as HTMLElement;
  wrapper.querySelector("img")?.dispatchEvent(new Event("load"));
  await sent;
  return wrapper;
}

const hasBar = (container: HTMLDivElement) => container.previousElementSibling?.classList.contains("diagram-copy-bar") === true;

function clipboardWrites() {
  const written: Record<string, Blob>[] = [];
  vi.stubGlobal("ClipboardItem", class {
    constructor(items: Record<string, Blob>) {
      return items;
    }
  });
  const write = async ([item]: Record<string, Blob>[]) => {
    written.push(item);
  };
  vi.stubGlobal("navigator", { clipboard: { write } });
  return written;
}

describe("AT-DCC-01 DiagramCopyController attaches bars to added diagram containers only (FS-09)", () => {
  it("should give a bar to a container added directly", async () => {
    setup();
    await tick();
    const m = document.createElement("div");
    m.className = "mermaid";
    preview.appendChild(m);
    await tick();
    expect(hasBar(m)).toBe(true);
  });

  it("should give a bar to a container inside an added block wrapper", async () => {
    setup();
    await tick();
    const wrapper = document.createElement("div");
    wrapper.innerHTML = '<div class="plantuml-wrapper"></div>';
    preview.appendChild(wrapper);
    await tick();
    expect(hasBar(wrapper.querySelector(".plantuml-wrapper") as HTMLDivElement)).toBe(true);
  });

  it("should not search the whole preview at a change elsewhere", async () => {
    setup();
    await tick();
    const all = vi.spyOn(preview, "querySelectorAll");
    preview.children[100].textContent = "changed";
    preview.children[50].appendChild(document.createElement("span"));
    await tick();
    expect(all).not.toHaveBeenCalled();
  });

  it("should give no second bar to the same container when it is moved to the top", async () => {
    setup();
    const m = document.createElement("div");
    m.className = "mermaid";
    preview.appendChild(m);
    await tick();
    preview.insertBefore(m, preview.firstChild);
    await tick();
    expect(preview.querySelectorAll(".diagram-copy-bar")).toHaveLength(1);
    expect(hasBar(m)).toBe(true);
  });

  /** Summary: The function shall add diagrams named by their ids and return what the preview shows: "bar a" for a bar whose Copy SVG copies the diagram a, and "a" for the diagram. */
  async function withDiagrams(...ids: string[]) {
    const ctrl = setup(0);
    const copied = vi.spyOn(ctrl, "copyAsSvg").mockResolvedValue();
    const diagrams = ids.map((id) => {
      const m = document.createElement("div");
      m.className = "mermaid";
      m.id = id;
      return m;
    });
    preview.append(...diagrams);
    await tick();
    const shown = () => [...preview.children].map((el) => {
      if (!el.classList.contains("diagram-copy-bar")) return el.id;
      el.querySelector("button")?.click();
      return `bar ${copied.mock.lastCall?.[0].id}`;
    });
    return { diagrams, shown };
  }

  it("should keep each bar with the diagram it copies when a container is moved to the top, the end, or between another diagram and its bar", async () => {
    const { diagrams: [a, b], shown } = await withDiagrams("a", "b");
    expect(shown()).toEqual(["bar a", "a", "bar b", "b"]);
    preview.prepend(b);
    await tick();
    expect(shown()).toEqual(["bar b", "b", "bar a", "a"]);
    preview.append(b);
    await tick();
    expect(shown()).toEqual(["bar a", "a", "bar b", "b"]);
    a.before(b);
    await tick();
    expect(shown()).toEqual(["bar b", "b", "bar a", "a"]);
  });

  it("should take the bar away with a container removed alone, and give a container put in its place a bar of its own", async () => {
    const { diagrams: [a, b], shown } = await withDiagrams("a", "b");
    a.remove();
    await tick();
    expect(shown()).toEqual(["bar b", "b"]);
    b.replaceWith(a);
    await tick();
    expect(shown()).toEqual(["bar a", "a"]);
  });

  it("should change nothing more once the bar has followed its container", async () => {
    const { diagrams: [, b] } = await withDiagrams("a", "b");
    let records = 0;
    const counter = new MutationObserver((list) => (records += list.length));
    counter.observe(preview, { childList: true, subtree: true });
    preview.prepend(b);
    for (let i = 0; i < 5; i++) await tick();
    counter.disconnect();
    expect(records).toBe(4); // Why: The container and then its bar are each taken out and put in once.
  });
});

describe("AT-DCC-02 INV-02, FS-09 (owner ruling AQ7, review L9): Copy SVG / PNG of an allowed PlantUML diagram fetches it again without a dialog", () => {
  it("should fetch the image's own /svg/ address for Copy SVG and the same diagram's /png/ address for Copy PNG with no confirm, and nothing for an image that was not sent", async () => {
    const { sending } = setup(0);
    await tick();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      fetched.push(url);
      return url.includes("/plantuml/png/")
        ? new Response("png", { headers: { "content-type": "image/png" } })
        : new Response("<svg></svg>", { headers: { "content-type": "image/svg+xml" } });
    }));
    const written = clipboardWrites();
    preview.innerHTML = '<pre><code class="language-plantuml">@startuml</code></pre>';
    void sending.runPlantUmlStep({ theme: "light", mode: "consent" });
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(false);
    const wrapper = preview.querySelector(".plantuml-wrapper") as HTMLElement;
    const forged = wrapper.cloneNode(true) as HTMLElement;
    preview.append(forged);
    await tick();
    const press = async (diagram: HTMLElement) => {
      for (const button of (diagram.previousElementSibling as Element).querySelectorAll("button")) {
        button.click();
        await tick();
      }
    };
    await press(wrapper);
    const { src } = wrapper.querySelector("img") as HTMLImageElement;
    expect(src).toBe(`${CONFIG.plantuml.serverUrl}ENCODED`);
    expect(fetched).toEqual([src, src.replace("/plantuml/svg/", "/plantuml/png/")]);
    expect(fetched[1]).toContain("/plantuml/png/ENCODED");
    expect(written.map((item) => Object.entries(item).map(([type, { type: made, size }]) => [type, made, size]))).toEqual([[["image/svg+xml", "image/svg+xml", "<svg></svg>".length]], [["image/png", "image/png", "png".length]]]);
    await press(forged);
    (wrapper.querySelector("img") as HTMLImageElement).remove(); // Why: An image that did not come leaves its error in the wrapper.
    await press(wrapper);
    expect([fetched.length, written.length]).toEqual([2, 2]);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["SVG", "copyAsSvg", "image/svg+xml", "<svg></svg>"],
    ["PNG", "copyAsPng", "image/png", "png"],
  ] as const)("AT-DCC-08 should reject HTML and copy a 400 image response for %s", async (_format, method, type, image) => {
    const ctrl = setup(0);
    const written = clipboardWrites();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      controller.enqueue(new TextEncoder().encode("<html>Unavailable</html>"));
      controller.close();
    });
    const cancel = vi.fn();
    const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(body, { headers: { "content-type": "text/html" } }))
      .mockResolvedValueOnce(new Response(image, { status: 400, headers: { "content-type": type.replace("image/", "Image/") } })));
    const wrapper = await renderAllowedPlantUml(ctrl);

    const button = document.createElement("button");
    await ctrl[method](wrapper, button);
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(written).toEqual([]);
    expect(button.textContent).toBe(CONFIG.messages.diagram.copyFailed);

    await ctrl[method](wrapper, button);
    expect(written).toEqual([{ [type]: expect.objectContaining({ type, size: image.length }) }]);
    expect(button.textContent).toBe(CONFIG.messages.diagram.copied);
  });

  it("AT-DCC-14 should cancel the unread response and show Copy failed when content-length exceeds the limit", async () => {
    const ctrl = setup(0);
    const written = clipboardWrites();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      controller.enqueue(new Uint8Array([1]));
      controller.close();
    });
    const cancel = vi.fn();
    const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, {
      headers: {
        "content-type": "image/svg+xml",
        "content-length": String(CONFIG.fileDrop.maxBytes + 1),
      },
    })));
    const wrapper = await renderAllowedPlantUml(ctrl);
    const button = document.createElement("button");

    await ctrl.copyAsSvg(wrapper, button);

    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(written).toHaveLength(0);
    expect(button.textContent).toBe(CONFIG.messages.diagram.copyFailed);
  });

  it("AT-DCC-15 should cancel an oversized stream before its end and copy a stream exactly at the limit", async () => {
    const ctrl = setup(0);
    const written = clipboardWrites();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bytesAtLimit = new Uint8Array(CONFIG.fileDrop.maxBytes);
    const chunks = [bytesAtLimit, new Uint8Array([1]), new Uint8Array([2])];
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      const chunk = chunks.shift();
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    });
    const cancel = vi.fn();
    const oversized = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    const atLimit = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytesAtLimit);
        controller.close();
      },
    });
    const headers = { "content-type": "image/png" };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(oversized, { headers }))
      .mockResolvedValueOnce(new Response(atLimit, { headers })));
    const wrapper = await renderAllowedPlantUml(ctrl);
    const button = document.createElement("button");

    await ctrl.copyAsPng(wrapper, button);

    expect(pull).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(written).toHaveLength(0);
    expect(button.textContent).toBe(CONFIG.messages.diagram.copyFailed);

    await ctrl.copyAsPng(wrapper, button);

    expect(written).toHaveLength(1);
    expect(written[0]?.["image/png"]?.size).toBe(CONFIG.fileDrop.maxBytes);
    expect(button.textContent).toBe(CONFIG.messages.diagram.copied);
  });

  it.each([
    ["SVG", "copyAsSvg", "copyAsPng", "image/png"],
    ["PNG", "copyAsPng", "copyAsSvg", "image/svg+xml"],
  ] as const)("AT-DCC-09 should write only the newer copy when an older %s answer arrives last", async (format, olderMethod, newerMethod, newerType) => {
    const ctrl = setup(0);
    const written = clipboardWrites();
    const older = deferred<Blob>();
    const newer = new Blob(["newer diagram"], { type: newerType });
    vi.spyOn(ctrl.sending, "refetchDiagram").mockReturnValueOnce(older.promise).mockResolvedValueOnce(newer);
    const diagram = document.createElement("div");
    diagram.className = "plantuml-wrapper";
    preview.append(diagram);
    ctrl.attachBar(diagram);
    const [svgButton, pngButton] = preview.querySelectorAll("button");
    const [olderButton, newerButton] = format === "SVG" ? [svgButton, pngButton] : [pngButton, svgButton];
    const olderLabel = olderButton.textContent;

    const first = ctrl[olderMethod](diagram, olderButton);
    await ctrl[newerMethod](diagram, newerButton);
    older.resolve(new Blob(["older diagram"]));
    await first;

    expect(written).toEqual([{ [newerType]: newer }]);
    expect(olderButton.textContent).toBe(olderLabel);
    expect(newerButton.textContent).toBe(CONFIG.messages.diagram.copied);
  });
});

describe("AT-DCC-03 R3 Resource Lifecycle (RVF-55): the blob URL of Copy PNG is freed when the image fails to load", () => {
  it("should run revokeObjectURL for the URL it made, say on the button that the copy failed, and write a console line without the message (CON-03)", async () => {
    const ctrl = setup(0);
    const made: string[] = [];
    const freed: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      made.push(`blob:test/${made.length}`);
      return made.at(-1) as string;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => freed.push(url));
    vi.stubGlobal("Image", class {
      declare onerror: (reason: Error) => void;

      set src(_url: string) {
        setTimeout(() => this.onerror(new Error("the image did not load: secret text")), 0);
      }
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const m = document.createElement("div");
    m.className = "mermaid";
    m.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg"><text>secret text</text></svg>';
    const block = document.createElement("div");
    block.dataset.blockId = "7";
    block.append(m);
    preview.append(block);
    const btn = document.createElement("button");
    await ctrl.copyAsPng(m, btn);
    expect(made).toHaveLength(1);
    expect(freed).toEqual(made);
    expect(btn.textContent).toBe(CONFIG.messages.diagram.copyFailed);
    expect(logged).toHaveBeenCalledWith("PNG copy of diagram 1 in block 7 failed:", "Error");
    vi.unstubAllGlobals();
  });
});

describe("AT-DCC-04 R3 Resource Lifecycle (RVF-55): dispose() disconnects the observer", () => {
  it("should give no bar to a container added after dispose()", async () => {
    const ctrl = setup(0);
    await tick();
    ctrl.dispose();
    const m = document.createElement("div");
    m.className = "mermaid";
    preview.appendChild(m);
    await tick();
    expect(hasBar(m)).toBe(false);
  });
});

describe("the copy of a diagram (FS-09)", () => {
  it("AT-DCC-10 should keep the full failure feedback on a button after a quick second copy while resetting the other button on time", async () => {
    vi.useFakeTimers();
    const ctrl = setup(0);
    clipboardWrites();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(ctrl.sending, "refetchDiagram")
      .mockResolvedValueOnce(new Blob(["svg"], { type: "image/svg+xml" }))
      .mockResolvedValueOnce(new Blob(["png"], { type: "image/png" }))
      .mockRejectedValueOnce(new TypeError("copy failed"));
    const diagram = preview.appendChild(document.createElement("div"));
    diagram.className = "plantuml-wrapper";
    const svgButton = document.createElement("button");
    const pngButton = document.createElement("button");
    const feedbackMs = CONFIG.ui.copyFeedbackDuration;
    const labels = CONFIG.messages.diagram;

    await ctrl.copyAsSvg(diagram, svgButton);
    await ctrl.copyAsPng(diagram, pngButton);
    expect([svgButton.textContent, pngButton.textContent]).toEqual([labels.copied, labels.copied]);

    vi.advanceTimersByTime(1);
    await ctrl.copyAsSvg(diagram, svgButton);
    vi.advanceTimersByTime(feedbackMs - 1);
    expect([svgButton.textContent, pngButton.textContent]).toEqual([labels.copyFailed, labels.copyPng]);

    vi.advanceTimersByTime(feedbackMs * 3);
    expect(svgButton.textContent).toBe(labels.copyFailed);
    vi.advanceTimersByTime(1);
    expect(svgButton.textContent).toBe(labels.copySvg);
  });

  it.each([
    ["SVG", "copyAsSvg"],
    ["PNG", "copyAsPng"],
  ] as const)("AT-DCC-11 should log a rejected %s refetch without changing its button after a newer copy", async (format, method) => {
    const ctrl = setup(0);
    const written = clipboardWrites();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const olderAnswer = deferred<Blob>();
    const newerSvg = new Blob(["newer"], { type: "image/svg+xml" });
    vi.spyOn(ctrl.sending, "refetchDiagram").mockReturnValueOnce(olderAnswer.promise).mockResolvedValueOnce(newerSvg);
    preview.innerHTML = '<div data-block-id="7"><div class="plantuml-wrapper"></div></div>';
    const diagram = preview.querySelector(".plantuml-wrapper") as HTMLElement;
    const olderButton = document.createElement("button");
    const newerButton = document.createElement("button");
    const label = format === "SVG" ? CONFIG.messages.diagram.copySvg : CONFIG.messages.diagram.copyPng;
    olderButton.textContent = label;

    const olderCopy = ctrl[method](diagram, olderButton);
    await ctrl.copyAsSvg(diagram, newerButton);
    olderAnswer.reject(new TypeError("refetch failed"));
    await olderCopy;

    expect(logged).toHaveBeenCalledExactlyOnceWith(`${format} copy of diagram 1 in block 7 failed:`, "TypeError");
    expect(written).toEqual([{ "image/svg+xml": newerSvg }]);
    expect(olderButton.textContent).toBe(label);
    expect(newerButton.textContent).toBe(CONFIG.messages.diagram.copied);
  });

  it.each([
    ["SVG", "resolves", "copyAsSvg", "image/svg+xml"],
    ["SVG", "rejects", "copyAsSvg", "image/svg+xml"],
    ["PNG", "resolves", "copyAsPng", "image/png"],
    ["PNG", "rejects", "copyAsPng", "image/png"],
  ] as const)("AT-DCC-12 should leave the older %s button unchanged when its clipboard write %s after a newer copy", async (format, outcome, method, type) => {
    const ctrl = setup(0);
    const written = clipboardWrites();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const olderWrite = deferred();
    const write = vi.spyOn(navigator.clipboard, "write").mockReturnValueOnce(olderWrite.promise);
    const olderImage = new Blob(["older"], { type });
    const newerSvg = new Blob(["newer"], { type: "image/svg+xml" });
    vi.spyOn(ctrl.sending, "refetchDiagram").mockResolvedValueOnce(olderImage).mockResolvedValueOnce(newerSvg);
    preview.innerHTML = '<div data-block-id="7"><div class="plantuml-wrapper"></div></div>';
    const diagram = preview.querySelector(".plantuml-wrapper") as HTMLElement;
    const olderButton = document.createElement("button");
    const newerButton = document.createElement("button");
    const label = format === "SVG" ? CONFIG.messages.diagram.copySvg : CONFIG.messages.diagram.copyPng;
    olderButton.textContent = label;

    const olderCopy = ctrl[method](diagram, olderButton);
    await Promise.resolve();
    expect(write).toHaveBeenCalledExactlyOnceWith([{ [type]: olderImage }]);
    await ctrl.copyAsSvg(diagram, newerButton);

    const isRejected = outcome === "rejects";
    if (isRejected) olderWrite.reject(new TypeError("clipboard write failed"));
    else olderWrite.resolve();
    await olderCopy;

    expect(logged.mock.calls).toEqual(isRejected ? [[`${format} copy of diagram 1 in block 7 failed:`, "TypeError"]] : []);
    expect(written).toEqual([{ "image/svg+xml": newerSvg }]);
    expect(olderButton.textContent).toBe(label);
    expect(newerButton.textContent).toBe(CONFIG.messages.diagram.copied);
  });

  it("AT-DCC-13 should free the image URL and skip writing the older Mermaid PNG when its image loads after a newer copy", async () => {
    const ctrl = setup(0);
    const written = clipboardWrites();
    const url = "blob:test/mermaid";
    vi.spyOn(URL, "createObjectURL").mockReturnValue(url);
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    let finishLoading: () => void = () => { throw new Error("The image was not requested."); };
    vi.stubGlobal("Image", class {
      declare onload: () => void;

      set src(_url: string) {
        finishLoading = this.onload;
      }
    });
    const diagram = preview.appendChild(document.createElement("div"));
    diagram.className = "mermaid";
    diagram.innerHTML = "<svg><text>diagram</text></svg>";
    const pngButton = document.createElement("button");
    const svgButton = document.createElement("button");
    pngButton.textContent = CONFIG.messages.diagram.copyPng;

    const olderCopy = ctrl.copyAsPng(diagram, pngButton);
    await ctrl.copyAsSvg(diagram, svgButton);
    const create = vi.spyOn(document, "createElement");
    expect(revoke).not.toHaveBeenCalled();
    finishLoading();
    await olderCopy;

    expect(revoke).toHaveBeenCalledExactlyOnceWith(url);
    expect(create).not.toHaveBeenCalledWith("canvas");
    expect(written).toEqual([{ "image/svg+xml": expect.any(Blob) }]);
    expect(pngButton.textContent).toBe(CONFIG.messages.diagram.copyPng);
    expect(svgButton.textContent).toBe(CONFIG.messages.diagram.copied);
  });

  it("AT-DCC-05 (INV-14) should copy the picture as mermaid wrote it, with its size on the page", () => {
    const ctrl = setup(0);
    const host = document.createElement("div");
    host.innerHTML = '<svg viewBox="0 0 9 9" width="100%"><g fill="#f00"><text font-size="14">a</text></g></svg>';
    preview.append(host);
    const svg = host.querySelector("svg") as SVGSVGElement;
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({ width: 90, height: 40 } as DOMRect);
    const clone = ctrl.prepareSvg(svg);
    expect(clone.innerHTML).toBe(svg.innerHTML);
    expect([clone.getAttribute("width"), clone.getAttribute("height"), clone.getAttribute("viewBox")]).toEqual(["90", "40", "0 0 9 9"]);
    expect(svg.getAttribute("width")).toBe("100%");
  });

  // Why: Each image is drawn as the page draws it: its address on the page is not the one that the document writes.
  it("AT-DCC-06 (INV-143 (6), INV-105 (6)) should copy the images of a diagram with the URLs that the document writes, and leave the ones on the page", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const ctrl = setup(0);
    const { placeholders, images } = ctrl;
    const written = ["a.png", "images\\b.png", "../up.png", "/C:/work/doc/c.png", "https://web.example/w.png", "data:image/png;base64,AAAA", "#part"];
    const svg = `<svg>${written.map((url, at) => `<image ${at % 2 ? "xlink:href" : "href"}="${url}"></image>`).join("")}</svg>`;
    const library = { ready: Promise.resolve(), renderSync: () => ({ svg }), renderErrorSvg: () => "", useFormulas: () => {} };
    const drawer = new MermaidDrawer(library, new DompurifyDiagramSanitizer(), placeholders);
    images.endConsent("C:\\work\\doc\\plan.md");
    images.noteDocumentShown();
    placeholders.setReloadMark("1");
    const show = async () => {
      const drawing = await drawer.draw("a", preview, 0, "light");
      preview.replaceChildren(drawing.content as DocumentFragment);
      const shown = preview.querySelector("svg") as SVGSVGElement;
      return { drawing, shown, copy: ctrl.prepareSvg(shown) };
    };
    const hrefs = (picture: SVGSVGElement) => [...picture.querySelectorAll("image")].map((image) => image.getAttribute("href"));

    const before = await show();
    expect(hrefs(before.copy)).toEqual(["a.png", "images\\b.png", null, "/C:/work/doc/c.png", null, "data:image/png;base64,AAAA", null]);
    preview.append((before.drawing.held as NonNullable<typeof before.drawing.held>)(() => {}));
    preview.querySelector<HTMLElement>(".external-image-placeholder")?.click();

    const { shown, copy } = await show();
    expect(hrefs(copy)).toEqual([...written.slice(0, -1), null]);
    expect(hrefs(shown)[0]).toBe("file:///C:/work/doc/a.png?grsmd=1");
    const serialized = new XMLSerializer().serializeToString(copy);
    expect(serialized).not.toContain("file:");
    expect(serialized).not.toContain("grsmd=");
  });

  it("AT-DCC-07 (INV-143 (6)) should copy an image without its address when the URL in the document is not known", () => {
    const ctrl = setup(0);
    preview.innerHTML = '<svg><image href="file:///C:/work/a.png" width="9"></image></svg>';
    expect(ctrl.prepareSvg(preview.querySelector("svg") as SVGSVGElement).innerHTML).toBe('<image width="9"></image>');
  });
});
