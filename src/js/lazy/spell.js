// Summary: the spelling dictionary's data block (INV-115 (2)): it hands over the packed dictionary only.
// Why: the checking code stays in the core (src/js/spellCheck.js), so this block
// is the word data alone and runs only when first needed (spec 5.22.4).
import packed from "grsmd-spell-dictionary";

globalThis.__grsmdBoot.provide("spell", { packed });
