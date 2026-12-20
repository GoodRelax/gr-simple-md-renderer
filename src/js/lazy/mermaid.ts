// Spec: INV-81.
// Summary: The build shall make the library alone an IIFE in a data block of the file, which hands itself over when LibraryLoader runs it.
// Why: mermaid's DOMPurify is the core's, as the build points "dompurify" at boot.shared.
import mermaid from "mermaid";

globalThis.__grsmdBoot.provide("mermaid", mermaid);
