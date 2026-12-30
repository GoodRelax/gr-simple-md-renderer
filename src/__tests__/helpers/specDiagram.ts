import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { UNEXPECTED } from "../../js/stateTable.ts";

// Spec: 11-b.
// Why: A state diagram shows every transition of its table, so both are listed in one form that a test can compare.

const here = dirname(fileURLToPath(import.meta.url));
const SPEC = resolve(here, "../../../spec/grsmd_gen2_spec_ja.md");

/**
 * Summary: The function shall return the transitions of a Mermaid diagram after the line that starts with the bold section title (e.g. "**11-d "), sorted, each as "from --> to : event [if guard]".
 * Why: A line from [*] (the start) is no cell of the table; any other line that is no transition throws, so a malformed line cannot slip through.
 * @param title - e.g. "11-d"
 * @param index - which diagram of the section (11-g has two)
 */
export function diagramTransitions(title: string, index = 0): string[] {
  const text = readFileSync(SPEC, "utf8").replace(/\r\n/g, "\n");
  const start = text.indexOf(`\n**${title} `);
  if (start < 0) throw new Error(`No section ${title} in the spec`);
  let open = text.indexOf("```mermaid\n", start);
  for (let i = 0; i < index; i++) open = text.indexOf("```mermaid\n", open + 1);
  const close = text.indexOf("\n```", open + 1);
  const lines = text.slice(open, close).split("\n").slice(1);
  if (lines.shift()?.trim() !== "stateDiagram-v2") throw new Error(`The ${title} diagram is not a stateDiagram-v2`);
  const out = [];
  for (const line of lines) {
    if (line.trim() === "") continue;
    const m = /^\s*(\S+) --> (\S+) : (\w+)(?: (if .+|else))?\s*$/.exec(line);
    if (!m) throw new Error(`Unparsed line in the ${title} diagram: ${line}`);
    if (m[1] === "[*]") continue;
    out.push(`${m[1]} --> ${m[2]} : ${m[3]}${m[4] ? ` ${m[4]}` : ""}`);
  }
  return out.sort();
}

/** Summary: The function shall return the transitions of a table definition (event -> state -> cell, choice or null) in the form of diagramTransitions, with a guard "a&&b" written "if a and b", and "else" for an alternative without a guard after guarded ones. */
export function tableTransitions(machine: object): string[] {
  const out = [];
  for (const [event, byState] of Object.entries(machine)) {
    for (const [state, entry] of Object.entries(byState)) {
      if (!entry || entry === UNEXPECTED) continue;
      const alternatives = Array.isArray(entry) ? entry : [entry];
      for (const alt of alternatives) {
        let guard = "";
        if (alt.guard) guard = ` if ${alt.guard.split("&&").join(" and ")}`;
        else if (alternatives.length > 1) guard = " else";
        out.push(`${state} --> ${alt.to} : ${event}${guard}`);
      }
    }
  }
  return out.sort();
}
