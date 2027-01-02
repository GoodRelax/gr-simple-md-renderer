---
name: grsmd-qa
description: Drive a discussion with the user toward agreement through a GQA, a Markdown Q&A sheet with answer fields that the user reads and answers in place in GRSMD (GR Simple Markdown); the session rewrites the sheet round by round until every question has a decision. Use this skill when the user types /grsmd-qa; when the user asks, in any language, for a GQA or for questions in a .md file with answer fields; when a task has too many rulings to ask in chat (a term audit, the open points of a change request, the open items of a review); or when the user posts a GQA ID with U appended (GQAU, AGQAU, AGQA2U) or says they updated or answered a GQA.
---

# GQA: a Q&A sheet that the user answers in place

The tool writes the sheet ID alone on line 1. The user answers in the sheet,
adds `U` to that ID, saves, and posts the updated tag in chat. You record the
decisions and shrink the sheet to what remains open.

`<skill>` is the folder of the plugin: `${CLAUDE_PLUGIN_ROOT}`. One tool does the
bookkeeping. Run it from the project's folder:

```text
python "<skill>/scripts/gqa.py" <command> ...
```

If `python` fails, try `py -3`, then `python3`. If none runs, ask the user, in
their language:

> This needs a free tool called Python. This computer does not have it. May I
> install it from the official source?

`<skill>/references/python.md` says how to install it after a yes, and how to
work by hand after a no.

You write in the **draft** that the tool names, never in the sheet itself. The tool writes the rest: line 1, the head
lines, `***`, the marks (open, done, changed) and every count (the open count
includes the free notes, so a sheet without questions reads 1). Mark no new
headings. The star mark is the user's.

## While the user has the sheet

From the moment you send it until the user says that they are done:

- **Do not touch the sheet.** They may be writing.
- **An urgent question, yours or one that the user adds: ask it in your very
  next chat message, in full** (scene, options a and b, your recommendation).
  Never put it off to the next round.
- **An answer that came in the chat counts like one in the sheet.** Note it at
  once: `gqa.py said <sheet> <number> "<their words>"`. A question asked in the
  chat takes the next free number and gets only a decision row. If chat and
  sheet differ, the newer one counts; `finish` writes the line that says so.

## The first round

**A GQA exists already?** Skip steps 1 to 3 and begin with `start`, also when
it gets its first question from you.

**1. Ask where decisions go,** in chat, before you write the sheet, in two
steps; wait for each answer. Show step 2 only after b. If the user leaves it to
you, take a. Skip this when the user already said it.

Step 1, in the user's language:

> Where should I keep what we decide?
> a (recommended) Only in the GQA. There is one file. It grows with the questions.
> b Also in another file, and remove closed questions from the GQA. The GQA stays short.
> c Something else

Step 2, only after b:

> Which file?
> a (recommended) `rulings.md`. It works without a specification, and you search one place.
> b Write the decisions into the specification.
> c First `rulings.md`, the specification later.
> d Something else

**2. Choose the paths; never ask "where?" with a blank.** Run

```text
gqa.py suggest --topic <topic in English>
```

Use them without a word: the first `finish` prints the one line that names the
folders, offers another one and warns of git. **Do not wait for an answer,**
unless `suggest` warns that a browser may refuse to save there; then ask.
Also ask and wait when its `GIT` line says `git takes this folder`.
`gqa.py move <sheet> <new sheet>` moves everything later.

**3. Make the draft.**

```text
gqa.py init <sheet> --title "<subject>" --lang <ja|en> [--area ip=Index --area ui=Screen]
    [--keep gqa | --keep separate --to rulings|spec|rulings-then-spec [--rulings P] [--spec P]]
```

`--lang` is `ja` for Japanese and `en` for any other language. Give areas only
to a sheet with more than one subject. For "something else":
`--keep other --note "<the user's words>"`.

**4. Write the questions** into the draft (see below), then run
`gqa.py finish <sheet>`. Fix what it reports in the draft and run it again
until it prints `OK wrote`. Keep `old/` out of git.

**5. Send the message.** `finish` ends with the lines for the user (the full
path, what is left). **Paste them as they stand, in every round, also in the
last.** Do not repeat the questions. If it prints `SHOW`, run that first.

## Every later round

A round starts when the user posts the tag with `U` or says that they answered.
If they forgot the `U`, take their chat message as the signal and let `start`
find the answers by comparing the saved sheet with the last version you wrote.

1. **`gqa.py start <sheet>`** makes the draft and prints all that is new: each
   answer with its question, what to do with it (`->`), and the places in the
   draft. **Work from this output. Never read the whole sheet or draft;** read
   only the lines that you edit. Exit code 5: the user has not saved; do what it
   prints. If they saved under another name (`<name>-u.md`), run
   `gqa.py merge <sheet> [<copy>]` first.
   Answers in the chat: `said`, before or after.
2. **Handle every printed item** in the draft:

   | The user wrote | You do |
   |:---|:---|
   | a choice (`a`, `b is fine`; "up to you" = your recommendation) | a decision row |
   | a choice with more words, or their own (`c 10 mm`) | a decision row that holds those words too; do not ask again, unless they clash with the choice |
   | a counter-question, or "I do not understand" | a new question `3-2` that answers them, with new facts, an example and options |
   | a clash, or two ways to read it (`maybe a. but b too...`) | a new question `3-2` with both readings as options; only if one reading fits every word, a decision row with your reading (`read as: ...`) in its last cell |
   | a wish or an order in the free notes | a new question that asks how to do it; if nothing is left to choose, a decision row (you write its last cell). Then empty the field |

   `finish` deletes an answered question once its row or `Question 3-2` exists, and
   copies the answer into `Question 3-2`, which must make sense alone. The answer to
   `Question 3-2` gets the row `Question 3-2:`, not `Question 3:`. `finish --sure 3` says "my
   draft handles answer 3 rightly"; only when a finding misreads it.
3. Keep every unanswered question, and the headings `## QA` (`## Questions` in an English sheet) and `### [id] ...`.
4. **`gqa.py finish <sheet>`.** Exit code 1: fix the findings in the draft and
   run it again. Exit code 4: the user saved while you worked. Handle the
   printed answers too, then run it again.
5. **Send the message:** paste the printed lines, then say in a few lines what
   you decided from which answer, and what you ask anew.

A decision row goes below the last row of its area; if there is none, below the
area's heading (`finish` adds the head of the table). Leave the last cell
empty: `finish` writes the user's words and date.

```text
| Question | Decision | Ruling |
|:---|:---|:---|
| Question 3: save signal | No sound on save. A setting can change it | |
```

Decisions go to another file? Write the row here too: `finish` moves it.

To change a sheet after `finish`, `start` again. Run no project-wide
checks in a round. When no question is left, read "Closing" in `layout.md`.

## How to write a question

```text
#### Question 3. Play a sound on save?

If you save without looking at the screen, you do not know whether it worked.
Today only "Saved" shows for 2 seconds.

| Option | Content |
|:---|:---|
| **a (recommended) No sound** | As today. Fine in a quiet room. You can still miss it |
| b A short sound | You notice without looking. Needs muting in meetings |

Answer:
```

Write the sheet in the user's language. The draft that `init` writes shows the
words for a question heading, the answer field and the recommended mark; use
the same words.

- **Ask only what needs the user.** Search the documents and the earlier
  decisions first.
- **Start with the scene:** when the user meets this and what goes wrong.
- **Plain words.** Replace or explain every code name and technical term.
- **Options are a table** with 2 to 4 rows `a`, `b`, `c`. Option `a` is your
  recommendation, in bold, marked as recommended. Each row says what
  the user will get, also the drawback.
- **The empty answer field stands right under the table.**
- **Numbers never repeat:** a new question takes a new number, a follow-up
  adds `-2`, `-3` to its question's number (`Question 3-2`, then `Question 3-3`).
- Ask one thing. Give only checked facts.
- Write `\$` for a dollar sign: GRSMD reads `$...$` as math.

## More, in `<skill>/references/`

- `layout.md`: you add an area, a diagram, a tree or a code block; you close a GQA
- `decisions.md`: decisions go into a specification, or the user changes where they go
- `grsmd.md`: the user asks how to open, save or search a GQA
