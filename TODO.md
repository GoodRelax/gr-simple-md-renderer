# TODO

## 次回対応リスト

### Vega-Lite 対応
- [ ] npm 依存として追加し、バンドルに含める（2026-07-16 以降、CDN は使わない方針）
  - 旧メモでは CDN 版 3 本で合計約 800KB（`vega` 500KB、`vega-lite` 246KB、`vega-embed` 59KB）。バンドル時の増分は未計測
- [ ] ` ```vegalite ` コードブロックを認識して vega-embed で描画する
- [ ] 用途：数学関数のグラフ描画（ガウス曲線、散布図など）
- [ ] 参考：https://vega.github.io/editor/ で動作確認できる
- [ ] CSP（`connect-src` は PlantUML サーバーのみ）の中で、外部データの URL 読み込みをどう扱うか決める

### 初回表示の速さ
- [x] 現状：全ライブラリを 1 本のモジュールにバンドルしており（約 4.33MB、gzip 約 1.37MB）、読み込みと解析が終わるまでペーストやドロップが効かない → 2026-12-24 済み: 先に動く中核だけを読み、ライブラリは後で動かす（仕様 5.17）
- [x] まず、実機で初回表示までの時間を計測する → 2026-12-24 済み: 測った値は仕様 5.17 にある
- [x] 対応案：Mermaid・KaTeX などの初期化を、使う時まで遅らせる。UI（ペースト・ドロップ）を先に有効化し、読み込み中はスピナー等を表示する → 2026-12-24 済み: 案のとおりに作った（仕様 5.17、INV-81）
- [x] 注意：vite-plugin-singlefile は動的 `import()` も 1 ファイルに入れるため、ダウンロード量自体は減らない → 2026-12-24 済み: ライブラリは文字として持ち、使う時に動かす（仕様 5.17）

### コードビューの色付けの時間（仕様 5.5、INV-127）
- [x] 中身がその言語らしくないファイルでは、highlight.js の型により 2 乗の時間になる（`.js` で空行だけ 200 KB が 17.6 s、`.cs` で改行の無い文 200 KB が 132 s）。本物のコードは線形（5 MB で約 2 s。どれも Node の highlight.js 11.12.0 を直に呼んだ、色付けだけの時間） → 2026-12-20: 20,480 字を超えるコードは Web Worker で色付けし、10 秒で止めて色なしで見せる（枝 `feature/defects-c`、オーナーの裁定 JGQA 問 KD1 = a）。名指しの単体・製品の型・ビルドと、3 つのブラウザの短いスクリプトで確かめた。**残り:** 全件の単体と e2e（`e2e/background.e2e.js` は初めて）の確かめ
- [x] 裁定（変えない）：Markdown のコードブロックの 20,480 文字（約 20 KB）の上限（仕様 5.14.4）は、コードビューには当てない（オーナーの裁定 2026-10-25）
- [x] 裁定（変えない）：分けて色付けする案（20 KB ごと・行ごと）は、複数行のコメントや文字列の色がずれ、型によっては速くならないので見送った（測った値はレビューの記録 R2-12）

### 性能の試験を流すとき（同梱 OSS の表記のレビューの参考 R2-1、2026-10-25）
- [x] 性能の試験（`GRSMD_PERF=1`）は、作業フォルダの同期（OneDrive など）や、ほかの重い処理と同時に流すと、AT-PERF-12 などが上限を超えることがある。静かなときに流し直して判断する（同期を止めて 3 回流すと、AT-PERF-12 の中央値は 157.2 / 153.4 / 154.4 ms で、3 回とも通った） → 2026-12-20 済み: 時間の単体試験だけを 1 ファイルずつ流す `npm run test:perf`（`tools/unitPerf.mjs`）を足した。ほかの重い処理を止めて流すことは変わらない

### 既知の不具合の直し：相対リンクと、起動役で開いたタブの [New Tab]（2026-12-20）
- [x] R8：相対リンクを押すと 404 へ移り、文書が消えた → ページを移さず、理由を 1 文の alert で示す（INV-124。オーナーの裁定 RL-11）
- [x] R7：起動役が写しを消した後の [New Tab] が「ファイルが無い」になった → 元の `GRSMD.html` を開く（INV-125、起動役の FR-L33。オーナーの裁定 RL-12）
- [x] alert の文（`CONFIG.messages.link.notOpened`）をオーナーが確かめる → 2026-12-21: "GRSMD can't open b.md from a link. Open b.md in GRSMD directly."（名前が無い時は "GRSMD can't open this link. Open the file in GRSMD directly."）に改めた（オーナーの裁定 JGQA 問 KD8）
- [x] 見出しへのリンク `[x](#見出し)` が動かない → GitHub と同じ名前で探し、目次と同じに飛ぶ（INV-126。オーナーの裁定 JGQA 問 KD7 = a）
- [x] 変更のあるブロックを開いたまま（または Undo の直後に）目次・検索・スペルで飛ぶと、元の所へ戻された → 飛んだ先のブロックを部分描画の基準にする（INV-46）
- [x] Edge 156 で、保存のダイアログの [保存] を押しても Edge が `AbortError` を返してファイルを作らない（R5、BI-23） → 2026-12-21: Edge の不具合として閉じた。今のトースト "Not saved." と [Download] を残す（仕様 INV-108 (6)。オーナーの裁定 JGQA 問 KD5 = a）
- [ ] Edge が新しくなったら、PRT-W24 で 1 度試し直す（R5 が起きなければ、INV-108 (6) を直す）
- [x] 5,000 行ほどのコードブロックを開いて打つと、1 字に約 27 ms かかる（G10 の目標は 4 ms） → 2026-12-21: ブラウザが大きな編集欄を並べ直す時間がほとんどなので、ブラウザの限界として受け入れた。仕様 INV-40 に既知の制限を書き、ヘルプに 1 文を足した（オーナーの裁定 JGQA 問 KD4 = a。台帳の RVF-5）
- [ ] 確定の押下から約 75 ms 以内にホイールで動かすと、その分だけ戻る（2026-12-20 の実測。短い文書。仕様 INV-46 の既知の制限）。気になる報告が来たら、INV-78 の見張りを部分描画にも使う
- [ ] GRSMD Relay を作る時は、同じ 1 か所で、`.md` の相対リンクを Relay に渡す

### 既知の件（目次と検索のレビュー 2026-10-25。どれも develop `c885106` でも同じ）
- [x] Firefox の e2e（`npm run test:e2e:firefox`）の 8 件が落ちる: `crossUnit.e2e.js:148`（N6、スマートフォンの配置）、`crossUnit.e2e.js:47`（T-3 (11) S-2、セルへの貼り付け）、`blockRange.e2e.js:380`（INV-74 (4)、ブラウザの `copy`）、`editModeScroll.e2e.js:317` の 4 件と `:337`（タッチ）。タッチのエミュレーション、上部バーのボタンがクリックを遮る、など。製品の不具合か試験の作りかを分けて直す。2026-12-17 の全件の e2e（develop `2cb64c8`）で、ほかに 14 件が落ちると分かった（今日の変更の前の `2aff661` でも同じ理由で落ちる。台帳 RVF-2）: `codeEditorTyping.e2e.js:510`（dark・light）・`:1114`・`:1205`、`editScrollFont.e2e.js:239`、`help.e2e.js:317`（AT-HLP-24）、`theme.e2e.js:364`・`:377`、`topBarButtons.e2e.js:45`（light・dark）、`touchTopBar.e2e.js:35`・`:90`、`typingView.e2e.js:227`（INV-40）、`uiFixes.e2e.js:74`（M5 の Redo） → 2026-12-20 に分けて直した（`feature/defects-teg`）: 試験の作りが原因の 18 件は試験を直した（`crossUnit.e2e.js` の N6 だけは Firefox でスキップする。Playwright の Firefox が 980 px の配置をまねないため）。`typingView.e2e.js:227` は製品の不具合で、直した（INV-40）。`uiFixes.e2e.js:74` も製品の不具合で、直した（Firefox は、編集欄の `position` が変わると打った字の Undo の記録を捨てる。INV-59）。`codeEditorTyping.e2e.js` の長い行の 2 件は、`feature/defects-f` で調べた。Firefox では、ずれるのは色の層でなく textarea の描く字で、色の付いた字はカーソルの所にあった。試験を「見える字とカーソルの所」の比べに改めた。**残り:** Firefox の全件の e2e での確かめ → 2026-12-24 済み: 全件の e2e が 3 つのブラウザーで、再試行なしに通った（`ba095be` と `2dd2bba`）
- [x] テーマの切り替えなど全体の描画の途中、ビューが一時ずれる: ブロックを描き替えた直後から約 1 s、読んでいた所から約 1,900 px ずれて見え、図を描き終えた所で一瞬（約 60〜70 ms）約 4,800 px ずれ、終わりに戻る（Chromium・WebKit）。そのずれの間に利用者がスクロールすると、INV-78 のとおり、ずれた所（利用者が見ていた所）に留まる。描き替えの前に読んでいる位置を覚え、描き替えの直後に戻せば、ずれ自体が無くなる → 2026-12-20 に直した（`feature/defects-a`、INV-120）: 読んでいるブロックの位置を、描き替えの直後と、ブロックの高さが変わるたびに、画面に出る前に戻す。図の枠は描き終えるまで前の高さを保つ。図 20 個の文書で、画面に出るフレームのずれは約 480〜1,680 px から 0.2 px 以下になった。**残り:** `e2e/redraw.e2e.js` を含む全件の e2e での確かめ → 2026-12-24 済み: 全件の e2e が 3 つのブラウザーで、再試行なしに通った（`ba095be` と `2dd2bba`）
- [x] 前からの揺れ: WebKit の `editModeScroll.e2e.js:165`（編集モードの出入りで読んでいる位置を保つ）が、負荷の高いときに再試行で通ることがある。単体の AT-MR-17（`MarkdownRenderer.highlightLimit.test.ts`、長いコードブロックの色付けの上限）が、負荷の高いときに落ちることがある → 2026-12-20 に直した（`feature/defects-teg`）: 前者は、ビューが 2 フレーム続けて止まるのを待ってから位置を読む。後者は時間を確かめない試験なので、時間切れを 5 秒から 30 秒にした。**残り:** WebKit の全件の e2e で、再試行なしに通ることの確かめ → 2026-12-24 済み: 全件の e2e が 3 つのブラウザーで、再試行なしに通った（`ba095be` と `2dd2bba`）

### 全件の実行の中の時間の揺れ（画像の再読み込みと改行の直しのレビュー、2026-11-13。どれも差分の前からある試験）
- [x] 時間の上限を見る単体の試験が、全件の実行の中で上限を超えることがある（R6 独立性）: AT-PERF-12（ブロックの範囲の削除。全部のブロックの中央値が 303.6 ms と 328.1 ms で、上限 300 ms を超えた。同じ枠の develop も 394.5 ms で落ちた）と、AT-HB-26〜28（確定の後始末の最悪の場合の時間の上限 300 ms。全件の中で AT-HB-27 が 415.1 ms と 536.5 ms で落ちた。同じ入力を単独で測ると、develop 74 ms、枝 73 ms）。vitest が並べて流すほかの重い試験との取り合いで延びると判じた。時間の試験を別に流すか、測り方を改めるかを決める → 2026-12-20 済み: AT-HB-26〜28 の時間の検査は、もう `GRSMD_PERF=1` のときだけ動く（ふだんは字句解析の回数を確かめる）。AT-PERF-12 は製品を変えず、`npm run test:perf` で時間の試験だけを流す（単独の 3 回の中央値は 199・150・166 ms）
- [x] WebKit の e2e のうち、時間の窓に頼る試験が、負荷の高い全件の実行の中で落ちる（R6 独立性）: `paletteDoubleClick.e2e.js:158`（タッチ。grip のダブルタップの後、プレビューへの 1 回のタップでブロックが開かず、2 回とも落ちた。単独の `--repeat-each=3 --retries=0` では通った）と、`codeEditor.e2e.js:324`（INV-86、40 KB のファイルへの打鍵。2 回とも 30 秒の時間切れ。develop `3cac384` の写しでも 2 回とも落ちた）。待ち方か時間の窓の作りを直す → 2026-12-20 に直した（`feature/defects-teg`）: `paletteDoubleClick.e2e.js` のタッチの 2 つは、ページの時計を止めてタップの間を決める。`codeEditor.e2e.js` の 40 KB の試験は、ダークとライトの 2 つに分け、時間切れを 60 秒にした。**残り:** WebKit の全件の e2e での確かめ → 2026-12-24 済み: 全件の e2e が 3 つのブラウザーで、再試行なしに通った（`ba095be` と `2dd2bba`）

### 差分の外の気づき（画像の再読み込みと改行の直しのレビューの台帳、2026-11-13）
- [x] 画像の台帳 L3（R2 DRY）: `ExternalImageGate.ts` の SVG の `href` の判定 `value.trim().startsWith("#")` は、Unicode の `trim()` を使う。DOMPurify が値の両端を先に除くので、今は当たらない。`stripUrlEnds`（`src/js/urlEnds.ts`）にそろえると、URL の両端の規則が 1 か所になる → 2026-12-24 済み: `ExternalImageGate.ts` は、SVG の `href` を `trim()` で判じない
- [x] 画像の台帳 L4（R2 DRY）: `gitHubUrl.js` の `resolveRelativeUrl` は、`String(value ?? "").trim()`（Unicode）で相対かを判じる。書き直した URL も外部画像のゲートを通り、GitHub の文書は D40 で出さない道である。`stripUrlEnds` にそろえるか、GitHub のコードを除く作業で一緒に消えるかを確かめる → 2026-12-12 済み: GitHub のコードを外す作業で `gitHubUrl.js` ごと消えた
- [ ] 改行の台帳 L2（R7 純粋性の分類）: `MarkdownTextOps.insertHardBreak`・`stripMeaninglessHardBreaks`・`hardBreakLines` と、`BlockEditController.ts` の `moveCells` は、`@purity pure` の札で、モジュールの定数（`PARAGRAPH_LEAVES`、`STRIPPABLE_LEAVES`、`SPACE_CONTENT_BLOCKS`、`QUOTE_MARKS`、状態の名）を読む。不変値の読取なので `semi-pure-immutable` に改めるか、定数を引数で渡す
- [x] 改行の台帳 L3（R3 資源の生存期間）: `BlockEditController._insertBlock` は、確定の後の Insert で `this._textLexers()` を呼ぶ。そのため、キャッシュ付きの `lexBlocks` が、確定した文字とそのトークンを次に編集欄を閉じるまで持つ。`_committedText` と同じく、キャッシュの無い `orchestrator.textLexers()` を使う → 2026-12-24 済み: 確定の後の挿入は、キャッシュの無い `orchestrator.textLexers()` を使う
- [x] 改行の台帳 L4（R3 防御的プログラミング）: `> ` を 5 万回並べた 1 行を字句解析すると、marked の入れ子の引用の再帰で `RangeError: Maximum call stack size exceeded` になる（`MarkdownRenderer.lexFull` など。描画も同じ字句解析を通る）。深さの上限か、例外を捕えて利用者に知らせる形を決める → 2026-12-20 済み (`feature/defects-b`): 引用・リストと、強調・リンクの入れ子を 200 段で止め、深い記号を文字のまま出す (仕様 INV-122・INV-123、5.13.1)

### 用語のそろえ（新しいレビュー基準の段階 B、2026-11-15。BOSS の決定で段階 F に回す）
- [x] 語「版」を「バージョン」にそろえる（NDD 用語集）: 上流の基準 `7015aa4` とそれにそろえた GRSMD の基準 `spec/grsmd_review_standards_ja.md` に合わせる作業だった。→ 2026-12-12 済み: 段階 F で、仕様と試験仕様のバージョンの意味の「版」を「バージョン」に改めた（「日本語版」「ベータ版」など意味の違う「版」は残した）。→ 2026-12-13 済み: オーナーの裁定 JGQA 問 Z2 = a で、ヘルプのバージョンの行（`src/index.html`。「バージョン」「開発ビルド」）、README の「バージョンの規則」の行、`tools/release.mjs` の検査をそろえ、仕様の用語集の後の既知の制限を閉じた

### コメントの lint の範囲（新しいレビュー基準の段階 C、2026-11-15。BOSS の決定で今は広げない）
- [ ] コメントの lint（`src/__tests__/commentKinds.test.ts`、AT-CMT。仕様 5.16.3）は `src/`・`tools/`・`e2e/` の `.ts`・`.js`・`.mjs` だけを見る。ルートの設定（`vite.config.js`・`playwright.config.js`・`playwright.firefox.config.js`）、`src/css`、`src/index.html`、`launcher` の PowerShell に広げるか決める（CSS・HTML・PowerShell はコメントの書き方が違うので、取り出しを別に作る）
- [x] 古い `listJs` の写し（計画の段階 D1、2026-12-17）: `src/__tests__/staticChecks.test.ts` と `src/__tests__/purityTags.test.ts` は、それぞれ自前の `listJs` を持つ。2 つの試験を共通の `src/__tests__/helpers/listFiles.ts` の `listFiles` へ移し、写しを消す（R2 DRY（重複と定数））。→ 2026-12-20 済み: TypeScript への移行の段 ② で移した
- [x] ratchet の環境変数の打ち間違い（計画の段階 D1、2026-12-17）: `commentCheck.ts` の `planBaseline` は、`update` と `create` のほかの値（例: `GRSMD_COMMENT_BASELINE=updte`）を、黙って「値なし」と同じに扱う。そのため、試験は基準線を書かず、打ち間違いを知らせない。`GRSMD_SPEC_WORDING_BASELINE` も同じ関数を使う。ほかの値で試験を落とし、正しい値を知らせる（R3 防御的プログラミング） → 2026-12-24 済み: ほかの値では、試験が正しい値を示して落ちる（AT-CMT）

### コメントの一括の直し D1（新しいレビュー基準の段階 D、オーナーの裁定 JGQA 問 N1 = b）
- [x] GitHub のコードを外した後に、製品と tools のコメントを 1 回で R3 コメントの形に直す（計画の段階 D1）。コメントの lint（仕様 5.16.3）の ratchet の数（`src/__tests__/fixtures/commentBaseline.json`、develop `126a2aa` の時点）は kind 3,921 件（`src/js` 2,012、`src/__tests__` 1,405、`e2e` 379、`tools` 125）と summary 1 件（`src/js/classes/BlockEditController.ts:1694`。3 文で `Temporary` が無い）。D1 が直すのは製品と tools の分（kind 2,137 件と summary 1 件）。試験のコード（`src/__tests__`・`e2e`）の kind 1,784 件は、差分が触れる時に直す（問 N1 = b、問 N2。一括で直す時期は決まっていない）。直した差分は、同じ差分の中で `GRSMD_COMMENT_BASELINE=update` を付けて試験を動かし、ratchet の数を下げる → 2026-12-24 済み: 製品・道具・試験の全部が 0 件になった（`commentBaseline.json` は空。台帳の RVF-59）

### `@purity` の検査の範囲（同梱 OSS の表記のレビューの参考 R-4、2026-10-25）
- [x] AT-PUR-01 は `src/js` だけを見る。ビルドの道具には、タグの無い関数が残っている: `vite.config.js` の 9 つ（`katexWoff2Only` の Declaration、`noHljsThemeCss` の Once、`noExternalImports` の generateBundle、`buildVersionOf`、`buildVersion` とその configResolved・transformIndexHtml、`buildCsp`、`contentSecurityPolicy` の generateBundle）、`tools/version.mjs` 105 行と `tools/release.mjs` 85 行の無名の関数 → 2026-12-24 済み: AT-PUR-01 は `tools/` と `vite.config.js` も見る
- [x] タグを付けたうえで、AT-PUR の範囲を `tools/` と `vite.config.js` に広げるか決める（`tools/notices.mjs` と `thirdPartyNotices` は AT-OSS-06 で確かめている） → 2026-12-24 済み: 範囲を広げた（仕様 5.16.2）

### 正式版の前の点検（GQA の記録、2026-12-12）
- [x] develop の `records/owner-qa/`（オーナーとの GQA の記録）は、main への PR で main へ入る。正式版の PR の前に、オーナーがその扱い（main へ入れるか、PR から外すか）を裁定する（記録の決まり 2026-10-23: main にはユーザーと今後の開発者に要る物だけを置く） → 2026-12-24 済み: 正式版の PR から `records/` を外す（オーナーの裁定 JGQA 問 RG1 = a、2026-12-22）

### とても長い文字（既知の不具合、2026-12-23）
- [x] 約 8 MB を超える画像を `data:` で埋め込んだ文書が、`Maximum call stack size exceeded` のエラーになる（公開中のバージョンにもある）→ 2026-12-23 済み（`feature/fix-large-picture`、仕様の INV-136・5.13.2）: marked の 7 つの式が、続いた字を 1 字ずつ取っていた。`src/js/longTextRules.ts` が、同じ字に当たり、続いた字を 1 回で取る式に替える
- [ ] 1 つの段落が約 100 万を超える行か区切りの字（`[`・`(`・バッククォート）を持つと、同じエラーになる（前から。仕様 5.13.2 の既知の制限）。実際の文書には見つけていない

### 依存ライブラリ
- [x] mermaid 12：2026-10-10 に評価して見送り（ELK の同梱で約 +0.5MB（gzip））→ 2026-12-24 に 13.0.0 へ上げた（オーナーの裁定 MM13 = b）。13 は ELK も KaTeX も持たず、ファイルは前より小さい
- [ ] mermaid 13 の図の中の数式：今は LaTeX の原文を字で出す。オーナーの裁定 MM13-3 を待つ
- [ ] jsdom 30 と 31：Node 24.15 以上が必要（開発環境は 24.12.0）。Node を上げたら更新する（2026-12-23 に 29.1.1 へ上げた）
- [x] `npm audit --omit=dev` の low 2 件：mermaid が内部に持つ katex 0.16.47（GHSA-238p-pmpm-9mq7）→ 2026-12-24 済み（mermaid 13 は KaTeX を持たない）
- [x] `npm audit` の high 3 件（開発時のみ）：braces <- micromatch <- vite-plugin-singlefile。修正版が出たら更新する → 2026-12-23 済み（vite-plugin-singlefile は picomatch を使うようになり、braces が消えた。vite の critical、jsdom の下の undici と parse5 の high も、新しい版で消えた）
- [ ] Playwright 1.66：新しいブラウザーのダウンロードが要るので、1.62.1 のまま。ダウンロードの許可を得てから上げる
- [ ] TypeScript 7.1.2、vite 8.4.5、DOMPurify 3.5.2：2026-12-23 に、出てから 1 週間たっていなかったので見送った。次の更新で上げる

### Markdown 編集機能
- [x] その場編集（SC-22〜24）を `feature/inplace-edit` で実装した。リリース前の実機テスト（試験仕様のセクション U / V / W と、既存の A〜T のやり直し）が残る

### 純粋関数への切り出し（その場編集の実装中に見つけた、編集機能の範囲外の指摘）
- [x] F-B1 `DiagramZoomController.zoom`：次の倍率の上限・下限を決める規則が、レイアウトを読みスタイルを書く状態付きのメソッドの中で計算されている。規則を純粋関数に切り出す（R7 計算ロジックの純粋性） → 2026-12-24 済み: 純粋関数 `nextZoomScale` に出した
- [x] F-B2 `DiagramCopyController.inlineSvgStyles` / `convertForeignObjects`：複製を組み立てるループの中で `getComputedStyle` を読んでいる（R7 収集と処理の分離）。`convertForeignObjects` は文字の配置の計算（R7 計算ロジックの純粋性）と DOM の生成も混ざっている。読み取りと計算と生成を分ける。→ 2026-12-22 に解決（読み取り・計算 `labelLayout`・生成 `svgTextOf` に分けた。AT-DCC-05）
- [x] F-B3 `SmoothScrollEngine._loop`：速度と摩擦の物理計算が `scrollBy` と `requestAnimationFrame` と混ざっている。計算を純粋関数に切り出す（R7 計算ロジックの純粋性） → 2026-12-24 済み: 純粋関数 `frameStepMs`・`nextVelocity`・`isMotionContinued` に出した

### 表示の既存の不具合（その場編集の手動テストで見つかった、main と同じもの）
- [x] KaTeX の文字の大きさが 1.5em にならず 1.21em になる：ビルドの CSS で KaTeX の `.katex{font:1.21em ...}` が、アプリの `.katex{font-size:1.5em}` より後ろに来る（CSS の順序）。試験仕様 PRT-M04。→ 2026-10-23 に解決（アプリの規則を `#preview .katex` にして詳細度で勝つ。1.5em に戻る）
- [x] ダーク表示で本文のリンクの色が既定の青（rgb(0,0,238)）のままで、暗い背景で読みにくい（`.dark a` の規則が無い）。→ 単位 G（GitHub の配色）で解決（`.dark #preview a` を `#4493f8`）
- [x] `<meta name="viewport">` が無い：幅 768px 未満の端末では 980px のレイアウトになる（スマートフォンでの表示）。→ 追加しない（決定。仕様書の「`<meta name="viewport">` は追加しない」のとおり、追加すると iPhone の既存のレイアウトが崩れる）。既知の制約として扱う

### 構造の整理（その場編集のコードレビューで受容した指摘）
- [x] `UIController` の責務が多い（約 1,740 行。2026-10-23）。「文書のライフサイクル」（セッション・保存先・保存の状態）を別のクラスへ分ける（R2 SRP / R2 SoC）。→ 2026-10-23 に `DocumentLifecycle`（UseCase 層）へ分けた（`feature/uicontroller-split`。動きは変えない）
- [x] `UIController` に、パレットの機能の振り分け（`_runPaletteCommand` から `_insertBlock` まで。約 190 行）が残っている。別のクラスへ分けるか決める（R2 SRP） → 2026-12-24 済み: `PaletteCommands` に分けた（台帳の RVF-36）
- [x] `SaveDocument` が内部で `SaveDocumentAs` を作り、その `outcome` / `failureMessage` を借りている（DocumentLifecycle も例外の経路で使う）。両方の use case が使う純粋な関数（例：`saveOutcome.js`）に出し、`SaveDocument` には `SaveDocumentAs` を注入する（R2 DRY / R2 SRP） → 2026-12-24 済み: main.ts が `SaveDocumentAs` を 1 つ作って渡す。結果を作る純粋な関数は、純粋な部品を移す直し（台帳の RVF-87・RVF-88）で別のファイルに出す
- [ ] メンバの並び：`BlockEditController` の non-pure の `dispatch` が semi-pure-mutable のクエリより前にある。`UIController.ts` の先頭の純粋関数 `renderRouteFor` を別ファイルへ移す（R7 構造の分離（並び順） / R7 構造の分離（ファイル））。`classifyDroppedFile` は 2026-10-30 に `fileOpenChecks.ts` へ移した（beta3 のレビュー L2）。`hasNullByte` は消した
- [x] キャッシュ方針：部分再描画の HTML のキャッシュについて、レビュー基準の「R2 キャッシュ方針」が求める 4 つの項目（対象・無効化の契機・許容する陳腐化・同時の失効の挙動）が、仕様の 1 か所にそろっていない（対象と無効化は 3.2・5.14.3・5.14.4、採った理由は 5.16.1。陳腐化と同時の失効は書かれていない）。1 か所にまとめて書く → 2026-12-24 済み: 仕様 5.16.5 の表が 4 つの項目を持つ

### 試験 ID の重複（F1 の別のレビューの Low 3 で見つけた、F1 の外の物、2026-12-12）
- [x] 試験 ID の重複を振り直す: 次の ID は、`src/__tests__` と `e2e` の 2 つ以上の `it` / `test` が名に持つ（数え方: `it(` / `test(` / `it.each(...)(` の名の頭の `AT-...-番号`）。ID ごとに、1 つの試験か、別の番号かを決め、試験仕様の AT の目録と 1 対 1 にする: `AT-BEC-06`, `AT-BEC-09`, `AT-BEC-10`, `AT-BEC-12`, `AT-BEC-15`, `AT-BEC-TS-09`, `AT-BEC-TS-17`, `AT-BEC-TS-19`, `AT-BSM-03`, `AT-BSM-08`, `AT-BSM-14`, `AT-BSM-17`, `AT-BSM-26`, `AT-BSM-27`, `AT-BSM-28`, `AT-CFG-09`, `AT-DG-02`, `AT-DG-03`, `AT-DG-05`, `AT-FA-02`, `AT-FA-06`, `AT-FA-17`, `AT-FT-04`, `AT-HID-07`, `AT-HLP-02`, `AT-HLP-05`, `AT-HLP-06`, `AT-HLP-07`, `AT-HLP-08`, `AT-HLP-10`, `AT-HLP-11`, `AT-HLP-21`, `AT-HLP-24`, `AT-HLP-26`, `AT-IRM-01`, `AT-IRM-04`, `AT-KEY-08`, `AT-LAUNCH-37`, `AT-LAUNCH-39`, `AT-LSM-07`, `AT-MR-13`, `AT-MR-14`, `AT-MR-18`, `AT-PAL-03`, `AT-PAL-10`, `AT-PAL-11`, `AT-PAL-16`, `AT-PAL-18`, `AT-PAL-19`, `AT-PAL-23`, `AT-PAL-31`, `AT-PERF-09`, `AT-PUR-04`, `AT-RNG-54`, `AT-SAVE-09`, `AT-SFR-07`, `AT-SM-43`, `AT-SSM-03`, `AT-SSM-07`, `AT-SSM-09`, `AT-STA-03`, `AT-STA-15`, `AT-STA-18`, `AT-STA-19`, `AT-THM-14`, `AT-THM-18`, `AT-UI-12`, `AT-UI-20`, `AT-UI-46`, `AT-UI-74`, `AT-VER-01`, `AT-VER-02`, `AT-VER-05`
  → 2026-12-17 に済み (`feature/test-id-dedupe`)。数え直すと 87 個 (228 の試験。`it.each` の名前と `(a)` `(b)` の付いた名前を含む。上の 73 個のうち AT-HLP-26 と AT-SSM-09 は試験の名前から消えていた)。どれも同じ要求の細目なので、番号の後ろに枝の字を付けた (AT-BEC-06a など。新しい番号は 0)。試験仕様 v2.65 の AT.1 に決めごとを書き、検査 AT-STA-24 (`tools/testIds.mjs`) が重なりを 0 件に保つ。

### 段階 E のステートマシンの監査の結果（2026-12-12、今の基準 7015aa4。報告は BOSS の記録 temp/stage-e-stm-audit/report.md）
- [x] 仕様 11-b に凡例（`ignore` と `error`）を書き、7 表の `—` の 195 交点を無視・異常・対象外へ仕分ける。コードの表と試験も合わせる（段階 E の候補 5）。 → 2026-12-24 済み: 凡例は 11-b にある（台帳の RVF-4・RVF-69）
- [x] ガードを互いに排他にする。A（11-c）の重なる交点 約 12 と、`else` の無い交点（A、B、G）を直す。または基準の読み替えで「順序つきガード」を認めるかをオーナーに問う（候補 6）。 → 2026-12-24 済み: 同じ交点のガードは重ならない（仕様 11-c、AT-BSM-15）
- [x] `RendererOrchestrator` の閲覧の種類は仕様 11 章に無い 8 つめの状態だった（候補 2、3）。→ 2026-12-12 に段階 F（`feature/stage-f-rename`）で `_currentViewState` へ改名し、仕様に 11-i（3 状態 × 4 出来事の表、図）と試験 AT-VSM を足した。表をコードのデータで持つ直しは、ca-ports の候補（仕様 11-i の既知の制限）。
- [x] `EditPalette` の長押しタイマー（`setTimeout` を状態の処理の中で作る）を、独立のステートマシンにするか、基準の読み替えで合格とするかを決める（候補 10）。→ 2026-12-24 に済み: 独立のステートマシン `EventTimer`（仕様 11-p）にした（RVF-67）。
- [ ] `EditPalette` の 2 つのステートマシン（B、D）が同名のイベントを同期に受ける。順序に依らないことを仕様の注に書く。状態の更新の順（B は処理の後、D は前）をそろえる（候補 11）。
- [x] `DocumentLifecycle` の表を汎用の `dispatch` で動かす。表の `actions` が実行されない飾りになっている。5 クラスの `selectCell` と処理の `for` の複製を `stateTable.ts` の共通の処理にまとめる（候補 14。ca-ports と一緒）。 → 2026-12-24 済み: 保存の状態は `RunOneSave` が 1 つだけ持ち、表の引きは `stateTable.ts` の `selectCell` に集めた
- [x] `AT-SSM` に仕様の図と表の一致の試験を足す。仕様 11-e の古い段落（:2183）を消す（候補 21、22）。 → 2026-12-24 済み: 試験 AT-MRO が、コードの表・原本・仕様の図と表の一致を見る。古い段落は消えた
- [ ] （構造。ca-ports の計画へ）(1) `BlockEditController` の入れ子の dispatch を待ち行列に、描画を待つ状態を表に（候補 7、8）。(2) 1 つのイベントを複数のステートマシンが受ける所（`saveRequested`、`documentReplaced` など）を、1 つが受けて別のイベントで動かす形に（候補 12）。(3) コンポーネントをまたぐ同期の直接呼び出しをイベントの経路に（候補 13）。(4) `CodeEditController._saving` と `DocumentLifecycle` の保存中を 1 つの表現に（候補 15）。
- [ ] 11-h（状態の変数を持たない）の `current〜State` を、前の裁定（Q3）を取り込んだ NA として 5.2 の読み替えに書く（候補 24）。
- [ ] 試験で網羅を確かめていない点（`AT-BSM` のガードの各枝）を、次のレビューで読んで確かめる。

### リリースの手順で書き換えるもの (機械が読む原本、段階 U5、BOSS の決定 2026-12-14)
- [ ] `spec/data/glossary.json` の `renames[].version` が `"unreleased"` の行を、リリースのバージョン (`YYYYMMDDTHHMMSSZ`) に書き換える (今は `preRenderState` と `findBox` の 2 行)。`spec/data/ui-texts.json` の同じ行 (今は Find・Light・Dark の 3 行) も書き換える
