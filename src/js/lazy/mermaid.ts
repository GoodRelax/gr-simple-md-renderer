// Spec: INV-81, 5.28.
// Summary: The build shall make the library alone an IIFE in a data block of the file, which hands itself over when it runs.
import { openMermaid } from "./openMermaid.ts";

globalThis.__grsmdBoot.provide("mermaid", openMermaid());
