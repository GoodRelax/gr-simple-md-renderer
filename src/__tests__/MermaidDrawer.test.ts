import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { handDrawn } from "@mermaid-js/plugin-hand-drawn";
import { treeWriter } from "@mermaid-js/core/svg";
import { createMermaid } from "mermaid";
import DompurifyDiagramSanitizer from "../js/classes/DompurifyDiagramSanitizer.ts";
import type DomImagePlaceholder from "../js/classes/DomImagePlaceholder.ts";
import MermaidDrawer from "../js/classes/MermaidDrawer.ts";
import { CONFIG } from "../js/config.ts";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import { resetSpent } from "../js/lazy/mermaidLimits.ts";
import { LONGEST_LABEL } from "../js/mermaidRepairs.ts";
import { MERMAID_CONFIG, openMermaid } from "../js/lazy/openMermaid.ts";
import { DRAWING_OPTIONS, DRAWN, LONG_IDS, LONG_LABELS, LONG_NAMES, ORDINARY, REFUSED, TOO_LONG_LABELS, composeOf, inTurn, lanesOf, many, oneLabel, sketched, vennOf } from "./helpers/limitedDiagrams.ts";
import { imagePartsOf } from "./helpers/consentParts.ts";
import type NearView from "../js/classes/NearView.ts";
import type { Drawing, MermaidLibrary } from "../js/libraryPorts.ts";
import { preparedSource } from "../js/mermaidSource.ts";
import { SLOW_DIAGRAM_LIMITS, filledWidthPlusHeight, isSlowJson, isSlowYaml } from "../js/lazy/mermaidSizes.ts";

// Spec: 5.28, INV-19, CON-12.
// Why: Mermaid 13 needs no layout of the browser, so the real one draws here too; the policy, the requests and the fonts are mermaidDrawer.e2e.js.

/** Summary: The function shall make a stand-in for mermaid that returns this text, with the id of the drawing for ID. */
const returning = (svg: string): MermaidLibrary => ({
  ready: Promise.resolve(),
  renderSync: (_text, { id }) => ({ svg: svg.replaceAll("ID", id) }),
  renderErrorSvg: () => "<svg class='error'></svg>",
  useFormulas: () => {},
});
const TOO_LONG_PICTURE = "The rendered SVG is longer than the limit of 4000000 characters.";
const TOO_MUCH_TEXT = "This diagram has too much text to draw.";
const TOO_LONG_LABEL = "A label of this diagram, or the path to one of its values, is longer than the limit of 20000 characters.";
const WIDE_NODE = `flowchart LR\n  A["${"m".repeat(2000)}"]`; // Why: At 100 px it is wider than the length that hand-drawn shapes may take.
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

describe("AT-MMF MermaidDrawer: mermaid draws, and the page gets what was cleaned (5.28)", () => {
  let preview: HTMLElement;
  let placeholders: DomImagePlaceholder;
  let box: HTMLElement;
  let real: MermaidLibrary;
  const plainPictures = new Map<string, string>();

  beforeAll(async () => {
    // Why: jsdom has no canvas, so mermaid takes the widths of its own tables.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    // Why: openMermaid() changes the kinds in place, so mermaid by itself draws first.
    const plain = createMermaid();
    plain.initialize(MERMAID_CONFIG);
    await plain.registerPlugins([handDrawn]);
    await plain.preload({ types: ["venn", "swimlane", "json", "yaml", "c4", "class", "er", "mindmap", "requirement", "state"], layouts: ["tree", "swimlane"], themes: ["default"] });
    await plain.prepare("flowchart LR\n  mermaid A {\n    venn\n    set a\n  }");
    for (const source of [...Object.values(ORDINARY).flat(), "yaml\nb: &b {k: 1}\nr: *b", "yaml\nb: &b {k: 1}\nl: [*b, 2]\nm:\n  <<: *b\n  z: 1", composeOf(12)]) plainPictures.set(source, plain.renderSync(source, DRAWING_OPTIONS).svg);
    real = openMermaid();
    await real.ready;
  });
  beforeEach(() => {
    document.body.innerHTML = '<div id="preview"><blockquote class="q"><div class="mermaid"></div></blockquote></div>';
    preview = document.getElementById("preview") as HTMLElement;
    box = preview.querySelector(".mermaid") as HTMLElement;
    placeholders = imagePartsOf(preview).placeholders;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
    document.head.innerHTML = "";
  });

  const open = (library: MermaidLibrary) => new MermaidDrawer(library, new DompurifyDiagramSanitizer(), placeholders);
  const draw = (drawer: MermaidDrawer, source: string, theme = "light") => drawer.draw(source, box, 500, theme);
  const htmlOf = ({ content }: Drawing) => {
    const holder = document.createElement("div");
    if (content) holder.append(document.importNode(content, true));
    return holder.innerHTML;
  };

  it("AT-MMF-03 (CON-12) should give the theme and an id of its own for each drawing, after mermaid is ready", async () => {
    const calls: unknown[][] = [];
    let isReady = false;
    const library = { ...returning("<svg><g></g></svg>"), ready: Promise.resolve().then(() => void (isReady = true)) };
    const drawer = open({ ...library, renderSync: (text, options) => (calls.push([isReady, text, options.id, options.config]), library.renderSync(text, options)) });
    expect(htmlOf(await draw(drawer, "a", "dark"))).toBe("<svg><g></g></svg>");
    await draw(drawer, "b");
    expect(calls.map(([ready, text, , config]) => [ready, text, config])).toEqual([[true, "a", { theme: "dark", gantt: { useWidth: 500 } }], [true, "b", { theme: "default", gantt: { useWidth: 500 } }]]);
    expect(calls[0][2]).not.toBe(calls[1][2]);
    expect(document.body.children).toHaveLength(1);
  });

  it("AT-MMF-04 (CON-12) should keep the fixed settings whatever the text of a diagram asks for", async () => {
    const frame = open(real);
    const link = 'flowchart LR\n  A --> B\n  click A href "javascript:alert(1)"';
    const drawing = await draw(frame, `%%{init: {"securityLevel": "loose", "output": {"cssVariables": true}, "maxEdges": 9999, "theme": "forest"}}%%\n${link}`);
    expect(drawing.error).toBeUndefined();
    expect(htmlOf(drawing)).not.toMatch(/javascript|var\(/);
    expect(htmlOf(drawing)).toContain("#cde498"); // Why: This is a color of the theme "forest", which a text may choose.
    expect(MERMAID_CONFIG).toEqual({ startOnLoad: false, securityLevel: "strict", output: { cssVariables: false }, maxTextSize: 50_000, maxEdges: 500, secure: ["layout"] });
  });

  it.each([
    ["\n  a\n    b\n  ", "a\n  b"],
    ["a\n  b\n c", "a\n b\nc"],
    ["a", "a"],
    ["x<br>y<BR />z", "x<br/>y<br/>z"],
  ])("AT-MMF-05 should prepare the source as mermaid.run does: %j", (source, expected) => {
    expect(preparedSource(source)).toBe(expected);
  });

  it("AT-MMF-07 (INV-19) should clean what mermaid returns before it can come into the page: scripts, HTML, values that can fetch, and ids of the app", async () => {
    const frame = open(returning(`<svg onload="x()"><script>x()</script><style>g{fill:url(https://a.invalid/x)}</style><g filter="url(https://a.invalid/x#f)" fill="url(#g)"></g><foreignObject><img src="https://a.invalid/x"><b>t</b></foreignObject><g id="grsmd-lib-katex"></g></svg>`));
    expect(htmlOf(await draw(frame, "a"))).toBe('<svg><g fill="url(#g)"></g><g></g></svg>');
  });

  it("AT-MMF-60 (INV-140 (5)) should take the classes of the parts of the app off a drawing, whose source can name them, and keep its colors", async () => {
    const drawing = await draw(open(real), "flowchart LR\n  A[word]:::modal --> B[other]:::mine\n  classDef modal fill:#fedcba\n  classDef mine fill:#abcdef");
    const classes = [...(drawing.content?.querySelectorAll("*") ?? [])].flatMap((element) => [...element.classList]);
    const html = htmlOf(drawing);
    expect(drawing.error).toBeUndefined();
    expect(["mine", "node", "modal", "mermaid"].filter((name) => classes.includes(name))).toEqual(["mine", "node"]);
    expect([html.includes("#fedcba"), html.includes("#abcdef")]).toEqual([true, true]);
  });

  it.each(["_blank", "_top", "own"])("AT-MMF-15 should open a new tab that cannot reach GRSMD for a link with the target %s", async (target) => {
    const frame = open(returning(`<svg><a href="https://a.invalid/" target="${target}" rel="opener"><text>t</text></a><a href="#b"><text>u</text></a></svg>`));
    const [link, plain] = (await draw(frame, "a")).content?.querySelectorAll("a") ?? [];
    expect([link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["_blank", "noopener"]);
    expect(plain.hasAttribute("target")).toBe(false);
  });

  const IMAGE = 'flowchart LR\n  A@{ img: "https://a.invalid/x.png", label: "x" } --> B';

  it("AT-MMF-08 (INV-19) should hold an external image: no URL, and the placeholder, whose consent asks for the drawing again", async () => {
    const drawing = await draw(open(real), IMAGE);
    expect(drawing.content?.querySelectorAll("image")).toHaveLength(1);
    expect(htmlOf(drawing)).not.toContain("a.invalid");
    const redraw = vi.fn();
    const placeholder = (drawing.held as NonNullable<Drawing["held"]>)(redraw);
    expect(placeholder.textContent).toBe(CONFIG.messages.externalImage.placeholder("", "a.invalid"));
    preview.append(placeholder);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    placeholder.click();
    expect(confirm).toHaveBeenCalledOnce();
    expect(redraw).toHaveBeenCalledExactlyOnceWith(placeholder);
  });

  it("AT-MMF-09 (INV-19) should put the address from the placeholders into the image after the consent, whole and not stretched", async () => {
    vi.spyOn(placeholders, "addressOf").mockImplementation((url) => `${url}?marked`);
    const drawing = await draw(open(real), IMAGE);
    const image = drawing.content?.querySelector("image");
    expect(image?.getAttribute("href")).toBe("https://a.invalid/x.png?marked");
    expect(image?.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
    expect(drawing.held).toBeUndefined();
  });

  it("AT-MMF-64 (INV-143) should show an image of the document's folder at once, and wait for the consents of the others", async () => {
    const page = document.createElement("div");
    const { placeholders: launched, images } = imagePartsOf(page);
    images.endConsent("C:\\work\\doc\\plan.md");
    images.noteDocumentShown();
    const drawer = (urls: string[]) => new MermaidDrawer(returning(`<svg>${urls.map((url) => `<image href="${url}"></image>`).join("")}</svg>`), new DompurifyDiagramSanitizer(), launched);
    const addresses = ({ content }: Drawing) => [...(content?.querySelectorAll("image") ?? [])].map((image) => image.getAttribute("href"));
    const near = await draw(drawer(["images/a.png"]), "a");
    expect([addresses(near), near.held]).toEqual([["file:///C:/work/doc/images/a.png"], undefined]);

    const three = drawer(["a.png", "../b.png", "https://a.invalid/x.png"]);
    const before = await draw(three, "a");
    expect(addresses(before)).toEqual(["file:///C:/work/doc/a.png", null, null]);
    page.append((before.held as NonNullable<Drawing["held"]>)(vi.fn()));
    const waiting = CONFIG.messages.externalImage.placeholder("", "C:\\work, a.invalid");
    expect(page.textContent).toBe(waiting);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    page.querySelector<HTMLElement>(".external-image-placeholder")?.click();
    expect(confirm.mock.calls).toEqual([[CONFIG.messages.otherFolderImage.consent], [CONFIG.messages.externalImage.consent]]);
    expect(page.textContent).toBe(waiting); // Why: The placeholder stands until the diagram is drawn again.
    expect(addresses(await draw(three, "a"))).toEqual(["file:///C:/work/doc/a.png", "file:///C:/work/b.png", "https://a.invalid/x.png"]);
  });

  it("AT-MMF-11 (CON-03) should give mermaid's picture of an error, and no content when there is none", async () => {
    const wrong = await draw(open(real), "flowchart LR\n  A[x (((");
    expect(wrong.content?.querySelector("svg")?.textContent).toContain("line 2");
    expect((wrong.error as Error).name).toBe("MermaidError");
    const fail = () => {
      throw new Error("a");
    };
    const none = await draw(open({ ...returning(""), renderSync: fail, renderErrorSvg: fail }), "a");
    expect(none.content).toBeNull();
    expect(none.error).toBeDefined();
  });

  it.each([
    ["500 edges", 500, false],
    ["501 edges", 501, true],
  ])("AT-MMF-12 (INV-132) should limit the size of a diagram, because a drawing cannot be stopped: %s", async (_name, count, isRefused) => {
    const source = `flowchart LR\n${Array.from({ length: count }, (_, i) => `  n${i} --> n${i + 1}`).join("\n")}`;
    const { error } = await draw(open(real), source);
    expect((error as { code?: string } | undefined)?.code).toBe(isRefused ? "LIMIT" : undefined);
  });

  it("AT-MMF-13 should make the tooltip of a node a title with its text", async () => {
    const drawing = await draw(open(real), 'flowchart LR\n  A[one] --> B\n  click A href "https://a.invalid/" "tip <b>two</b>"');
    expect([...(drawing.content?.querySelectorAll("title") ?? [])].map((title) => title.textContent)).toContain("tip <b>two</b>");
    expect(drawing.content?.querySelector("a")?.getAttribute("href")).toBe("https://a.invalid/");
  });

  it("AT-MMF-19 (5.28) should give no content when mermaid does not get ready", async () => {
    const drawing = await draw(open({ ...returning("<svg></svg>"), ready: Promise.reject(new Error("a")) }), "a");
    expect(drawing).toMatchObject({ content: null, error: expect.anything() });
  });

  it.each(REFUSED)("AT-MMF-22 (INV-132) should refuse a short diagram that would stop the page, with its reason: %s", async (_name, source) => {
    const { error, content } = await draw(open(real), source);
    expect((error as { code?: string } | undefined)?.code).toBe("LIMIT");
    expect(content?.querySelector("svg")).not.toBeNull();
  });

  it.each(DRAWN)("AT-MMF-23 (INV-132) should draw what is not over the limits: %s", async (_name, source) => {
    expect((await draw(open(real), source)).error).toBeUndefined();
  });

  it("AT-MMF-24 (5.28) should tell a slow JSON or YAML text by what stands outside its value", () => {
    const long = "x".repeat(SLOW_DIAGRAM_LIMITS.jsonOutsideRun + 1);
    const fits = "x".repeat(SLOW_DIAGRAM_LIMITS.jsonOutsideRun);
    expect([`json\n{"a": "${long}"}`, `json\n{}\n${fits}`, `json\n{}\nstyle a fill:${long}`, `json\n  %% ${long}\n{}`, `json\n{"a": "\\"]}${long}"}`].map((text) => isSlowJson(text))).toEqual(Array(5).fill(false));
    expect([`json\n{"a": 1}\n${long}`, `json\n{"a": 1}}${long}`, `json\n{}\n${`${fits}\n`.repeat(9)}`].map((text) => isSlowJson(text))).toEqual(Array(3).fill(true));
    expect(isSlowJson(`${long}\njson\n{}`, long.length)).toBe(false);
    expect([`yaml\na: ${long}`, `\n%% ${long}\nyaml\na: 1`, `yaml ${long}`].map((text) => isSlowYaml(text))).toEqual([false, false, true]);
  });

  it.each(LONG_NAMES)("AT-MMF-35 (INV-132) should draw a long name that many parts repeat in a second, or refuse a picture that is too long: %s", (_name, source) => {
    const start = performance.now();
    let reason = "";
    try {
      expect(real.renderSync(source, DRAWING_OPTIONS).svg.length).toBeLessThanOrEqual(4_000_000);
    } catch (error) {
      reason = (error as Error).message;
    }
    expect(performance.now() - start).toBeLessThan(1000);
    expect(["", TOO_LONG_PICTURE, TOO_MUCH_TEXT, TOO_LONG_LABEL]).toContain(reason);
  });

  it.each(LONG_LABELS)("AT-MMF-41 (5.28) should refuse in a second a diagram that lays out too much text: %s", (_name, source) => {
    const start = performance.now();
    expect(() => real.renderSync(source, DRAWING_OPTIONS)).toThrow(TOO_MUCH_TEXT);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("AT-MMF-54 (5.28) should count a part of a text more than its letters, and yet more after many parts of the same text, but not after those of other texts", () => {
    const partsOf = (texts: number, parts: number) => () => {
      const { tree } = treeWriter();
      resetSpent();
      for (const _ of Array(texts)) {
        const text = tree.append(tree.root, "text");
        for (const _part of Array(parts)) tree.appendText(tree.append(text, "tspan"), "a");
      }
    };
    expect(partsOf(100, 100)).not.toThrow();
    expect(partsOf(70_000, 1)).toThrow(TOO_MUCH_TEXT);
    expect(partsOf(1, 5000)).toThrow(TOO_MUCH_TEXT);
    resetSpent();
  });

  it("AT-MMF-42 (5.28) should count the text of all diagrams of one drawing, and begin anew with the next one", () => {
    const labels = (count: number) => `flowchart LR\n${many(count, (i) => ` a${i}["${"d ".repeat(1900)}"]`, "\n")}`;
    for (const _ of Array(20)) expect(real.renderSync(labels(8), DRAWING_OPTIONS).svg).toContain("<svg");
    const edges = (count: number) => `flowchart LR\n a -->|"${"d ".repeat(500)}"| ${many(count, (i) => `a${i}`, " & ")}`;
    expect(real.renderSync(edges(150), DRAWING_OPTIONS).svg).toContain("<svg");
    expect(() => real.renderSync(inTurn(4, () => edges(120)), DRAWING_OPTIONS)).toThrow(TOO_MUCH_TEXT);
  });

  it("AT-MMF-43 (5.28) should draw a label of 20,000 characters", () => {
    const labels = [oneLabel("words ", LONGEST_LABEL), oneLabel("a line of a note<br/>", LONGEST_LABEL), oneLabel("\u3042\u3001", LONGEST_LABEL), oneLabel("d", LONGEST_LABEL / 2)]; // Why: One word of that length counts more than a drawing may have.
    for (const source of labels) expect(real.renderSync(source, DRAWING_OPTIONS).svg).toContain("<svg");
  });

  it.each(TOO_LONG_LABELS)("AT-MMF-53 (5.28) should refuse a label that is too long, and say so: %s", (_name, source) => {
    expect(() => real.renderSync(source, DRAWING_OPTIONS)).toThrow(TOO_LONG_LABEL);
  });

  it.each([
    ["linkStyle", "flowchart LR\n a --> b\n linkStyle 0 @"],
    ["linkStyle default", "flowchart LR\n a --> b\n linkStyle default @"],
    ["style", "flowchart LR\n a --> b\n style a @"],
    ["classDef", "flowchart LR\n a:::k --> b\n classDef k @"],
    ["classDef default", "flowchart LR\n a --> b\n classDef default @"],
    ["the style of a group", "flowchart LR\n subgraph s\n a\n end\n style s @"],
    ["a class of a state", "stateDiagram-v2\n A --> B\n classDef k @\n class A k"],
    ["the style of a block", "block-beta\n a b\n style a @"],
    ["the style of a value", 'json\n{"a": 1}\nstyle a @'],
    ["a diagram in a diagram", "flowchart LR\n  mermaid X {\n    flowchart LR\n    a --> b\n    classDef default @\n  }"],
  ])("AT-MMF-48 (5.28) should leave out more dashes than the limit and mixed colors, and make letters smaller that are too large and lines thinner that are too wide, wherever a text writes them: %s", (_name, source) => {
    const draw = (style: string) => real.renderSync(source.replace("@", style), DRAWING_OPTIONS).svg;
    expect(draw("stroke-dasharray:7 1.5,stroke-width:20px")).toContain('stroke-dasharray="7 1.5"');
    for (const crafted of ["7 1.5,stroke-width:20.1px", "7 1.5,stroke-width:6em", "7 0.5", "7 1.5em", "-0 7"]) expect(draw(`stroke-dasharray:${crafted}`), crafted).not.toContain('stroke-dasharray="7 ');
    expect(draw("stroke-dasharray:-0 7")).not.toContain("-0 7");
    for (const crafted of ["", ",stroke-width:1px", ",stroke-width:20px", ",stroke-width:6em"]) expect(draw(`mix-blend-mode:multiply${crafted}`), `mixed colors${crafted}`).not.toContain("mix-blend-mode");
    expect(draw("font-size:5000px,stroke:#123456")).toContain("#123456");
    expect(draw("font-size:5000px,stroke:#123456")).not.toContain("5000px");
    expect(draw("stroke-width:999px")).toContain('stroke-width="999px"');
    for (const width of ["1000000px", "300em", "99999%"]) {
      expect(draw(`stroke-width:${width}`), width).toContain('stroke-width="1000"');
      expect(draw(`stroke-width:${width}`), width).not.toContain(width);
    }
  });

  it.each([
    ["the theme", { themeVariables: { fontSize: "5000px" } }, "flowchart LR\n a[one] --> b[two]"],
    ["a setting of a kind", { sequence: { messageFontSize: 5000, actorFontSize: 5000 } }, "sequenceDiagram\n A->>B: x"],
  ])("AT-MMF-49 (5.28) should draw letters of 100 px at most, in boxes that fit them, when %s asks for more", (_name, config, body) => {
    const draw = (settings: object) => real.renderSync(`%%{init: ${JSON.stringify(settings)}}%%\n${body}`, DRAWING_OPTIONS).svg;
    const sizes = [...draw(config).matchAll(/font-size="([\d.]+)/g)].map(([, size]) => Number(size));
    expect(Math.max(...sizes)).toBe(100);
    if ("themeVariables" in config) expect(draw(config)).toBe(draw({ themeVariables: { fontSize: "100px" } }));
  });

  it.each<[string, "line" | "path" | "rect" | "circle" | "ellipse" | "polygon", (length: number) => Record<string, unknown>]>([
    ["a line", "line", (length) => ({ x1: 10, y1: 5, x2: 10 + length, y2: 5 })],
    ["a path, whose dashes count twice", "path", (length) => ({ d: `M9,9 L9,19 H${length / 2 - 1}` })],
    ["a box", "rect", (length) => ({ width: length / 4, height: length / 4, fill: "none" })],
    ["a circle", "circle", (length) => ({ r: length / 8 })],
    ["an ellipse", "ellipse", (length) => ({ rx: length / 16, ry: (length * 3) / 16 })],
    ["a polygon", "polygon", (length) => ({ points: [0, 0, length / 4, length / 4] })],
  ])("AT-MMF-52 (5.28) should draw %s plain when its dashes go over the limit, and still count those of the next ones", (_name, tag, shapeOf) => {
    const { tree } = treeWriter();
    const dashesOf = (length: number) => tree.getAttr(tree.append(tree.root, tag, { ...shapeOf(length), "stroke-dasharray": "1 1" } as never), "stroke-dasharray");
    const most = SLOW_DIAGRAM_LIMITS.dashesOfLine * 2; // Why: The pattern has one dash for each 2 px.
    const linesThatFit = 10;
    resetSpent();
    expect(most).toBe(20_000);
    expect([dashesOf(most + 40), ...Array.from({ length: linesThatFit - 1 }, () => dashesOf(most))]).toEqual([undefined, ...Array(linesThatFit - 1).fill("1 1")]);
    expect([dashesOf(most / 2), dashesOf(most / 2 + 40), dashesOf(most / 2), dashesOf(40)]).toEqual(["1 1", undefined, "1 1", undefined]);
    resetSpent();
    expect(dashesOf(40)).toBe("1 1");
  });

  it("AT-MMF-56 (5.28) should draw a line plain when it takes a width over the limit from the group around it, or has a size that cannot be read, and leave the dashes of the others", () => {
    const { tree } = treeWriter();
    const dashesOf = (width: string, tag: "path" | "ellipse", attrs: object) => {
      const group = tree.append(tree.append(tree.root, "g", { "stroke-width": width as never }), "g", {});
      return tree.getAttr(tree.append(group, tag, { "stroke-dasharray": "3 3", ...attrs } as never), "stroke-dasharray");
    };
    resetSpent();
    expect([dashesOf("20", "path", { d: "M0,0 L9,9" }), dashesOf("21", "path", { d: "M0,0 L9,9" }), dashesOf("21", "path", { d: "M0,0 L9,9", "stroke-width": 2 })]).toEqual(["3 3", undefined, "3 3"]);
    expect([dashesOf("1", "ellipse", { rx: 9, ry: 9 }), dashesOf("1", "ellipse", { rx: "9999999px", ry: 9 })]).toEqual(["3 3", undefined]);
    resetSpent();
  });

  it("AT-MMF-50 (5.28) should take a size that is a share of the letters around it from those letters", () => {
    const { tree } = treeWriter();
    const group = tree.append(tree.root, "g", { "font-size": "60px" as never });
    const sizeOf = (size: string) => tree.getAttr(tree.append(tree.append(group, "g", {}), "text", { "font-size": size as never }), "font-size");
    expect([sizeOf("1.5em"), sizeOf("2em"), sizeOf("larger")]).toEqual(["1.5em", "100", "larger"]);
  });

  it("AT-MMF-55 (5.28) should take a width that is a share from the letters or from the picture around the line", () => {
    const { tree } = treeWriter();
    const picture = tree.append(tree.root, "svg", { viewBox: [0, 0, 15_000, 20_000] as never });
    const group = tree.append(picture, "g", { "font-size": "60px" as never });
    const widthOf = (width: string, others = {}) => tree.getAttr(tree.append(tree.append(group, "g", {}), "path", { "stroke-width": width as never, ...others }), "stroke-width");
    expect(["16em", "17em", "5%", "6%", "999", "1001"].map((width) => widthOf(width))).toEqual(["16em", "1000", "5%", "1000", "999", "1000"]);
    expect([widthOf("16em", { "font-size": "70px" }), widthOf("17em", { "font-size": "10px" })]).toEqual(["1000", "17em"]);
  });

  it("AT-MMF-51 (5.28) should refuse a diagram of many parts in rare scripts, and draw one of ordinary letters, of a few rare parts, of 100 boxes with a word in a rare script or of as many words in a slowest one as before", () => {
    const lines = (letters: string) => `flowchart LR\n a -->|"${letters}"| ${many(100, (i) => `b${i}`, " & ")}`;
    const [balinese, chakma, ordinary] = ["\u1b05", "\u{11103}", "\u0e01\u0634\u5b57\u05d0\u0905"];
    for (const letters of [(balinese + chakma).repeat(15), balinese.repeat(30)]) expect(() => real.renderSync(lines(letters), DRAWING_OPTIONS)).toThrow(TOO_MUCH_TEXT);
    const { tree } = treeWriter();
    resetSpent();
    expect(() => tree.appendText(tree.append(tree.root, "text"), (balinese + chakma).repeat(160))).toThrow(TOO_MUCH_TEXT);
    const [word, words] = [chakma.repeat(5), many(5, () => chakma.repeat(5), " ")];
    const slowest = [`flowchart LR\n${many(29, (i) => ` a${i}["${word}"]`, "\n")}`, `flowchart LR\n a["${words}"]\n b["${words}"]`, `sequenceDiagram\n${many(9, () => ` A->>B: ${word} ${word}`, "\n")}`];
    for (const source of [...slowest, lines(ordinary.repeat(6)), `flowchart LR\n a["${balinese.repeat(50)}"] --> b["${chakma.repeat(20)}"]`, `flowchart LR\n${many(100, (i) => ` a${i}["${balinese.repeat(5)}"]`, "\n")}`]) expect(real.renderSync(source, DRAWING_OPTIONS).svg).toContain("<svg");
  });

  it("AT-MMF-63 (5.28) should write the opacity of a line wider than 20 px as one of its line and one of its filling, in % and from 0 to 1 too, and keep that of a thinner one and one that it cannot read", () => {
    const { tree } = treeWriter();
    const opacitiesOf = (attrs: Record<string, unknown>) => {
      const node = tree.append(tree.root, "path", attrs as never);
      return (["opacity", "stroke-opacity", "fill-opacity"] as const).map((name) => tree.getAttr(node, name));
    };
    expect(opacitiesOf({ "stroke-width": "20px", opacity: "0.5" })).toEqual(["0.5", undefined, undefined]);
    expect(opacitiesOf({ "stroke-width": "21px", opacity: "0.5" })).toEqual([undefined, "0.5", "0.5"]);
    expect(opacitiesOf({ "stroke-width": "21px", opacity: 0.5, "stroke-opacity": "0.5" })).toEqual([undefined, "0.25", "0.5"]);
    expect(opacitiesOf({ "stroke-width": "21px", opacity: "50%", "fill-opacity": " .5 " })).toEqual([undefined, "0.5", "0.25"]);
    expect(opacitiesOf({ "stroke-width": "21px", opacity: "2", "stroke-opacity": "0.3", "fill-opacity": "-1" })).toEqual([undefined, "0.3", "0"]);
    expect(opacitiesOf({ "stroke-width": "21px", opacity: "half" })).toEqual(["half", undefined, undefined]);
    expect(opacitiesOf({ "stroke-width": "21px", opacity: "0.5", "fill-opacity": "" })).toEqual(["0.5", undefined, ""]);
    expect(real.renderSync("flowchart LR\n a --> b\n linkStyle 0 stroke-width:21px,opacity:0.5", DRAWING_OPTIONS).svg).toMatch(/<path[^>]* stroke-opacity="0\.5"/);
    const percent = ["style a stroke-width:21px,opacity:50%", "style a stroke-width:21px,fill-opacity:50%,opacity:0.5", "classDef default stroke-width:21px,opacity:50%", "linkStyle 0 stroke-width:21px,opacity:50%"];
    for (const style of percent) expect(real.renderSync(`flowchart LR\n a --> b\n ${style}`, DRAWING_OPTIONS).svg).toMatch(/ stroke-opacity="0\.5"/);
    expect(real.renderSync("stateDiagram-v2\n [*] --> a\n classDef wide stroke-width:21px,opacity:50%\n class a wide", DRAWING_OPTIONS).svg).toMatch(/ stroke-opacity="0\.5"/);
  });

  it("AT-MMF-62 (5.28) should keep the mixed colors that mermaid gives the bands of a sankey diagram", () => {
    expect(real.renderSync("sankey-beta\na,b,10\na,c,5", DRAWING_OPTIONS).svg).toContain("mix-blend-mode:multiply");
  });

  it("AT-MMF-61 (5.28) should refuse a diagram whose labels change their font too often, and draw one in Hindi", () => {
    const lines = (label: string) => `flowchart LR\n a -->|"${label}"| ${many(100, (i) => `b${i}`, " & ")}`;
    expect(() => real.renderSync(lines("a\u1403".repeat(50)), DRAWING_OPTIONS)).toThrow(TOO_MUCH_TEXT);
    expect(real.renderSync(lines("\u0939\u093f\u0928\u094d\u0926\u0940 ".repeat(15)), DRAWING_OPTIONS).svg).toContain("<svg");
  });

  it("AT-MMF-47 (5.28) should count the letters that are drawn, long words more, and not those of a description", () => {
    const { tree } = treeWriter();
    const textOf = (tag: "text" | "desc", text: string, count: number) => () => {
      resetSpent();
      for (const _ of Array(count)) tree.appendText(tree.append(tree.root, tag), text);
    };
    const [words, word] = ["ab ".repeat(1000), "a".repeat(3000)];
    expect(textOf("text", words, 290)).not.toThrow();
    expect(textOf("text", words, 310)).toThrow(TOO_MUCH_TEXT);
    expect(textOf("text", word, 38)).not.toThrow();
    expect(textOf("text", word, 40)).toThrow(TOO_MUCH_TEXT);
    expect(textOf("desc", word.repeat(3), 400)).not.toThrow();
    resetSpent();
  });

  it("AT-MMF-44 (5.28) should count the texts of a picture, those of a description too, while mermaid writes it", () => {
    const { tree } = treeWriter();
    resetSpent();
    expect(() => tree.appendText(tree.append(tree.root, "desc"), "a".repeat(4_000_000))).toThrow(TOO_LONG_PICTURE);
    resetSpent();
  });

  /** Summary: The function shall put an element of this length into a picture. */
  const fill = (tree: ReturnType<typeof treeWriter>["tree"], length: number) => void tree.append(tree.root, "rect", { class: "a".repeat(length - '<rect class=""/>'.length) });

  it.each<[string, "polygon" | "rect", Record<string, unknown>, string]>([
    ["a list of points", "polygon", { points: [1, 20, 3.5, 4] }, '<polygon points="1,20 3.5,4"/>'],
    ["an empty list", "polygon", { points: [] }, '<polygon points=""/>'],
    ["numbers and a name", "rect", { x: 10, class: "a&b" }, '<rect x="10" class="a&amp;b"/>'],
  ])("AT-MMF-45 (5.28) should count the true length of an element with %s", (_name, tag, attributes, written) => {
    const drawWithRoom = (room: number) => {
      const { tree } = treeWriter();
      resetSpent();
      fill(tree, 4_000_000 - room);
      tree.append(tree.root, tag, attributes as Parameters<typeof tree.append>[2]);
    };
    expect(() => drawWithRoom(written.length)).not.toThrow();
    expect(() => drawWithRoom(written.length - 1)).toThrow(TOO_LONG_PICTURE);
    resetSpent();
  });

  it.each(["text", "tspan"] as const)("AT-MMF-46 (5.28) should not count a <%s> that is taken out again", (tag) => {
    const { tree } = treeWriter();
    resetSpent();
    const parent = tag === "text" ? tree.root : tree.append(tree.root, "text");
    const putAndTakeOut = () => {
      const part = tree.append(parent, tag, { class: "a".repeat(1_500_000) });
      tree.appendText(part, "a & b");
      tree.remove(part);
    };
    expect(() => Array.from({ length: 5 }, putAndTakeOut)).not.toThrow();
    const kept = tag === "text" ? "" : "<text/>";
    expect(() => fill(tree, 4_000_000 - kept.length)).not.toThrow();
    resetSpent();
  });

  it("AT-MMF-36 (5.28) should keep the ids of all parts under a long name different, and give them again in the next drawing", () => {
    const name = "a".repeat(3000);
    for (const source of [`treemap-beta\n "${name}"\n${many(300, (i) => `  "${i}": 1`, "\n")}`, `treeView-beta\n "${name}"\n${many(300, (i) => `  "${i}"`, "\n")}`, `json\n{"${name}": {${many(300, (i) => `"k${i}": ${i}`, ", ")}}}`]) {
      const { svg } = real.renderSync(source, DRAWING_OPTIONS);
      const ids = [...new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll("[data-ast]")].map((part) => part.getAttribute("data-ast") as string);
      expect(new Set(ids).size).toBeGreaterThan(300);
      expect(Math.max(...ids.map((id) => id.length))).toBeLessThan(1100);
      expect(real.renderSync(source, DRAWING_OPTIONS).svg).toBe(svg);
    }
  });

  it.each(LONG_IDS)("AT-MMF-38 (5.28) should keep the ids short at each place that makes them: %s", (_place, source) => {
    const { svg } = real.renderSync(source, DRAWING_OPTIONS);
    const page = new DOMParser().parseFromString(svg, "image/svg+xml");
    // Why: The data-id of a node is its name as written; that of an edge (L_...) is made of two names.
    const ids = [...[...page.querySelectorAll("[data-ast]")].map((part) => part.getAttribute("data-ast") as string), ...[...page.querySelectorAll("[data-id^=L_]")].map((part) => part.getAttribute("data-id") as string)].map((id) => id.length);
    expect(Math.max(...ids)).toBeGreaterThan(900);
    expect(Math.max(...ids)).toBeLessThan(2100);
  });

  it("AT-MMF-39 (5.28) should count a picture once, however often mermaid is made", () => {
    const source = `packet-beta\n0-6399: "${"&".repeat(250)}"`;
    for (const _ of Array(20)) openMermaid();
    expect(real.renderSync(source, DRAWING_OPTIONS).svg.length).toBeGreaterThan(300_000);
  });

  it("AT-MMF-40 (5.28) should give an edge between long names the style that its number or its id asks for", () => {
    const [from, to] = ["a".repeat(3000), "b".repeat(3000)];
    const edges = `flowchart LR\n ${from} --> ${to} & c\n`;
    const colorsOf = (style: string) => {
      const page = new DOMParser().parseFromString(real.renderSync(edges + style, DRAWING_OPTIONS).svg, "image/svg+xml");
      return [...page.querySelectorAll("g[data-id^=L_]")].map((edge) => edge.outerHTML.includes("#123456"));
    };
    expect(colorsOf(" linkStyle 0 stroke:#123456")).toEqual([true, false]);
    expect(colorsOf(" linkStyle 1 stroke:#123456")).toEqual([false, true]);
    expect(colorsOf(` classDef k stroke:#123456\n class L_${from}_${to}_0 k`)).toEqual([true, false]);
    expect(colorsOf(` classDef k stroke:#123456\n class L_${from}_c_0 k`)).toEqual([false, true]);
  });

  it("AT-MMF-37 (5.28) should color the part that a style names by a long path", () => {
    const key = "a".repeat(3000);
    expect(real.renderSync(`json\n{"${key}": {"b": {"c": 1}}}\nstyle ${key}.b fill:#123456`, DRAWING_OPTIONS).svg).toContain("#123456");
  });

  it.each([
    ["one alias", "yaml\nb: &b {k: 1}\nr: *b", 1],
    ["aliases in a list and a merge", "yaml\nb: &b {k: 1}\nl: [*b, 2]\nm:\n  <<: *b\n  z: 1", 2],
    ["the services of a compose file", composeOf(12), 12],
  ])("AT-MMF-26 (5.28) should draw the boxes and names of a YAML diagram as mermaid does, and no line from an alias: %s", async (_name, source, aliases) => {
    const partsOf = (svg: string) => {
      const root = new DOMParser().parseFromString(svg, "image/svg+xml");
      return { boxes: [...root.querySelectorAll(".json-box")].map((box) => box.getAttribute("data-id")).sort(), texts: [...root.querySelectorAll("text")].map((text) => text.textContent).sort(), lines: root.querySelectorAll(".json-edge:not(.json-alias)").length, aliases: root.querySelectorAll(".json-edge.json-alias").length };
    };
    const drawn = partsOf(real.renderSync(source, DRAWING_OPTIONS).svg);
    expect(drawn).toEqual({ ...partsOf(plainPictures.get(source) as string), aliases: 0 });
    expect(partsOf(plainPictures.get(source) as string).aliases).toBe(aliases);
  });

  it("AT-MMF-27 (5.28) should draw the hand-drawn look, and plain outlines after the length that a drawing may take", async () => {
    const pathsOf = async (config: object, text = "flowchart LR\n  A --> B") => (await draw(open(real), sketched(config, text))).content?.querySelectorAll(".node path").length as number;
    expect(await pathsOf({ look: "classic" })).toBe(0);
    expect(await pathsOf({})).toBeGreaterThan(0);
    expect(await pathsOf({ themeVariables: { fontSize: "100px" } }, WIDE_NODE)).toBe(0);
  });

  it.each([
    ["venn parts", vennOf(SLOW_DIAGRAM_LIMITS.vennParts)],
    ["edges between lanes", lanesOf(7)],
  ])("AT-MMF-32 (5.28) should count each drawing anew, so that a second diagram at the limit is drawn too: %s", async (_name, source) => {
    const drawer = open(real);
    expect([(await draw(drawer, source)).error, (await draw(drawer, source)).error]).toEqual([undefined, undefined]);
  });

  it("AT-MMF-33 (5.28) should draw an ordinary hand-drawn diagram after one that used up the length", async () => {
    const drawer = open(real);
    const strokesOf = async (text: string) => (await draw(drawer, text)).content?.querySelectorAll(".node path").length as number;
    const ordinary = sketched({}, "flowchart LR\n  A --> B");
    const before = await strokesOf(ordinary);
    expect(before).toBeGreaterThan(0);
    await draw(drawer, sketched({ themeVariables: { fontSize: "100px" } }, WIDE_NODE));
    expect(await strokesOf(ordinary)).toBe(before);
  });

  it.each([
    ["rect", { fill: "#fff", x: 9000, y: 9000, width: 30, height: 20 }, 50],
    ["rect", { fill: "none", width: 30, height: 20 }, 0],
    ["circle", { fill: "#fff", cx: 900, r: 5 }, 20],
    ["ellipse", { fill: "#fff", rx: 5, ry: 10 }, 30],
    ["polygon", { fill: "#fff", points: [100, 900, 110, 905, 105, 920] }, 30],
    ["path", { fill: "#fff", d: "M900 100H930V120L900 120Z" }, 50],
    ["path", { fill: "#fff", d: "m900,100h30v20l-30,0z" }, 50],
    ["path", { fill: "#fff", d: "M900 100a5 5 0 0 1 5 5C1 1 2 2 910,110" }, 20],
  ])("AT-MMF-30 (5.28) should count how wide and high a filled hand-drawn shape is, not how far away it stands: %s %j", (tag, attributes, length) => {
    expect(filledWidthPlusHeight(tag as string, attributes as Record<string, unknown>)).toBe(length);
  });

  // Why: A part of mermaid that GRSMD changes must differ only where the spec says so (5.28.2 (2)).
  it.each(Object.entries(ORDINARY).flatMap(([kind, sources]) => sources.map((source, i) => [`${kind} ${i + 1}`, source])))("AT-MMF-29 (5.28) should draw an ordinary diagram exactly as mermaid does by itself: %s", (_name, source) => {
    expect(real.renderSync(source, DRAWING_OPTIONS).svg).toBe(plainPictures.get(source));
  });

  it("AT-MMF-31 (5.28) should draw the lanes of a swimlane diagram", async () => {
    const { content } = await draw(open(real), ORDINARY.swimlane[0]);
    expect(content?.querySelectorAll('[class*="lane"]').length).toBeGreaterThan(1);
  });

  // Why: Firefox lays out the paper without running the promise jobs of the events before a print.
  it("AT-MMF-28 (INV-132 (6)) should leave no waiting box when drawAll() returns, without a wait for its promise", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    preview.innerHTML = KINDS.map(() => '<pre><code class="language-mermaid"></code></pre>').join("");
    const near = { isShown: () => false, watch: () => {}, unwatch: () => {}, scroll: null } as unknown as NearView;
    const renderer = new MermaidRenderer(preview, open(real), near);
    for (const [i, code] of [...preview.querySelectorAll("code")].entries()) code.textContent = KINDS[i];
    await renderer.render("light");
    expect(preview.querySelectorAll(".mermaid-loading")).toHaveLength(KINDS.length);
    void renderer.drawAll("light");
    expect(preview.querySelectorAll(".mermaid-loading")).toHaveLength(0);
    expect(preview.querySelectorAll(".mermaid > svg")).toHaveLength(KINDS.length);
  });

  it.each(["swimlane", "compass", "constructor"])("AT-MMF-25 (CON-12) should not let the text choose the layout %s", async (layout) => {
    const flow = lanesOf(9, "flowchart");
    const plain = await draw(open(real), flow);
    for (const head of [`%%{init: {"layout": "${layout}"}}%%\n`, `---\nconfig:\n  layout: ${layout}\n---\n`, `%%{init: {"flowchart": {"layout": "${layout}"}}}%%\n`]) {
      const drawing = await draw(open(real), head + flow);
      expect(drawing.error).toBeUndefined();
      expect(drawing.content?.querySelector("svg")?.getAttribute("viewBox")).toBe(plain.content?.querySelector("svg")?.getAttribute("viewBox"));
    }
  });

  it("AT-MMF-20 (5.28) should draw a Gantt chart as wide as the box, or as its text says", async () => {
    const gantt = "gantt\n  dateFormat YYYY-MM-DD\n  section S\n  T :a1, 2026-01-01, 30d";
    const widthOf = async (source: string) => (await drawer.draw(source, box, 640, "light")).content?.querySelector("svg")?.getAttribute("viewBox")?.split(" ")[2];
    const drawer = open(real);
    expect(await widthOf(gantt)).toBe("640");
    expect(await widthOf(`---\nconfig:\n  gantt:\n    useWidth: 900\n---\n${gantt}`)).toBe("900");
  });

  it("AT-MMF-34 (5.28.2 (11)) should leave out dates only where they would cover each other, and keep the lines of the grid", async () => {
    const drawer = open(real);
    const axisOf = async (width: number, head = "", days = 90) => {
      const { content } = await drawer.draw(`gantt\n  dateFormat YYYY-MM-DD\n${head}  section S\n  T :a1, 2026-01-06, ${days}d`, box, width, "light");
      const dates = [...(content as DocumentFragment).querySelectorAll(".grid text")].map((date) => Number(date.getAttribute("x")));
      return { dates, lines: content?.querySelectorAll(".grid line").length };
    };
    const [narrow, wide] = [await axisOf(375), await axisOf(1240)];
    expect(wide.dates).toHaveLength(wide.lines as number);
    expect(narrow.lines).toBe(wide.lines);
    expect((await axisOf(375, "  tickInterval 1week\n", 8)).dates).toHaveLength(1);
    const withTop = await axisOf(375, "  topAxis\n");
    expect(withTop.dates).toEqual([...narrow.dates, ...narrow.dates]);
    expect(narrow.dates.length).toBeGreaterThan(1);
    expect(narrow.dates.length).toBeLessThan(wide.dates.length);
    expect(Math.min(...narrow.dates.slice(1).map((x, i) => x - narrow.dates[i]))).toBeGreaterThan(51); // Why: A date like 2026-01-11 is 51 px wide in the font of the axis.
  });

  it.each(KINDS.map((source) => [source.split("\n").find((line) => !line.startsWith("%%"))?.split(" ")[0], source]))("AT-MMF-21 (CON-12) should lose nothing of mermaid's own picture in the cleaning: %s", async (_name, source) => {
    const width = 1240; // Why: The dates of a Gantt chart have room there, so none is left out (AT-MMF-34).
    const drawing = await open(real).draw(source as string, box, width, "light");
    expect(drawing.error).toBeUndefined();
    const id = drawing.content?.querySelector("svg")?.id as string;
    const whole = new DOMParser().parseFromString(real.renderSync(preparedSource(source as string), { id, config: { theme: "default", gantt: { useWidth: width } } }).svg, "image/svg+xml");
    whole.documentElement.classList.remove("mermaid"); // Why: The class names the box of GRSMD.
    /** Summary: The function shall list each element with its attributes. */
    const partsOf = (root: ParentNode) =>
      [...root.querySelectorAll("*")].map((node) => `${node.localName} ${[...node.attributes].map(({ name, value }) => (name === "rel" ? name : `${name}=${value}`)).filter((text) => !text.startsWith("xmlns")).sort().join(" ")}`);
    expect(partsOf(drawing.content as DocumentFragment)).toEqual(partsOf(whole));
    expect(drawing.content?.textContent).toBe(whole.documentElement.textContent);
    expect(drawing.content?.querySelector("style, foreignObject, script, .mermaid")).toBeNull();
  });
});
