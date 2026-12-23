import { describe, it, expect, vi, afterEach } from "vitest";
import DiagramCopyController, { labelLayout } from "../js/classes/DiagramCopyController.ts";
import { CONFIG } from "../js/config.ts";

// Spec: FS-09.
// Why: Only the added nodes are searched, because a scan of the whole preview on every change cost about 9 ms per commit on a 1 MB document.

const tick = () => new Promise((r) => setTimeout(r, 0));
let preview: HTMLDivElement;

afterEach(() => {
  preview?.remove();
  vi.restoreAllMocks();
});

function setup(paragraphs = 200) {
  preview = document.createElement("div");
  for (let i = 0; i < paragraphs; i++) {
    const p = document.createElement("p");
    p.textContent = `para ${i}`;
    preview.appendChild(p);
  }
  document.body.appendChild(preview);
  return new DiagramCopyController(preview);
}

const hasBar = (container: HTMLDivElement) => container.previousElementSibling?.classList.contains("diagram-copy-bar") === true;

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
  it("should fetch the image's own /svg/ address for Copy SVG and the same diagram's /png/ address for Copy PNG, with no confirm", async () => {
    setup(0);
    await tick();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      fetched.push(url);
      return { text: async () => "<svg></svg>", blob: async () => new Blob(["png"], { type: "image/png" }) };
    }));
    const written: string[] = [];
    vi.stubGlobal("ClipboardItem", class {
      declare types: string[];

      constructor(items: Record<string, Blob>) {
        this.types = Object.keys(items);
      }
    });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: vi.fn(async ([item]) => written.push(item.types[0])) } });
    const wrapper = document.createElement("div");
    wrapper.className = "plantuml-wrapper";
    const img = document.createElement("img");
    img.className = "plantuml-diagram";
    img.src = `${CONFIG.plantuml.serverUrl}ENCODED`; // Why: The image is drawn after the dialog's OK.
    wrapper.append(img);
    preview.append(wrapper);
    await tick();
    const [svgButton, pngButton] = (wrapper.previousElementSibling as Element).querySelectorAll("button");
    svgButton.click();
    await tick();
    pngButton.click();
    await tick();
    expect(fetched).toEqual([img.src, img.src.replace("/plantuml/svg/", "/plantuml/png/")]);
    expect(fetched[1]).toContain("/plantuml/png/ENCODED");
    expect(written).toEqual(["image/svg+xml", "image/png"]);
    expect(confirm).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    delete (navigator as { clipboard?: Clipboard }).clipboard;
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

describe("AT-DCC-05 FS-09, R7 collect then process: the text that stands in for a foreignObject", () => {
  const box = { x: 10, y: 20, width: 100, height: 40 };

  it("should centre one line in the box, and several lines as one block", () => {
    expect(labelLayout(box, "one", "10px")).toEqual({ x: 60, y: 40, lineHeight: 0, lines: ["one"] });
    expect(labelLayout(box, "one\ntwo", "10px")).toEqual({ x: 60, y: 34, lineHeight: 12, lines: ["one", "two"] });
  });

  it("should give the clone the styles of the drawing, a text in place of a foreignObject, and nothing in place of one with no text", () => {
    const ctrl = setup(0);
    const host = document.createElement("div");
    host.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg"><g style="opacity: 0.5"><foreignObject x="10" y="20" width="100" height="40"><div>a label</div></foreignObject><foreignObject><div> </div></foreignObject></g></svg>';
    preview.append(host);
    const svg = host.querySelector("svg") as SVGSVGElement;
    const clone = ctrl.prepareSvg(svg);
    expect(clone.querySelector("g")?.getAttribute("opacity")).toBe("0.5");
    expect(clone.querySelectorAll("foreignObject")).toHaveLength(0);
    const texts = clone.querySelectorAll("text");
    expect(texts).toHaveLength(1);
    expect([texts[0].getAttribute("x"), texts[0].getAttribute("y"), texts[0].textContent]).toEqual(["60", "40", "a label"]);
    expect(svg.querySelectorAll("foreignObject")).toHaveLength(2);
  });

  it("should call the last getComputedStyle before the first setAttribute in each method", () => {
    const ctrl = setup(0);
    const host = document.createElement("div");
    host.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div style="opacity: 0.5">one</div></foreignObject><foreignObject><div style="opacity: 0.5">two</div></foreignObject></svg>';
    preview.append(host);
    const svg = host.querySelector("svg") as SVGSVGElement;
    const calls: string[] = [];
    const readStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
      calls.push("read");
      return readStyle(el);
    });
    const writeAttribute = Element.prototype.setAttribute;
    vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (this: Element, name, value) {
      calls.push("write");
      writeAttribute.call(this, name, value);
    });
    const clone = svg.cloneNode(true) as SVGSVGElement;
    for (const method of [() => ctrl.inlineSvgStyles(svg), () => ctrl.convertForeignObjects(clone, svg)]) {
      calls.length = 0;
      method();
      expect(calls).toContain("read");
      expect(calls).toContain("write");
      expect(calls.lastIndexOf("read")).toBeLessThan(calls.indexOf("write"));
    }
  });
});
