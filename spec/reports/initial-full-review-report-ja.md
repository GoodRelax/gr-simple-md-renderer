# 初めての全体のレビューの報告

**日付:** 2026-12-14

本書は、レビュー基準 (`spec/grsmd_review_standards_ja.md`) を上流のバージョン `20261213T150146Z` に合わせた後の、初めての全体を確かめるレビュー (基準 1.3) の報告である。形は基準 8 節に従う。指摘は台帳 (`spec/review_findings_ja.md`) の RVF-1〜RVF-90 が持つ。

## 1. 対象と基準のバージョン

- 対象: develop `49757dd` の製品の全体 (仕様、試験仕様、起動役の仕様、`src/`、`e2e/`、`tools/`、`vite.config.js`、README、CHANGELOG、`TODO.md`)。差分は無い。
- 全体を確かめるレビューか (基準 1.3): はい。
- 基準: develop `49757dd` の `spec/grsmd_review_standards_ja.md` (上流のバージョン `20261213T150146Z`)。レビュー全体の 1 回目。
- 進め方: 読むだけの 8 人のレビュー役が、章ごとに 117 行を判じた。別の 2 人の確かめ役が、PASS の行と根拠の弱い行を敵対的に確かめ、判定を 5 行改めた (R1 完全性の検証、R2 OCP、R4 ステートマシン（故障時）、R5 データベース・I/O、R7 純粋側クラスの不変性を PASS から FAIL へ)。もう 1 人のレビュー役が、台帳の 90 行の形・文・根拠を確かめ、指摘 (Medium 7・Low 15) をすべて直した。

## 2. 判定

- 不合格。前からの違反の FAIL が 84 行ある。差分が生んだ指摘は 0 (差分が無い)。
- チェックリスト: PASS 32・FAIL 84・NA 1 (117 行 = G 13 + 上流 104)。
- 台帳の RVF: 90 件。High 69・Medium 21・Critical 0・Low 0。直す作業が違う違反は、1 つの行を 2〜3 件に分けた (G6、NDD 機械が読む原本、NDD 改名、R1 文の規則（仕様書の全章）、R4 ステートマシン（状態遷移表とテスト）)。
  - High 69: 受容 (オーナーの承認待ち) 67、受容 (承認済み、JGQA 問 V8 = a) 2 (RVF-34 R1 ユースケース品質、RVF-79 R6 Gherkin)。
  - Medium 21: すべて据置き (期限は直す作業の merge)。

## 3. 自分で流した結果 (基準 2 節)

- T1〜T6 は流していない。理由: レビューの間、別の作業の測りのために試験を止めていた。全件の試験・e2e・ビルドは調整役へ言ってから流す決まりである。判定は、読むことと検索の数だけに依る。
- 試験の結果が要る行 (G8 と G11 は PASS、G10 と R6 独立性は FAIL) は、試験の記録 (`TODO.md`、仕様の INV-40 の注) を根拠にした。

## 4. 特に見る行 (基準 6 節)

| 行 | 結果 |
| --- | --- |
| NDD OKPN | PASS。`CONFIG` と `data-*` は 1 つの値に 2 つの値を詰めない (6 章の Remark) |
| NDD OMPV | FAIL。RVF-8 (`baselineLastModified` の `null` と `LAST_MODIFIED_UNKNOWN`) |
| R3 Null Trap | FAIL。RVF-57 (「無い」の表し方の規則が無い) |
| R2 DRY | FAIL。RVF-39 (`clamp`、`rawOf`、改行の正規化の写し) |
| R2 SRP | FAIL。RVF-36 (UIController の責務) |
| R4 ステートマシン（状態の定義） | FAIL。RVF-66 (真偽の組の状態) |

## 5. 指摘

- 台帳の 3 節の RVF-1〜RVF-90 が、列「ID / 重大度 / チェックリストの行 / 所 / 内容 / 対応 / 状態 / 経緯」で指摘を持つ。本書の中の ID (H1〜H69、M1〜M21) は、台帳の「経緯」の列にある。
- すべて前からの違反である。直し方の案は、台帳の「対応」の列の見直す条件と期限が指す作業にある。

## 6. チェックリスト (基準 7 節)

| 章 | 観点 | Level | Verdict | Remark |
| --- | --- | :---: | :---: | --- |
| G | G1 外部への通信は同意だけ | MUST | PASS | `src/js` の通信は 3 か所だけ。`DiagramCopyController.js:203,242` の `fetch` (PlantUML の画像。`connect-src` は PlantUML の送り先だけ) と、`PlantUMLRenderer.js:334` の `img.src` (同意の後)。外部画像は `ExternalImageGate` が `src`/`srcset`/`poster`/`background` と CSS の `url()`… |
| G | G2 サニタイズと CSP | MUST | PASS | `MarkdownRenderer.js:201,222,246` の出力はすべて private DOMPurify (`PURIFY_CONFIG` は `Object.freeze`、`FORBID_TAGS: style`) を通る。他の `innerHTML` 代入は静的な `ICONS`、hljs の出力と escape 済みの文字 (`CodeEditor.js`、`SourceFileRenderer.js`)、`escapeHtml` (`_errorHtm… |
| G | G3 利用者の内容を残さない | MUST | PASS | `localStorage`・`sessionStorage`・`indexedDB`・`caches`・`document.cookie`・`getDirectory`・`serviceWorker`・`window.name`・`history.pushState` は `src/js` に 0 件。`document.title` は `UIController.js:1511` が `* ` の接頭辞だけを足す (ファイル名は入れない)。保存は `showSaveFi… |
| G | G4 単一ファイル・依存・バックエンド無し | MUST | PASS | `package.json` の依存 8 つは付録 A.1 の表と同じ (`wordlist-english` 1.2.1 は INV-115 と付録 A.1 に載る)。`docs/` の配布物は `index.html` と beta の 1 ファイルずつ。`src/js` に `http(s)://` の import は 0 件。`vite.config.js` の `noExternalImports` が CDN の import を止める。サーバー処理は無い。バー… (`docs/grsmd-beta.html` は仕様 5.18 のベータのビルドで、それ自体も 1 つのファイルで完結する。G4 の「1 つのファイル」の趣旨 (外のファイルに依らない) に合うと判じた) |
| G | G5 英語・ASCII | MUST | PASS | `LC_ALL=C.UTF-8 grep -rlP "[^\x00-\x7F]"` で、`src/js`・`src/__tests__`・`e2e`・`tools` (自作のコード)・`vite.config.js`・`playwright*.js`・`launcher` は 0 件。非 ASCII は `src/index.html` の日本語のヘルプ (l.265-346 と、詳しい使い方 l.547-653) と、第三者のライセンスの写し `tools/third-pa… |
| G | G6 仕様・合意・裁定のとおり、退行なし | MUST | FAIL | 台帳 RVF-1 (High)、RVF-2 (High) |
| G | G7 文書のそろい | MUST | FAIL | 台帳 RVF-3 (High) |
| G | G8 原文を壊さない | MUST | PASS | `lineEnding.test.js`・`splitMarkdownWrapper.test.js`・`roundTrip.samples.test.js`・`trailingRun.test.js`・`MarkdownBlockModel.duplicateDefs.test.js`・`textEncoding.test.js` があり、BOM・改行コード・ラッパー・末尾の改行・参照リンクの定義を覆う。`DocumentSession.js` は BOM と改行を扱う。 |
| G | G9 状態遷移表と試験 | MUST | FAIL | 台帳 RVF-4 (High) |
| G | G10 性能とメモリ | MUST | FAIL | 台帳 RVF-5 (High) |
| G | G11 端末と入力 | MUST | PASS | IME は `isComposing`/`compositionstart` を 7 クラスが扱い、単体と e2e (`codeEditor.e2e.js`、`codeEditorTyping.e2e.js`) で確かめる。`any-pointer: coarse` は `main.js`・`utils.js`・`ScrollMemento.js`・`style.css`。`metaKey` を 10 か所で扱う。`@media print` は 3 か所 (上部バー、コード… |
| G | G12 試験の強さ | MUST | FAIL | 台帳 RVF-6 (High) |
| G | G13 作りの規約 | MUST | PASS | `grep -n '^import' src/js/classes/*.js` で `./` と `../` 以外の import は 0 件 (`DocumentSession.js:1` の複数行の import も `../textTransforms.js`)。外部のライブラリの import は `main.js` と `src/js/lazy/*.js` だけ。`src/js/classes/` の 50 ファイルはどれも番号の接頭辞が無く、クラスが 1 つずつ。… |
| NDD | NEIM（Name Explaining Its Meaning / 名は体を表す） | MUST | FAIL | 台帳 RVF-7 (High) |
| NDD | OKPN（One Kind Per Name / 1つの名前に1種類の値） | MUST | PASS | `CONFIG` (505 行) を `: "…/…"`・`split`・`join` の区切り文字で検索した。2 値を詰めた値は無い。`CONFIG.edit.textColors` は `{light, dark}` に分けてある (`config.js:397`)。`data-*` (`blockId`、`hiddenKind`、`spellKey`、`suggestion`、`command`、`tex`、`data-path`/`data-name`、`data-b… (2 人目の確かめ役は `InlineRuns.js:400` の `signature` の `link` が 3 つの値を 1 つの文字に詰めると挙げた。レビュー役は、比べるためだけの鍵で、読む側が分けない 1 つの役 (リンクの同じさ) と判じ、PASS とした) |
| NDD | OMPV（One Meaning Per Value / 1つの値に1つの意味） | MUST | FAIL | 台帳 RVF-8 (High) |
| NDD | 用語集 | MUST | FAIL | 台帳 RVF-9 (High) |
| NDD | 機械が読む原本 | MUST | FAIL | 台帳 RVF-10 (High)、RVF-11 (High)、RVF-12 (High) |
| NDD | 文言 ID | MUST | FAIL | 台帳 RVF-13 (High) |
| NDD | 変わりやすい名前の ID | MUST | FAIL | 台帳 RVF-14 (High) |
| NDD | 用語集の英語 | SHOULD | FAIL | 台帳 RVF-15 (Medium) |
| NDD | 機械が読む原本の JSON | SHOULD | FAIL | 台帳 RVF-16 (Medium) |
| NDD | 命名する人 | MUST | FAIL | 台帳 RVF-17 (High) |
| NDD | 名前の候補と確かめ | MUST | FAIL | 台帳 RVF-18 (High) |
| NDD | 仮の名前と一括置き換え | MUST | PASS | 仕様・コード・試験に仮マーク (`（仮:`、`Provisional:`) が 0 件で、仮の名前を置いていない。上流の道具の要件は「仮の名前があるとき」に当たる。しかし `tools/` に名前の一括置き換えの道具が無い (`tools/*.mjs` 12 ファイルに該当無し)。次の改名の行で FAIL にした。JGQA 問 V6 が、道具の無い間の仮の名前の使い方を決めている (用語集の JSON を作るまで仮の用語で進める)。 |
| NDD | 改名 | MUST | FAIL | 台帳 RVF-19 (High)、RVF-20 (High) |
| R1 | 要求構造品質 | MUST | FAIL | 台帳 RVF-21 (High) |
| R1 | 要求の書き方 | MUST | FAIL | 台帳 RVF-22 (High) |
| R1 | 要求の根拠 | SHOULD | FAIL | 台帳 RVF-23 (Medium) |
| R1 | 文の規則（仕様書の全章） | MUST | FAIL | 台帳 RVF-24 (Medium)、RVF-25 (Medium) |
| R1 | 曖昧性の排除 | MUST | FAIL | 台帳 RVF-26 (High) |
| R1 | 受動態の排除 | MUST | FAIL | 台帳 RVF-27 (High) |
| R1 | 否定形の扱い | MUST | FAIL | 台帳 RVF-28 (High) |
| R1 | 仕様の重複・競合の排除 | MUST | FAIL | 台帳 RVF-29 (High) |
| R1 | トレーサビリティ | MUST | FAIL | 台帳 RVF-30 (High) |
| R1 | 要求の記法（EARS） | MUST | FAIL | 台帳 RVF-31 (High) |
| R1 | 異常系・準正常系の網羅 | MUST | FAIL | 台帳 RVF-32 (High) |
| R1 | 完全性の検証 | MUST | FAIL | 台帳 RVF-33 (High) |
| R1 | ユースケース品質 | MUST | FAIL | 台帳 RVF-34 (High) |
| R2 | Naming（設計とコードの命名規約） | MUST | FAIL | 台帳 RVF-35 (High) |
| R2 | SRP（Single Responsibility Principle / 単一責任原則） | MUST | FAIL | 台帳 RVF-36 (High) |
| R2 | SRP（クラスの形） | SHOULD | FAIL | 台帳 RVF-37 (Medium) |
| R2 | OCP（Open-Closed Principle / 開放閉鎖原則） | SHOULD | FAIL | 台帳 RVF-38 (Medium) |
| R2 | LSP（Liskov Substitution Principle / リスコフ置換原則） | SHOULD | PASS | 継承は DiagramRenderer の 2 つ（MermaidRenderer・PlantUMLRenderer）と FileRefusal extends Error だけ。PlantUMLRenderer.render は引数を足す（`mode`・`keepRender`、既定値付きなので事前条件は強まらない）。ただし DiagramRenderer.render は `@purity pure` と宣言し、2 つの子は `non-pure` である（DiagramR… |
| R2 | ISP（Interface Segregation Principle / インターフェース分離原則） | SHOULD | PASS | JS にインターフェースの宣言は無いが、UIController が渡す host の窓口は用途別に分かれている（`_searchHost` 2 メンバー、`_paletteHost` 2、`_spellHost` 3、`_codeEditHost` 9、`_blockEditHost` 13）。受け手は host のうち使うものだけを呼ぶ（BlockEditController が呼ぶ host のメソッドは 8 個前後）。 |
| R2 | DIP（Dependency Inversion Principle / 依存性逆転原則）・Testability | SHOULD | PASS | fileAccess・orchestrator・host・clock（CodeEditHistory の `now`）・`createOverlay`/`createGaps` の工場をコンストラクターで注入している（BlockEditController.js:316-318）。クラスの中の `new` は値のクラスか内部の部品（FileChangeCheck、SaveDocumentAs、DocumentLocation）で、DB や外部 API の具象ではない。src/… |
| R2 | DRY（Don't Repeat Yourself / 繰り返しを避ける） | MUST | FAIL | 台帳 RVF-39 (High) |
| R2 | DRY（重複と定数） | SHOULD | FAIL | 台帳 RVF-40 (Medium) |
| R2 | 最小構成との比較（Minimal Comparison） | MUST | FAIL | 台帳 RVF-41 (High) |
| R2 | SoC（Separation of Concerns / 関心の分離） | MUST | PASS | 検証・変換・永続化が別の層に分かれている。純粋な変換は textTransforms.js・textEncoding.js・textSearch.js・spellWords.js など。ファイル入出力は MarkdownFileAccess。文書の手順は DocumentLifecycle・SaveDocument。UI は UIController・BlockEditController。UIController の肥大は SRP の行で扱う。 |
| R2 | SLAP（Single Level of Abstraction Principle / 単一抽象レベル原則） | MUST | FAIL | 台帳 RVF-42 (High) |
| R2 | POLA（Principle of Least Astonishment / 最小驚き原則） | MUST | PASS | 二重否定の真偽の名は 0 件（`isNot*`・`isInvalid`・`no*` を検索）。isX・getX で状態を変えるのはメモ化だけで、基準の「見える状態を変えない non-pure」に当たる（CodeEditController.isDirty l.181 は `@purity semi-pure-mutable` と宣言し、`_dirty` の遅延の比較のみ。MarkdownRenderer.getBlockElements l.411 も同じ）。名前の驚きは標本… |
| R2 | PIE（Program Intently and Expressively / 意図を明確に表現する） | MUST | FAIL | 台帳 RVF-43 (High) |
| R2 | CA（Clean Architecture / クリーンアーキテクチャ / レイヤードアーキテクチャ）・Dependency Direction・SDP（Stable Dependencies Principle） | MUST | FAIL | 台帳 RVF-44 (High) |
| R2 | コンポーネント境界 | MUST | FAIL | 台帳 RVF-45 (High) |
| R2 | キャッシュ方針 | MUST | FAIL | 台帳 RVF-46 (High) |
| R2 | 互換性とバージョン（Compatibility） | MUST | PASS | 5.2 の読み替えどおり、項目「仕様に書いた読み替えで古い形式を読めるか」に当てた。.md の文字色 span `<span style="color: #RRGGBB">` は、`CONFIG.edit.textColors` のライトの値だけを色として読み、前の 3 色などそれ以外はそのままの片として書いたとおりに描く (仕様 5.14.14 l.6539-、オーナーの裁定 2026-10-24)。読み替えは仕様に書いてあり、古い文書は壊れず読める。弱い点: 形式そのもの… (上流の 3 項目を当てても、5.2 の読み替えで PASS) |
| R2 | ビルドのバージョン | MUST | PASS | 仕様 1.7 (l.566-612) は、バージョンを `tools/release.mjs` が書き (package.json・lock・CHANGELOG 見出し・README の 2 行。`release.mjs` の `withPackageVersion`・`withChangelogRelease`・`withReadmeVersion`)、手で打たないと決める。開発のビルドは `vite.config.js` の `buildVersion` (l.237-2… |
| R2 | ビルドのバージョンの形式 | SHOULD | PASS | 1.7.1 は UTC・秒まで (`YYYYMMDDTHHMMSSZ`、ヘルプは `YYYY-MM-DDTHH:MM:SSZ`)。`tools/version.mjs` の `COMPACT`・`SEPARATED` と `isRealInstant` が実在の時刻だけを通す。5.2 により SemVer は当てはまらない (ほかの物が GRSMD に依存しない)。 |
| R2 | KISS（Keep It Simple, Stupid / シンプルに保つ） | SHOULD | FAIL | 台帳 RVF-47 (Medium) |
| R2 | YAGNI（You Aren't Gonna Need It / 必要になるまで作らない） | SHOULD | FAIL | 台帳 RVF-48 (Medium) |
| R2 | デザインパターン（使う条件） | SHOULD | PASS | 仕様 5.16.1 に ADR-0 (最小構成との比較) の表がある。パターンは DiagramRenderer の継承 (Mermaid・PlantUML の 2 実装。仕様 5.16 の LSP の行) と、`stateTable.js` の表駆動のステートマシンだけ。Factory・Strategy の層は 0 件 (`factory\|strategy\|visitor\|decorator` を `src/js` で検索して 0)。実装が 1 つの抽象も見つからなか… |
| R2 | デザインパターン（シングルトン） | SHOULD | PASS | `getInstance`・`static instance`・`singleton` は `src/js` に 0 件。`main.js` が組み立てる場所で `new` し、コンストラクタで渡す (DIP)。モジュールの可変の状態は `MarkdownRenderer.js:35` の `nextLinksId` と `main.js:163` の `spellDictionary` の 2 つだけで、後者は組み立てる場所の中。弱い点: `window.__grsmdBo… |
| R2 | LoD（Law of Demeter / デメテルの法則 / 最小知識の原則） | SHOULD | PASS | 他部品を 3 段以上つなぐ呼び出しを `src/js` で検索した (`a.b.c.d(`)。DOM の要素 (`this.el.button.setAttribute`、`this.elements.editor.value`) と自分の持つ値 (`this.boot.provided.get`) だけで、他部品の内側を辿る呼びは `SpellPanel.js:429` の `this.host.spelling.ignored.add(key)` の 1 件だけ (コンポ… |
| R2 | CQS（Command-Query Separation / コマンド・クエリ分離） | SHOULD | FAIL | 台帳 RVF-49 (Medium) |
| R2 | Prompt Engineering | SHOULD | FAIL | 台帳 RVF-50 (Medium) |
| R3 | エラーハンドリング（Error Propagation） | MUST | PASS | 弱い証拠つき。`catch` 67 箇所を標本で見た。空の catch は 0 件 (正規表現で数えた)。`catch {` の本体が無いか、コメントだけの所 (MarkdownFileAccess.js:196 の abort の失敗、EditPalette.js:617/658 のポインタ解放) は、元のエラーを返す、または定めた戻り値 (null / false) を返す。`earlyInput.js:46` の `.catch(() => null)` は、手がかりの… |
| R3 | エラーメッセージ | MUST | FAIL | 台帳 RVF-51 (High) |
| R3 | ログと観測 | MUST | FAIL | 台帳 RVF-52 (High) |
| R3 | 防御的プログラミング | MUST | FAIL | 台帳 RVF-53 (High) |
| R3 | 境界とインデックス | MUST | FAIL | 台帳 RVF-54 (High) |
| R3 | 資源の生存期間（Resource Lifecycle） | MUST | FAIL | 台帳 RVF-55 (High) |
| R3 | 時刻 | MUST | FAIL | 台帳 RVF-56 (High) |
| R3 | Null Trap（null の罠） | MUST | FAIL | 台帳 RVF-57 (High) |
| R3 | Null Trap の書き方 | SHOULD | FAIL | 台帳 RVF-58 (Medium) |
| R3 | コメント（種類） | MUST | FAIL | 台帳 RVF-59 (Medium) |
| R3 | コメント（Why と言い換え） | MUST | FAIL | 台帳 RVF-60 (High) |
| R3 | コメント（Spec） | MUST | FAIL | 台帳 RVF-61 (High) |
| R3 | コメント（Temporary） | MUST | PASS | `Temporary:` は 5 件で、すべて commentKinds.test.js の lint の固定データ (Until 無しの悪い例を含む。それは lint の試験の入力)。製品・e2e・tools に `Temporary:` は 0 件。`TODO` / `FIXME` / `HACK` / `XXX` も src・e2e・tools・vite.config.js で 0 件。「for now」「workaround」の標本 (CodeCommandPalet… |
| R3 | コメント（Unimplemented と Provisional） | MUST | FAIL | 台帳 RVF-62 (High) |
| R3 | コメント（Summary） | SHOULD | FAIL | 台帳 RVF-63 (Medium) |
| R4 | デッドロック（Concurrency Safety） | MUST | NA | 5.3: 単一スレッドで、ロックも DB も無い (前提は今も保つ) |
| R4 | レースコンディション（Concurrency Safety） | MUST | PASS | await をまたぐ共有状態は、世代カウンタ (`RendererOrchestrator._generation`、l.98・484・568・574) と描画のキュー (`_enqueue`)、保存の二重起動の拒否 (`saveOperationStateMachine` の writingFile、`CodeEditController._saving` l.629) で守る。`Promise.all` が同じ資源を更新する所は見つけていない。ただし、ほかの種類の awa… |
| R4 | グリッチ（Concurrency Safety） | MUST | FAIL | 台帳 RVF-64 (High) |
| R4 | ステートマシン（命名） | MUST | FAIL | 台帳 RVF-65 (High) |
| R4 | ステートマシン（状態の定義） | MUST | FAIL | 台帳 RVF-66 (High) |
| R4 | ステートマシン（履歴擬似状態） | MUST | PASS | 仕様 11-c〜11-i と 3.3 に shallowHistory・deepHistory・H・H* は 0 件、コードに前の状態を覚えて戻る変数も 0 件 (grep history / prevState / lastState は Undo の履歴だけ)。 |
| R4 | ステートマシン（処理とタイマー） | MUST | FAIL | 台帳 RVF-67 (High) |
| R4 | ステートマシン（複数のステートマシン） | MUST | FAIL | 台帳 RVF-68 (High) |
| R4 | ステートマシン（状態遷移表とテスト） | MUST | FAIL | 台帳 RVF-69 (High)、RVF-70 (High) |
| R4 | ステートマシン（状態遷移表の形式） | SHOULD | FAIL | 台帳 RVF-71 (Medium) |
| R4 | ステートマシン（故障時） | MUST | FAIL | 台帳 RVF-72 (High) |
| R4 | ステートマシン（実装） | SHOULD | FAIL | 台帳 RVF-73 (Medium) |
| R5 | アルゴリズム・データ構造 | MUST | FAIL | 台帳 RVF-74 (High) |
| R5 | データベース・I/O | SHOULD | FAIL | 台帳 RVF-75 (Medium) |
| R5 | メモリ・リソース（Resource Efficiency） | MUST | PASS | 読み込みは 5 MB の上限を先に見る (`fileOpenChecks.js:22`)。listener は window / document に付けた物を解除している (CodeEditor、CodeCommandPalette、DocumentSearch、SpellPanel の add / remove が対)。`URL.revokeObjectURL` あり。キャッシュは生きているブロックだけに絞る (`MarkdownRenderer._pruneCache`… |
| R5 | ネットワーク・フロントエンド | SHOULD | PASS | 部分再描画 (変わらないブロックを残す)、ライブラリの遅延実行 (`LibraryLoader`、`src/js/lazy/`)、PlantUML は `Promise.allSettled` で並列 (`PlantUMLRenderer.js:85,161`)。`RendererOrchestrator._settleLibraries` (:262) は `for` の中で `await` を直列にするが、状態表の dispatch で順に決める作りなので指摘にしない。 |
| R6 | 独立性 | MUST | FAIL | 台帳 RVF-76 (High) |
| R6 | 網羅 | MUST | FAIL | 台帳 RVF-77 (High) |
| R6 | テストの名前 | MUST | FAIL | 台帳 RVF-78 (High) |
| R6 | Gherkin | MUST | FAIL | 台帳 RVF-79 (High) |
| R6 | テスト記録と `@manual` | MUST | FAIL | 台帳 RVF-80 (High) |
| R7 | 純粋性の分類（Pure / Semi-pure-immutable / Semi-pure-mutable / Non-pure） | MUST | FAIL | 台帳 RVF-81 (High) |
| R7 | 計算ロジックの純粋性（functional core / imperative shell） | MUST | FAIL | 台帳 RVF-82 (High) |
| R7 | 外部読取の引き上げ | SHOULD | PASS | 時刻は注入 (`CodeEditController.js:121` の `now`、`SaveTrace.js:56`、`CodeEditHistory.js:82` は時計が必須)。直の `Date.now()` / `performance.now()` は 3 箇所 (`EditPalette.js:781` は入力の組み立ての先頭、`RendererOrchestrator.js:403`)。乱数は src/js に 0 件。(weak evidence: DOM … |
| R7 | 収集と処理の分離（Collect-Process Separation / State Transition） | MUST | FAIL | 台帳 RVF-83 (High) |
| R7 | 純粋側クラスの不変性（Immutability） | MUST | FAIL | 台帳 RVF-84 (High) |
| R7 | `@purity` タグ | MUST | FAIL | 台帳 RVF-85 (High) |
| R7 | 構造の分離（並び順） | SHOULD | FAIL | 台帳 RVF-86 (Medium) |
| R7 | 構造の分離（状態と計算） | SHOULD | FAIL | 台帳 RVF-87 (Medium) |
| R7 | 構造の分離（ファイル） | SHOULD | FAIL | 台帳 RVF-88 (Medium) |
| R7 | 失敗の表現 | SHOULD | PASS | 計算側の「当てはまらない」は null / 判別値で返す (`MarkdownTextOps` の `TextEdit \| null`、`classifyDroppedFile` の種類)。`throw` は 33 箇所で、大半は未知の状態表のイベント・ガード・動作 (プログラムの誤り)。計算側の拒む失敗の `fileOpenChecks.js:40,52` は `FileRefusal` の例外で、上流の「ドメイン例外で代替してよい」の範囲 (JS に Result の型… |
| R8 | 秘密情報 | MUST | PASS | src / tools / launcher / vite.config.js / e2e に鍵・トークン・パスワードの文字列は 0 件 (grep)。通信は PlantUML の `https://` だけ (`config.js:74`)。パスワードのハッシュ・鍵の生成・暗号は製品に無い (ビルドの CSP の sha256 だけ)。 |
| R8 | 入力と注入 | MUST | PASS | 候補の確認: `tools/release.mjs:171` の `execSync` は定数の文字列、`execFileSync("git", [...])` は引数の配列 (`release.mjs:147,153`、`vite.config.js:253`)。`tools/e2ePerf.mjs:52` の PowerShell の文字列に入る値は `process.pid` と、`BigInt` の 16 進文字 (`e2ePerfPinning.mjs:25`) だ… |
| R8 | 認証と認可（Least Privilege: Principle of Least Privilege） | MUST | PASS | 認証は無い (アカウントが無い)。ブラウザの許可は、保存の時だけ `requestPermission({ mode: "readwrite" })` (`MarkdownFileAccess.js:61-62`) を、押下の中で求める。クリップボードの読みはボタンの操作の時だけ。許可の範囲は仕様 CON-12・INV-33 に書いてある。 |
| R8 | 依存と OSS | MUST | FAIL | 台帳 RVF-89 (High) |
| A.3 | 仕様が決めていない振る舞い | MUST | FAIL | 台帳 RVF-90 (High) |

- 仕様 5.16 の設計原則の表 (基準 5.4): 5.16 の CA の行 (意図的逸脱)、CQS の行 (実用的例外)、EARS の行 (意図した逸脱)、SRP の行は FAIL (RVF-44、RVF-49、RVF-31、RVF-36)。ほかの行の判定は、上のチェックリストの同じ原則の行と同じ。

## 7. 台帳

- 足した行: RVF-1〜RVF-90。改めた行は無い。
- High の受容 67 件は、オーナーの承認を待つ間「開いている」とした (台帳 1 節)。

## 8. 確かめて問題が無かったこと (主なもの)

- G1: 外への通信は、同意の後の PlantUML (画像と、PNG のコピーの取り直し) と外部画像だけ。クリップボードの読み取りは [Paste link] と貼り付けだけ。
- G2: DOM に入れる HTML は、private DOMPurify、`escapeHtml`、静的な `ICONS` のどれかを通る。CSP は INV-20 のとおり。
- G3: ブラウザの保存の API と `document.title` に、利用者の内容を書かない。
- G4・G13: 依存は付録 A.1 と同じ。クラスの import は `./` と `../` だけ。ファイル名に番号の接頭辞は無い。
- G5: ヘルプと第三者のライセンスの文のほかに、ASCII でない文字は無い。
- R8 秘密情報・入力と注入・認証と認可: 秘密は無い。`child_process` は外の値を命令の文字につながない。
- R4 履歴擬似状態: 使っていない。R4 レースコンディション: await の後に古さを確かめる。

## 9. 参考 (基準の行を名指せない気づき)

- RVF-52 (R3 ログと観測): Mermaid の構文の誤りの message が原文を含むことを、mermaid の配布物のコードで確かめた (実機では見ていない)。console の出力は外へ送らず保存もしないので Critical にしないが、CON-03 に反する。

## 10. 裁定が要ること

- オーナーの承認 (JGQA): High の受容 67 件 (台帳の「受容 (オーナーの承認待ち)」の行)。
- 調整役の決め: 「前からの違反の直しの作業」を計画に足すか。数行で閉じる違反 (RVF-3、RVF-48、RVF-52、RVF-55、RVF-56) は、承認より先に直すと High の受容が減る。
