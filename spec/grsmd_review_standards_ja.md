# GRSMD レビュー基準

**日付:** 2027-01-01

## 0. 位置づけと出典

- 本書は、GRSMD のコードレビューの基準の唯一の正とする。機能のブランチを `develop` に入れる前のレビューは、本書に従う。
- 観点の本体は上流の基準 [upstream_review_standards_ja.md](upstream_review_standards_ja.md) である。
  - 出典: `GoodRelax/gr-sw-maker` の `process-rules/review-standards-ja.md`、コミット `93c36d6` (main の merge のコミット `d4ae5fd`、タグ `v0.36`)。
  - 上流のバージョン: `20261213T150146Z` (上流の冒頭の値)。
  - 英語の行の名の出典: 同じリポジトリの `process-rules/review-standards-en.md`、コミット `93c36d6` (上流のバージョンは日本語版と同じ値)。英語版は写さず、7 節の表に行の名だけを書く。
  - 写しの本文は変えない。
- 本書に書くのは、GRSMD での使い方だけ。上流の文は写さない。
  - 上流の行の扱い (そのまま採る / 読み替える / NA)
  - GRSMD 固有の観点 (G1〜G13)
  - 合格の決まり、指摘の台帳、試験、報告の形
- 指摘の台帳は [review_findings_ja.md](review_findings_ja.md) である (オーナーの裁定 JGQA 問 V2 = a)。
- **行の呼び方:**
  - 上流の行は、必ず「章 + 観点の名」で呼ぶ (例: 「R3 境界とインデックス」)。番号でも、章だけ (R1〜R8) でも呼ばない (上流は番号をやめた)。仕様やレビューの報告にある裁定の ID (例: 「裁定 R14」) と、ほかのレビューの指摘の印 (例: 「(R1)」) は、基準の行とは別のもの。
  - 観点の名は、上流のチェックリストの「観点」の列と同じ文字で書く (7 節の表)。上流は付録 A.3 の観点に、章の列「A.3」の行を 1 つ持つ。A.3 の行は「A.3 仕様が決めていない振る舞い」と呼ぶ。
  - 括弧 (「（」) を持つ行は、最初の括弧の前の部分で呼んでよい (例: 「NDD NEIM」「R1 要求の記法」「R2 Naming」「R2 SRP」「R2 DIP」「R2 CA」「R3 Null Trap」「R4 デッドロック」「R7 純粋側クラスの不変性」)。
  - ただし、次の行は略さない。括弧が、同じ名で始まる別の行を分けるからである: R2 SRP（クラスの形）、R2 DRY（重複と定数）、R2 デザインパターン（…）、R3 コメント（…）、R4 ステートマシン（…）、R7 構造の分離（…）。「R2 SRP」と「R2 DRY」は、括弧を持つ MUST の行 (SRP（Single Responsibility Principle / 単一責任原則）、DRY（Don't Repeat Yourself / 繰り返しを避ける）) を指す。
  - コード・コメント・試験の名前 (英語・ASCII の所。G5) では、上流の英語版のチェックリストの名を使う (例: 「R6 Independence」)。英語の名は 7 節の表にある。略し方は日本語の名と同じで、最初の「 (」か「 —」の前の部分で呼んでよい (例: 「R2 Naming」「R2 DIP」「R3 Null Trap」)。略さない行も日本語の名と同じ (例: 「R3 Comments (Kinds)」「R4 State Machine (Implementation)」)。
  - GRSMD 固有の行は G1〜G13 で呼ぶ。仕様 1.3 の目標の ID (G-01〜G-10) とは別のもの。
- **問いの向き:** どの行も「はい = 良い」の向きで読む。
- **ID の番号:** 本書と台帳が新しく振る ID (`RVF-<番号>`) は、1 から振り、前に 0 を詰めない (上流の付録 A.5)。今ある ID (例: INV-01、AT-SPW-08、PRT-AJ19) は振り直さない (上流の R1 トレーサビリティ)。
- **上流が変わったとき:**
  1. 上流を先に直す。
  2. オーナーが調整役に知らせる。
  3. 調整役が追従の作業を起こす。
  4. 追従では、上流の 2 つのバージョンの差分を行ごとに読み、5 節の扱い (そのまま / 読み替え / NA) を決める。
  5. 次をすべて改める。
     - `upstream_review_standards_ja.md`: 本文を新しいバージョンで丸ごと置き換え、冒頭の注 (出典・取った日) を改める
     - 本書の 0 節の出典 (日本語版と英語版のコミットと、上流のバージョンの値)
     - 5 節 (5.1〜5.3 の行の名と扱い、数)
     - 6 節の行の名
     - 7 節の表 (日本語と英語の行の名、Level、対象、見方)
     - 付録 B
     - 台帳 (`review_findings_ja.md`) の付録の、上流のバージョンどうしの行の対応の表。台帳の行の「チェックリストの行」の名
     - 仕様の変更の履歴 (`grsmd_gen2_spec_changelog_ja.md`) の改訂の行と、仕様 (`grsmd_gen2_spec_ja.md`) が基準の行を名で引いている所
     - 起動役の仕様 (`grsmd_launcher_spec_en.md`) の付録 A.1 の 2 の、基準の写しのコミット
     - `TODO.md` と、コード・試験の名前とコメントの中の行の名 (日本語と英語。`R[1-8] ` で検索する)
     - CHANGELOG
- 各レビューの報告の冒頭に、使った基準のバージョン (本書を含むコミット) を書く。

---

## 1. 合格の決まり

### 1.1 重大度

重大度は、指摘ごとに許す対応 (1.2)、直す順、報告の並びを決める。

- GRSMD は、上流の「重大度」の節の表を使い、下の「被害で見ると」の表を足す (オーナーの裁定 JGQA 問 V1 改 = c、2026-12-14)。指摘の重大度は、上流の 2 つの軸と下の表のうち、当たる段階で最も高い段階とする。
  - 上流は「プロジェクトの定義は『基準に照らすと』の軸を下げない」と書く。GRSMD も「基準に照らすと」の軸を下げない: MUST の行の FAIL は High、形式の MUST の 2 行 (R1 文の規則（仕様書の全章）と R3 コメント（種類）) と SHOULD の行の FAIL は Medium。
  - G1〜G13 の FAIL も、MUST の行の FAIL として High とする。
- GRSMD の「被害で見ると」の表:

| 重大度 | 目安 |
| --- | --- |
| Critical | プライバシーの原則を破る (同意の無い通信、入力の保存、サニタイズや CSP を緩める)。利用者の文書を壊す・失う |
| High | 主な機能が動かない。合意や裁定に反する動き |
| Medium | ある条件で仕様と違う動き。性能・メモリの数値の目標を外す。試験仕様が書いたとおりに実施できない |
| Low | 文書のずれ、弱い試験、細部の食い違い |

### 1.2 指摘の対応と閉じ方

- **指摘は、必ず基準の 1 行を名指す** (例: 「基準の行: R3 境界とインデックス」「基準の行: G7」)。
  - 名指せないものは指摘にしない。報告の「参考」に書く。参考は合否に関わらない。
- **対応は上流の付録 A.1 の 3 つ** (修正済み・据置き・受容。オーナーの裁定 JGQA 問 V1 改 = c、2026-12-14) で、重大度ごとに許す対応は上流の「重大度」の節の「許容される対応」に従う。
- **MUST の行の違反:** 実装の担当は直す。直さずに残すと決めるのは、オーナーだけとする (オーナーの裁定 JGQA 問 RC2 = a、2026-12-26)。
  - 据置き (形式の MUST の 2 行。1.1) と受容には、重大度と、差分が生んだ違反か前からの違反かによらず、オーナーの裁定が要る。「対応」の列に JGQA の問の ID を書く。
  - 「直す」や「修正済み」と書いた行も、違反の一部を残して 1.3 の合格を求めるなら、残りを据置きか受容の新しい行にする。
- **終わる条件:** 暫定の読み替え (5 節)・据置き・受容には、終わる条件を必ず書く (オーナーの裁定 JGQA 問 RC1 = a、2026-12-26)。
  - 終わる条件は、日 (例: 2027-01-31) か、起きたかどうかを確かめられる出来事 (例: ある作業の merge) とする。据置きでは直す期限、受容では見直す条件が、終わる条件に当たる。「当面」「後で」「次の版」だけの言葉は、終わる条件に数えない。
  - レビュー役は、終わる条件の無い物と、終わる条件を過ぎた物を、実装の担当に差し戻す。差し戻した物は、直すか、新しい裁定を受けるまで合格にしない。
- **差分が生んだ指摘:** 差分が足した違反と、差分が広げた既存の違反 (同じ形を写す・呼び出しを増やす) の指摘は、Low も含めてすべて直す (修正済み)。
  - ただし、**意図して既知の制限として仕様に書く**ことを、受容として閉じてよい。
    - 仕様には、制限の理由・影響・回避の方法を書く。
    - 受容には、SHOULD の行の Medium と Low では調整役の裁定が、MUST の行と High ではオーナーの裁定が要る。Critical は受容にしない。
    - 確かめ直しでは、仕様に書かれていることを確かめる。
- **前からの違反:** 差分の外にある前からの違反は、行を FAIL にする (上流の総合レビューチェックリストの判定の規則)。
  - 台帳に同じ行・同じ違反の `RVF` が無ければ、レビュー役は指摘を起こす。
  - 実装の担当は、SHOULD の行の Medium と Low を据置きにし、直す期限 (日か、直す段階の merge) を書く。直さないと決めた SHOULD の行の Medium と Low (例: 裁定で決めた既知の制限) は、調整役の裁定で受容にしてよい。MUST の行は、上の「MUST の行の違反」に従う。
  - High は、直すか受容にする。受容には、オーナーが行ごとに承認し、見直す条件 (例: 直す段階の merge) を書く (上流の付録 A.1 の引き継ぎの例)。
  - 台帳に同じ行・同じ違反の `RVF` があれば、新しい指摘を起こさず、Remark に `RVF` の ID を書いて引き継ぐ。範囲の外に同じ違反が増えたら、新しい指摘を起こす。
- **ID:** 報告の中の指摘は、重大度の頭文字と番号で呼ぶ (例: H1、M2、L3)。据置きか受容にした指摘は、台帳で `RVF-<番号>` を取り、報告の「対応」の列に `RVF` の ID を書く。`RVF` の番号は、調整役が develop の台帳に行を足す時に振る (枝をまたいで番号が重ならない)。
- **台帳に書くこと:** 列と、「対応」の列に書くことは、台帳の 1 節のとおり (上流の付録 A.1 の記録の形式)。

### 1.3 合格の条件

次をすべて満たすとき、合格とする。

1. 差分が生んだ指摘が、すべて修正済みか、1.2 の既知の制限として受容した。
2. 2 節の試験を、レビュー役が自分で流して、すべて通る。
3. 7 節のチェックリストの全行に Verdict がある。FAIL の行は、すべて指摘か `RVF` の ID を Remark に持つ。
4. 上流の「重大度」の節のゲート要求を満たす: Critical はすべて修正済み、High は修正済みかオーナーが承認した受容、Medium と Low はすべてに対応の記録がある。
5. 据置き・受容・暫定の読み替えのすべてが終わる条件を持ち、終わる条件を過ぎた物が 0 件である。MUST の行の据置きと受容のすべてが、オーナーの裁定の ID を持つ (1.2)。

- **NA は非該当だけを表す** (上流の判定の規則)。行の観点を GRSMD が持たないときだけ NA とし、Remark に理由を書く。観点に反する成果物は、裁定や理由があっても FAIL にし、理由は 1.2 の対応で扱う。
- **全体を確かめるレビュー:** 基準を `20261213T150146Z` に合わせた後の初めてのレビューは、差分の外も含めて、全行を製品の全体で確かめ、前からの違反に指摘を起こす (上流の付録 A.1 の引き継ぎ)。上流のバージョンが変わった後の初めてのレビューも同じとする。
- **差分が触れない行:** 全体を確かめたレビューの後のレビューでは、差分が触れない行の判定を、前のレビューから引き継ぐ。台帳に、行の開いている `RVF` (据置き) か受容の `RVF` があれば、FAIL とし Remark に `RVF` の ID を書く。前の判定が PASS で台帳に `RVF` が無ければ PASS とし、Remark に「差分が触れない。台帳に RVF 無し」と書く。前の判定が NA なら NA のままとする。
- **SHOULD の行も、外れていれば FAIL** とする (上流の判定の規則。オーナーの裁定 2026-10-24 と同じ)。重大度は 1.1 のとおり Medium である。

### 1.4 確かめ直しと、オーナーに伝える時

- 確かめ直しの範囲 (上流の付録 A.1 の再レビューの手順):
  - 前回のすべての指摘 (修正済み・据置き・受容)。修正済みは解消を確かめる。受容は、理由と見直す条件を確かめる。据置きは期限を確かめる。終わる条件を過ぎた指摘を、実装の担当に差し戻す (1.2)
  - 直しの差分
  - 退行
- 確かめ直しで新しく見つけたものも、指摘にする。
- チェックリストは、直しの差分が触れる行と、新しい指摘を起こした行の Verdict を書き直す。ほかの行は前回のままとする。
- **回数は、レビュー全体で数える。** 初めのレビューを 1 回目とする。
  - 3 回目の判定でも FAIL のときは、調整役がオーナーに伝え、続け方の裁定を受ける。
  - 直しが新しい指摘を生む連鎖も、これで数える。
  - 前からの違反の FAIL (1.2。据置きか承認した受容で引き継ぐ行) は、1.4 の回数の FAIL に数えない。

---

## 2. レビュー役が自分で流すもの

報告に書かれた数を写さない。レビュー役が自分で流して、結果を報告に書く。

| # | 何を | 合格の線 |
| --- | --- | --- |
| T1 | 単体の試験 `npx vitest run` | 失敗 0 |
| T2 | 性能の試験 `npm run test:perf` (時間の試験のファイルだけを 1 つずつ流す。ほかの重い処理を止めて流す) | 失敗 0。AT-PERF の値を報告に書く |
| T3 | e2e `npm run test:e2e` (Chromium と WebKit) | 失敗 0。やり直しは無い: 1 回目に落ちたものは失敗とする (BOSS の決定 2026-12-24、指摘の台帳の RVF-76。前は、やり直して通ったものを合格とした。オーナーの裁定、2026-10-24) |
| T4 | ビルド `npm run build` | Vite が表示する `index.html` の gzip が 1,660 kB 以下 (上限はオーナーの裁定。2026-10-21 に 1,450 kB、2026-10-25 の検索と置換の裁定 S5 で 1,460 kB、2026-10-26 の GitHub 連携の裁定で 1,470 kB、2026-10-29 の .md 以外の編集の裁定 NE-29 で 1,480 kB、同じ日の裁定 NE-33 で 1,490 kB、2026-10-30 の GitHub 連携の裁定 D38 で 1,510 kB、2026-12-13 のスペルチェッカーで 1,610 kB (JGQA 問 S3 = a・Z1 = a)、2026-12-23 に 1,620 kB (JGQA 問 SZ1 = a)、2026-12-28 に 1,640 kB (JGQA 問 SZ2 = a)、2026-12-29 に 1,660 kB (JGQA 問 SZ3))。生の大きさも書く |
| T5 | ビルドの後の片付け | 機能のブランチでは `docs/index.html` を `git checkout -- docs/index.html` で戻す (機能のブランチで再ビルドしない) |
| T6 | 実測 (差分に関わるとき) | 数値の目標 (INV-51 など) を、大きな文書 (1 MB) と端の文書 (参照リンクの定義あり、先頭に空行が多いなど) で測る |

- e2e の失敗:
  - `playwright.config.js` は、どのブラウザーでも `retries: 0` である。
  - 落ちたものは、同じ条件の develop でも起きるか、症状が同じかを確かめる。
  - develop でも同じ症状なら、製品の問題と分けて報告する。R6 独立性の前からの違反として、台帳の `RVF` で追う (1.2)。
- Firefox: 既定の e2e の対象ではない。保存・ダウンロードへのフォールバック (PRT-W06) に触れる差分では、`npm run test:e2e:firefox` も流す。それ以外の差分では流さず、流さなかったことを報告に書く。
- 依存が入っていない worktree (`node_modules` が無い・空) では、先に `npm ci --offline` で入れる。ローカルの npm キャッシュだけを使うので、外への通信にならない。キャッシュに無くて失敗したら、調整役に報告して止まる。
- 外への通信は増やさない。PlantUML の送信を試すときは、同意のダイアログが出ることだけを確かめる。

---

## 3. 入力と、照らす正

- レビュー役が受け取るもの:
  - 対象 (worktree、ブランチ、差分の範囲)
  - 合意書
  - 調整役とオーナーの裁定
  - 実装の報告
  - 指摘の台帳 (`review_findings_ja.md`)
- **照らす正の順:** 裁定 > 合意書 > 仕様 (`grsmd_gen2_spec_ja.md`) > 試験仕様 (`gen2_prerelease_test_spec_ja.md`) > 実装の報告。
  - 食い違いを見つけたら、指摘にするか、裁定が要ることとして挙げる。
- 合意書から読み取れない細部を実装が決めていたら、その決め方を確かめる。合意や仕様に反するなら指摘にする。

---

## 4. GRSMD 固有の観点 (G1〜G13)

| ID | 観点 | 問い (はい = 良い) |
| --- | --- | --- |
| G1 | 外部への通信は同意だけ | 外部への通信は、同意を得た PlantUML の送信と外部画像の読み込みだけか。同意の流れを省いていないか。クリップボードは書くだけで、読み取りは利用者の操作 (Ctrl+V・許可) のときだけか (CON-12) |
| G2 | サニタイズと CSP | DOM に入れる HTML は DOMPurify を通すか、`escapeHtml` で逃がしているか。DOMPurify の設定と CSP を緩めていないか (INV-19、INV-20) |
| G3 | 利用者の内容を残さない | CON-03・CON-13・INV-04・INV-50 のとおりか。編集内容・ファイル名・メタデータ・パレットの位置・パレットの最小化の状態を、`localStorage` / `sessionStorage` / Cookie / IndexedDB / Origin Private File System / Cache Storage のどれにも書かず、メモリだけに持つか。自動保存をしないか (保存は利用者の明示の操作だけ)。`document.title` にファイル名を入れないか |
| G4 | 単一ファイル・依存・バックエンド無し | 配布物は `docs/index.html` 1 つのままか (CON-05)。実行時に CDN から読まないか (CON-07)。バックエンド (サーバーの処理・API・Node.js のサーバー) を足していないか (CON-11)。新しい依存を足していないか (足すなら事前の相談と仕様の付録 A の更新があるか)。依存のバージョンを変えたなら、動作を確かめ、CHANGELOG と仕様の依存のバージョンの表 (CON-02・付録 A) を改めたか (CON-10) |
| G5 | 英語・ASCII | コード・コメント・文字列・ログ・試験のコード (e2e の検査の文字列を含む) は英語で ASCII か (例外はヘルプの日英の文だけ。CON-06) |
| G6 | 仕様・合意・裁定のとおり、退行なし | 仕様 (INV / CON / FS / 5 章)・試験仕様・合意書の各項目・各裁定のとおりに動くか (コードと試験で 1 つずつ確かめる)。既存の動きを壊していないか (退行)。指定されていない機能を足していないか |
| G7 | 文書のそろい | 仕様・試験仕様 (ケース、対応表、改訂の注)・CHANGELOG・README (英日)・ヘルプ (英日) が、同じ動きを同じように書いているか。古い記述が残っていないか |
| G8 | 原文を壊さない | 読み込み・編集・保存で、改行コード・BOM・ラッパー・末尾の改行・ブロックの間の空行・参照リンクの定義が保たれるか (INV-38、INV-44)。Undo で元の文字列にそっくり戻るか |
| G9 | 状態遷移表と試験 | 新しい出来事・ガード・ステートマシンが、仕様 3.3 の表と図 (11-c 以降。新しいステートマシンは新しい節) と、コードの表 (`stateTable.ts` の補助で作るデータ) の両方に入っているか。全交点を試験しているか |
| G10 | 性能とメモリ | 差分に関わる数値の目標を、2 節 T6 で実測して満たしているか。マウスの移動・キー入力のような繰り返しの処理の 1 回の時間が、仕様の数値以下か (仕様に数値が無ければ、1 フレームの 1/4 の 4 ms 以下。e2e の `MOVE_FRAME_BUDGET_MS` と同じ) |
| G11 | 端末と入力 | IME の変換中、タッチ (`any-pointer: coarse`)、Mac のキー (Cmd)、キーボードだけの操作 (タブ順・フォーカス。仕様 5.15.6)、ダーク、印刷、窓の外でボタンを離す場合で、意図どおりに動くか。`aria-label` などの文言が仕様 (5.2) のとおりか |
| G12 | 試験の強さ | 新しい試験は、直す前のコードで落ちることを確かめたか。何もしなくても通る検査が無いか。e2e は待つ形の検査 (`toHaveValue` など) を使っているか |
| G13 | 作りの規約 | `src/js` は TypeScript (ES6+) のクラスで書いているか (CON-09)。1 クラス 1 ファイル (`src/js/classes/`) か。ファイル名に番号の接頭辞 (`01_Foo.js` など) を付けていないか。外部のライブラリ (hljs・DOMPurify・marked・mermaid・KaTeX・plantuml-encoder) は、クラスの中で import せず、`main.ts` からコンストラクタで注入しているか (確かめ方: `grep -n '^import' src/js/classes/*.ts` で、`./` と `../` 以外から読む import が 0 件。今は 0 件)。クラスどうしの依存の作り方は、仕様 3.2・5.16 のとおりか |

- Level はすべて MUST とする。

---

## 5. 上流の行の扱い

上流のチェックリストは 104 行ある (MUST 76・SHOULD 28)。

| 扱い | 行数 |
| --- | --- |
| そのまま採る | 59 |
| 読み替える | 44 |
| NA | 1 |

- Level (MUST / SHOULD) と対象 (仕様書 / コード / 両方) は上流のまま変えない。Level は重大度を決める (1.1)。
- 上流の「仕様書の規則」は、GRSMD では仕様 (`grsmd_gen2_spec_ja.md`) と本書をいう。

### 5.1 そのまま採る (59 行)

上流の本文の基準で、そのまま見る。

| 章 | 行数 | 行 |
| --- | --- | --- |
| NDD | 10 | NEIM（Name Explaining Its Meaning / 名は体を表す）、OKPN（One Kind Per Name / 1つの名前に1種類の値）、OMPV（One Meaning Per Value / 1つの値に1つの意味）、用語集、変わりやすい名前の ID、用語集の英語、機械が読む原本の JSON、名前の候補と確かめ、仮の名前と一括置き換え、改名 |
| R1 | 6 | 文の規則（仕様書の全章）、曖昧性の排除、受動態の排除、否定形の扱い、仕様の重複・競合の排除、要求の記法（EARS） |
| R2 | 17 | SRP（Single Responsibility Principle / 単一責任原則）、SRP（クラスの形）、OCP（Open-Closed Principle / 開放閉鎖原則）、LSP（Liskov Substitution Principle / リスコフ置換原則）、ISP（Interface Segregation Principle / インターフェース分離原則）、DIP（Dependency Inversion Principle / 依存性逆転原則）・Testability、DRY（Don't Repeat Yourself / 繰り返しを避ける）、DRY（重複と定数）、SoC（Separation of Concerns / 関心の分離）、SLAP（Single Level of Abstraction Principle / 単一抽象レベル原則）、POLA（Principle of Least Astonishment / 最小驚き原則）、PIE（Program Intently and Expressively / 意図を明確に表現する）、KISS（Keep It Simple, Stupid / シンプルに保つ）、YAGNI（You Aren't Gonna Need It / 必要になるまで作らない）、デザインパターン（シングルトン）、LoD（Law of Demeter / デメテルの法則 / 最小知識の原則）、CQS（Command-Query Separation / コマンド・クエリ分離） |
| R3 | 4 | 境界とインデックス、コメント（Why と言い換え）、コメント（Temporary）、コメント（Summary） |
| R4 | 6 | ステートマシン（命名）、ステートマシン（状態の定義）、ステートマシン（履歴擬似状態）、ステートマシン（処理とタイマー）、ステートマシン（状態遷移表の形式）、ステートマシン（故障時） |
| R5 | 1 | メモリ・リソース（Resource Efficiency） |
| R6 | 3 | 独立性、テストの名前、Gherkin |
| R7 | 10 | 純粋性の分類（Pure / Semi-pure-immutable / Semi-pure-mutable / Non-pure）、計算ロジックの純粋性（functional core / imperative shell）、外部読取の引き上げ、収集と処理の分離（Collect-Process Separation / State Transition）、純粋側クラスの不変性（Immutability）、`@purity` タグ、構造の分離（並び順）、構造の分離（状態と計算）、構造の分離（ファイル）、失敗の表現 |
| R8 | 2 | 秘密情報、依存と OSS |

- R7 の検査は、仕様の CON-15 と 5.16.2 が具体にしている。
- NDD 用語集: 語「バージョン」は、本書・仕様・試験仕様・画面のヘルプ・README でそろった (BOSS の決定 2026-11-15、段階 F 2026-12-12、オーナーの裁定 JGQA 問 Z2 = a 2026-12-13)。仕様の用語集の後の語の注が、意味の違う「版」(「日本語版」「ベータ版」「正式版」) を分ける。
- NDD 仮の名前と一括置き換え: オーナーの裁定 JGQA 問 V6 は、用語集の JSON を作るまで、仮の用語で実装を進め、後で一括で置き換えられるようにすると決めた。
- R1 文の規則（仕様書の全章）: 上流の用語の節は、用語集の語 (例: 「その場編集」) を「指示代名詞」から外す。仕様の用語集は「その場編集」の行を持つ (台帳の RVF-25)。機械で数える項目 (「など」「等」、英語の指示語) と R1 要求の記法（EARS）の「てはならない」は、仕様 5.16.4 の仕様の文の lint (AT-SNT) が、仕様のファイルごとの数の ratchet で見る。日本語の指示代名詞、受動態、否定形の使い方、主語と動詞は、レビュー役が差分で判じる (BOSS の決定 2026-12-14)
- R1 要求の記法（EARS）: 上流の和文の型と条件の語 (「とき」、「場合」は「もし〜場合」と「〜がある場合」「〜が〜の場合」だけ) を、そのまま当てる。仕様 2 章の INV の頭の文は、2026-12-22 に上流の型へ移した。仕様 2 章の番号付きの細目は、「INV-73 (1)」の形で引く 1 つの要求と読み、頭の文と同じく、応答が 1 つかを見る (2026-12-22、BOSS の決め)。細目の間の理由・実測・経緯の文は、要求に数えない。
- R1 ユースケース品質と R6 Gherkin: 上流は「ユースケースが無ければ FAIL にし、NA にしない」と書く。今の仕様はユースケースを持たない (仕様 4 章の FS のシナリオは機能の確かめで、ユースケーステストではない)。前からの違反として FAIL にする (1.2)。2 行は High なので、仕様を新しいひな形 ANMS v0.36 へ移してユースケースを書くまで、オーナーが承認した受容とし、見直す条件をユースケースを書く作業の merge にする (オーナーの裁定 JGQA 問 V8 = a、2026-12-14)。
- R4 ステートマシン（状態遷移表の形式）: 仕様 3.3 の図と表は、原本 `spec/data/state-machines.json` から道具が作る (仕様 11-b)。
- 仕様 5.16 の意図した逸脱と例外 (例: CA の行の「意図的逸脱」) も、行の観点に反するなら、前からの違反として FAIL にする (1.2)。
- NDD 機械が読む原本: GRSMD は、用語集・ID の登録簿・状態遷移表・画面の文と名前の JSON の原本を `spec/data/` に持つ (仕様の付録 B、5.2.1)。
- R3 コメントの 6 行は、製品のコードと、試験のコード (`src/__tests__`、`e2e`) の両方に当てる (オーナーの裁定 JGQA 問 N2)。既存のコメントは、差分が触れる時に直す (オーナーの裁定 JGQA 問 N1 = b)。差分の外の既存の違反は、台帳の `RVF` (据置き) で追う (1.2)。

### 5.2 読み替える (44 行)

上流は、一般の仕様書のひな形と、サーバー・DB のある製品を前提に例を書く。そこを GRSMD の章と作りに置き換える。基準の中身は変えない。上流より緩い暫定の読み替えには、もとの裁定の ID と終わる条件を書く (1.2)。

| 行 | 読み替え |
| --- | --- |
| NDD 機械が読む原本 | GRSMD は製品のコードが約 16,000 行あり、上流の目安 (100 万トークンの窓で約 5,000 行) を超える。ゆえに、上流の行は、用語集・ID の登録簿・状態遷移表・名前の原本を JSON で持つことを求める (4 つとも `spec/data/` に在る。5.1 の注)。保存・交換するデータの形式 → GRSMD が読み書きする Markdown (外の規格)。仕様は、規格の名とバージョン (marked が従う CommonMark と GFM。仕様の付録 A) を引き、GRSMD が読む側で足す記法 (例: 数式、Mermaid と PlantUML のコードブロック、6 つのバッククォートのラッパー) と外す物だけを書く。UI の文言は英語だけである。ヘルプは長い文書で、上流は言語ごとのファイルを許す。GRSMD のヘルプは `src/help/help-en.html` (原本) と `src/help/help-ja.html` に分かれ、`src/index.html` は差し込みの印だけを持つ (段階 U5、2026-12-14。仕様の付録 B) |
| NDD 文言 ID | UI の文言 → 画面の部品の名とメッセージ (原本 `spec/data/ui-texts.json`。仕様 5.2.1)。ヘルプの本文は UI の文言の行に当たらない |
| NDD 命名する人 | 外に出る名前 → 利用者に見せる名前 (画面の部品の名、メッセージ、ヘルプ、README の語、ダウンロードのファイル名の形)。GRSMD は公開 API と保存の形式を持たない。人が決めた記録 → JGQA の問の ID (例: 問 Z2) か調整役の裁定 |
| R1 要求構造品質 | 要求 → GRSMD の ID (INV / CON / SC / OS) の行。非機能の判定の基準 → 数値の目標 (例: INV-51。`CONFIG` の項目で指してよい)。上位の項目 → 仕様 1.1〜1.3 (目標は G-01〜G-10) |
| R1 要求の書き方 | 要求の表 → 仕様 2 章の INV / CON / SC / OS の表。設定の表 → `CONFIG` (仕様 5.2)。ユースケースの道の ID → 今は無い (R1 ユースケース品質) |
| R1 要求の根拠 | 根拠の記録の ID → JGQA の問の ID、調整役の裁定、レビューの指摘 (`RVF-<番号>`) |
| R1 トレーサビリティ | 目的 = 仕様 1.3。上位の要求 = INV / CON。下位 = FS と 5 章。試験 = AT / PRT。対応表 = 試験仕様の AT の表。`// Spec:` の ID は R3 コメント（Spec）の読み替えのとおり。ユースケースは今の仕様に無い (R1 ユースケース品質) |
| R1 異常系・準正常系の網羅 | 時間切れ → PlantUML サーバーの応答なし。中断 → IME の変換中、窓の外でボタンを離す。同時の操作 → 保存中の Reload、描画のキュー。権限不足 → 同意を断る、ファイルやクリップボードの許可が無い。データ不整合 → 外での変更 (`lastModified`、INV-39)、重複した参照リンクの定義、列の数が合わない表。資源 → 5 MB の上限、1 MB の文書。重複 → 保存の連打 (Ctrl+S)、同じファイルの重ねたドロップ。境界値 → 空の文書、5 MB ちょうど。故障でユースケースを終えられない時 → 保存の失敗で利用者の文書と編集を残す (G8) |
| R1 完全性の検証 | 「管理者 / 一般 / 外部システム」→ 端末とブラウザ (PC とタッチ、Chromium と WebKit、ダウンロードへのフォールバックを使う Firefox と iOS Safari (PRT-W06)、Mac のキー) と、外部のシステム (保存した Markdown を読むツール、プロンプトを使う AI、PlantUML サーバー) |
| R1 ユースケース品質 | 「ユースケースごとに、同じ名前の UseCase が 1 つある」→ 次の 6 つの「画面だけの操作」は、同じ名前の UseCase を持たなくてよい: 貼った Markdown を読む、文書の中の見たい所へ移る、図を写す、AI への指示文を写す、使い方を調べる、別の文書のためにタブを足す (オーナーの裁定 JGQA 問 UC1 = a、2026-12-26)。仕様は、6 つのユースケースのそれぞれに「画面だけの操作」と書く。レビュー役は、「この操作は、画面が無くても要る決まりを持つか」と問う。終わる条件: 6 つのどれかに、画面が無くても要る決まりが付いた時、決まりの付いた操作の例外が終わり、同じ差分で UseCase を足す。7 つ目の操作を足す時は、新しい裁定が要る。ほかは上流のとおり |
| R2 Naming（設計とコードの命名規約） | 品詞・真偽の名・単位・層ごとの名の規則を、新しく付ける名前と、今ある名前の両方に当てる (オーナーの裁定 JGQA 問 RC1 = a、2026-12-26)。今ある名前の違反は、前からの違反として扱う (1.2)。層は、仕様 3.1 の層で読む |
| R2 最小構成との比較（Minimal Comparison） | 「ADR-0」→ 仕様 5.16.1 |
| R2 CA（Clean Architecture / クリーンアーキテクチャ / レイヤードアーキテクチャ）・Dependency Direction・SDP（Stable Dependencies Principle） | 上流の 4 層と「仕様書のアーキテクチャ方式」→ 仕様 3.1 の「層の決め方」の 4 つの層 (Entity・Use Case・Adapter・Framework) と「層の外」、仕様 5.16 の CA の行。層は「何の決まりか」で選び、DOM に触れるかでは選ばない。画面が無くても要る決まり (上流の「業務の規則」) は、Entity か Use Case に置く。向きは試験 AT-LAY (仕様 5.16.7)、名と置き場は試験 AT-ARC (仕様 5.16.13) が見る。2 つの試験が見つけない置き場の違反は、レビュー役が「この決まりは、画面が無くても要るか」と問うて見つける |
| R2 コンポーネント境界 | 公開面 → 仕様 3.2 のクラス図の公開のメソッド。`_` で始まるメソッドを、ほかのクラスから呼ばない。要素の一覧 → 仕様 3.2 の表。層の凡例 → 仕様 3.1 |
| R2 互換性とバージョン（Compatibility） | 保存・交換する形式 → GRSMD が書く .md (外の規格の Markdown)。GRSMD は .md に文字色の `<span style="color: #RRGGBB">` を書き、読み戻すときに、決めた色だけを色として扱う (仕様 5.14.14)。形式のバージョン → GRSMD は .md にバージョンを書かない。古い形式の扱い → 決めた色を変えても、前の文書は書いてあるとおりの色で描き、ダークの置き換えとパレットの操作だけが前の色に効かない (仕様 5.14.14。オーナーの裁定 2026-10-24)。上流の「仕様に書いた読み替えで古い形式を読めるか」の項目に当てて判じる。原文を保つことは G8 で見る。前の基準は、R2 互換性とバージョンを NA とした (オーナーの裁定 2026-10-24)。上流の `20261213T150146Z` は NA を非該当だけに限るので、GRSMD は文字色の span を保存の形式の一部と見て、行を読み替えで判じる |
| R2 キャッシュ方針 | 対象と無効化の契機 → 仕様 3.2 (`cachedBlockHtml`・`markWrittenInPlace`) と 5.14.3・5.14.4 (全体描画で空にする)。ADR → 仕様 5.16.1。上流の 4 つの項目 (対象・無効化の契機・許容する陳腐化・同時の失効の挙動) が、仕様の 1 か所にそろって書かれているか |
| R2 ビルドのバージョン | 仕様 1.7 の規則に照らす。ビルドの仕組み → `tools/version.mjs` と `tools/release.mjs` |
| R2 ビルドのバージョンの形式 | 仕様 1.7 の規則に照らす。SemVer は当てはまらない (ほかの物は GRSMD に依存しない) |
| R2 デザインパターン（使う条件） | 「最小構成との比較は ADR-0 の規則に従う」→ 仕様 5.16.1。「文書にある予想される変更」→ 仕様と `TODO.md` に書いた変更 |
| R2 Prompt Engineering | 製品のプロンプト = MCBSMD のひな形 (`config.ts`、FS-11)。出力 = 6 つのバッククォートのラッパー (FS-12、5.13 の `splitMarkdownWrapper`)。置き場 = `config.ts`、入出力の形 = 仕様 5.13、試験 = AT-WRAP、バージョン = CHANGELOG、崩れた出力への備え = 両端がそろうときだけラッパーを外し、原文を壊さない (5.13)。ひな形を変える差分では、5.13 の前処理と AT-WRAP を一緒に見る。製品は LLM を呼ばない |
| R3 エラーハンドリング（Error Propagation） | 外部 I/O = ファイル (File System Access API・FileReader)、ダウンロード (`blob:`)、クリップボード、PlantUML への送信、外部画像の読み込みの失敗。DB と、ほかの通信は無い |
| R3 エラーメッセージ | 利用者へのメッセージ = トースト・確認・alert。文言は `spec/data/ui-texts.json` に置く (仕様 5.2.1) |
| R3 ログと観測 | ログ = console だけ。利用者の文書の中身とファイル名を出さない (CON-03) |
| R3 防御的プログラミング | 外部からの入力 = ドロップしたファイル、ペースト、Markdown の原文。型の変換の前の確かめ → JS での型の確かめ (例: `typeof`) |
| R3 資源の生存期間（Resource Lifecycle） | 言語の機構 → JS の `try / finally`。listener・`requestAnimationFrame`・タイマーの解除、`URL.revokeObjectURL`、`MutationObserver` / `ResizeObserver` の `disconnect`、`AbortController`。書き込みの stream の close |
| R3 時刻 | 経過時間は単調時計 (`performance.now`) で測る。バージョンの時刻 (仕様 1.7。`package.json`・タグ・CHANGELOG・README・ヘルプ、開発ビルドの HEAD の時刻) は UTC で書き、ローカル時刻を使わない。日付は暦の API で出す (CHANGELOG の見出しの日付はバージョンの UTC の日。1.7.2)。文書の中の時刻は扱わない |
| R3 Null Trap（null の罠） | GRSMD は自前の保存の形式と公開 API を持たない。GRSMD は、上流の対象に加えて、仕様 3.2 のクラスの公開面の引数と戻り値、`CONFIG` の項目、`data-*` の属性を対象に足す (GRSMD が足す対象。6 節の不具合の例を見るため)。「無い」を null・`undefined`・省略のどれで表すかを、仕様と JSDoc で決め、実装が従うか |
| R3 Null Trap の書き方 | 対象は R3 Null Trap（null の罠）の読み替えと同じ。言語の勧める方式 → JS の `undefined` か、判別子つきのオブジェクト |
| R3 コメント（種類） | 上流の種類に、GRSMD の種類として JSDoc のタグ (`@param`・`@returns`・`@throws`・`@type`・`@property`・`@typedef`・`@template`) を足す (上流の「ほかの種類を使うなら、先に仕様書の規則に定める」の定め)。`@purity` は上流の「R7 のコメント」の種類。道具が読む指示のコメント (例: vitest の `// @vitest-environment node`) は、種類の決まりの外に置く (道具が形を決めるので、種類を前に置けない)。機械で判じる項目は、仕様 5.16.3 のコメントの lint (AT-CMT) が見る |
| R3 コメント（Spec） | `FR-12` → GRSMD の ID (INV / CON / SC / FS / OS) と試験仕様の ID (AT / PRT) か、仕様の節の番号 (例: `5.14.3`・`11-c`)。試験のコードも仕様の ID を引く (5.1 の注) |
| R3 コメント（Unimplemented と Provisional） | 未決事項の一覧 → 仕様の付録 (本体の仕様は付録 A.4、起動役の仕様は付録 A.3。試験仕様は、新しいひな形 ANMS v0.36 へ移す時に置く)。未決事項の ID → `OPI-<番号>` (上流の例。3 つの仕様で続けて振る)。オーナーへの問いは JGQA で取り、問いが仕様の未決事項に当たるときは、一覧の「決める人」の列に JGQA の問の ID を書く。機械で判じる項目 (ID が 1 つだけで一覧に在る、一覧から消えた ID を残さない) は、仕様 5.16.3 のコメントの lint (AT-CMT-10) が見る |
| R4 レースコンディション（Concurrency Safety） | DB・スレッド → await をまたぐ保存・Reload・描画のキュー |
| R4 グリッチ（Concurrency Safety） | 仕様書の状態遷移図 → 仕様 3.3 (11-c 以降) |
| R4 ステートマシン（複数のステートマシン） | コンポーネント (仕様書が公開面を定める単位) → 仕様 3.2 のクラス図の公開のメソッドを持つクラス。「ほかのコンポーネントのステートマシンへは、非同期のイベントだけで働きかける」→ 利用者が押したその場で答えが要る保存の出来事は、`RunOneSave.dispatch` へ直に渡し、受け取ったかの答えを受けてよい (オーナーの裁定 JGQA 問 DX1 = a、2026-12-26)。理由: ブラウザは、利用者が押したその場でだけ、保存の許可の窓を開かせる (仕様 INV-33)。範囲は、2026-12-26 に在る 10 か所である。11 か所目を足す時と、ほかのステートマシンに当てる時は、新しい裁定が要る。終わる条件: 「利用者が押した時だけ許可の窓を開ける」決まりが、GRSMD の対象のブラウザから無くなった時。ほかは上流のとおり |
| R4 ステートマシン（状態遷移表とテスト） | 図と表は手で別々に書き、仕様の状態遷移表 (3.3 の 11-c 以降) を正とする (仕様 11-b)。図と表は同じ節に置き、節の番号で辿る。コードの表 (`stateTable.ts` の補助で作るデータ) も正の表に合わせ、全交点の試験で一致を確かめる。凡例は 11-b に置く。11-b の凡例は、無視 (`—`) と異常の書き方を持つ (2026-12-22)。ほかは上流のとおり (G9 と一緒に見る) |
| R4 ステートマシン（実装） | 「確立されたライブラリで作る」→ GRSMD は依存を足さない (G4) ので、状態遷移表をデータ (`stateTable.ts` の補助で作る表) として持つ形で満たす。ほかは上流のとおり |
| R5 アルゴリズム・データ構造 | 非機能要求 → 数値の目標 (例: INV-51) |
| R5 データベース・I/O | DB → DOM と CSS の計算: ループの中で layout の読みと書きを交互にしない。読みをまとめ、書きをまとめる (例: TODO.md の F-B2) |
| R5 ネットワーク・フロントエンド | API の並列化と overfetching は当てはまらない。不要な再描画 (DOM) を見る。遅延ロードとコード分割は、単一ファイルの中での遅延実行として見る |
| R6 網羅 | 確かめる親の ID → INV / FS ほかの仕様の ID (R3 コメント（Spec）の読み替え)。試験の名前の頭の AT の ID も親を辿る手がかりにする |
| R6 テスト記録と `@manual` | テスト記録の場所 → `test-records/<バージョン>/` (オーナーの裁定 JGQA 問 V5 = a。リリースの前の試験の記録だけ)。自動のテストのツールの報告 → vitest と Playwright の JUnit の XML。人が確かめるテスト → 試験仕様の PRT (どのケースも `@manual`)。テストの方針とテスト記録の手順 → 仕様の 1.8。試験仕様の結果の欄は、試験仕様 v2.63 でテスト記録 (`test-records/`) へ移した (段階 U3) |
| R8 入力と注入 | SQL は無い。コマンド → `tools/` と `vite.config.js` の `child_process`: 外の値を `execSync` の文字列につながず、`execFileSync` の引数で渡す。HTML → DOMPurify・`escapeHtml`・CSP (G2 と一緒に見る)。パス → ダウンロードのファイル名 |
| R8 認証と認可（Least Privilege: Principle of Least Privilege） | 認証 → 無い (アカウントが無い)。認可 → ブラウザの許可 (クリップボードの読み取り、File System Access の read / readwrite)。要るときに、要る広さだけ求め (読むだけなら `mode: "read"`)、許可の及ぶ範囲を仕様とヘルプに書く (CON-12) |
| A.3 仕様が決めていない振る舞い | 未決事項 → R3 コメント（Unimplemented と Provisional）の読み替えのとおり。人が決めた記録 → JGQA の問の ID か調整役の裁定 |

### 5.3 NA (1 行)

行の観点を GRSMD が持たない (非該当)。差分が前提を崩したら (例: ロックを使う、別のスレッドの処理を足す)、NA を外して見る。

| 行 | 理由 |
| --- | --- |
| R4 デッドロック（Concurrency Safety） | 単一スレッドで、ロックも DB も無い |

### 5.4 チェックリストの外で、上流から変えるところ

| 上流の部分 | GRSMD での扱い |
| --- | --- |
| バージョン (上流の冒頭の値) | 0 節の出典に写す |
| 重大度の節 (2 つの軸と、許容される対応、ゲート要求) | 1.1 (GRSMD の「被害で見ると」の表を足す。「基準に照らすと」の軸は下げない)、1.2、1.3 |
| フェーズ遷移 | 機能のブランチを develop に入れる時 (1.3 の合格) と、develop を main に入れる時 |
| 付録 A.1 の流れの「人」 | MUST の行の据置きと受容、High の受容の裁定はオーナー。SHOULD の行の Medium と Low の受容の裁定は調整役 (1.2) |
| 付録 A.1 の記録の形式 (置き場、ID の形式) | 置き場は台帳 `review_findings_ja.md`。報告の中の ID と `RVF` の振り方は 1.2 |
| 付録 A.1 の再レビューの手順 | 1.4 |
| ゲートの FAIL で上げる時 | 1.4 (レビュー全体の 3 回目)。上流は `7015aa4` でこの定めをやめた |
| 総合レビューチェックリストの「範囲を名指したレビュー」 | GRSMD の機能のブランチのレビューは、範囲を名指したレビューでなく差分のレビューとする (前からの違反を持つ行は FAIL。1.3) |
| 総合レビューチェックリストの「設計原則の準拠確認の表」 (SHOULD) | 仕様 5.16 の表。上流のとおり、レビュー役はレビューのたびに表の全行に判定と根拠を書く |
| 役の名前 | レビュアー → レビュー役、書き手 → 実装の担当、人 → オーナーと調整役 (1.2)、進行の管理者 → 調整役 |

---

## 6. 特に見る行 (いつも見る)

上流は、実際に起きた不具合 (gr-scheduler で起きた。規則を書いたセッションの答え、2026-10-24) から、次の 6 行の観点を足した。どのレビューでも頼み文の「特に見る行」に 6 行を入れ、報告で 1 行ずつ結果を書く。上流の `20261213T150146Z` は、前の 7 行のうち DRY（1 か所）と DRY（公開面）を R2 DRY の 1 行にまとめ、SRP（責務文）を R2 SRP にまとめ、OKPN と OMPV を NDD の章へ移した。

| 行 | 元の不具合 | GRSMD で見る所の例 | 確かめ方 |
| --- | --- | --- | --- |
| NDD OKPN（One Kind Per Name / 1つの名前に1種類の値） | 色の要素に、明と暗の 2 つの値を 1 つの文字列に詰め、パレットの名も同じ要素に入れた。前のバージョンとの互換が切れた | `CONFIG` の値、`data-*` の属性、関数の引数と戻り値。良い形の例: `CONFIG.edit.textColors` は明と暗を `{light, dark}` に分けている | 差分で足した・変えたデータ要素ごとに、1 つの値に区切り文字 (`/`・`,`・`\|`) で 2 つ以上の値を詰めていないか、種類の違う値 (例: 色とパレットの名) を同じ名に入れていないかを読む |
| NDD OMPV（One Meaning Per Value / 1つの値に1つの意味） | 「色が無い」に見える 2 つの値に、逆の意味を持たせた | 特別な値 (`null`・`symbol`・`0`・空文字) に意味を持たせていないか。例: `baselineLastModified` の `null` と `LAST_MODIFIED_UNKNOWN` (2026-12-22 に直した例。RVF-8) | 差分の中の `null`・`undefined`・`0`・空文字・`symbol` との比較を検索し、それぞれの値の意味が、仕様か JSDoc に 1 つだけ書かれているかを見る |
| R3 Null Trap（null の罠） | 同上 (null に「テーマに従う」の意味を持たせた) | 「無い」を null・`undefined`・省略のどれで表すかを、仕様と JSDoc で決めているか (5.2 の読み替え) | 同上の検索で、省略と null の両方を受ける所が、仕様の決めたとおりに扱っているかを見る |
| R2 DRY（Don't Repeat Yourself / 繰り返しを避ける） | 同じ責務の写しが 136 群あり、うち 49 群は、同じ入力にすでに違う答えを返していた。公開されていない元を知らずに写していた | 同じ判断 (ブロックの種類、範囲の丸め、改行の扱い) を 2 か所に書いていないか。補助関数を書く前に、既存の公開面を探したか | 差分で足した関数ごとに、同じ正規表現・同じ定数・同じ名の判断を `src/js` で検索する。目で見るだけで済ませない。`utils.ts`・`textTransforms.ts`・`textWidth.ts`・`MarkdownTextOps`・`InlineRuns`・`MarkdownTable` の公開面を先に見る。ほかのクラスの `_` で始まる関数と同じ処理を写していないかを検索する |
| R2 SRP（Single Responsibility Principle / 単一責任原則） | 責務の文の「と」の数で判じ、逆の判定が出た | 新しいクラスの責務の文 | 仕様 3.2 の表と 5.16 の SRP の行の責務の文から、手順・範囲・制約の句を除き、句が 1 つ残るかを読む。「と」の数では判じない |
| R4 ステートマシン（状態の定義） | 状態を複数の真偽で持ち、ありえない組み合わせが生まれた | 編集モード・開いている欄・ブロックの範囲を、複数の真偽の組で持っていないか (G9 と一緒に見る) | 差分で足した `is…` / `has…` の真偽のフィールドを検索し、組み合わせて状態を表していないかを見る |

---

## 7. 総合チェックリスト

- レビュー役は、全行の Verdict (PASS / FAIL / NA) を書く。
  - PASS 以外 (FAIL・NA) は、Remark に理由を書く。
  - FAIL には、指摘を起こすか、台帳の `RVF` の ID を Remark に書いて引き継ぐ (1.2)。
- NA の 1 行は、最初から Verdict と Remark を書いてある。差分が前提を崩したときだけ書き直す。ほかの行を NA にするのは、行の観点を GRSMD が持たないときだけ (1.3)。
- 「対象」の列: 行が確かめる成果物 (仕様書 / コード / 両方)。上流のまま。
- 「見方」の列: 「上流」は上流の本文のとおりに見る。「5.2」は 5.2 の読み替えで見る。「(6 節)」は 6 節の特に見る行。
- 「英語の名」の列: コード・試験の名前で行を呼ぶときの名 (0 節)。上流の英語版のチェックリストの名と同じ文字。

| 章 | 観点 | 英語の名 | Level | 対象 | 見方 | Verdict | Remark |
| --- | --- | --- | :---: | --- | --- | :---: | --- |
| G | G1 外部への通信は同意だけ | — | MUST | 両方 | 4 節 | | |
| G | G2 サニタイズと CSP | — | MUST | 両方 | 4 節 | | |
| G | G3 利用者の内容を残さない | — | MUST | 両方 | 4 節 | | |
| G | G4 単一ファイル・依存・バックエンド無し | — | MUST | 両方 | 4 節 | | |
| G | G5 英語・ASCII | — | MUST | 両方 | 4 節 | | |
| G | G6 仕様・合意・裁定のとおり、退行なし | — | MUST | 両方 | 4 節 | | |
| G | G7 文書のそろい | — | MUST | 両方 | 4 節 | | |
| G | G8 原文を壊さない | — | MUST | 両方 | 4 節 | | |
| G | G9 状態遷移表と試験 | — | MUST | 両方 | 4 節 | | |
| G | G10 性能とメモリ | — | MUST | 両方 | 4 節 | | |
| G | G11 端末と入力 | — | MUST | 両方 | 4 節 | | |
| G | G12 試験の強さ | — | MUST | 両方 | 4 節 | | |
| G | G13 作りの規約 | — | MUST | 両方 | 4 節 | | |
| NDD | NEIM（Name Explaining Its Meaning / 名は体を表す） | NEIM (Name Explaining Its Meaning) | MUST | 両方 | 上流 |  |  |
| NDD | OKPN（One Kind Per Name / 1つの名前に1種類の値） | OKPN (One Kind Per Name) | MUST | 両方 | 上流 (6 節) |  |  |
| NDD | OMPV（One Meaning Per Value / 1つの値に1つの意味） | OMPV (One Meaning Per Value) | MUST | 両方 | 上流 (6 節) |  |  |
| NDD | 用語集 | Glossary | MUST | 仕様書 | 上流 |  |  |
| NDD | 機械が読む原本 | Machine-readable sources | MUST | 仕様書 | 5.2 |  |  |
| NDD | 文言 ID | Wording IDs | MUST | 両方 | 5.2 |  |  |
| NDD | 変わりやすい名前の ID | IDs for names which change often | MUST | 両方 | 上流 |  |  |
| NDD | 用語集の英語 | Glossary in English | SHOULD | 仕様書 | 上流 |  |  |
| NDD | 機械が読む原本の JSON | Machine-readable sources in JSON | SHOULD | 仕様書 | 上流 |  |  |
| NDD | 命名する人 | Who does the naming | MUST | 両方 | 5.2 |  |  |
| NDD | 名前の候補と確かめ | Name candidates and checks | MUST | 両方 | 上流 |  |  |
| NDD | 仮の名前と一括置き換え | Provisional names and bulk replacement | MUST | 両方 | 上流 |  |  |
| NDD | 改名 | Renaming | MUST | 両方 | 上流 |  |  |
| R1 | 要求構造品質 | Requirements structural quality | MUST | 仕様書 | 5.2 |  |  |
| R1 | 要求の書き方 | How requirements are written | MUST | 仕様書 | 5.2 |  |  |
| R1 | 要求の根拠 | Basis of requirements | SHOULD | 仕様書 | 5.2 |  |  |
| R1 | 文の規則（仕様書の全章） | Sentence rules (all chapters of the spec) | MUST | 仕様書 | 上流 |  |  |
| R1 | 曖昧性の排除 | Eliminating ambiguity | MUST | 仕様書 | 上流 |  |  |
| R1 | 受動態の排除 | Eliminating the passive voice | MUST | 仕様書 | 上流 |  |  |
| R1 | 否定形の扱い | Handling negatives | MUST | 仕様書 | 上流 |  |  |
| R1 | 仕様の重複・競合の排除 | Eliminating duplication and conflicts in the spec | MUST | 仕様書 | 上流 |  |  |
| R1 | トレーサビリティ | Traceability | MUST | 両方 | 5.2 |  |  |
| R1 | 要求の記法（EARS） | Requirements notation (EARS) | MUST | 仕様書 | 上流 |  |  |
| R1 | 異常系・準正常系の網羅 | Covering abnormal and semi-normal cases | MUST | 仕様書 | 5.2 |  |  |
| R1 | 完全性の検証 | Checking completeness | MUST | 仕様書 | 5.2 |  |  |
| R1 | ユースケース品質 | Use Case Quality | MUST | 仕様書 | 5.2 |  |  |
| R2 | Naming（設計とコードの命名規約） | Naming — Naming Rules for Design and Code | MUST | 両方 | 5.2 |  |  |
| R2 | SRP（Single Responsibility Principle / 単一責任原則） | SRP (Single Responsibility Principle) | MUST | 両方 | 上流 (6 節) |  |  |
| R2 | SRP（クラスの形） | SRP (class shape) | SHOULD | コード | 上流 |  |  |
| R2 | OCP（Open-Closed Principle / 開放閉鎖原則） | OCP (Open-Closed Principle) | SHOULD | 両方 | 上流 |  |  |
| R2 | LSP（Liskov Substitution Principle / リスコフ置換原則） | LSP (Liskov Substitution Principle) | SHOULD | コード | 上流 |  |  |
| R2 | ISP（Interface Segregation Principle / インターフェース分離原則） | ISP (Interface Segregation Principle) | SHOULD | 両方 | 上流 |  |  |
| R2 | DIP（Dependency Inversion Principle / 依存性逆転原則）・Testability | DIP (Dependency Inversion Principle) and Testability | SHOULD | 両方 | 上流 |  |  |
| R2 | DRY（Don't Repeat Yourself / 繰り返しを避ける） | DRY (Don't Repeat Yourself) | MUST | コード | 上流 (6 節) |  |  |
| R2 | DRY（重複と定数） | DRY (duplication and constants) | SHOULD | コード | 上流 |  |  |
| R2 | 最小構成との比較（Minimal Comparison） | Comparison with the Minimum Configuration (Minimal Comparison) | MUST | 仕様書 | 5.2 |  |  |
| R2 | SoC（Separation of Concerns / 関心の分離） | SoC (Separation of Concerns) | MUST | 両方 | 上流 |  |  |
| R2 | SLAP（Single Level of Abstraction Principle / 単一抽象レベル原則） | SLAP (Single Level of Abstraction Principle) | MUST | コード | 上流 |  |  |
| R2 | POLA（Principle of Least Astonishment / 最小驚き原則） | POLA (Principle of Least Astonishment) | MUST | コード | 上流 |  |  |
| R2 | PIE（Program Intently and Expressively / 意図を明確に表現する） | PIE (Program Intently and Expressively) | MUST | コード | 上流 |  |  |
| R2 | CA（Clean Architecture / クリーンアーキテクチャ / レイヤードアーキテクチャ）・Dependency Direction・SDP（Stable Dependencies Principle） | CA (Clean Architecture / Layered Architecture), Dependency Direction, SDP (Stable Dependencies Principle) | MUST | 両方 | 5.2 |  |  |
| R2 | コンポーネント境界 | Component Boundaries | MUST | 両方 | 5.2 |  |  |
| R2 | キャッシュ方針 | Cache Policy | MUST | 両方 | 5.2 |  |  |
| R2 | 互換性とバージョン（Compatibility） | Compatibility and Versions (Compatibility) | MUST | 両方 | 5.2 |  |  |
| R2 | ビルドのバージョン | Build Versions | MUST | コード | 5.2 |  |  |
| R2 | ビルドのバージョンの形式 | Format of build versions | SHOULD | コード | 5.2 |  |  |
| R2 | KISS（Keep It Simple, Stupid / シンプルに保つ） | KISS (Keep It Simple, Stupid) | SHOULD | コード | 上流 |  |  |
| R2 | YAGNI（You Aren't Gonna Need It / 必要になるまで作らない） | YAGNI (You Aren't Gonna Need It) | SHOULD | 両方 | 上流 |  |  |
| R2 | デザインパターン（使う条件） | Design Patterns (conditions of use) | SHOULD | 両方 | 5.2 |  |  |
| R2 | デザインパターン（シングルトン） | Design Patterns (singletons) | SHOULD | コード | 上流 |  |  |
| R2 | LoD（Law of Demeter / デメテルの法則 / 最小知識の原則） | LoD (Law of Demeter / Principle of Least Knowledge) | SHOULD | コード | 上流 |  |  |
| R2 | CQS（Command-Query Separation / コマンド・クエリ分離） | CQS (Command-Query Separation) | SHOULD | コード | 上流 |  |  |
| R2 | Prompt Engineering | Prompt Engineering | SHOULD | 両方 | 5.2 |  |  |
| R3 | エラーハンドリング（Error Propagation） | Error Handling (Error Propagation) | MUST | コード | 5.2 |  |  |
| R3 | エラーメッセージ | Error Messages | MUST | コード | 5.2 |  |  |
| R3 | ログと観測 | Logging and Observability | MUST | コード | 5.2 |  |  |
| R3 | 防御的プログラミング | Defensive Programming | MUST | コード | 5.2 |  |  |
| R3 | 境界とインデックス | Boundaries and Indexes | MUST | コード | 上流 |  |  |
| R3 | 資源の生存期間（Resource Lifecycle） | Resource Lifetime (Resource Lifecycle) | MUST | コード | 5.2 |  |  |
| R3 | 時刻 | Time | MUST | コード | 5.2 |  |  |
| R3 | Null Trap（null の罠） | Null Trap | MUST | 両方 | 5.2 (6 節) |  |  |
| R3 | Null Trap の書き方 | Null Trap: Writing Data Elements with No Value | SHOULD | 両方 | 5.2 |  |  |
| R3 | コメント（種類） | Comments (Kinds) | MUST | コード | 5.2 |  |  |
| R3 | コメント（Why と言い換え） | Comments (Why and restating) | MUST | コード | 上流 |  |  |
| R3 | コメント（Spec） | Comments (Spec) | MUST | コード | 5.2 |  |  |
| R3 | コメント（Temporary） | Comments (Temporary) | MUST | コード | 上流 |  |  |
| R3 | コメント（Unimplemented と Provisional） | Comments (Unimplemented and Provisional) | MUST | 両方 | 5.2 |  |  |
| R3 | コメント（Summary） | Comments (Summary) | SHOULD | コード | 上流 |  |  |
| R4 | デッドロック（Concurrency Safety） | Deadlock (Concurrency Safety) | MUST | 両方 | NA | NA | 5.3: 単一スレッドで、ロックも DB も無い |
| R4 | レースコンディション（Concurrency Safety） | Race Condition (Concurrency Safety) | MUST | 両方 | 5.2 |  |  |
| R4 | グリッチ（Concurrency Safety） | Glitch (Concurrency Safety) | MUST | 両方 | 5.2 |  |  |
| R4 | ステートマシン（命名） | State Machine (Naming) | MUST | 両方 | 上流 |  |  |
| R4 | ステートマシン（状態の定義） | State Machine (Defining States) | MUST | 両方 | 上流 (6 節) |  |  |
| R4 | ステートマシン（履歴擬似状態） | State Machine (History pseudostates) | MUST | 両方 | 上流 |  |  |
| R4 | ステートマシン（処理とタイマー） | State Machine (Actions and Timers) | MUST | 両方 | 上流 |  |  |
| R4 | ステートマシン（複数のステートマシン） | State Machine (Multiple State Machines) | MUST | 両方 | 5.2 |  |  |
| R4 | ステートマシン（状態遷移表とテスト） | State Machine (State Transition Tables and Tests) | MUST | 両方 | 5.2 |  |  |
| R4 | ステートマシン（状態遷移表の形式） | State Machine (Format of the State Transition Table) | SHOULD | 仕様書 | 上流 |  |  |
| R4 | ステートマシン（故障時） | State Machine (Faults) | MUST | 両方 | 上流 |  |  |
| R4 | ステートマシン（実装） | State Machine (Implementation) | SHOULD | コード | 5.2 |  |  |
| R5 | アルゴリズム・データ構造 | Algorithms and Data Structures | MUST | 両方 | 5.2 |  |  |
| R5 | データベース・I/O | Database and I/O | SHOULD | 両方 | 5.2 |  |  |
| R5 | メモリ・リソース（Resource Efficiency） | Memory and Resources (Resource Efficiency) | MUST | コード | 上流 |  |  |
| R5 | ネットワーク・フロントエンド | Network and Frontend | SHOULD | コード | 5.2 |  |  |
| R6 | 独立性 | Independence | MUST | コード | 上流 |  |  |
| R6 | 網羅 | Coverage | MUST | 両方 | 5.2 |  |  |
| R6 | テストの名前 | Test names | MUST | コード | 上流 |  |  |
| R6 | Gherkin | Gherkin | MUST | 仕様書 | 上流 |  |  |
| R6 | テスト記録と `@manual` | Test records and `@manual` | MUST | 両方 | 5.2 |  |  |
| R7 | 純粋性の分類（Pure / Semi-pure-immutable / Semi-pure-mutable / Non-pure） | Purity Classification (Pure / Semi-pure-immutable / Semi-pure-mutable / Non-pure) | MUST | コード | 上流 |  |  |
| R7 | 計算ロジックの純粋性（functional core / imperative shell） | Purity of Calculation Logic (functional core / imperative shell) | MUST | 両方 | 上流 |  |  |
| R7 | 外部読取の引き上げ | Lifting External Reads | SHOULD | コード | 上流 |  |  |
| R7 | 収集と処理の分離（Collect-Process Separation / State Transition） | Separation of Collection and Processing (Collect-Process Separation / State Transition) | MUST | 両方 | 上流 |  |  |
| R7 | 純粋側クラスの不変性（Immutability） | Immutability of Pure-Side Classes (Immutability) | MUST | コード | 上流 |  |  |
| R7 | `@purity` タグ | `@purity` Tag | MUST | コード | 上流 |  |  |
| R7 | 構造の分離（並び順） | Structural Separation (order) | SHOULD | コード | 上流 |  |  |
| R7 | 構造の分離（状態と計算） | Structural Separation (state and calculation) | SHOULD | コード | 上流 |  |  |
| R7 | 構造の分離（ファイル） | Structural Separation (files) | SHOULD | コード | 上流 |  |  |
| R7 | 失敗の表現 | Failure Representation | SHOULD | コード | 上流 |  |  |
| R8 | 秘密情報 | Secrets | MUST | コード | 上流 |  |  |
| R8 | 入力と注入 | Input and Injection | MUST | コード | 5.2 |  |  |
| R8 | 認証と認可（Least Privilege: Principle of Least Privilege） | Authentication and Authorization (Least Privilege: Principle of Least Privilege) | MUST | 両方 | 5.2 |  |  |
| R8 | 依存と OSS | Dependencies and OSS | MUST | コード | 上流 |  |  |
| A.3 | 仕様が決めていない振る舞い | Behavior the spec does not decide | MUST | 両方 | 5.2 |  |  |

---

## 8. 報告の形

報告は次の順に書く。

1. **対象と基準のバージョン**: worktree・ブランチ・差分の範囲。本書を含むコミット。何回目のレビューか。
2. **判定**: 合格 / 不合格。重大度ごとの指摘の数 (差分が生んだ指摘と、前からの違反の指摘を分ける)。
3. **自分で流した結果**: 2 節の T1〜T6 の表 (数と所要時間)。
4. **特に見る行**: 6 節の行と、頼み文が足した行の結果を 1 行ずつ。
5. **指摘**: 重大度の順に、上流の付録 A.1 の列 (ID / 重大度 / チェックリストの行 / 所 / 内容 / 対応 / 状態) で書く。指摘ごとに次も書く。
   - 起きる場面
   - 確かめ方 (再現・実測)
   - 直し方の案と推奨
   - 差分が生んだ指摘か、前からの違反か
6. **チェックリスト**: 7 節の表に Verdict と Remark を書いたもの。仕様 5.16 の設計原則の表の全行の判定と根拠 (5.4)。
7. **台帳**: 足す行 (新しい据置き・受容) と、改める行 (修正済みにして閉じる行、期限を過ぎた据置き、見直す条件を満たした受容) の一覧。
8. **確かめて問題が無かったこと**: 主なもの。
9. **参考**: 基準の行を名指せない気づき。
10. **裁定が要ること**: 調整役に聞くこと (オーナーの裁定が要る、MUST の行の据置きと受容、High の受容を含む)。案と推奨を付ける。

---

## 付録 A: 頼み文のひな形

調整役がレビューを頼むときの文。`<...>` を埋める。

```text
<機能の名前> のレビューを頼む。基準は spec/grsmd_review_standards_ja.md (以下、基準。バージョン: <基準を含むコミット>) に従う。

- 対象: <worktree> の <ブランチ>。差分は <基点のコミット> から <範囲>。
- 何回目か: レビュー全体の <n> 回目 (初めのレビュー = 1 回目。3 回目でも FAIL なら、調整役がオーナーに伝える)。2 回目以降なら、前回の報告: <場所>。
- 合意: <合意書の場所と項目の範囲>
- 裁定: <裁定の一覧>
- 実装の報告: <場所>
- 指摘の台帳: spec/review_findings_ja.md (差分が触れない行は、前の判定と台帳の RVF で判定する。基準の 1.3)
- 全体を確かめるレビューか (基準の 1.3): <はい / いいえ>
- 特に見る行: 基準の 6 節の 6 行と、次の行。
  - R3 コメント（Why と言い換え）: 差分が足した・改めた `Why` は、理由を述べるか (Yes / No)
  - R3 コメント（Summary）: 差分の `Summary` は要るか。名前・型・本体だけで、正常・準正常・異常の振る舞いを全部言えるなら要らない (Yes / No)
  - R3 コメント（Why と言い換え）: 差分のコメントは、次のコードの言い換えや仕様の写しでないか (Yes / No)
  - R3 コメント（Unimplemented と Provisional）: 差分の止まる選択 (上流の用語の節) に `Provisional` を付けていないか (Yes / No)
  - NDD 名前の候補と確かめ: 差分が足した内部の名前を、文脈を渡さない AI に名前だけ見せて意図を書かせ、仕様の意図と食い違わないか (上流の付録 A.2 の敵対的レビュー。Yes / No)
  - <行の名前>: <差分で見ること>
- 自分で流すもの: 基準の 2 節の T1〜T6。
- してはいけないこと: ファイルの書き込み (報告のファイル、試験とビルドの出力を除く。ビルドの後の docs/index.html は戻す)、コミット・push・マージ、外部への通信 (同意のダイアログの確かめを除く)。
- 報告の置き場: <場所>。形は基準の 8 節。書いたら、判定と指摘の要点を調整役に送って待つ。
- 裁定が要ることは、オーナーではなく調整役に聞く。
```

---

## 付録 B: 変更履歴

| 日付 | 上流のコミット | 変更 |
| --- | --- | --- |
| 2026-10-24 | `aca2204` | 初版。上流の 70 行のうち、41 行をそのまま採り、24 行を読み替え、5 行を NA とした。GRSMD 固有の G1〜G12 を足した。合格の決まり: すべて直す、既知の制限として閉じるには裁定が要る、基準の行を名指す、レビュー全体の 3 回目の FAIL でオーナーに伝える |
| 2026-10-24 | `63e6fdc` | 上流の追従。上流は R2 の略語の観点 17 個を「略語（English full name / 日本語の名）」の形にし、R1 の行を「要求の記法（EARS: Easy Approach to Requirements Syntax）」にした (本文の見出し 17 か所とチェックリストの 18 行。ほかの文は変わらない)。写しを取り直し、この文書の観点の名を上流のチェックリストと同じ文字にそろえた (括弧も全角に)。行の扱い (そのまま 41・読み替え 24・NA 5) は変えない |
| 2026-10-24 | `63e6fdc` | 1 回目のレビュー (High 2・Medium 10・Low 20) の直し (裁定待ちの 4 件を除く)。行の呼び方の決まり (略してよい行、英語の名、章だけで呼ばない、G 行と仕様の G-xx の区別)、追従で改める所の一覧。G3・G4・G5・G6・G10・G11 を広げ、G13 (作りの規約) を足した。R2 プロンプト工学・R5 データベース・I/O・R8 認証と認可を NA から読み替えに移した (そのまま 41・読み替え 27・NA 2)。読み替えの事実の誤りと抜けを直した (R1 の 3 行、R2 CA、R2 キャッシュ方針、R3 の 4 行、R6 Gherkin、R8 入力と注入)。6 節に確かめ方の列、7 節に英語の名の列を足した。付録 A の回数の書き方、基準の版、報告の返し方 |
| 2026-10-24 | `63e6fdc` | オーナーの裁定 3 件を反映した。SHOULD の行も外れていれば FAIL (1.3、5 節)。e2e は retry で通れば合格、2 回とも落ちれば失敗 (2 節 T3)。図と表を 1 つの原稿から作らないことを仕様 11-b に既知の制限として書き、G9 を今の作りに合わせ、R4 状態機械を読み替えに移した (そのまま 40・読み替え 28・NA 2) |
| 2026-10-24 | `63e6fdc` | オーナーの裁定 (Q1): R2 互換性と版は NA のまま、理由の文を正した (.md に書いてあるとおりに描き、版を持つ自前の形式が無い)。NA を外す例に「.md に GRSMD だけが分かる印を書いて読み戻す機能を足す」を足した |
| 2026-10-24 | `63e6fdc` | 2 回目のレビューの直し。G13 の注入を外部のライブラリに限り、クラスどうしの依存は仕様 3.2・5.16 のとおりとした (確かめ方を足した)。追従で改める一覧に TODO.md とコード・試験の中の行の名を足した。英語版の版の説明を正した |
| 2026-10-29 | `63e6fdc` | T4 の gzip の上限を 1,460 kB から 1,480 kB に改めた。出典: オーナーの裁定 2026-10-26 (GitHub 連携) で 1,470 kB、.md 以外の編集の裁定 NE-29 (2026-10-29) で 1,480 kB。NE-29 は、この機能を入れるときに上げるとした (作ってから測り、1,480 kB を超えるならもう一度聞く) |
| 2026-10-29 | `63e6fdc` | T4 の gzip の上限を 1,480 kB から 1,490 kB に改めた。出典: オーナーの裁定 NE-33 (2026-10-29)。.md 以外の編集に develop `2103868` を取り込むと 1,480 kB を超え、NE-32 のヘルプの 1 文も入れるため |
| 2026-10-30 | `63e6fdc` | T4 の gzip の上限を 1,490 kB から 1,510 kB に改めた。出典: オーナーの裁定 D38 (2026-10-30、GitHub 連携)。GitHub 連携に develop `250192d` を取り込むと 1,489.88 kB で、ヘルプの GitHub の編集の方法の層 (約 +9.6 kB) と監査の直しの beta3 の分 (最大 +2.5 kB) を入れると約 1,502 kB になるため。レビューの直しに約 8 kB 残る |
| 2026-11-15 | `7015aa4` | 上流の追従 (オーナーの裁定 JGQA 問 B1 = a。上流のバージョン `20261108T161004Z`)。写しを置き換えた。上流のチェックリストは 70 行から 90 行になった (足した 21 行: NDD 5、R2 デザインパターン 2、R3 コメント 5、R4 ステートマシン 9。消えた 1 行: R4 状態機械)。行の扱いを、そのまま 40・読み替え 28・NA 2 から、そのまま 52・読み替え 36・NA 2 にした。名の変わった行: R2 Naming → R2 Naming（設計とコードの命名規約）、R2 互換性と版 → R2 互換性とバージョン、R2 ビルドの版 → R2 ビルドのバージョン。R1 要求の記法の Level は SHOULD から MUST (1.3 により合否は変わらない)。R2 Naming の読み替えを JGQA 問 N4 = a に合わせた。R3 コメントの行に、試験のコードも当てる注 (JGQA 問 N2) を足した。6 節の行を R4 ステートマシン（状態の定義）にした。R4 グリッチの読み替えの節を「11-c〜11-f」から「11-c 以降」に改めた (仕様は 11-g と 11-h を足していた)。0 節に括弧つきの行の略し方と上流のバージョンを足した。5.4 を上流の重大度の表の作り直し (開発方式の段を除いた)、記録の場所と役の名の置き換えに合わせた。語「版」を「バージョン」に、語「状態機械」を「ステートマシン」にそろえた (この表の前の行は記録なので改めない)。BOSS の決定 3 件 (2026-11-15) を反映した: 重大度は 1.1 のまま (理由を 1.1 に書いた)、裁定で閉じた行の Verdict は NA (1.3、7 節、5.4)、仕様と試験仕様の「版」は段階 F でそろえる (`TODO.md`)。1 回目のレビュー (Low 5 件) の直し: R4 ステートマシン（履歴擬似状態）を 5.2 の読み替えに移した (使えば FAIL、裁定で閉じたら NA)。1.3 と 7 節に、読み替えに取り込んだ裁定の行は読み替えで判じること、「当たらない」の NA を残すことを足した。「版」と「バージョン」の組を仕様の既知の制限に書き、5.1 の注で NDD 用語集の閉じ方を書いた。0 節の手順 5 に起動役の仕様の頭書きを足した |
| 2026-11-15 | `7015aa4` | 段階 C (コメントの lint) での BOSS の決定 (2026-11-15) を反映した。5.2 の「R3 コメント（種類）」に、JSDoc のタグ `@typedef`・`@template` と、種類の決まりの外に置く道具の指示のコメント (例: `// @vitest-environment node`) を足し、機械の項目を仕様 5.16.3 の lint (AT-CMT) に結んだ (計画 6.4)。付録 A の「特に見る行」に、AI が Yes / No で判じる R3 コメントの 3 項目 (`Why` が理由を述べるか、`Summary` が要るか、言い換えや写しでないか) を足した。1 回目のレビューの L4 の BOSS の決定 (2026-11-15) で、5.2 の「R3 コメント（Spec）」の ID に試験仕様の ID (AT / PRT) を足した |
| 2026-12-13 | `7015aa4` | T4 の gzip の上限を 1,510 kB から 1,610 kB に改めた。出典: オーナーの裁定 JGQA 問 S3 = a (中の辞書、上限 1,610 kB) と Z1 = a (スペルチェッカーが入る時に上げる)、2026-12-12。スペルチェッカーの辞書が約 +89 kB を足すため (仕様 5.22) |
| 2026-12-13 | `7015aa4` | 5.1 の「NDD 用語集」の注を改めた。語「版」と「バージョン」の組の既知の制限を閉じ、NA の扱いを外した。出典: オーナーの裁定 JGQA 問 Z2 = a (画面のヘルプと README も「バージョン」と「開発ビルド」にする)。R3 時刻の行の「開発版」を「開発ビルド」に改めた |
| 2026-12-14 | `93c36d6` | 上流の追従 (上流のバージョン `20261213T150146Z`、main の merge `d4ae5fd`、タグ `v0.36`)。写しを置き換えた。上流のチェックリストは 90 行から 104 行になった (MUST 76・SHOULD 28。行の対応は台帳の付録)。行の扱いを、そのまま 52・読み替え 36・NA 2 から、そのまま 60・読み替え 43・NA 1 にした。R2 互換性とバージョンを NA から読み替えに移した (上流が NA を非該当だけに限り、文字色の span を保存の形式の一部と見たため)。合格の決まりを上流の新しい決まりに合わせた: NA は非該当だけ (裁定で閉じた行の NA と、差分が触れない行の NA をやめた)、指摘の対応は修正済み・据置き・受容、前からの違反も FAIL にして台帳の `RVF` で追う、重大度は上流の「基準に照らすと」の軸を下げずに GRSMD の被害の表を足す (オーナーの裁定 JGQA 問 V1 改 = c)。R1 ユースケース品質と R6 Gherkin は、ユースケースを書くまでオーナーが承認した受容とする (オーナーの裁定 JGQA 問 V8 = a)。差分が生んだ指摘は、今までどおり Low も含めてすべて直す。指摘の台帳 `review_findings_ja.md` を足した (オーナーの裁定 JGQA 問 V2 = a)。0 節の行の呼び方を新しい名に合わせ、ID の番号の決まりを足した。5.2 の読み替えから、上流の本文が使わなくなった章番号 (「Ch5.x」) と、前の裁定を取り込んだ行の読み替え (R1 要求の記法と仕様 5.16 の EARS の意図した逸脱、R4 ステートマシン（状態遷移表の形式）と仕様 11-b の既知の制限、R4 ステートマシン（履歴擬似状態）の NA) を除き、5.1 の注に前からの違反として書いた。6 節を 6 行にした (DRY の 2 行がまとまり、OKPN と OMPV が NDD へ移った)。5.4 の消えた上流の節の名 (レビュー指摘対応ルール、設計原則の索引、記録要求、再レビュー時の動作) を、重大度の節と付録 A.1 に引き直した。7 節に「対象」の列を足した。付録 A の特に見る行に、R3 コメント（Unimplemented と Provisional）と NDD 名前の候補と確かめの 2 項目を足した。仕様 5.16 の設計原則の表は、上流のとおり全行を判定する。差分が触れない行は、全体を確かめたレビューの判定を引き継ぐ (1.3)。文書を指す語を「この文書」から「本書」に改めた (付録 B の前の行は記録なので改めない) |
| 2026-12-14 | `93c36d6` | 段階 U2 (lint の追従) での BOSS の決定 (2026-12-14) を反映した。5.1 の「R1 文の規則（仕様書の全章）」の注と、5.2 の「R3 コメント（Unimplemented と Provisional）」の読み替えに、機械で判じる項目を見る lint (仕様 5.16.4 の AT-SNT、仕様 5.16.3 の AT-CMT-10) を書いた。日本語の指示代名詞は、機械で数えず、レビュー役が判じる |
| 2026-12-14 | `93c36d6` | 段階 U3 (テスト記録と `@manual`) を反映した。5.2 の「R6 テスト記録と `@manual`」の読み替えから前からの違反の注を外し、仕様の 1.8 (テストの方針) と、試験仕様 v2.63 で結果の欄をテスト記録へ移したことを書いた。出典: オーナーの裁定 JGQA 問 V5 = a |
| 2026-12-20 | `93c36d6` | 正式版の前のレビューの H4 の直し。段階 U5 (機械が読む原本、ヘルプの分割) の後の事実に合わせて、5.1 の「NDD 機械が読む原本」の注と、5.2 の同じ行の読み替えを改めた。行の扱いと数は変えない |
| 2026-12-22 | `93c36d6` | 仕様の書き方の直し (指摘の台帳の RVF-31・62・69) の後の事実に合わせて、5.1 の「R1 要求の記法（EARS）」の注と、5.2 の「R3 コメント（Unimplemented と Provisional）」「R4 ステートマシン（状態遷移表とテスト）」の読み替えを改めた。行の扱いと数は変えない |
| 2026-12-23 | `93c36d6` | T4 の gzip の上限を 1,610 kB から 1,620 kB に改めた。出典: オーナーの裁定 JGQA 問 SZ1 = a (2026-12-23)。統合の枝が 1,607.66 kB (2026-12-22 の実測) で、正式版までに約 6〜8 kB が増える見込み (推測) のため |
| 2026-12-23 | `93c36d6` | 画面の文と名前の原本 (指摘の台帳の RVF-10・13・14) の後の事実に合わせて、5.1 の「NDD 機械が読む原本」の注と、5.2 の「NDD 機械が読む原本」「NDD 文言 ID」「R3 エラーメッセージ」の読み替えを改めた。図と表を原本から作る形 (RVF-16・71) に合わせて、5.1 の「R4 ステートマシン（状態遷移表の形式）」の注を改めた。行の扱いと数は変えない |
| 2026-12-26 | `93c36d6` | オーナーの裁定 JGQA 問 RC1 = a・RC2 = a (2026-12-26) を反映した。5.2 の「R2 Naming」の読み替えを、今ある名前にも、層ごとの名の規則まで当てる形に改め、「今の名前は監査で不適切と判じた物だけを改める」の但し書き (問 N4 = a) を終えた。1.2 に、MUST の行の違反を残す時はオーナーの裁定が要ること (重大度によらない) と、暫定の読み替え・据置き・受容に終わる条件を書くこと、終わる条件を過ぎた物を差し戻すことを足した。1.3 に 5 つ目の条件を足し、1.4・2 節の e2e の失敗・5.2 の前書き・5.4・8 節を合わせた。2 節は、develop でも落ちる e2e を参考に回せる決まりをやめた。行の扱いと数は変えない |
| 2026-12-26 | `93c36d6` | 5.1 の「R1 文の規則（仕様書の全章）」の、「その場編集」の注を改めた。仕様の用語集に行が入ったため (指摘の台帳の RVF-25、オーナーの裁定 JGQA 問 GL8 = a)。行の扱いと数は変えない |
| 2026-12-26 | `93c36d6` | オーナーの裁定 JGQA 問 SW1 = b (2026-12-26) で直す総点検の結果に合わせて、5.2 の「R2 CA」の読み替えを改めた。前の仕様 3.1 の凡例は、層を「DOM に触れるか」で決め、上流の「本質の物は中心の層、手段の物は外周の層」より緩かった。0 節の「改訂の行」の所を、変更の履歴のファイルに改めた。行の扱いと数は変えない |
| 2026-12-26 | `93c36d6` | オーナーの裁定 JGQA 問 UC1 = a・DX1 = a (2026-12-26) を反映した。「R1 ユースケース品質」を 5.1 から 5.2 へ移し、画面だけの操作 6 つの例外を書いた。5.2 の「R4 ステートマシン（複数のステートマシン）」の読み替えに、保存の出来事を直に渡す 10 か所の例外を足した。どちらも終わる条件を持つ。行の扱いを、そのまま 60・読み替え 43・NA 1 から、そのまま 59・読み替え 44・NA 1 にした |
| 2027-01-01 | `93c36d6` | T4 の gzip の上限を 1,620 kB から 1,660 kB に改めた。出典: オーナーの裁定 JGQA 問 SZ2 = a (2026-12-28、1,640 kB) と問 SZ3 (2026-12-29、1,660 kB)。行の扱いと数は変えない |
