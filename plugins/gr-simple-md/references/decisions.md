# Where decisions go

The answers of the first round live in `<name>.gqa.json` beside the sheet.
Nobody asks again while `asked` is true.

| `keep` | `to` | What happens |
|:---|:---|:---|
| `gqa` | - | decisions stay in the sheet |
| `separate` | `rulings` | `finish` copies each decision row to the rulings file; one round later it leaves the sheet |
| `separate` | `spec` | you write each decision into the specification |
| `separate` | `rulings-then-spec` | as `rulings`; the column "Spec" holds `TODO` until the specification has it |
| `other` | - | do what `note` says, in the user's words |

Change it at any time, for example when the user agrees that the sheet has
grown too long:

```text
gqa.py config <sheet> --keep separate --to rulings --rulings <path>
```

The next `finish` copies every decision row to the rulings file. Each row that
the user has seen leaves the sheet then. An old sheet also holds tables of other
forms and prose: `finish <sheet> --split` moves those too, word for word, and
writes nothing when a line would get lost. Areas with news for the user stay for
one more round; it names them.

## Into the specification (`spec`)

For each decision: write it at its place in the specification, in the style
of that document; then write `spec <section>` into the last cell of the
decision row (`spec 3.2`; `finish` puts the user's words before it). `finish` refuses a row without it.

## Later into the specification (`rulings-then-spec`)

`gqa.py status <sheet>` prints `to-spec=N` while N rows wait. Do them when
the user asks, or when the GQA closes: write each one into the specification
and replace `TODO` in the rulings file with the section.

## The rulings file

- Its name is English (`rulings.md`), also in a Japanese project: other names
  can break tools.
- The tool adds rows only to the table under `## <GQA ID>`. Several sheets can
  share one file. A changed decision gets a new row; the last row counts.
- Before you ask a question, search this file: an earlier ruling settles it.
- If the project has its own decision log (an ADR folder, a ledger), propose
  that file instead of a new one.

## Folders

`suggest` picks, in this order: the folder of the last GQA; `records/qa`;
`docs/qa`, unless `docs/` holds a web site (`docs/index.html`); `qa`. It takes
an existing `rulings.md`, `decisions.md` or `decision-log.md`, and the largest
specification it finds. Never use a scratch or temp folder: a browser may
refuse to save there, and the files can vanish.
