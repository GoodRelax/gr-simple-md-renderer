import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import DOMPurify from "dompurify";
import { createMermaid, renderErrorSvg } from "mermaid";
import ExternalImageGate from "../js/classes/ExternalImageGate.ts";
import MermaidFrame, { MERMAID_CONFIG, preparedSource } from "../js/classes/MermaidFrame.ts";
import { CONFIG } from "../js/config.ts";
import type { Drawing } from "../js/classes/MermaidFrame.ts";
import type { MermaidLibrary } from "../js/libraryNames.ts";

// Spec: 5.28, INV-19, CON-12.
// Why: Mermaid 13 needs no layout of the browser, so the real one draws here too; the policy, the requests and the fonts are mermaidFrame.e2e.js.

/** Summary: The text shall be the script of a stand-in for mermaid, whose renderSync(text, { id }) is the body given. */
const script = (render: string) => `
  window.calls = [];
  __grsmdBoot.provide("mermaid", {
    initialize: (config) => calls.push(["initialize", config]),
    renderSync: (text, { id, config }) => { calls.push(["render", id, text, config]); ${render} },
    renderErrorSvg: (error) => "<svg class='error'></svg>",
    isReady: () => true,
  });`;
/** Summary: The text shall be the script that takes the guard off innerHTML. */
const NO_GUARD = 'Object.defineProperty(Element.prototype, "innerHTML", { set() {} });';
/** Summary: The text shall be the script that hands over the real mermaid of the test. */
const REAL = '__grsmdBoot.provide("mermaid", parent.__mermaid);';
const KINDS = [
  "flowchart LR\n  A[one] -- text --> B{two}\n  subgraph S\n    C((c))\n  end\n  B -.-> C\n  style A fill:#f00",
  "sequenceDiagram\n  participant A\n  actor B\n  A->>B: hi\n  loop x\n    B-->>A: yes\n  end\n  Note over A,B: note",
  "classDiagram\n  class A {\n    +String name\n    +run() void\n  }\n  A <|-- B",
  "stateDiagram-v2\n  [*] --> A\n  A --> B : go",
  "erDiagram\n  A ||--o{ B : has\n  A {\n    string name PK\n  }",
  "gantt\n  dateFormat YYYY-MM-DD\n  section S\n  T :a1, 2026-01-01, 30d",
  "pie title P\n  \"a\" : 1\n  \"b\" : 2",
  "mindmap\n  root((r))\n    a\n    b",
  "gitGraph\n  commit\n  branch b\n  commit",
  "timeline\n  title T\n  2026 : one",
  "journey\n  title J\n  section S\n    Go: 5: Me",
  "quadrantChart\n  x-axis Low --> High\n  A: [0.3, 0.6]",
  "xychart-beta\n  x-axis [a, b]\n  bar [1, 2]",
  "sankey-beta\nA,B,10",
  "block-beta\n  columns 2\n  a b",
  "C4Context\n  Person(a, \"A\")\n  System(b, \"B\")\n  Rel(a, b, \"u\")",
  "requirementDiagram\n  requirement r {\n    id: 1\n    text: t\n    risk: high\n    verifymethod: test\n  }",
  "architecture-beta\n  service a(server)[A]",
  "packet-beta\n  0-15: \"p\"",
  "kanban\n  todo[Todo]\n    t1[one]",
  "%%{init: {\"look\": \"handDrawn\"}}%%\nflowchart LR\n  A --> B",
];

describe("AT-MMF MermaidFrame: mermaid draws in a hidden frame that loads nothing (5.28)", () => {
  let preview: HTMLElement;
  let gate: ExternalImageGate;
  let box: HTMLElement;
  let real: MermaidLibrary;

  beforeAll(async () => {
    // Why: jsdom has no canvas, so mermaid takes the widths of its own tables.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const mermaid = createMermaid();
    const types = mermaid.getRegisteredDiagramsMetadata().map(({ id }) => id).filter((id) => id !== "error" && id !== "---");
    await mermaid.preload({ types, layouts: ["tree", "compass", "swimlane"], themes: ["default", "dark", "forest"] });
    real = { initialize: mermaid.initialize, renderSync: mermaid.renderSync, renderErrorSvg, isReady: () => true };
  });
  beforeEach(() => {
    // Why: jsdom has no style sheet made from a text; its own sheet of a style element has the same rules.
    vi.stubGlobal("CSSStyleSheet", class {
      sheet: CSSStyleSheet | null = null;
      replaceSync(text: string) {
        const style = document.createElement("style");
        style.textContent = text;
        document.head.append(style);
        this.sheet = style.sheet;
        style.remove();
      }
      get cssRules() {
        return this.sheet?.cssRules;
      }
      deleteRule(index: number) {
        this.sheet?.deleteRule(index);
      }
    });
    document.body.innerHTML = '<div id="preview"><blockquote class="q"><div class="mermaid"></div></blockquote></div>';
    preview = document.getElementById("preview") as HTMLElement;
    // Why: The window that a frame has as its parent is not the global object of the test.
    const probe = document.createElement("iframe");
    preview.append(probe);
    Object.assign((probe.contentWindow as Window).parent, { __mermaid: real });
    probe.remove();
    box = preview.querySelector(".mermaid") as HTMLElement;
    gate = new ExternalImageGate(preview);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    // Why: jsdom empties the body of a removed frame with innerHTML, which the guard of the frame refuses.
    for (const { contentWindow } of document.querySelectorAll("iframe")) (contentWindow as Window & typeof globalThis).eval(NO_GUARD);
    document.body.innerHTML = "";
    document.head.innerHTML = "";
  });

  const open = (code: string) => new MermaidFrame(code, DOMPurify, gate);
  const draw = (frame: MermaidFrame, source: string, theme = "light") => frame.draw(source, box, 500, theme);
  const frameWindow = () => document.querySelector("iframe")?.contentWindow as Window & typeof globalThis & { calls: unknown[][] };
  const htmlOf = ({ content }: Drawing) => {
    const holder = document.createElement("div");
    if (content) holder.append(document.importNode(content, true));
    return holder.innerHTML;
  };

  it("AT-MMF-01 should hide the frame, give it the page's policy with no image and no fetch in front, and give the page no mermaid", () => {
    document.head.innerHTML = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https:; connect-src https://a.invalid; script-src x">`;
    open(script(""));
    const element = document.querySelector("iframe") as HTMLIFrameElement;
    expect(element.getAttribute("aria-hidden")).toBe("true");
    expect(element.tabIndex).toBe(-1);
    const doc = element.contentDocument as Document;
    expect(doc.compatMode).toBe("CSS1Compat");
    expect(doc.querySelector("meta")?.content).toBe("img-src 'none'; connect-src 'none'; default-src 'none'; script-src x");
    expect(window).not.toHaveProperty("calls");
  });

  it("AT-MMF-02 should make no frame to draw with for a script that hands nothing over", () => {
    expect(() => open(NO_GUARD)).toThrow("mermaid did not run");
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("AT-MMF-03 (CON-12) should give mermaid its fixed settings once, and the theme and an id of its own for each drawing", async () => {
    const frame = open(script('return { svg: "<svg><g></g></svg>" };'));
    expect(htmlOf(await draw(frame, "a", "dark"))).toBe("<svg><g></g></svg>");
    await draw(frame, "b");
    const { calls, document: doc } = frameWindow();
    expect(calls.map(([name]) => name)).toEqual(["initialize", "render", "render"]);
    expect(calls[0][1]).toEqual(MERMAID_CONFIG);
    expect(calls.slice(1).map(([, , text, config]) => [text, config])).toEqual([["a", { theme: "dark", gantt: { useWidth: 500 } }], ["b", { theme: "default", gantt: { useWidth: 500 } }]]);
    expect(calls[1][1]).not.toBe(calls[2][1]);
    expect(doc.body.childElementCount).toBe(0);
  });

  it("AT-MMF-04 (CON-12) should keep the fixed settings whatever the text of a diagram asks for", async () => {
    const frame = open(REAL);
    const link = 'flowchart LR\n  A --> B\n  click A href "javascript:alert(1)"';
    const drawing = await draw(frame, `%%{init: {"securityLevel": "loose", "output": {"cssVariables": true}, "maxEdges": 9999, "theme": "forest"}}%%\n${link}`);
    expect(drawing.error).toBeUndefined();
    expect(htmlOf(drawing)).not.toMatch(/javascript|var\(/);
    expect(htmlOf(drawing)).toContain("#cde498"); // Why: This is a color of the theme "forest", which a text may choose.
  });

  it.each([
    ["\n  a\n    b\n  ", "a\n  b"],
    ["a\n  b\n c", "a\n b\nc"],
    ["a", "a"],
    ["x<br>y<BR />z", "x<br/>y<br/>z"],
  ])("AT-MMF-05 should prepare the source as mermaid.run does: %j", (source, expected) => {
    expect(preparedSource(source)).toBe(expected);
  });

  it("AT-MMF-06 (INV-19) should drop in the frame what can fetch, and refuse markup and images", () => {
    open(script(""));
    const win = frameWindow();
    const g = win.document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("fill", "url(https://a.invalid/x)");
    g.setAttribute("stroke", "url(#ok)");
    g.setAttributeNS(null, "style", "background:url(https://a.invalid/x)");
    g.style.setProperty("mask", "url(https://a.invalid/x)");
    g.style.setProperty("color", "red");
    expect(g.outerHTML).toBe('<g stroke="url(#ok)" style="color: red;"></g>');
    const image = win.document.createElementNS("http://www.w3.org/2000/svg", "image");
    image.setAttribute("href", "https://a.invalid/x");
    expect(image.hasAttribute("href")).toBe(false);
    const div = win.document.createElement("div");
    expect(() => (div.innerHTML = "<b>x</b>")).toThrow("no markup");
    expect(() => div.insertAdjacentHTML("beforeend", "<b>x</b>")).toThrow("no markup");
    expect(() => new win.Image()).toThrow("no markup");
  });

  it("AT-MMF-07 (INV-19) should clean what mermaid returns before it can come into the page: scripts, HTML, values that can fetch, and ids of the app", async () => {
    const frame = open(script(`return { svg: '<svg onload="x()"><script>x()</script><g filter="url(https://a.invalid/x#f)" fill="url(#g)"></g><foreignObject><img src="https://a.invalid/x"><b>t</b></foreignObject><g id="grsmd-lib-katex"></g></svg>' };`));
    expect(htmlOf(await draw(frame, "a"))).toBe('<svg><g fill="url(#g)"></g><g></g></svg>');
  });

  it.each([
    ["the element and what is in it", "#ID .a, #ID:not(.b, .c) > p[title='x,y'] { fill: red }", true],
    ["an animation", "@keyframes k { from { opacity: 0 } }", true],
    ["another element", "body { display: none }", false],
    ["a list with another element", "#ID .a, p { fill: red }", false],
    ["a longer id", "#ID0 { fill: red }", false],
    ["an element that has the diagram", ":is(#ID, body) { fill: red }", false],
    ["a rule in a media query", "@media all { body { fill: red } }", false],
    ["a font", "@font-face { font-family: Q; src: local(Q) }", false],
  ])("AT-MMF-14 should keep the rules for the diagram only in the style sheet of a diagram: %s", async (_name, css, isKept) => {
    const frame = open(script(`return { svg: "<svg id='" + id + "'><style>#" + id + "{fill:blue} " + "${css}".replaceAll("ID", id) + "</style></svg>" };`));
    const { content } = await draw(frame, "a");
    const text = content?.querySelector("style")?.textContent ?? "";
    expect(text).toContain("blue");
    expect(/red|opacity|local/.test(text)).toBe(isKept);
  });

  it.each(["_blank", "_top", "own"])("AT-MMF-15 should open a new tab that cannot reach GRSMD for a link with the target %s", async (target) => {
    const frame = open(script(`return { svg: '<svg><a href="https://a.invalid/" target="${target}" rel="opener"><text>t</text></a><a href="#b"><text>u</text></a></svg>' };`));
    const [link, plain] = (await draw(frame, "a")).content?.querySelectorAll("a") ?? [];
    expect([link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["_blank", "noopener"]);
    expect(plain.hasAttribute("target")).toBe(false);
  });

  const IMAGE = 'flowchart LR\n  A@{ img: "https://a.invalid/x.png", label: "x" } --> B';

  it("AT-MMF-08 (INV-19) should hold an external image: no URL, and the placeholder of the gate, whose consent asks for the drawing again", async () => {
    const drawing = await draw(open(REAL), IMAGE);
    expect(drawing.content?.querySelectorAll("image")).toHaveLength(1);
    expect(htmlOf(drawing)).not.toContain("a.invalid");
    const redraw = vi.fn();
    const placeholder = (drawing.held as NonNullable<Drawing["held"]>)(redraw);
    expect(placeholder.textContent).toBe(CONFIG.messages.externalImage.placeholder("", "a.invalid"));
    preview.append(placeholder);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    expect(gate.requestConsent()).toBe(true);
    expect(redraw).toHaveBeenCalledExactlyOnceWith(placeholder);
  });

  it("AT-MMF-09 (INV-19) should put the address of the gate into the image after the consent, whole and not stretched", async () => {
    vi.spyOn(gate, "addressOf").mockImplementation((url) => `${url}?marked`);
    const drawing = await draw(open(REAL), IMAGE);
    const image = drawing.content?.querySelector("image");
    expect(image?.getAttribute("href")).toBe("https://a.invalid/x.png?marked");
    expect(image?.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
    expect(drawing.held).toBeUndefined();
  });

  it("AT-MMF-11 (CON-03) should give mermaid's picture of an error, and no content when there is none", async () => {
    const wrong = await draw(open(REAL), "flowchart LR\n  A[x (((");
    expect(wrong.content?.querySelector("svg")?.textContent).toContain("line 2");
    expect((wrong.error as Error).name).toBe("MermaidError");
    const none = await draw(open('__grsmdBoot.provide("mermaid", { initialize() {}, isReady: () => true, renderSync() { throw new Error("a"); }, renderErrorSvg() { throw new Error("b"); } });'), "a");
    expect(none.content).toBeNull();
    expect(none.error).toBeDefined();
  });

  it.each([
    ["500 edges", 500, false],
    ["501 edges", 501, true],
  ])("AT-MMF-12 (INV-132) should limit the size of a diagram, because a drawing cannot be stopped: %s", async (_name, count, isRefused) => {
    const source = `flowchart LR\n${Array.from({ length: count }, (_, i) => `  n${i} --> n${i + 1}`).join("\n")}`;
    const { error } = await draw(open(REAL), source);
    expect((error as { code?: string } | undefined)?.code).toBe(isRefused ? "LIMIT" : undefined);
  });

  it("AT-MMF-13 should make the tooltip of a node a title with its text", async () => {
    const drawing = await draw(open(REAL), 'flowchart LR\n  A[one] --> B\n  click A href "https://a.invalid/" "tip <b>two</b>"');
    expect([...(drawing.content?.querySelectorAll("title") ?? [])].map((title) => title.textContent)).toContain("tip <b>two</b>");
    expect(drawing.content?.querySelector("a")?.getAttribute("href")).toBe("https://a.invalid/");
  });

  it("AT-MMF-19 (INV-132) should wait until every kind of diagram is loaded, and give up after the limit", async () => {
    const LATE = 'window.isLoaded = false; __grsmdBoot.provide("mermaid", { initialize() {}, isReady: () => isLoaded, renderSync: () => ({ svg: "<svg></svg>" }), renderErrorSvg: () => "<svg></svg>" });';
    const frame = open(LATE);
    const drawing = draw(frame, "a");
    setTimeout(() => Object.assign(frameWindow(), { isLoaded: true }), 20);
    expect(htmlOf(await drawing)).toBe("<svg></svg>");
    vi.useFakeTimers();
    Object.assign(frameWindow(), { isLoaded: false });
    const never = draw(frame, "a");
    await vi.advanceTimersByTimeAsync(5001);
    expect(await never).toMatchObject({ content: null, error: expect.anything() });
  });

  it("AT-MMF-20 (5.28) should draw a Gantt chart as wide as the box, or as its text says", async () => {
    const gantt = "gantt\n  dateFormat YYYY-MM-DD\n  section S\n  T :a1, 2026-01-01, 30d";
    const widthOf = async (source: string) => (await drawer.draw(source, box, 640, "light")).content?.querySelector("svg")?.getAttribute("viewBox")?.split(" ")[2];
    const drawer = open(REAL);
    expect(await widthOf(gantt)).toBe("640");
    expect(await widthOf(`---\nconfig:\n  gantt:\n    useWidth: 900\n---\n${gantt}`)).toBe("900");
  });

  it.each(KINDS.map((source) => [source.split("\n").find((line) => !line.startsWith("%%"))?.split(" ")[0], source]))("AT-MMF-21 (CON-12) should lose nothing of mermaid's own picture in the cleaning: %s", async (_name, source) => {
    const drawing = await draw(open(REAL), source as string);
    expect(drawing.error).toBeUndefined();
    const id = drawing.content?.querySelector("svg")?.id as string;
    const whole = new DOMParser().parseFromString(real.renderSync(preparedSource(source as string), { id, config: { theme: "default", gantt: { useWidth: 500 } } }).svg, "image/svg+xml");
    whole.documentElement.classList.remove("mermaid"); // Why: The class names the box of GRSMD.
    /** Summary: The function shall list each element with its attributes. */
    const partsOf = (root: ParentNode) =>
      [...root.querySelectorAll("*")].map((node) => `${node.localName} ${[...node.attributes].map(({ name, value }) => (name === "rel" ? name : `${name}=${value}`)).filter((text) => !text.startsWith("xmlns")).sort().join(" ")}`);
    expect(partsOf(drawing.content as DocumentFragment)).toEqual(partsOf(whole));
    expect(drawing.content?.textContent).toBe(whole.documentElement.textContent);
    expect(drawing.content?.querySelector("style, foreignObject, script, .mermaid")).toBeNull();
  });
});
