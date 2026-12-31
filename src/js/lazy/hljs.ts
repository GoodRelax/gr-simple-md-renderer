// Spec: INV-81, 5.8.1.
// Summary: mermaid.ts shall describe the on-demand pattern.
import HljsColorizer from "../classes/HljsColorizer.ts";

globalThis.__grsmdBoot.provide("hljs", new HljsColorizer());
