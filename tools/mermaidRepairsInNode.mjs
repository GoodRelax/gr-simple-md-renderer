// Spec: 5.28.2 (2).
// Summary: The module shall repair mermaid for the unit tests; Vitest starts each of its processes with it (vite.config.js).

import { repairInNode } from "./mermaidRepairs.mjs";

repairInNode();
