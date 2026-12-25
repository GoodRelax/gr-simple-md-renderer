import { SLOW_DIAGRAM_LIMITS } from "../../js/lazy/mermaidLimits.ts";
import { LONGEST_LABEL } from "../../js/mermaidRepairs.ts";

// Spec: 5.28 (2), INV-135 (2).
// Why: The unit tests ask what happens to these texts, and the timed test (GRSMD_PERF=1) how long it takes.

/** Summary: The constant shall hold what a drawing is asked with, as MermaidDrawer asks (the light theme, no width). */
export const DRAWING_OPTIONS = { id: "a", config: { theme: "default" as const } };

export const many = (count: number, make: (i: number) => string, between: string) => Array.from({ length: count }, (_, i) => make(i)).join(between);
export const vennOf = (count: number) => `venn-beta\n${many(count, (i) => `  set S${i}`, "\n")}`;
export const lanesOf = (count: number, kind = "swimlane-beta") => `${kind} LR\n  ${many(count, (i) => `a${i}`, " & ")} --> ${many(count, (i) => `b${i}`, " & ")}`;
export const within = (text: string, host = "flowchart LR") => `${host}\n  mermaid X {\n${text.replace(/^/gm, "    ")}\n  }\n  X --> B`;
export const sketched = (config: object, text: string) => `%%{init: ${JSON.stringify({ look: "handDrawn", ...config })}}%%\n${text}`;
/** Summary: The function shall return a compose file with this many services, each of which takes one alias. */
export const composeOf = (count: number) => `yaml\nx-base: &base\n  restart: always\n  networks: [front]\nservices:\n${many(count, (i) => `  s${i}:\n    <<: *base\n    image: app${i}:1`, "\n")}`;

export const inTurn = (count: number, make: (i: number) => string) => `flowchart LR\n${many(count, (i) => `  mermaid X${i} {\n${make(i).replace(/^/gm, "    ")}\n  }`, "\n")}`;
const QUOTES = `json\n{}\n${'"'.repeat(5000)}`;
const LONG_TEXT = JSON.stringify({ a: "x".repeat(400) });
/** Summary: The function shall return lists of aliases, each list nine times as long as the one before when it is written out. */
const nestedAliases = (depth: number) => `yaml\na0: &a0 [x]\n${many(depth, (i) => `a${i + 1}: &a${i + 1} [${Array(9).fill(`*a${i}`).join(", ")}]`, "\n")}`;

const NAME = "a".repeat(20_000);
const parts = (count: number, make: (i: number) => string) => many(count, make, "\n");
/** Summary: The list shall hold texts in which many parts repeat a long name; each took mermaid 2 to 87 seconds, or more. */
export const LONG_NAMES: [string, string][] = [
  ["treemap", `treemap-beta\n "${NAME}"\n${parts(2000, (i) => `  "${i}": 1`)}`],
  ["treemap, a name of many lines", `treemap-beta\n "${"a\n".repeat(10_000)}"\n${parts(1800, (i) => `  "${i}": 1`)}`],
  ["treeView", `treeView-beta\n "${NAME}"\n${parts(2000, (i) => `  "${i}"`)}`],
  ["json", `json\n{"${NAME}": [${many(2000, () => "[1]", ", ")}]}`],
  ["json, folded", `json\n{"k": {"${NAME}": [${many(2000, () => "[1]", ", ")}]}}\nk@{ view: collapsed }`],
  ["yaml, a name with signs", `yaml\n'${"a: ".repeat(6000)}':\n${parts(2000, (i) => `- k${i}: 1`)}`],
  ["treemap in a flowchart", within(`treemap-beta\n "${NAME}"\n${parts(1200, (i) => `  "${i}": 1`)}`)],
  ["packet", `packet-beta\n0-63999: "${"&".repeat(20_000)}"`],
  ["packet, signs that get longer", `packet-beta\n0-9599: "${"&".repeat(5000)}"`],
  ["many packets in a flowchart", inTurn(40, () => `packet-beta\n0-6399: "${"&".repeat(1000)}"`)],
  ["flowchart, one name with 499 edges", `flowchart LR\n ${"\u3042".repeat(46_000)} --> ${many(499, (i) => `a${i}`, " & ")}`],
  ["agentflow, one name with 499 edges", `agentflow-beta\n ${"d".repeat(46_000)} --> ${many(499, (i) => `a${i}`, " & ")}`],
  ["zenuml", `zenuml\n"${"&".repeat(20_000)}".a() {\n${parts(450, (i) => ` b${i}()`)}\n}`],
  ["class diagram", `classDiagram\n class \`${"&".repeat(20_000)}\` {\n${parts(2800, (i) => `  +a${i}`)}\n }`],
  ["entities", `erDiagram\n "${"&".repeat(20_000)}" {\n${parts(2200, (i) => `  int a${i}`)}\n }`],
  ["names in names, treemap", `treemap-beta\n${many(4, (i) => `${" ".repeat(i)}"${"a".repeat(3900)}"`, "\n")}\n${parts(2000, (i) => `     "${i}": 1`)}`],
  ["names in names, treeView", `treeView-beta\n${many(4, (i) => `${" ".repeat(i)}"${"a".repeat(3900)}"`, "\n")}\n${parts(2000, (i) => `     "${i}"`)}`],
  ["names in names, json", `json\n${`{"${"a".repeat(3900)}": `.repeat(4)}[${many(2000, () => "[1]", ", ")}]${"}".repeat(4)}`],
  ["flowchart, one long id with 499 edges", `flowchart LR\n ${"\u3042".repeat(46_000)}["a"] --> ${many(499, (i) => `a${i}`, " & ")}`],
  ["class diagram, a long name with a label", `classDiagram\n class \`${"&".repeat(20_000)}\`["a"] {\n${parts(2800, (i) => `  +a${i}`)}\n }`],
];

/** Summary: The function shall return a flowchart in which this many edges have the same label. */
const labelled = (label: string, count = 499, kind = "flowchart LR") => `${kind}\n a -->|"${label}"| ${many(count, (i) => `a${i}`, " & ")}`;
const labelOf = (piece: string) => piece.repeat(Math.floor(3900 / piece.length));
/** Summary: The list shall hold texts that lay out or measure far more characters than they hold, with labels that are not too long alone; without the count each took more than a second, in Node or in a browser. */
export const LONG_LABELS: [string, string][] = [
  ["a label of many lines on 499 edges", labelled(`\`${labelOf("d\n")}\``)],
  ["a label of bold words on 499 edges", labelled(`\`${labelOf("**d** ")}\``)],
  ["a Japanese label on 499 edges", labelled(labelOf("\u3042"))],
  ["a label with a formula on 499 edges", labelled(`$$x$$ ${labelOf("d ").slice(100)}`)],
  ["a label of bold words on 499 edges of an agentflow", labelled(`\`${labelOf("**d** ")}\``, 499, "agentflow-beta")],
  ["a label of soft hyphens on 5 edges", labelled("d\u00ad".repeat(2000), 5)],
  ["a long path to the rows of a list", `json\n{"${labelOf("k")}": [${many(2000, () => "[1]", ", ")}]}`],
];

/** Summary: The function shall return a label of whole pieces that is at most this long, in a diagram of two boxes. */
export const oneLabel = (piece: string, length: number) => labelled(piece.repeat(Math.floor(length / piece.length)), 1);
/** Summary: The list shall hold texts with one label above the limit, whose words and lines are short. */
export const TOO_LONG_LABELS: [string, string][] = [
  ["words", oneLabel("words ", LONGEST_LABEL + 6)],
  ["lines", oneLabel("line<br/>", LONGEST_LABEL + 9)],
  ["bold words", labelled(`\`${"**d** ".repeat(LONGEST_LABEL / 6 + 1)}\``, 1)],
  ["a note", `sequenceDiagram\n A->>B: x\n Note over A: ${"words ".repeat(LONGEST_LABEL / 6 + 1)}`],
];

const LONG_KEY = `${"k".repeat(1500)}`;
/** Summary: The table shall hold, for each place that shortens ids, a text whose ids are far longer without it. */
export const LONG_IDS: [string, string][] = [
  ["treemap/normalise", `treemap-beta\n "${LONG_KEY}"\n  "${LONG_KEY}"\n   "${LONG_KEY}"\n    "${LONG_KEY}": 1`],
  ["treeview/normalise", `treeView-beta\n "${LONG_KEY}"\n  "${LONG_KEY}"\n   "${LONG_KEY}"\n    "${LONG_KEY}"`],
  ["json/path, a plain key", `json\n{"${LONG_KEY}": {"${LONG_KEY}": 1}}`],
  ["json/path, a key in quotes", `json\n{"${LONG_KEY} k": {"${LONG_KEY} k": 1}}`],
  ["shared/support", `classDiagram\n class \`${LONG_KEY}${LONG_KEY}\` {\n  +a\n }`],
  ["core/ast", `flowchart LR\n ${LONG_KEY}${LONG_KEY}`],
  ["shared/flow-model", `flowchart LR\n ${LONG_KEY} --> ${LONG_KEY}b`],
  ["core/ast, a name with a sign", `flowchart LR\n ${LONG_KEY}${LONG_KEY}#a --> b`],
];

/** Summary: The list shall hold short texts that are refused, because they would stop the page. */
export const REFUSED: [string, string][] = [
  ["90 venn sets", vennOf(90)],
  ["484 edges between lanes", lanesOf(22)],
  ["5,000 quotes after a JSON value", QUOTES],
  ["190 lines of quotes that are not long", `json\n{}\n${many(190, () => '"'.repeat(249), "\n")}`],
  ["quotes after the word yaml", `yaml${'"'.repeat(4000)}`],
  ["1,250 keys of a path before a JSON value", `json\n${'["a"].'.repeat(1250)}\n{}`],
  ["venn sets in a flowchart", within(vennOf(90))],
  ["venn sets in a state diagram", within(vennOf(90), "stateDiagram-v2")],
  ["lanes in a flowchart", within(lanesOf(22))],
  ["quotes in a flowchart", within(QUOTES)],
  ["ten venn diagrams in a flowchart", inTurn(10, () => vennOf(SLOW_DIAGRAM_LIMITS.vennParts))],
  ["ten swimlane diagrams in a flowchart", inTurn(10, () => lanesOf(3))],
];

/** Summary: The list shall hold texts that are drawn: ones at a limit, and ones that were slow or were refused by mistake. */
export const DRAWN: [string, string][] = [
  ["venn sets", vennOf(SLOW_DIAGRAM_LIMITS.vennParts)],
  ["edges between lanes", `swimlane-beta LR\n${many(SLOW_DIAGRAM_LIMITS.laneEdges, (i) => `  a${i} --> a${i + 1}`, "\n")}`],
  ["49 crossing edges between lanes", lanesOf(7)],
  ["a long line in a JSON value", `json\n{"a": "${"x".repeat(3000)}"}`],
  ["a long JSON value on one line", `json\n${JSON.stringify(Array.from({ length: 80 }, (_, i) => i * 1000))}`],
  ["a diagram in a flowchart", within("pie\n  \"a\": 1")],
  ["a long line in a YAML value", `yaml\na: "${"x".repeat(3000)}"`],
  ["JSON after front matter with brackets", `---\ntitle: "a ] b"\n---\njson\n${LONG_TEXT}`],
  ["JSON with a class on a path", `json\n${LONG_TEXT}\nclass ["a"] k\nclassDef k fill:#f00`],
  ["JSON after an indented comment with brackets", `  %% ] } ${"x".repeat(300)}\njson\n{"a":1}`],
  ["JSON with a bracket in its title", `json\naccTitle: a ] b\n${LONG_TEXT}`],
  ["30 services that share an alias", composeOf(30)],
  ["60 services that share an alias, in a flowchart", within(composeOf(60))],
  ["one alias in a file of 100 objects", `yaml\nb: &b {k: 1}\nr: *b\n${many(100, (i) => `k${i}: {n: {m: 1}}`, "\n")}`],
  ["ten aliases of ten objects", `yaml\n${many(10, (i) => `a${i}: &a${i} {k: 1}`, "\n")}\n${many(10, (i) => `r${i}: *a${i}`, "\n")}`],
  ["aliases of aliases", nestedAliases(12)],
  ["a hand-drawn shape of a million px", sketched({ c4: { width: 1_000_000 } }, 'C4Context\n  Person(a, "A")')],
  ["hand-drawn texts that ask for 100,000 px", sketched({ themeVariables: { fontSize: "100000px" } }, "flowchart LR\n  A --> B")],
];

const chain = (count: number, line: (i: number) => string, head: string) => `${head}\n${many(count, line, "\n")}`;
const LANES = "  subgraph Sales\n    a[Order] --> b{Check}\n  end\n  subgraph Store\n    c[Pack] --> d[Send]\n  end\n  b --> c";
const FLOW = "  A[one] -- text --> B{two}\n  subgraph S\n    C((c))\n  end\n  B -.-> C\n  style A fill:#f00";

/** Summary: The table shall hold ten ordinary diagrams of each kind that GRSMD changed, and of the hand-drawn look. */
export const ORDINARY: Record<string, string[]> = {
  venn: [
    "venn-beta\n  set A\n  set B", "venn-beta\n  set A\n  set B\n  union A,B", 'venn-beta\n  set A["One"]\n  set B["Two"]\n  union A,B["Both"]', "venn-beta\n  set A\n  set B\n  set C\n  union A,B\n  union B,C",
    "venn-beta\n  set A\n  set B\n  set C\n  union A,B\n  union B,C\n  union A,C\n  union A,B,C", 'venn-beta\n  title "Skills"\n  set A\n  set B\n  union A,B', "venn-beta\n  set A:20\n  set B:5\n  union A,B:2", "venn-beta\n  set A\n  set B\n  style A fill:#f00",
    vennOf(4), within("venn-beta\n  set A\n  set B\n  union A,B"),
  ],
  swimlane: [
    `swimlane-beta LR\n${LANES}`, `swimlane-beta TB\n${LANES}`, `swimlane LR\n${LANES}`, `swimlane-beta LR\n${LANES}\n  d --> a`, `swimlane-beta LR\n${LANES}\n  subgraph Bank\n    e((Pay))\n  end\n  b -- paid --> e --> c`,
    `swimlane-beta LR\n${LANES}\n  style a fill:#f00\n  linkStyle 0 stroke:#00f`, `%%{init: {"swimlane": {"curve": "linear"}}}%%\nswimlane-beta LR\n${LANES}`, "swimlane-beta LR\n  a --> b --> c", lanesOf(3), within(`swimlane-beta LR\n${LANES}`),
  ],
  json: [
    '{"a": 1}', "[1, 2, 3]", '{"a": {"b": {"c": null}}}', '{"a": [{"b": 1}, {"b": 2}], "c": true}', "[]", '{"a": "one two three", "b": -1.5e3}', '{\n  "a": 1,\n  "b": [\n    "x"\n  ]\n}', '{"a": 1}\nstyle a fill:#f00',
    '{"a": {"b": 1}}\nclassDef k fill:#0f0\nclass a.b k', JSON.stringify(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, { n: i }]))),
  ].map((value) => `json\n${value}`),
  yaml: [
    "a: 1", "- 1\n- 2", "a:\n  b:\n    c: null", "a:\n  - b: 1\n  - b: 2\nc: true", "a: [1, 2]\nb: {c: 3}", "a: |\n  one\n  two", 'a: "x: y"\nb: \'z\'', "a: 2026-01-01\nb: ~", "# note\na: 1 # one\nb: 2", many(20, (i) => `k${i}:\n  n: ${i}`, "\n"),
  ].map((value) => `yaml\n${value}`),
  handDrawn: [
    `flowchart LR\n${FLOW}`, chain(40, (i) => `  n${i} --> n${i + 1}`, "flowchart LR"), chain(20, (i) => `  T${i} {\n    int id\n    string name\n    string note\n  }\n  T${i} ||--o{ T${i + 1} : has`, "erDiagram"),
    chain(30, (i) => `  class C${i} {\n    +int a\n    +run() void\n  }\n  C${i} <|-- C${i + 1}`, "classDiagram"), chain(25, (i) => `  s${i} --> s${i + 1}`, "stateDiagram-v2"), "stateDiagram-v2\n  [*] --> S\n  state S {\n    a --> b\n  }\n  S --> [*]",
    "requirementDiagram\n  requirement r {\n    id: 1\n    text: t\n    risk: high\n    verifymethod: test\n  }", "mindmap\n  root((r))\n    a\n      b\n    c", 'C4Context\n  Person(a, "A")\n  System(b, "B")\n  Rel(a, b, "u")', "flowchart TB\n  A(( )) --> B([x]) --> C[[y]] --> D[(z)] --> E>w] --> F{{v}} --> G[/u/] --> H[\\t\\]",
  ].map((text) => sketched({}, text)),
};
