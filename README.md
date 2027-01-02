# GR Simple Markdown (GRSMD) — A Privacy-First Markdown Viewer & Editor That Runs in Your Browser

**GR Simple Markdown (GRSMD)** is a privacy-first Markdown viewer and editor that runs entirely in the browser.
It was called "GR Simple MD Renderer & Viewer" before it could edit documents in place; the short name GRSMD, the repository name and the URL stay the same.

- Client-side Markdown, math (KaTeX), Mermaid, and syntax highlighting
- PlantUML and external images only with explicit user consent
- No backend, no data collection, no storage

---

## Why

Many online Markdown tools send your content to remote servers without making it clear.
This tool was built to provide a **transparent, minimal, and privacy-respecting renderer**.

- Markdown, math, and Mermaid are rendered entirely in your browser
- PlantUML is rendered only after explicit user consent
- External images are loaded only after explicit user consent
- No backend, no tracking, no storage

---

## Features

- 100% client-side Markdown rendering (tables, task lists, fenced code)
- Math (LaTeX) rendering with KaTeX
- Mermaid diagrams
- PlantUML diagrams, with a consent prompt before data is sent (only the diagrams you allow are sent)
- Syntax highlighting for code blocks
- Code View: drop a text file of a known type (.py, .js, .c, .json, .txt, ...; files of other types are refused) to view it with syntax highlighting and line numbers; press Edit to edit it and save it back in its own encoding (UTF-8, Shift_JIS, EUC-JP, Windows-1252, UTF-16) and line endings
- In Code View: an Index of classes and functions (Python, JavaScript / TypeScript, JSON, YAML, C, C++, C#, Java, Go), and JSON folding one level at a time
- Auto-render on paste (Ctrl+V / Cmd+V anywhere on the start screen) or file drop
- Reload the current file from disk (browsers with the File System Access API)
- Open Markdown files in older encodings too (Shift_JIS, EUC-JP, Windows-1252, UTF-16): GRSMD asks for the encoding with its best guess, and saves in UTF-8
- Edit the preview block by block and save to a file (no autosave; Save as / download where writing files is not supported)
- Edit table cells as they are shown, and double-click the preview to start editing what you clicked (on a touch screen, press [Edit], then tap a block)
- Text color (red, blue, green), and links: paste a URL onto selected text, or remove a link
- Relative links to local `.md` and `.markdown` files open in a new tab in Chrome and Edge
- Table tools, text formatting, and Mermaid templates in separate panels next to the edit palette
- Index of the headings, floating at the right edge: press one to jump to it
- Search the Markdown source (plain text or a regular expression), and replace one or all in edit mode
- English spell check: a list of the words that may be misspelled, with suggestions; replace one place at a time in edit mode, and a wavy underline under such words while you edit a text block. The dictionary is inside the file: no text is sent
- Print, or save as PDF: Save as > .pdf in the edit palette (A4 or A3, portrait or landscape) opens the browser's print window; always in light colors
- A line of `***` between blocks starts a new page in print and PDF
- Dark / Light theme rendering
- Keyboard shortcuts and smooth arrow-key scrolling
- Large images fit the screen; zoom (Ctrl+Scroll) and pan (drag) them on PC
- Diagram zoom (Ctrl+Scroll), pan (drag), and copy as SVG / PNG on PC
- Scroll position preservation during re-rendering
- A single self-contained HTML file: all libraries are bundled, no CDN, works offline after loading

---

## Demo

🔗 **Live Demo:** https://goodrelax.github.io/gr-simple-md-renderer/

To use it locally, download [`GRSMD.html`](https://github.com/GoodRelax/gr-simple-md-renderer/releases/latest/download/GRSMD.html) and open it in your browser. No server is needed. To update, replace that file.

---

## Usage

1. Open the application in your browser
2. Any of the following triggers an automatic preview:
   - Paste text anywhere on the page (Ctrl+V / Cmd+V)
   - Drop a `.md` or `.markdown` file anywhere on the page (Markdown preview)
   - Drop a text file of another known type, such as `.py`, `.js`, `.json` or `.txt` (Code View). Files of other types are refused; the list of known types is in section 5.4 of the [specification](spec/grsmd_gen2_spec_ja.md) (in Japanese)
   - Paste directly into the `[Paste Markdown...]` box at the top

   Pasting starts a preview only on the start screen, with the top box empty. While a document is shown, press `[Clear]` first. A dropped file can be up to 5 MB.

3. Buttons and keys:

   | Button | Key | Action |
   |---|---|---|
   | Index | `I` | Show / hide the headings (h1 to h6) at the right edge; press one to bring it to the top of the view. In Code View: the classes and functions of a file in a language listed above |
   | Find | `F` | Find text in the Markdown source (in Code View: the file) (`Aa` match case, `.*` regular expression; `Down` / `Up` in the box: next / previous). In edit mode `Ctrl+F` opens it too, and Replace / All replace (one Undo) |
   | Spelling | | Show / hide the English words that may be misspelled, one row per word, under Find. Click a row to go to the word (again: the next place) and see up to 5 suggestions; in edit mode a suggestion replaces the word there (one Undo). Ignore hides a word until the tab is closed (nothing is stored). Code, HTML, URLs, images, math, words of 3 letters or fewer, words all in capitals and names like `fooBar` are not checked |
   | Commands | `P` | In Code View of a JSON file: buttons to fold / unfold one level |
   | Light | `L` | Render / switch to the light theme |
   | Dark | `D` | Render / switch to the dark theme |
   | Reload | `R` | Reload the current file from disk |
   | New Tab | `N` | Open GRSMD in a new tab |
   | Edit | `E` | Show / hide the edit palette; click (tap) a block to edit its Markdown in place. In Code View: edit the whole file |
   | Save | | Save, as `Ctrl+S` does. For a file opened by the PowerShell launcher, [Save] copies its full path when it needs a save location. When the save dialog opens, paste the path as the file name. A file opened by the launcher saves without a dialog while connected to the small program built during registration. |
   | Clear | `C` | Clear and reset |
   | ? | | Show help (long press: a prompt template for AI-generated Markdown) |
   | | `Ctrl+S` / `Ctrl+Shift+S` (or `Ctrl+Alt+S`) | Save / Save as while a Markdown document or a Code View file is shown (a Code View file that is not UTF-8 asks for the encoding to save in; if that encoding cannot hold some characters, it shows their line numbers and asks whether to save in UTF-8. A Markdown document is always saved in UTF-8) |
   | | `Tab` / `Shift+Tab` | In the Code View editor: indent / outdent the selected lines (`Esc` leaves the editor) |
   | | `Ctrl+Left` / `Ctrl+Right` | In Code View of a JSON file: fold / unfold one level (in the editor: `Ctrl+Shift+[` / `Ctrl+Shift+]`) |
   | | `Esc` | Apply the open block or cell and close it; with blocks selected, clear the selection; with nothing open, hide the edit palette; then Find (in the find box: close it at once); then Spelling (in its window: close it at once); then the Index. In the Code View editor: leave the editor; outside it: the Commands box, then Find, then the Index (edit mode stays) |
   | | `Delete` / `Backspace` | In edit mode, delete the selected blocks, also with `Shift` (one Undo brings them back) |
   | | `Ctrl+X` / `Ctrl+C` | In edit mode with blocks selected, cut / copy their Markdown whole (a menu's Copy copies it too) |
   | | `Ctrl+Z` | Undo while the edit palette is shown, up to 30 changes (in a block you have changed, the browser undoes your typing). Editing in Code View: GRSMD's own Undo, also in the editor (a step ends when you stop typing for 1 s or move the caret) |
   | | `Ctrl+Y` / `Ctrl+Shift+Z` | Redo while the edit palette is shown, up to 30 changes (in an open block, the browser redoes your typing). Editing in Code View: GRSMD's own Redo |
   | | `Ctrl+B` / `Ctrl+I` | Bold / Italic while editing |
   | | `Enter` / `Shift+Enter` | While editing text: a new line in the preview too / in the Markdown only. In a table cell: both break the line inside the cell. In a table's Markdown: a new line / `<br>` |
   | | `Ctrl+Enter` | In a table cell or a table's Markdown: go to the cell below (on the last row: finish the table) |

   On a Mac, use `Cmd` instead of `Ctrl` (Redo is `Cmd+Shift+Z`, Save as is `Cmd+Shift+S`); the fold keys are `Option+Left` / `Option+Right` and, in the editor, `Cmd+Option+[` / `Cmd+Option+]`.

   In edit mode, point between two blocks, above the first one or below the last one (on a phone, tap there) to show a dashed line with `+`; click it to add a new block there.

   While editing a block, open Text format in the edit palette to add math. Insert inline math puts a formula at the cursor. Insert math boxes adds three math boxes (Maxwell, Einstein, Schroedinger), each under its name.

   Double-click the edit palette's grip (`::`; on a phone or tablet, double tap it) or press and hold it to shrink the palette to the grip; do it again to bring it back.

   In edit mode, drag over the text of some blocks (on a phone, long press) to select those blocks whole: they get a frame, and a bar [Delete] [Cut] [Copy] shows under the selection. No dialog asks; one Undo brings deleted blocks back. To copy only part of the text you see, leave edit mode first.

4. If your Markdown contains PlantUML blocks or external images, you will be asked for permission before anything is sent to an external server.

### Open a file from PowerShell (Windows)

Keep GRSMD on your PC: save the `GRSMD.html` of the latest release (the Download GRSMD button of the help) next to [`launcher/Open-Grsmd.ps1`](launcher/Open-Grsmd.ps1). Then

```powershell
.\Open-Grsmd.ps1 .\notes\plan.md
```

opens the file in GRSMD as if you had dropped it. The script writes a temporary copy of `GRSMD.html` that carries the file into `%TEMP%\grsmd-launcher` (your temporary folder, outside folders that OneDrive or another cloud service syncs), opens the copy in your browser, and arranges for it to be deleted after 30 seconds. To find that folder, the script keeps its full path in `grsmd-launcher-personal-help.md` next to itself. A file opened by the launcher saves without a dialog while connected to the small program built during registration. The program talks to the page on this PC and takes care of deleting the copy, so the launcher can exit as soon as the browser opens. If [Save] needs a save location, it copies the file's full path. When the save dialog opens, paste the path as the file name with Ctrl+V. Later saves can use the chosen file. `Get-Help .\Open-Grsmd.ps1 -Full` shows every option (browser, wait time, a desktop shortcut you can drop files on).

To open `.md` files with a double-click, put [`launcher/Register-Grsmd.ps1`](launcher/Register-Grsmd.ps1), [`launcher/Grsmd.cs`](launcher/Grsmd.cs) and [`launcher/grsmd.ico`](launcher/grsmd.ico) next to the two files. Keep the five files in a folder that only you can change, for example `%LOCALAPPDATA%\Programs\grsmd`: a double-click runs them with your rights, and the script stops where other people may be able to change them. Then run the script once:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Register-Grsmd.ps1
```

It first asks whether it may build a small program on your PC from `Grsmd.cs`, with the C# compiler of Windows. Nothing is downloaded. The program opens files faster, and lets [Save] write to your file without a dialog. Links to `.md` files in the folder of the opened file, or below it, open in a new tab without a question, and [Save] writes to them too. For your safety this does not work for a file directly in a drive, a share or your user folder, or in the Windows folder or Program Files. If you answer no, PowerShell opens the files, and [Save] asks where to save. Then the script adds GRSMD to the programs that Windows offers for `.md` and `.markdown` files, for your account only, and opens the Windows Settings, where you choose GRSMD. `.md` files then have the GRSMD logo. `-Plan` only prints what it would change, and `-Remove` undoes it and deletes the temporary copies: close all GRSMD tabs first. Open your documents from the Explorer or a normal window, not from a program that runs as an administrator: the browser could get the same rights. After you get a new version or move the folder, run the script again.

For other extensions, right-click a file in Explorer, choose **Open with**, then browse to `%LOCALAPPDATA%\grsmd-launcher\GRSMD.exe`. Choose **Always** if you want future double-clicks for that file type to use GRSMD. For example, a `.json` file opens in the code view and Ctrl+S writes to the original while the save connection is active. Registration adds only `.md` and `.markdown` to the file types Windows offers for GRSMD.

After a successful registration of a newer version, the same `GRSMD.exe` path opens the new version and tabs from the previous version can still save. If you previously picked a `grsmd-<fingerprint>.exe`, choose `GRSMD.exe` once. `-Remove` removes the installed executables. If Windows remembers a manual choice, choose another default app for that file type in Windows Settings.

In a file opened by the launcher, images in the folder of the file and below it show at once. For images in another folder, GRSMD asks you first.

### Known limitations

- A file of 200 KB or more may take time to show and edit. A toast tells you when you start editing. If coloring takes more than 10 seconds, the file stays without colors and a toast says so.
- Code editor: in a file with a very long line (over 3,000 characters) whose colored text would stand off the cursor, the colors are off while you edit, and a toast says so once. It happens mostly in Safari: in lines with many full-width characters (Japanese, for example), and at a zoom other than 100 %. The view keeps its colors. To edit with colors, break the long line.
- The code editor has a 48 KB size limit for colors. JSON (`.json` and `.jsonc`) keeps its colors while you edit up to 1 MB. A toast tells you once if the editor turns colors off because of the file size. The view keeps its colors.
- Code editor in Firefox: in a file over 48 KB with colors off, far along a line wider than about 280,000 px (about 39,000 half-width characters at 100 %), the characters stand off the cursor: 146 px at character 48,000, 330 px at character 59,000. What you type and save is right. To avoid it, break the long line.
- Spell check: correct words that are not in the dictionary (names and technical words, such as Firefox or gzip) are listed too; press Ignore. Words of 3 letters or fewer are not checked, so a short typo such as "teh" is not found. Japanese and grammar are not checked.
- Line breaks: the preview shows a `Shift+Enter` line as one space (in Chrome and Edge, between Japanese characters too). An editor that removes spaces at line ends when it saves also removes the line breaks that `Enter` wrote.

---

## Privacy & Security

- **Nothing is sent without consent.** The only external requests are:
  - PlantUML: the diagram source is sent to the official PlantUML server, only after a confirmation dialog when the document renders (a diagram you changed while editing: when you press its [Render] button). Only the diagrams you allowed in the dialog are sent; Copy SVG / PNG of such a diagram fetches it again without asking. While the page is still loading, a diagram shows "Loading diagram..." and the dialog comes when loading is done.
  - External images (`![](https://...)`, `<img src="https://...">`, and pictures in Mermaid diagrams): shown as placeholders until you click one and confirm. The consent is for the document on the screen, and lasts until `[Clear]`, a new file drop, or another document in the top box. While you edit the same document, the consent stays, even if you replace all of its content. In a file opened by the PowerShell launcher, images in the folder of the file and below it show without a question, and images in other folders have a consent of their own.
- **Nothing is stored.** Your content is never written to localStorage, sessionStorage, or cookies.
- **Edits are not stored in the browser either.** They live only in the open page until you save them to a file.
- **Spell check runs in the page.** The dictionary is part of the file and runs only when first needed. The words checked, the suggestions and the words you ignore are not sent and not stored.
- **The PowerShell launcher** (Windows) puts the opened file in a temporary copy of `GRSMD.html` in `%TEMP%\grsmd-launcher` (outside synced folders). The copy is deleted after 30 seconds or cleaned up by a later run. The page keeps the original HTML location and the file's full path in memory. [Save] copies the path when it needs a save location. Windows clipboard history (Win+V) can retain it. When direct saving is available, the page and the program exchange file data within this PC.
- **Clipboard.** The "Paste copied link" button reads the clipboard only when you press it, so the browser may ask you to allow it. When GRSMD is opened from goodrelax.github.io, in Chrome and Edge, once you allow it, other pages on goodrelax.github.io can also read your clipboard without asking. To withdraw it, open the site settings for goodrelax.github.io (the icon at the left of the address bar) and set Clipboard to Ask or Block. Pasting a URL onto selected text with Ctrl+V / Cmd+V makes a link without any permission. Nothing read from the clipboard is sent anywhere.
- **HTML in Markdown is sanitized** with DOMPurify. Scripts and event handlers are removed. Other remote references (video, audio, CSS `url()`, `<style>`) are removed.
- **Content-Security-Policy:** the built file only runs its own scripts (each allowed by its hash, the libraries that run on demand included), and it can fetch data only from the PlantUML server. Images from other sites are allowed by the policy, but GRSMD loads them only after your consent (above).

---

## Development

The source lives in `src/` (multiple files, TypeScript). Vite and vite-plugin-singlefile build it into one file, `docs/index.html`, which GitHub Pages serves. For a fast start, the file puts the app first; mermaid, highlight.js, KaTeX and the PlantUML encoder are built apart and placed after it, to run on demand (`tools/fastStartup.mjs`, spec 5.17).

It needs Node.js 22.18 or later (22, 24, or 26 and up), because the tools read the TypeScript files as they are.

```bash
npm ci
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run build
```

A beta of the same build, written to `docs/grsmd-beta.html`. The only difference from `docs/index.html` is its robots meta, `noindex` for search engines (no BETA mark, the same help). `docs/index.html` is not touched. Each release makes this page again from the same build, so it holds the same fixes:

```bash
npm run build:beta
```

Browser tests of the built file (Playwright, Chromium and WebKit; Firefox with `npm run test:e2e:firefox`). They need a one-time browser download; see [`e2e/README.md`](e2e/README.md).

```bash
npm run test:e2e
```

- `src/index.html`, `src/css/`, `src/js/` — the app (ES6+ classes, one class per file in `src/js/classes/`)
- `src/__tests__/` — unit tests (Vitest + jsdom)
- `e2e/` — browser tests (Playwright)
- `spec/grsmd_gen2_spec_ja.md` — the specification (Japanese)
- `CHANGELOG.md` — notable changes and dependency versions

Version rule: `spec/grsmd_gen2_spec_ja.md` section 1.7.

---

## Design Notes

- Markdown rendering is handled by a dedicated `MarkdownRenderer`
- Diagram rendering is separated into Mermaid and PlantUML renderers
- Code View is handled by `SourceFileRenderer`; editing, encodings and saving of code files by the parts that `codeEditWiring.ts` connects (`SwitchCodeEditMode`, `EditCodeText`, `ReadCodeFile`, `SaveCodeDocument`)
- Nine small parts hold the Markdown text, change it, draw it and keep the scroll position stable; `drawingSide.ts` makes and connects them
- Privacy and UX are treated as first-class design concerns

---

## License

Apache License 2.0. Copyright 2026 GoodRelax. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

The versions published before this change remain under the MIT License: every version on
GitHub Pages before the release of 2026-11-01, the beta builds beta1 to beta3 included.

GRSMD bundles open source software. Their copyright and license notices are
in a comment at the end of the built `docs/index.html` (and of each release's
`GRSMD.html`); the help's **Licenses** section lists them. The build collects
them from `node_modules` (`tools/notices.mjs`, `tools/third-party-extras.mjs`), and from
`tools/third-party-licenses/` for code whose own package is not installed.

The spelling dictionary is a modified version of SCOWL 2017.08.24, rebuilt for GRSMD from the npm
package `wordlist-english` 1.2.1 (levels 10 to 50 of english, american and british; possessive forms
removed; packed). It stays under its own permissive terms, given in full in the notices, not under the
Apache License 2.0.


---
---
# GR Simple Markdown

Mermaid・PlantUML・数式・シンタックスハイライトに対応した、
軽量でプライバシー重視の Markdown のビューワー兼エディターです。
旧名は「GR Simple MD Renderer & Viewer」です（その場で編集できるようになったため改名しました。略称 GRSMD・リポジトリ名・URL は変わりません）。
すべてクライアントサイドで動作し、外部通信は明示的な許可がある場合のみ行われます。

---

## なぜ作ったか

多くのオンライン Markdown ツールは、内容を暗黙的にサーバーへ送信します。
本ツールは、**透明性が高く、最小構成で、プライバシーを尊重するレンダラー**を目的として作られました。

- Markdown・数式・Mermaid は完全にブラウザ内でレンダリング
- PlantUML は明示的なユーザー同意がある場合のみ外部通信
- 外部画像も明示的なユーザー同意がある場合のみ読み込み
- バックエンドなし、トラッキングなし、保存なし

---

## 特徴

- 100% クライアントサイド Markdown レンダリング（表、タスクリスト、コードブロック）
- KaTeX による数式（LaTeX）表示
- Mermaid 図のサポート
- PlantUML 図のサポート（送信前に許可を確認。許した図だけを送る）
- コードブロックのシンタックスハイライト
- コードビュー: 決まった種類のテキスト系ファイル（.py、.js、.c、.json、.txt など。ほかの種類のファイルは断る）をドロップすると、ハイライトと行番号付きで表示。Edit で編集し、元の文字コード（UTF-8、Shift_JIS、EUC-JP、Windows-1252、UTF-16）と改行コードのまま保存
- コードビューの目次（Python、JavaScript / TypeScript、JSON、YAML、C、C++、C#、Java、Go のクラスや関数）と、JSON の 1 段ずつの折りたたみ
- 最初の画面ではページ上どこでも貼り付け（Ctrl+V / Cmd+V）、またはファイルのドロップで自動プレビュー
- 表示中のファイルをディスクからリロード（File System Access API 対応ブラウザ）
- 古い文字コードの Markdown も開ける（Shift_JIS、EUC-JP、Windows-1252、UTF-16）。推し量った文字コードを示して聞き、UTF-8 で保存する
- プレビュー上でのブロック単位の編集と、ファイルへの保存（自動保存はしない。ファイルを書き込めないブラウザではダウンロード）
- 表のセルを見たままの形で編集。プレビューのダブルクリックで、押した所の編集を始める（タッチ画面では [Edit] を押してからブロックをタップ）
- 文字色（赤・青・緑）と、リンク（選んだ文字に URL を貼る、リンクを外す）
- Chrome と Edge では、手元の `.md` や `.markdown` ファイルへの相対リンクを新しいタブで開く
- 編集パレットの隣に、表の操作、書式、Mermaid のひな形のパレット
- 見出しの目次（右端に浮かせて出し、押すとその見出しへ飛ぶ）
- Markdown の原文の検索（文字または正規表現）と、編集モードでの置換（1 件ずつ、またはすべて）
- 英語のスペルチェック（つづりの怪しい語の一覧と候補。編集モードで 1 か所ずつ置き換え。文のブロックの編集中は、怪しい語の下に波線）。辞書はファイルの中にあり、文を送らない
- 印刷と PDF: 編集パレットの Save as → .pdf で紙（A4 か A3、縦か横）を選ぶと、ブラウザの印刷の窓が開く。いつもライトの色で出す
- ブロックの間の `***` だけの行で、印刷と PDF のページを分ける
- ダーク / ライトテーマ
- キーボードショートカットと矢印キーのスムーズスクロール
- 大きな画像を画面に収めて表示。PC では Zoom（Ctrl+Scroll）/ Pan（ドラッグ）
- PC: ダイアグラムの Zoom（Ctrl+Scroll）/ Pan（ドラッグ）/ SVG・PNG コピー
- 再レンダリング時のスクロール位置保持
- 単一の自己完結 HTML ファイル: 全ライブラリを同梱、CDN 不使用、読み込み後はオフラインでも動作

---

## デモ

🔗 **Live Demo:** https://goodrelax.github.io/gr-simple-md-renderer/

ローカルで使う場合は、[`GRSMD.html`](https://github.com/GoodRelax/gr-simple-md-renderer/releases/latest/download/GRSMD.html) をダウンロードしてブラウザで開くだけです。サーバーは不要です。新しい版にする時は、このファイルを置き換えます。

---

## 使い方

1. ブラウザでアプリケーションを開く
2. 以下のいずれかで自動プレビューが開始されます:
   - ページ上どこでも貼り付け（Ctrl+V / Cmd+V）
   - `.md` か `.markdown` のファイルをページ上にドロップ（Markdown プレビュー）
   - ほかの決まった種類のテキスト系ファイル（`.py`、`.js`、`.json`、`.txt` など）をドロップ（コードビュー）。ほかの種類のファイルは断ります。決まった種類の一覧は [仕様書](spec/grsmd_gen2_spec_ja.md) の 5.4 にあります
   - 画面上部の `[Paste Markdown...]` に直接ペースト

   ペーストでプレビューが始まるのは、最初の画面で、上部のボックスが空のときだけです。文書を表示しているときは、先に `[Clear]` を押します。ドロップできるファイルは 5 MB までです。

3. ボタンとキー:

   | ボタン | キー | 動作 |
   |---|---|---|
   | Index | `I` | 見出し（h1〜h6）の目次を右端に出す / 消す。押した見出しを見えている範囲の上端へ。コードビューでは、上に挙げた言語のファイルのクラスや関数 |
   | Find | `F` | Markdown の原文（コードビューではファイル）から文字を探す（`Aa` で大文字と小文字を区別、`.*` で正規表現。検索欄の `↓` / `↑` で次 / 前）。編集モードでは `Ctrl+F` でも開け、Replace / All で置き換える（Undo 1 回で戻る） |
   | Spelling | | つづりの怪しい英語の語を、同じ語ごとに 1 行で、検索の下に出す / 消す。行を押すとその語の所へ行き（もう一度で次の所）、候補を 5 つまで出す。編集モードでは、候補でその所の語を置き換える（Undo 1 回で戻る）。Ignore はその語をタブを閉じるまで出さない（何も保存しない）。コード・HTML・URL・画像・数式・3 字以下の語・大文字だけの語・`fooBar` の形の名前は調べない |
   | Commands | `P` | コードビューの JSON のファイルで、1 段畳む / 開くボタンを出す |
   | Light | `L` | レンダリング / ライトテーマに切替 |
   | Dark | `D` | レンダリング / ダークテーマに切替 |
   | Reload | `R` | 表示中のファイルをディスクからリロード |
   | New Tab | `N` | 新しいタブで GRSMD を開く |
   | Edit | `E` | 編集パレットの表示 / 非表示。ブロックをクリック（タップ）すると、その場で Markdown を編集。コードビューでは、ファイル全体を編集 |
   | Save | | `Ctrl+S` と同じに保存。PowerShell の起動役で開いたファイルで保存先を尋ねるときは、[Save] がフルパスをクリップボードに入れます。保存の画面が開いたときは、ファイル名の欄に貼ります。起動役で開いたファイルは、登録のときに作った小さなプログラムにつながっている間、保存の画面を出さずに保存します。 |
   | Clear | `C` | 初期化 |
   | ? | | ヘルプを表示（長押し: AI に Markdown を書かせるためのプロンプト） |
   | | `Ctrl+S` / `Ctrl+Shift+S`（または `Ctrl+Alt+S`） | Markdown の文書かコードビューのファイルを表示している間、保存 / 名前を付けて保存（コードビューの UTF-8 以外のファイルは、保存する文字コードを聞く。その文字コードで書けない字があれば、その行を示して UTF-8 で保存するかを聞く。Markdown の文書は、いつも UTF-8 で保存する） |
   | | `Tab` / `Shift+Tab` | コードビューの編集欄で、選んだ行のインデントを深く / 浅く（`Esc` で編集欄から抜ける） |
   | | `Ctrl+←` / `Ctrl+→` | コードビューの JSON のファイルで、1 段畳む / 開く（編集欄の中では `Ctrl+Shift+[` / `Ctrl+Shift+]`） |
   | | `Esc` | 開いているブロックやセルを反映して閉じる。ブロックを選んでいれば選択を解く。何も開いていなければ編集パレットを隠し、その次は検索を閉じ（検索欄の中ではすぐ閉じる）、その次はスペルの窓を閉じ（窓の中ではすぐ閉じる）、その次は目次を消す。コードビューの編集欄の中では編集欄から抜け、外では Commands の箱、検索、目次の順に閉じる（編集は続く） |
   | | `Delete` / `Backspace` | 編集モードで、選んだブロックを削除（`Shift` を押していても同じ。Undo 1 回で戻る） |
   | | `Ctrl+X` / `Ctrl+C` | 編集モードでブロックを選んでいる間、その Markdown を丸ごとカット / コピー（メニューのコピーも同じ） |
   | | `Ctrl+Z` | 編集パレットを表示している間、元に戻す（30 回まで。変更したブロックの中では、ブラウザが入力を元に戻す）。コードビューの編集では、編集欄の中も GRSMD の Undo（打つのを 1 秒止めるか、カーソルを動かすと区切る） |
   | | `Ctrl+Y` / `Ctrl+Shift+Z` | 編集パレットを表示している間、やり直す（30 回まで。開いているブロックの中では、ブラウザが入力をやり直す）。コードビューの編集では、GRSMD のやり直し |
   | | `Ctrl+B` / `Ctrl+I` | 編集中に太字 / 斜体 |
   | | `Enter` / `Shift+Enter` | 文の編集中: 画面でも改行 / 原文だけを改行。表のセルの中: どちらもセルの中で改行。表の原文: 改行 / `<br>` |
   | | `Ctrl+Enter` | 表のセルか表の原文の中で、下のセルへ移る（最後の行では表の編集を終える） |

   Mac では `Ctrl` の代わりに `Cmd` を使います（やり直しは `Cmd+Shift+Z`、名前を付けて保存は `Cmd+Shift+S`）。折りたたみのキーは `Option+←` / `Option+→`、編集欄の中では `Cmd+Option+[` / `Cmd+Option+]` です。

   編集モードで、ブロックとブロックのすき間、最初のブロックの上、最後のブロックの下にマウスを置く（スマートフォンではタップする）と、点線と `+` が出ます。押すと、そこに新しいブロックを入れます。

   ブロックの編集中に、編集パレットの Text format を開くと数式を入れられます。Insert inline math は、カーソルの位置に式を入れます。Insert math boxes は、3 つの数式の箱（Maxwell、Einstein、Schroedinger）を、それぞれの名前の下に入れます。

   編集パレットのグリップ（`::`）をダブルクリック（スマートフォンやタブレットではダブルタップ）するか長押しすると、パレットはグリップだけになります。もう一度で元に戻ります。

   編集モードで、ブロックの文字をドラッグで選ぶ（スマートフォンでは長押し）と、選択がかかったブロックが丸ごと選ばれて枠が付き、選択の下に帯 [削除][カット][コピー] が出ます。確認は出ません。消したブロックは Undo 1 回で戻ります。見えている文字の一部だけをコピーするときは、編集モードを抜けてから選びます。

4. Markdown に PlantUML ブロックや外部画像が含まれる場合、外部サーバーへ送信する前に許可確認が表示されます。

### PowerShell からファイルを開く (Windows)

GRSMD を PC に置きます。最新のリリースの `GRSMD.html`（ヘルプの「GRSMD をダウンロード」のボタン）を、[`launcher/Open-Grsmd.ps1`](launcher/Open-Grsmd.ps1) の横に保存します。それから

```powershell
.\Open-Grsmd.ps1 .\notes\plan.md
```

で、そのファイルをドロップしたときと同じに GRSMD で開きます。スクリプトは、ファイルを入れた `GRSMD.html` の一時的な写しを `%TEMP%\grsmd-launcher`（一時フォルダ。OneDrive などが同期するフォルダの外）に書き、ブラウザで開き、30 秒後に消すようにします。そのフォルダを見つけられるよう、スクリプトはフルパスを横の `grsmd-launcher-personal-help.md` に書きます。起動役で開いたファイルは、登録のときに作った小さなプログラムにつながっている間、保存の画面を出さずに保存します。そのプログラムはこの PC の中でページと通信し、写しを消すので、起動役はブラウザを開くと終了します。[Save] で保存先を尋ねるときは、ファイルのフルパスがクリップボードに入ります。保存の画面が開いたときは、ファイル名の欄に Ctrl+V で貼ってください。次からは選んだファイルに保存できます。`Get-Help .\Open-Grsmd.ps1 -Full` ですべての使い方 (ブラウザ、待つ時間、ファイルをドロップできるデスクトップのショートカット) を見られます。

`.md` をダブルクリックで開くには、[`launcher/Register-Grsmd.ps1`](launcher/Register-Grsmd.ps1)・[`launcher/Grsmd.cs`](launcher/Grsmd.cs)・[`launcher/grsmd.ico`](launcher/grsmd.ico) を 2 つのファイルの横に置きます。5 つのファイルは、自分だけが変えられるフォルダー（例: `%LOCALAPPDATA%\Programs\grsmd`）に置いてください。ダブルクリックは、これらのファイルを自分の権限で動かします。ほかの人が変えられるかもしれない場所では、スクリプトは止まります。置いたら、スクリプトを 1 回だけ動かします。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Register-Grsmd.ps1
```

スクリプトは、始めに、小さなプログラムをこの PC で作ってよいかを聞きます。Windows に付いている C# のコンパイラーが、`Grsmd.cs` から作ります。何もダウンロードしません。このプログラムはファイルを速く開き、[Save] は保存の画面を出さずに同じファイルへ書きます。開いたファイルと同じフォルダーか、その下にある `.md` へのリンクは、聞かずに新しいタブで開き、[Save] はそのファイルにも書きます。安全のため、ドライブや共有の直下、利用者のフォルダーの直下、Windows のフォルダーと Program Files の中のファイルでは、この動きをしません。断ると、PowerShell がファイルを開き、[Save] は保存先を聞きます。次に、スクリプトは、Windows が `.md` と `.markdown` に勧めるアプリに GRSMD を足し（今の利用者だけ）、Windows の設定を開きます。そこで GRSMD を選んでください。`.md` のファイルに GRSMD のロゴが付きます。`-Plan` は変える物の一覧だけを出し、`-Remove` は元に戻し、一時的な写しも消します（先に GRSMD のタブを全部閉じてください）。文書は、エクスプローラーか普通の窓から開いてください。管理者として動くプログラムから開くと、ブラウザも同じ権限で動く事があります。新しい版を置いた後とフォルダを動かした後は、スクリプトをもう 1 回動かします。

ほかの拡張子では、エクスプローラーでファイルを右クリックして「プログラムから開く」を選び、`%LOCALAPPDATA%\grsmd-launcher\GRSMD.exe` を指定します。次からその種類のファイルをダブルクリックで開くには「常に使う」を選びます。たとえば `.json` はコードビューで開き、保存のつながりがある間は Ctrl+S で元のファイルに書きます。登録が Windows の候補に追加する拡張子は `.md` と `.markdown` だけです。

新版の登録が済むと、同じ場所の `GRSMD.exe` で新版を開けます。前の版で開いたタブも保存を続けられます。以前に `grsmd-<fingerprint>.exe` を選んだ場合は、`GRSMD.exe` を 1 回選び直してください。`-Remove` はインストールした実行ファイルを消します。Windows が手で選んだ設定を覚えているときは、Windows の設定でその種類の既定のアプリを選び直してください。

起動役で開いたファイルでは、ファイルのフォルダとその下の画像がすぐに出ます。ほかのフォルダの画像は、出す前に確認します。

### 既知の制限

- 200 KB 以上のファイルは、表示や編集に時間がかかります。編集を始めるときにトーストで知らせます。色付けに 10 秒を超えると、色なしで表示し、トーストで知らせます。
- コードの編集: 色の付いた字がカーソルからずれる、とても長い行（3,000 字を超える行）があるファイルでは、編集の間だけ色を出しません（トーストで 1 回知らせます）。主に Safari で、全角の字（日本語など）の多い行と、拡大率が 100 % でないときに起きます。表示では色が付きます。色を付けて編集するには、長い行を改行で分けてください。
- コードの編集中に色が付く大きさの上限は 48 KB です。JSON（`.json` と `.jsonc`）は 1 MB まで編集中も色が付きます。ファイルが大きくて編集中に色を出さないときは、トーストで 1 回知らせます。表示では色が付きます。
- Firefox のコードの編集: 48 KB を超えて色が付かないファイルで、幅が約 28 万 px を超える行（100 % で半角の約 39,000 字）の先のほうで、字がカーソルからずれます。字の位置 48,000 で 146 px、59,000 で 330 px です。打った字と保存する文字は正しいです。避けるには、長い行を改行で分けてください。
- スペルチェック: 辞書に無い正しい語（名前や専門の語。Firefox、gzip など）も一覧に出ます。Ignore で消します。3 字以下の語は調べないので、「teh」のような短い誤字は出ません。日本語と文法は調べません。
- 改行: `Shift+Enter` の改行は、画面では空白 1 つになります（Chrome と Edge では、日本語の字の間でも）。行末の空白を消す設定のエディターで保存すると、`Enter` で入れた改行も消えます。

---

## プライバシーとセキュリティ

- **同意なしには何も送信しません。** 外部への通信は次の 2 つだけです。
  - PlantUML: 文書を描くときに (編集で変えた図は、その [Render] を押したときに) 確認ダイアログを出し、その後にだけ、図のソースを公式 PlantUML サーバーへ送信します。送るのは、ダイアログで許した図だけです。許した図の Copy SVG / PNG は、確認なしにその図をもう一度取りに行きます。ページの読み込みの途中は、図の所に「Loading diagram...」と出し、読み込みが終わってから確認します。
  - 外部画像（`![](https://...)`、`<img src="https://...">`、Mermaid の図の中の画像）: クリックして確認するまでプレースホルダーを表示します。同意は画面に出ている文書だけに効き、`[Clear]`、新しいファイルのドロップ、上部入力欄での別の文書への入れ替えまで有効です。同じ文書を編集している間は、中身を全部入れ替えても同意は続きます。PowerShell の起動役で開いたファイルでは、ファイルのフォルダとその下の画像を聞かずに出し、ほかのフォルダの画像は別に確認します。
- **何も保存しません。** 入力内容を localStorage・sessionStorage・Cookie に書き込みません。
- **編集内容もブラウザに保存しません。** ファイルに保存するまでは、開いているページの中にだけあります。
- **スペルチェックはページの中で行います。** 辞書はファイルの一部で、初めて要る時にだけ動かします。調べた語・候補・Ignore した語は、送らず、保存もしません。
- **PowerShell の起動役**（Windows）は、開くファイルを、`%TEMP%\grsmd-launcher`（同期するフォルダの外）にある `GRSMD.html` の一時的な写しに入れます。写しは 30 秒後か、後の実行で消えます。ページは、元の HTML の場所とファイルのフルパスをメモリに持ちます。保存先を尋ねるときは、[Save] がフルパスをクリップボードに入れます。Windows のクリップボードの履歴（Win+V）が有効なら、そこに残ります。直接保存が使える間、ページとプログラムはこの PC の中でファイルの中身を受け渡します。
- **クリップボード。** 「Paste copied link」のボタンは、押したときだけクリップボードを読むので、ブラウザが許可を求めることがあります。goodrelax.github.io で開いているとき、Chrome と Edge では、一度許可すると、goodrelax.github.io の他のページも確認なしにクリップボードを読めるようになります。取り消すには、アドレスバーの左のアイコンからサイトの設定を開き、「クリップボード」を「確認する」か「ブロック」にします。選んだ文字に URL を Ctrl+V / Cmd+V で貼ってリンクにする方法には、許可が要りません。クリップボードから読んだものは、どこにも送りません。
- **Markdown 内の HTML は DOMPurify でサニタイズ**します。スクリプトとイベント属性を除去し、その他の外部参照（動画・音声・CSS の `url()`・`<style>`）も除去します。
- **Content-Security-Policy:** ビルド成果物は自身のスクリプト (要るときに動かすライブラリも含め、それぞれハッシュで許したもの) しか実行せず、データを取りに行ける先は PlantUML サーバーだけです。ほかのサイトの画像はポリシーでは許していますが、GRSMD は同意（上記）の後にだけ読み込みます。

---

## 開発

ソースは `src/`（TypeScript の複数ファイル）にあります。Vite と vite-plugin-singlefile で 1 ファイルの `docs/index.html` にビルドし、GitHub Pages で配信します。起動を速くするため、ファイルの先頭にアプリを置き、mermaid・highlight.js・KaTeX・PlantUML のエンコーダーは別にまとめて後ろに置き、要るときに動かします (`tools/fastStartup.mjs`、仕様 5.17)。

Node.js 22.18 以上が要ります (22、24、26 以上)。道具が TypeScript のファイルをそのまま読むためです。

```bash
npm ci
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run build
```

同じビルドのベータ版を `docs/grsmd-beta.html` に書きます。`docs/index.html` との違いは、検索エンジンに載せない robots の meta（`noindex`）だけです（BETA の印は出さず、ヘルプも同じ）。`docs/index.html` は変えません。正式版を出すたびに、このページも同じビルドから作り直すので、同じ直しが入ります。

```bash
npm run build:beta
```

ビルドしたファイルのブラウザでの試験（Playwright、Chromium と WebKit。Firefox は `npm run test:e2e:firefox`）。初めにブラウザのダウンロードが 1 回要ります。[`e2e/README.md`](e2e/README.md) を見てください。

```bash
npm run test:e2e
```

- `src/index.html`、`src/css/`、`src/js/` — アプリ本体（ES6+ クラス。`src/js/classes/` に 1 クラス 1 ファイル）
- `src/__tests__/` — 単体テスト（Vitest + jsdom）
- `e2e/` — ブラウザでの試験（Playwright）
- `spec/grsmd_gen2_spec_ja.md` — 仕様書
- `CHANGELOG.md` — 主な変更点と依存ライブラリのバージョン

バージョンの規則: `spec/grsmd_gen2_spec_ja.md` の 1.7。

---

## 設計メモ

- Markdown は専用の `MarkdownRenderer` で処理
- 図表レンダリングは Mermaid / PlantUML で分離
- コードビューは `SourceFileRenderer` で処理し、コードのファイルの編集・文字コード・保存は、`codeEditWiring.ts` がつなぐ部品 (`SwitchCodeEditMode`・`EditCodeText`・`ReadCodeFile`・`SaveCodeDocument`) が受け持つ
- 中央のオーケストレーターが描画とスクロール安定性を制御
- プライバシーと UX を最重要設計要素として扱っています

---

## ライセンス

Apache License 2.0。Copyright 2026 GoodRelax。[LICENSE](LICENSE) と [NOTICE](NOTICE) を見てください。

この変更より前に公開したバージョン（2026-11-01 の正式版より前に GitHub Pages に出したバージョン。beta1〜beta3 を含む）は、MIT License のままです。

GRSMD は、オープンソースのソフトウェアを同梱しています。その著作権とライセンスの表記は、ビルドした
`docs/index.html`（とリリースの `GRSMD.html`）の最後のコメントにあり、ヘルプの「ライセンス」の章に一覧があります。
ビルドが `node_modules` から集めます（`tools/notices.mjs`、`tools/third-party-extras.mjs`）。パッケージが入っていないコードの文は、
`tools/third-party-licenses/` から取ります。

スペルチェックの辞書は、SCOWL 2017.08.24 から作り直した改変版です（npm の `wordlist-english` 1.2.1 から、
english・american・british のレベル 10〜50 を取り、所有格を除き、詰めて作りました）。辞書には元の緩い許諾が
そのまま当たり（全文は同梱 OSS の表記にあります）、Apache License 2.0 は及びません。
