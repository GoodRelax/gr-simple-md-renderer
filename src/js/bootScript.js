// Spec: INV-81 (4).
// Summary: The build makes an IIFE of this file and puts it right after the markup (tools/fastStartup.mjs).
import { installBoot } from "./boot.js";

installBoot(window);
