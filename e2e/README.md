# E2E tests (Playwright)

Browser tests for the built single file. Dev-only: nothing here goes into `docs/index.html`.

## Network use

- `npx playwright install ...` downloads the browser builds from Playwright's official
  download hosts. This is the only external traffic, once per machine and Playwright version,
  at development time only.
- The browsers are stored outside the repository, in `%LOCALAPPDATA%\ms-playwright` on Windows
  (`~/.cache/ms-playwright` on Linux, `~/Library/Caches/ms-playwright` on macOS).
- Running the tests sends nothing outside: the app is served on `127.0.0.1`, `vite` runs
  from the local `node_modules` (`npx --no-install`), and every request to another origin is
  aborted inside the browser (see Guards below).

## Run

Default run: Chromium and WebKit.

```bash
npx playwright install chromium webkit
```

```bash
npm run test:e2e
```

The tests with the tag `@alone` measure how long the page stands still. `npm run test:e2e` runs them
after all others, one after another (`playwright.alone.config.js`); a plain `playwright test` leaves them out.

Firefox is opt-in and never part of the default run. It needs its own browser download:

```bash
npx playwright install firefox
```

```bash
npm run test:e2e:firefox
```

Both scripts build the app into the gitignored `output/e2e/` first (`npm run build:e2e`; same
build as `docs/index.html`, plus the beta `grsmd-beta.html` that `tools/buildBeta.mjs` makes
from it, as `npm run build:beta` does; `docs/` is not touched) and serve it with `vite preview` on
`127.0.0.1`. The port is derived from the checkout path so parallel worktrees do not collide;
set `GRSMD_E2E_PORT` to fix it. The Playwright version matches gr-scheduler (1.62.1).
One browser only (after `npm run build:e2e`): `npx playwright test --project=webkit`.

Files are named `*.e2e.js` so vitest (`npm test`) does not collect them.

On Windows, `launcher.e2e.js` tests direct saving in Chromium, WebKit, and the opt-in Firefox run. It uses Windows PowerShell and the Windows .NET Framework C# compiler. The test builds the helper into its own `LOCALAPPDATA` and runs `Open-Grsmd.ps1 -NoStart`. PRT-AM07 and PRT-AM08 cover native permission prompts, a tab left in the background for 30 minutes, and opening from Explorer.

Timing tests depend on the machine, so they are skipped unless `GRSMD_PERF=1` is set (they
run in Chromium only), for example in a POSIX shell:

```bash
GRSMD_PERF=1 npm run test:e2e
```

The timed unit tests (vitest) run alone, one file after the other, with `npm run test:perf`.

The key times of the code editor run alone too. The whole e2e run skips them, so it cannot see
a page that got slow (RVF-144). Run the short set after each group of merges, and all of them
before a release (spec 1.8.1):

```bash
npm run test:e2e:perf -- --project=chromium
```

```bash
npm run test:e2e:perf
```

## Helpers

- `fixtures.js`: the guards below, used by every test file.
  It also holds three helpers for what Playwright's Firefox does its own way (measured with
  Firefox 153, 2026-12-20): `fireClipboardEvent` (a paste or copy event a script makes has an
  empty `clipboardData` there), `touchDevice` (its phone emulation does not lay the page out
  980 px wide) and `pressOnTouchDevice` (a click in that emulation sends no pointer events).
  Use them for a new paste, copy or phone test. `tapOn` makes a real tap in every browser: the
  browser itself sends the mouse events and the click after it, which `click()` does not show.
  After a tap in a text field, Firefox shows its own handle at the caret, and a tap on that
  handle sends the page no event: tap somewhere else.
- `pausedServer.js`: a small server on `127.0.0.1` (a free port) for `fastStartup.e2e.js`. It
  sends the built file up to a given point (before the core, or before the first library's
  data) and holds the rest until the test resumes it, so a test sees the page while the file
  is still arriving, in every browser and without network throttling. The test lets the page
  reach this loopback origin with `extraOrigins.allow(origin)` (`fixtures.js`).

## Guards in every test (`fixtures.js`)

Both guards are automatic fixtures: they run for every test, whether or not the test names
them, and are set up before any `beforeEach`. At teardown each list may
hold only what the test allows (nothing by default).

- `externalRequests`: any request to an origin other than the local server is aborted inside
  the browser and recorded. Nothing reaches a real external host.
- `pageProblems`: console errors, uncaught errors and CSP violations of every page of the
  test's context (a second tab and a popup too). The page CSP stays on (`bypassCSP: false`).

A third automatic fixture, `framesWatched`, works in WebKit only and changes nothing. On a busy
machine Playwright's WebKit on Windows can stop the frames of a page while its timers go on, and
a click then waits for "visible, enabled and stable" until the test ends. This happens also on a
page without any script of the app, and no way to prevent it is known (RVF-228). Every 4 s the
fixture asks the page for a frame; when none comes in 2 s and the page's timers run, it notes
that in the report (the annotation `frames stopped`) and on the console. The test still fails, and
nothing runs it again (`retries: 0`). A page that the app itself holds up gets no such note.

A test that causes an error lists the patterns of the texts it expects, for example
`test.use({ allowPageProblems: { texts: [/^console\.error: Mermaid drawing of diagram .* failed: \w+$/] } })`.
Any other error still fails the test. Keep each pattern as narrow as the text allows, and never
list a pattern that every text matches.

A test that makes an external request on purpose opts out of the other guard with
`test.use({ allowExternalRequests: true })` inside a `guard check` describe and asserts on that
list on its own; Chromium writes each aborted load to the console, so it also lists
`BLOCKED_LOAD` of `fixtures.js`. `guards.e2e.js` holds the self-tests that prove each guard
records what it should.

The route of `externalRequests` turns the browser's HTTP cache off (Playwright does this while a
route is set). `imageReload.e2e.js` needs that cache (INV-110), so its two tests open their own context with
no route: there, every host other than its loopback server goes to a proxy on a closed loopback
port (nothing leaves the machine), and at the end the test checks the same two lists (requests to
other hosts; console errors, uncaught errors and CSP violations) for that context.

## What these tests can cover

- File drop (`DataTransfer` + `File` on a synthetic `drop` event), .md and other files.
- Download path of Save as (`page.waitForEvent("download")`, file content checked).
- `showSaveFilePicker` replaced by a fake that records the call and the written text.
- Consent gates: no external request before consent or after a refusal.
- Chromium and WebKit engines (headless); Firefox on request.

## What they cannot cover

- IME composition (Japanese input). Playwright types characters, not real IME events.
- Real iPhone / iPad (touch, Safari UI, iOS file picker). WebKit here is the desktop engine.
- The native save dialog of `showSaveFilePicker`, and real permission prompts.
- A real OS drag from the file manager. A synthetic drop has no file on disk behind it, so
  Reload and in-place Save of a dropped file cannot run against a real file.
- Real printing and the print preview.
- Clipboard reads that need a user gesture or permission in Firefox / WebKit.
- Branded Chrome / Edge / Safari builds (these are Playwright's own builds).

## Known issue

On one Windows 11 build 26200 machine, Playwright's Firefox does not start (seen with
Firefox 153 / `firefox-1538` from 1.62.1 and Firefox 157 / `firefox-1555` from 1.64.1):
`spawn UNKNOWN`, with a SideBySide event "Dependent Assembly mozglue ... could not be found".
Chromium and WebKit pass there.
