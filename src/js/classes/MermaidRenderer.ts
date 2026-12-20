import DiagramRenderer from "./DiagramRenderer.ts";
import { CONFIG } from "../config.ts";
import { replaceCodeBlock, queryAllIn } from "../utils.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type { Mermaid as MermaidApi } from "mermaid";

export default class MermaidRenderer extends DiagramRenderer {
  declare preview: HTMLElement;
  declare mermaid: MermaidApi | null;
  declare _loading: WeakMap<Element, string | null>;
  declare _missing: boolean;

  /**
   * @param mermaid - null until mermaid has run (useLibrary, INV-81)
   * @purity non-pure
   */
  constructor(preview: HTMLElement, mermaid: MermaidApi | null) {
    super();
    this.preview = preview;
    this.mermaid = mermaid;
    // Why: The map holds the loading boxes made here with their diagram source, so a user-written .mermaid-loading element is not in it and is never drawn.
    this._loading = new WeakMap();
    this._missing = false;
  }

  /** @purity non-pure */
  useLibrary(name: string, library: MermaidApi) {
    if (name === "mermaid") this.mermaid = library;
  }

  /**
   * Spec: INV-81.
   * Summary: The method shall return ["mermaid"] once when a render since the last call drew loading boxes, and an empty list otherwise.
   * @purity non-pure
   */
  takeMissingLibraries(): string[] {
    const names = this._missing ? ["mermaid"] : [];
    this._missing = false;
    return names;
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall count no user-written .mermaid-loading as a loading box made here.
   * @purity semi-pure-mutable
   */
  hasLoadingBoxes(): boolean {
    return [...this.preview.querySelectorAll(".mermaid-loading")].some((box) => this._loading.has(box));
  }

  /** @purity non-pure */
  async renderLoading(theme: string) {
    if (!this.mermaid) return;
    try {
      const containers = ([...this.preview.querySelectorAll(".mermaid-loading")] as HTMLElement[]).filter((box) => this._loading.has(box));
      if (containers.length === 0) return;
      for (const box of containers) {
        box.textContent = this._loading.get(box) as string | null;
        box.classList.remove("mermaid-loading");
        this._loading.delete(box);
      }
      this.initializeMermaid(theme);
      await this.renderMermaid(containers);
    } catch (error) {
      console.error("Mermaid rendering error:", errorNameForLog(error));
    }
  }

  /**
   * @purity non-pure
   */
  showLoadFailed() {
    for (const box of this.preview.querySelectorAll(".mermaid-loading")) {
      if (this._loading.has(box)) box.textContent = CONFIG.messages.diagram.loadFailed;
    }
  }

  /**
   * Spec: INV-42.
   * Summary: The method shall draw the diagrams under root, which is the whole preview by default and the replaced blocks in a partial render.
   * @purity non-pure
   */
  async render(theme: string, root: ParentNode | ParentNode[] = this.preview) {
    try {
      const blocks = queryAllIn(root, "code.language-mermaid") as HTMLElement[];
      if (blocks.length === 0) return;

      const containers = blocks.map((block) => this.convertCodeBlockToContainer(block));
      if (!this.mermaid) {
        // Why: Mermaid has not arrived yet, so the boxes show loading, and renderLoading draws the diagrams when mermaid has run.
        for (const box of containers) this._showLoading(box);
        this._missing = true;
        return;
      }
      this.initializeMermaid(theme);
      await this.renderMermaid(containers);
    } catch (error) {
      console.error("Mermaid rendering error:", errorNameForLog(error));
    }
  }

  /** @purity non-pure */
  initializeMermaid(theme: string) {
    (this.mermaid as MermaidApi).initialize({
      startOnLoad: false,
      theme: theme === "dark" ? "dark" : "default",
      // Spec: CON-12, INV-19.
      // Why: Mermaid inserts labels itself (even for text measurement), out of reach of the external image gate, so <img> in labels is dropped; "style" is mermaid's own default.
      dompurifyConfig: { FORBID_TAGS: ["style", "img"] },
      // Why: The list holds mermaid's default secure keys plus dompurifyConfig, so that an %%{init}%% directive in the document cannot loosen it.
      secure: [
        "secure",
        "securityLevel",
        "startOnLoad",
        "maxTextSize",
        "suppressErrorRendering",
        "maxEdges",
        "dompurifyConfig",
      ],
    });
  }

  /**
   * @param containers - the .mermaid elements to draw
   * @purity non-pure
   */
  async renderMermaid(containers: HTMLElement[]) {
    try {
      await (this.mermaid as MermaidApi).run({
        nodes: containers,
      });
    } catch (error) {
      console.error("Mermaid execution error:", errorNameForLog(error));
    }
  }

  /**
   * Why: The box shows "Loading diagram..." while it waits for mermaid (owner ruling 2026-10-25), and its source is kept for the drawing.
   * @purity non-pure
   */
  _showLoading(box: HTMLElement) {
    this._loading.set(box, box.textContent);
    box.classList.add("mermaid-loading");
    box.textContent = CONFIG.messages.diagram.loading;
  }

  /** @purity non-pure */
  convertCodeBlockToContainer(block: HTMLElement): HTMLElement {
    const container = document.createElement("div");
    container.className = "mermaid";
    container.textContent = block.textContent;
    container.title = CONFIG.messages.diagram.tooltip;

    replaceCodeBlock(block, container);
    return container;
  }
}
