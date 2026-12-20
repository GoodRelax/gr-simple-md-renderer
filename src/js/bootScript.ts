// Spec: INV-81 (4).
// Summary: The build shall make an IIFE of this file and put it right after the markup (tools/fastStartup.mjs).
import { installBoot } from "./boot.ts";

installBoot(window);
