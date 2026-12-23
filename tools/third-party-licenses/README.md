# Saved third-party license texts

The build's third-party notices (`tools/notices.mjs`, spec appendix A.2) take
license texts from `node_modules`. The code listed here is in the bundle, but
its own package is not in `node_modules`: another package's dist already
carries it (for example `plantuml-encoder` bundles `pako`), or the text
is a standard one no installed package ships in full (the SIL Open Font
License for the KaTeX fonts).

Each folder holds the license files of one npm package, copied unchanged
from its published tarball (`npm pack <name>@<version>`, with the owner's
approval: 2026-10-24, and 2026-10-25 for browser-pack). The build reads them offline;
nothing is fetched while building. `tools/third-party-extras.mjs` says which
entry uses which file.

| Folder | Used for |
| --- | --- |
| `pako-1.0.10` | code inside `plantuml-encoder`'s dist (its Zlib notice is in that code) |
| `babel-helpers-7.29.10` | Babel's helpers inside the dist of `dompurify` |
| `browser-pack-6.1.0` | the browserify prelude in `plantuml-encoder`'s dist (browserify ^16.x uses browser-pack ^6.0.1; the exact version is not known) |
| `fontsource-inter-5.3.0` | the SIL Open Font License 1.1 text only (from the line `SIL OPEN FONT LICENSE Version 1.1`), for the KaTeX fonts; nothing of Inter is bundled |

When a dependency update changes one of these versions, the build's checks
point at the entry; replace the folder with the new version's files the same
way.
