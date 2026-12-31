import { describe, it, expect, beforeAll } from "vitest";
import { openMermaid } from "../js/lazy/openMermaid.ts";
import { DRAWING_OPTIONS, DRAWN, LONG_LABELS, LONG_NAMES, REFUSED } from "./helpers/limitedDiagrams.ts";
import type { MermaidLibrary } from "../js/libraryPorts.ts";

const PERF = process.env.GRSMD_PERF === "1";

// Spec: INV-135 (2), 5.28 (2).
// Why: Timing depends on the machine, so this runs only with GRSMD_PERF=1; what is refused and drawn is AT-MMF-22 and AT-MMF-23.
describe.runIf(PERF)("AT-PERF-15 the diagrams that would stop the page (INV-135 (2); GRSMD_PERF=1 only)", () => {
  // Why: The slowest one is a swimlane diagram with as many edges as it may have (1.4 s measured on 2026-12-24).
  const DRAWING_BUDGET_MS = 2000;
  let mermaid: MermaidLibrary;

  beforeAll(async () => {
    mermaid = openMermaid();
    await mermaid.ready;
  });

  it.each([...REFUSED, ...DRAWN, ...LONG_NAMES, ...LONG_LABELS])("AT-PERF-15 should end the drawing within the budget: %s", (_name, source) => {
    const start = performance.now();
    try {
      mermaid.renderSync(source, DRAWING_OPTIONS);
    } catch {
      // Why: A refusal counts too.
    }
    const spent = performance.now() - start;
    console.log(`AT-PERF-15 ${_name}: ${spent.toFixed(0)} ms`);
    expect(spent).toBeLessThan(DRAWING_BUDGET_MS);
  });
});
