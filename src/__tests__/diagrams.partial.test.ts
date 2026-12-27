import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import { CONFIG } from "../js/config.ts";
import { fakeDrawer } from "./helpers/fakeDrawer.ts";
import { imagePartsOf, plantUmlPartsOf } from "./helpers/consentParts.ts";
import type { Mock } from "vitest";

const SERVER = CONFIG.plantuml.serverUrl;
const PUML = (body: string) => `<pre><code class="language-plantuml">@startuml\n${body}\n@enduml</code></pre>`;
const MERMAID = (body: string) => `<pre><code class="language-mermaid">flowchart TD\n${body}</code></pre>`;

describe("partial diagram rendering (INV-23, INV-42)", () => {
  let preview: HTMLDivElement;
  let encoder: { encode: Mock<(code: string) => string> };

  beforeEach(() => {
    vi.useFakeTimers();
    preview = document.createElement("div");
    document.body.appendChild(preview);
    encoder = { encode: vi.fn((code) => `ENC${code.length}`) };
  });

  afterEach(() => {
    preview.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function blocks(...htmls: string[]) {
    preview.innerHTML = htmls.map((h) => `<div class="md-block">${h}</div>`).join("");
    return [...preview.children];
  }

  it("AT-DG-01 should ask nothing, load no server image, and show a pending box with a Render button in placeholder mode", async () => {
    const confirm = vi.spyOn(window, "confirm");
    const [w] = blocks(PUML("A -> B"));
    await plantUmlPartsOf(preview, encoder).sending.runPlantUmlStep({ theme: "light", root: w, mode: "placeholder" });
    expect(confirm).not.toHaveBeenCalled();
    expect(preview.querySelector("img")).toBeNull();
    const pending = w.querySelector(".plantuml-pending") as Element;
    expect(pending).not.toBeNull();
    expect(pending.textContent).toContain(CONFIG.messages.edit.plantumlPending);
    const button = pending.querySelector("button") as HTMLButtonElement;
    expect(button.textContent).toBe(CONFIG.messages.edit.plantumlRenderButton);
    expect(w.querySelector("code.language-plantuml")).toBeNull();
  });

  it("AT-DG-02a should ask once at Render, send nothing at Cancel, and create the server image at OK", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const [w] = blocks(PUML("A -> B"));
    await plantUmlPartsOf(preview, encoder).sending.runPlantUmlStep({ theme: "dark", root: w, mode: "placeholder" });

    (w.querySelector(".plantuml-pending button") as HTMLElement).click();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(preview.querySelector("img")).toBeNull();
    expect(w.querySelector(".plantuml-pending")).not.toBeNull();

    (w.querySelector(".plantuml-pending button") as HTMLElement).click();
    expect(confirm).toHaveBeenCalledTimes(2);
    const img = preview.querySelector("img.plantuml-diagram") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.src.startsWith(SERVER)).toBe(true);
    expect((encoder.encode.mock.calls.at(-1) as [code: string])[0]).toContain("!theme");
    expect(w.querySelector(".plantuml-pending")).toBeNull();
  });

  it("AT-DG-02b should ignore the boxes that the document wrote, at a press and when the waiting diagrams are answered", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const [w] = blocks('<div class="plantuml-pending"><button>Render</button></div><div class="plantuml-loading">@startuml</div>');
    const { sending } = plantUmlPartsOf(preview, encoder);
    (w.querySelector("button") as HTMLButtonElement).click();
    sending.runWaitingPlantUml();
    expect(sending.sourcesHeldForRender().size).toBe(0);
    expect(w.children).toHaveLength(2);
    expect(confirm).not.toHaveBeenCalled();
    expect(preview.querySelector("img")).toBeNull();
  });

  it("AT-DG-03a should ask once for all PlantUML blocks in the root in consent mode (unchanged behaviour)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    blocks(PUML("A -> B"), PUML("C -> D"));
    await Promise.race([plantUmlPartsOf(preview, encoder).sending.runPlantUmlStep({ theme: "light", mode: "consent" }), Promise.resolve()]);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(preview.querySelectorAll("img.plantuml-diagram")).toHaveLength(2);
  });

  it("AT-DG-03b should take the consent, the alt text and the tooltip from CONFIG (R14, R15)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    blocks(PUML("A -> B"));
    await Promise.race([plantUmlPartsOf(preview, encoder).sending.runPlantUmlStep({ theme: "light", mode: "consent" }), Promise.resolve()]);
    expect(confirm).toHaveBeenCalledWith(CONFIG.messages.plantuml.consent);
    const img = preview.querySelector("img.plantuml-diagram") as HTMLImageElement;
    expect(img.alt).toBe(CONFIG.messages.plantuml.diagramAlt);
    expect(img.alt).toBe("PlantUML Diagram");
    expect(img.title).toBe(CONFIG.messages.diagram.tooltip);
  });

  it("AT-DG-03c (INV-03) should show the canceled text in place of each diagram at Cancel", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    blocks(PUML("A -> B"));
    await plantUmlPartsOf(preview, encoder).sending.runPlantUmlStep({ theme: "light", mode: "consent" });
    expect((preview.querySelector(".plantuml-error") as Element).textContent).toBe("PlantUML diagram (not sent)");
  });

  it("AT-DG-04 should leave PlantUML images outside the root alone at a partial render", async () => {
    const [done, edited] = blocks(`<div class="plantuml-wrapper"><img class="plantuml-diagram" src="${SERVER}OLD"></div>`, PUML("X"));
    const oldImg = done.querySelector("img") as HTMLImageElement;
    await plantUmlPartsOf(preview, encoder).sending.runPlantUmlStep({ theme: "light", root: edited, mode: "placeholder" });
    expect(done.querySelector("img")).toBe(oldImg);
    expect(oldImg.getAttribute("src")).toBe(`${SERVER}OLD`);
    expect(preview.querySelectorAll("img")).toHaveLength(1);
  });

  it("AT-DG-05a should convert and run only the Mermaid diagrams inside the root", async () => {
    const mermaid = fakeDrawer();
    const [a, b] = blocks(MERMAID("A-->B"), MERMAID("C-->D"));
    await new MermaidRenderer(preview, mermaid).render("light", b);
    expect(a.querySelector("code.language-mermaid")).not.toBeNull();
    expect(b.querySelector("code.language-mermaid")).toBeNull();
    const nodes = mermaid.draw.mock.calls.map(([, box]) => box);
    expect(nodes).toHaveLength(1);
    expect(b.contains(nodes[0])).toBe(true);
    expect(nodes[0].title).toBe(CONFIG.messages.diagram.tooltip);
  });

  it("AT-DG-05b should accept a list of roots for Mermaid", async () => {
    const mermaid = fakeDrawer();
    const [a, b, c] = blocks(MERMAID("A-->B"), MERMAID("C-->D"), MERMAID("E-->F"));
    await new MermaidRenderer(preview, mermaid).render("light", [a, c]);
    expect(mermaid.draw).toHaveBeenCalledTimes(2);
    expect(b.querySelector("code.language-mermaid")).not.toBeNull();
  });

  it("AT-DG-06 should render the whole preview without a root (unchanged behaviour)", async () => {
    const mermaid = fakeDrawer();
    blocks(MERMAID("A-->B"), MERMAID("C-->D"));
    await new MermaidRenderer(preview, mermaid).render("dark");
    expect(mermaid.draw).toHaveBeenCalledTimes(2);
    expect(mermaid.draw.mock.calls[0][3]).toBe("dark");
  });

  it("AT-DG-07 (INV-01) should send nothing in the placeholder flow: no fetch, no server URL in the DOM", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const confirm = vi.spyOn(window, "confirm");
    const [w] = blocks(PUML("A -> B"), PUML("C -> D"));
    await plantUmlPartsOf(preview, encoder).sending.runPlantUmlStep({ theme: "light", root: preview, mode: "placeholder" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(preview.innerHTML).not.toContain(SERVER);
    expect(preview.querySelectorAll(".plantuml-pending")).toHaveLength(2);
    expect(w).toBeTruthy();
  });

  it("AT-DG-08 (INV-10, FS-02) should show the timeout text for an image the server does not answer within CONFIG.plantuml.imageLoadTimeout (5,000 ms)", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    expect(CONFIG.plantuml.imageLoadTimeout).toBe(5000);
    const [w] = blocks(PUML("A -> B"));
    let done = false;
    const rendering = plantUmlPartsOf(preview, encoder).sending.runPlantUmlStep({ theme: "light", root: w, mode: "consent" }).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(4999);
    expect(w.querySelector("img.plantuml-diagram")).not.toBeNull();
    expect(w.querySelector(".plantuml-error")).toBeNull();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rendering;
    expect(w.querySelector("img.plantuml-diagram")).toBeNull();
    const error = w.querySelector(".plantuml-wrapper > .plantuml-error") as Element;
    expect(error.textContent).toBe(CONFIG.messages.plantuml.timeout(5));
    expect(error.textContent).toBe("The PlantUML request timed out after 5 seconds.");
  });

  it("AT-MR-11 should touch only the root in DomImagePlaceholder.applyImageConsentIn(root), and take no argument for the whole preview", () => {
    const placeholders = imagePartsOf(preview).placeholders;
    preview.innerHTML =
      '<div><img data-external-src="https://a.example/x.png" alt="a"></div>' +
      '<div><img data-external-src="https://b.example/y.png" alt="b"></div>';
    const [first, second] = [...preview.children];
    placeholders.applyImageConsentIn(first);
    expect(first.querySelector(".external-image-placeholder")).not.toBeNull();
    expect(second.querySelector("img")).not.toBeNull();
    placeholders.applyImageConsentIn();
    expect(second.querySelector(".external-image-placeholder")).not.toBeNull();
  });
});
