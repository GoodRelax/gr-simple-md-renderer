// Spec: INV-81.
import PlantUmlTextEncoder from "../classes/PlantUmlTextEncoder.ts";

globalThis.__grsmdBoot.provide("plantuml", new PlantUmlTextEncoder());
