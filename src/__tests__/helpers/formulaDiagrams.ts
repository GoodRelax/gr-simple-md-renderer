// Spec: 5.28.6, INV-135 (9).
// Summary: The module shall hold a diagram of each kind with a text in every place that the kind draws, for the tests of the formulas in diagrams.

/** Summary: The type shall make a diagram with this text at each of its places. */
type DiagramWith = (text: string) => string;

/** Why: The keys are mermaid's own names of the kinds, so that a kind that an update brings turns a test red until it has a diagram here. */
export const DIAGRAMS_WITH: Readonly<Record<string, DiagramWith>> = Object.freeze({
  "flowchart-v2": (x) => `flowchart LR\n subgraph s ["sub ${x}"]\n A["${x}"] -->|${x}| B[b ${x}]\n end`,
  "flowchart-elk": (x) => `flowchart-elk LR\n A["${x}"] --> B`,
  swimlane: (x) => `swimlane LR\n A["${x}"] --> B`,
  sequence: (x) => `sequenceDiagram\n participant A as a ${x}\n A->>B: m ${x}\n loop until ${x}\n A->>B: x\n end\n alt if ${x}\n A->>B: y\n else or ${x}\n A->>B: z\n end\n Note over A,B: n ${x}`,
  classDiagram: (x) => `classDiagram\n class A {\n +int x ${x}\n +f(${x}) ${x}\n }\n A --> B : r ${x}\n note for A "n ${x}"`,
  stateDiagram: (x) => `stateDiagram-v2\n s1 : low ${x}\n s1 --> s2 : t ${x}\n note right of s1 : n ${x}`,
  er: (x) => `erDiagram\n A ||--o{ B : "r ${x}"\n A {\n string n "c ${x}"\n }`,
  requirement: (x) => `requirementDiagram\n requirement r {\n id: 1\n text: "t ${x}"\n risk: high\n verifymethod: test\n }`,
  gantt: (x) => `gantt\n title G ${x}\n dateFormat YYYY-MM-DD\n section S ${x}\n T ${x} :a, 2026-01-01, 30d`,
  pie: (x) => `pie title P ${x}\n "a ${x}" : 3\n "b" : 4`,
  mindmap: (x) => `mindmap\n root((r ${x}))\n  a ${x}`,
  journey: (x) => `journey\n title J ${x}\n section S ${x}\n  T ${x}: 5: Me ${x}`,
  timeline: (x) => `timeline\n title L ${x}\n section S ${x}\n 2002 : e ${x}`,
  quadrantChart: (x) => `quadrantChart\n title Q ${x}\n x-axis Low ${x} --> High\n quadrant-1 We ${x}\n C ${x}: [0.3, 0.6]`,
  xychart: (x) => `xychart-beta\n title "X ${x}"\n x-axis [jan, "f ${x}"]\n y-axis "R ${x}" 0 --> 100\n bar [50, 60]`,
  gitGraph: (x) => `gitGraph\n commit id: "c ${x}"\n commit id: "b" tag: "v ${x}"\n branch "f ${x}"\n commit`,
  zenuml: (x) => `zenuml\n title T ${x}\n A->B: hi ${x}\n B.m(1) {\n  return r ${x}\n }\n if(x ${x}) {\n A->B: y\n }`,
  packet: (x) => `packet-beta\n title P ${x}\n 0-31: "s ${x}"`,
  kanban: (x) => `kanban\n t[to ${x}]\n  a[do ${x}]`,
  block: (x) => `block-beta\n a["a ${x}"] b`,
  architecture: (x) => `architecture-beta\n group g(cloud)["g ${x}"]\n service d(database)["d ${x}"] in g`,
  c4: (x) => `C4Context\n title C ${x}\n Person(a, "a ${x}", "d ${x}")\n System(b, "b")\n Rel(a, b, "u ${x}")`,
  c4beta: (x) => `c4-beta\n person a "a ${x}"`,
  sankey: (x) => `sankey-beta\n\n"a ${x}",B,10`,
  radar: (x) => `radar-beta\n title R ${x}\n axis a["a ${x}"], b["B"], c["C"]\n curve x["x ${x}"]{1,2,3}`,
  treemap: (x) => `treemap-beta\n "s ${x}"\n  "a ${x}": 10`,
  treeView: (x) => `treeView-beta\n "root ${x}"\n  "leaf ${x}"`,
  venn: (x) => `venn-beta\n set A["a ${x}"]\n set B["b"]`,
  ishikawa: (x) => `ishikawa-beta\n e ${x}\n  c ${x}`,
  railroad: (x) => `railroad-beta\n a = sequence(terminal("${x}"), nonterminal("b ${x}")) ;`,
  railroadEbnf: (x) => `railroad-ebnf-beta\n a = "${x}" , "b" ;`,
  railroadAbnf: (x) => `railroad-abnf-beta\n a = "${x}" "b" ;`,
  railroadPeg: (x) => `railroad-peg-beta\n a <- "${x}" "b" ;`,
  eventmodeling: (x) => `eventmodeling\n tf 01 ui Cart\n tf 02 cmd Add { a: "${x}" }`,
  usecase: (x) => `usecase\n actor "a ${x}"\n "a ${x}" --> "b"`,
  wardley: (x) => `wardley-beta\n title W ${x}\n component "k ${x}" [0.5, 0.5]`,
  cynefin: (x) => `cynefin\n title C ${x}\n complex "p ${x}"\n clear "q"\n complex --> clear : "t ${x}"`,
  agentflow: (x) => `agentflow TD\n a["a ${x}"] --> b["b"]`,
});

/** Summary: The table shall hold diagrams in which the text is a name: it stands in several lines and means the same thing in each. */
export const NAMES_WITH: Readonly<Record<string, DiagramWith>> = Object.freeze({
  "a participant": (x) => `sequenceDiagram\n participant ${x}\n participant B\n ${x}->>B: hi ${x}\n B->>${x}: yes\n Note over ${x}: n\n loop ${x}\n ${x}->>B: z\n end`,
  "an actor": (x) => `sequenceDiagram\n actor ${x}\n ${x}->>B: a: ${x}`,
  "a class": (x) => `classDiagram\n class \`${x}\`\n \`${x}\` --> B\n B --> \`${x}\``,
  "an entity": (x) => `erDiagram\n "${x}" ||--o{ B : has\n B ||--o{ "${x}" : of`,
  "a branch and a commit": (x) => `gitGraph\n commit id: "c ${x}"\n branch "b ${x}"\n commit\n checkout main\n merge "b ${x}"\n branch d\n cherry-pick id: "c ${x}"`,
  "an actor of a use case": (x) => `usecase\n actor "${x}"\n "${x}" --> "b"\n "${x}" --> "c"`,
  "a component of a map": (x) => `wardley-beta\n component "${x}" [0.5, 0.5]\n component B [0.2, 0.2]\n "${x}" -> B`,
  "a person of a journey": (x) => `journey\n section S\n  T: 5: ${x}\n  U: 3: ${x}, B`,
});

/** Why: The first two show data as written (5.28.6), "info" shows only the version of mermaid, and the other names are not of diagrams. */
export const KINDS_WITHOUT_FORMULAS = ["json", "yaml", "info", "error", "---"];
