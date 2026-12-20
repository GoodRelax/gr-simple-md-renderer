// Spec: INV-81.
// Summary: The library is built alone as an IIFE and put in the file as a data block, and it hands itself over when LibraryLoader runs it.
// Why: mermaid's DOMPurify is the core's, as the build points "dompurify" at boot.shared.
import mermaid from "mermaid";

globalThis.__grsmdBoot.provide("mermaid", mermaid);
