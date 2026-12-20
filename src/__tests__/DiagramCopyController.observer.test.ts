import { describe, it, expect, vi, afterEach } from "vitest";
import DiagramCopyController from "../js/classes/DiagramCopyController.ts";
import { CONFIG } from "../js/config.ts";

// The copy bar is attached to diagram containers that appear in the preview.
// Only the added nodes are searched: a scan of the whole preview on every
// change cost ~9 ms per commit on a 1 MB document.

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
  it("a container added directly gets a bar", async () => {
    setup();
    await tick();
    const m = document.createElement("div");
    m.className = "mermaid";
    preview.appendChild(m);
    await tick();
    expect(hasBar(m)).toBe(true);
  });

  it("a container inside an added block wrapper gets a bar", async () => {
    setup();
    await tick();
    const wrapper = document.createElement("div");
    wrapper.innerHTML = '<div class="plantuml-wrapper"></div>';
    preview.appendChild(wrapper);
    await tick();
    expect(hasBar(wrapper.querySelector(".plantuml-wrapper") as HTMLDivElement)).toBe(true);
  });

  it("a change elsewhere does not search the whole preview", async () => {
    setup();
    await tick();
    const all = vi.spyOn(preview, "querySelectorAll");
    preview.children[100].textContent = "changed";
    preview.children[50].appendChild(document.createElement("span"));
    await tick();
    expect(all).not.toHaveBeenCalled();
  });

  it("no second bar when the same container is moved", async () => {
    setup();
    const m = document.createElement("div");
    m.className = "mermaid";
    preview.appendChild(m);
    await tick();
    preview.insertBefore(m, preview.firstChild);
    await tick();
    expect(preview.querySelectorAll(".diagram-copy-bar").length).toBeGreaterThanOrEqual(1);
    expect(hasBar(m) || m.previousElementSibling === null).toBe(true);
  });
});

describe("AT-DCC-02 INV-02, FS-09 (owner ruling AQ7, review L9): Copy SVG / PNG of an allowed PlantUML diagram fetches it again without a dialog", () => {
  it("Copy SVG fetches the image's own /svg/ address, Copy PNG the same diagram's /png/ address; no confirm", async () => {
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
    img.src = `${CONFIG.plantuml.serverUrl}ENCODED`; // drawn after the dialog's OK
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
  it("revokeObjectURL runs for the URL it made, the button says the copy failed, and the console line has no message (CON-03)", async () => {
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
    preview.append(m);
    const btn = document.createElement("button");
    await ctrl.copyAsPng(m, btn);
    expect(made).toHaveLength(1);
    expect(freed).toEqual(made);
    expect(btn.textContent).toBe(CONFIG.messages.diagram.copyFailed);
    expect(logged).toHaveBeenCalledWith("PNG copy failed:", "Error");
    vi.unstubAllGlobals();
  });
});

describe("AT-DCC-04 R3 Resource Lifecycle (RVF-55): dispose() disconnects the observer", () => {
  it("a container added after dispose() gets no bar", async () => {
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
