# GRSMD 指摘の台帳 (RVF)

**日付:** 2026-12-14

## 0. 位置づけ

- 本台帳は、GRSMD のレビューの指摘のうち、据置きと受容にした指摘を 1 か所に持つ (オーナーの裁定 JGQA 問 V2 = a)。どの枝のレビューも、本台帳の `RVF` の ID を引き継ぐ。
- 決まりの正は [grsmd_review_standards_ja.md](grsmd_review_standards_ja.md) の 1 節 (重大度、対応と閉じ方、合格の条件) と、上流の付録 A.1 (レビュー指摘の対応) である。本台帳は、決まりを写さず、行の形だけを定める。
- 修正済みで閉じた指摘は、レビューの報告に残り、本台帳に行を持たない。ただし、本台帳の行を修正済みにしたときは、行を消さずに「対応」を「修正済み」に、「状態」を「閉じた」に改める。
- 前からの違反の `RVF` は、基準を `20261213T150146Z` に合わせた後の初めてのレビューが起こす (基準の 1.3)。基準を合わせた作業は行を起こさない。

## 1. 行の形

- ID: `RVF-<番号>`。番号は 1 から振り、前に 0 を詰めない。調整役が develop の台帳に行を足す時に振る (基準の 1.2)。番号を振り直さず、欠番を使い回さない。
- 列: 上流の付録 A.1 の記録の形式のとおり「ID / 重大度 / チェックリストの行 / 所 / 内容 / 対応 / 状態」。GRSMD は、後ろに「経緯」の列を足す。
  - 重大度: Critical / High / Medium / Low (基準の 1.1)。
  - チェックリストの行: 基準の 7 節の「章 + 観点の名」(例: 「R1 要求の書き方」)。
  - 所: ファイルと節か行 (例: `spec/grsmd_gen2_spec_ja.md` 2 章)。
  - 内容: 違反を 1〜2 文で書く。
  - 対応: 「修正済み」「据置き」「受容」のどれかで始め、上流の付録 A.1 の「『対応』の列に書くこと」を続ける。
    - 修正済み: 直した所。
    - 据置き: 理由、残る危険、直す期限 (例: 用語集の JSON を作る作業の merge)。
    - 受容: 理由、範囲。High は、承認した人 (オーナー) と承認の記録 (例: JGQA の問の ID) と、見直す条件。Medium と Low は、裁定した調整役と裁定の記録。
  - 状態: 「開いている」か「閉じた」。据置きは開いている。受容と修正済みは閉じた (High の受容は、見直す条件を満たしたら開き直す)。
  - 経緯: 起こしたレビュー (報告の場所と、報告の中の ID。例: H1) と、改めたレビュー。
- 並び: ID の順。

## 2. ひな形

行を足すときは、次の形を写して `<...>` を埋める。

```text
| RVF-<番号> | <重大度> | <章 + 観点の名> | <ファイルと節> | <違反を 1〜2 文> | 据置き: <理由>。残る危険: <危険>。期限: <段階の merge> | 開いている | <報告の場所>、<報告の中の ID> |
| RVF-<番号> | High | <章 + 観点の名> | <ファイルと節> | <違反を 1〜2 文> | 受容: <理由>。範囲: <範囲>。承認: オーナー (<JGQA の問の ID>)。見直す条件: <条件> | 閉じた | <報告の場所>、<報告の中の ID> |
| RVF-<番号> | <Medium か Low> | <章 + 観点の名> | <ファイルと節> | <違反を 1〜2 文> | 受容: <理由>。範囲: <範囲>。裁定: 調整役 (<裁定の記録>) | 閉じた | <報告の場所>、<報告の中の ID> |
| RVF-<番号> | <重大度> | <章 + 観点の名> | <ファイルと節> | <違反を 1〜2 文> | 修正済み: <直した所> (前の対応: <据置きか受容>) | 閉じた | <起こした報告>、<確かめた報告> |
```

## 3. 指摘

| ID | 重大度 | チェックリストの行 | 所 | 内容 | 対応 | 状態 | 経緯 |
| --- | --- | --- | --- | --- | --- | --- | --- |

---

## 付録: 上流の基準の版ごとの行の対応

- 比べた版:
  - 新しい版: gr-sw-maker の main、`process-rules/review-standards-ja.md` と `-en.md`、コミット `93c36d6` (merge `d4ae5fd`、タグ `v0.36`)、バージョン `20261213T150146Z`。チェックリスト 104 行 (MUST 76・SHOULD 28)。
  - 11-23 の版: チーム T がオーナーの確定の後に各チームへ配った写し、バージョン `20261123T131438Z`。main に入らなかった。チェックリスト 99 行 (MUST 74・SHOULD 25)。
  - 7015aa4 の版: GRSMD が 2026-11-15 から 2026-12-14 まで使った写し、バージョン `20261108T161004Z`。チェックリスト 90 行 (MUST 63・SHOULD 27)。
- 下の表は、新しい版のチェックリストの行ごとに 1 行を持ち、前の 2 つの版の行 (無い行は「—」) を並べる。末尾に、新しい版で消えた行を置く。
- 新しい版は、すべての行で、前の版の「確認項目」の列 (7015aa4 は文、11-23 は箇条書き) を 1 つの「問い」の列にし、「対象」の列を足した。「差」の列は、名・章・Level・中身の主な変化だけを書き、変化を入れた版を「11-23 で」「11-23 の後に」と書き分ける。「11-23 の後」の変化は、チーム T が 11-23 の版と新しい版の間に出した版で入った。「名と Level は同じ」だけの行は、問いの文の書き直しのほかに、中身の変化を持たない。
- 前からの違反の `RVF` を起こす初めてのレビューは、下の表で、7015aa4 の版に無かった行と Level を上げた行から確かめてよい。

| # | 新しい行（章 観点） | 英語の名 | Level | 対象 | 11-23 の行（Level） | 7015aa4 の行（Level） | 差 |
| ---: | --- | --- | :---: | --- | --- | --- | --- |
| 1 | NDD NEIM（Name Explaining Its Meaning / 名は体を表す） | NEIM (Name Explaining Its Meaning) | MUST | 両方 | NDD NEIM（Name Explaining Its Meaning / 名は体を表す）（MUST） | NDD NEIM（Name Explaining Its Meaning / 名は体を表す）（MUST） | 名と Level は同じ |
| 2 | NDD OKPN（One Kind Per Name / 1つの名前に1種類の値） | OKPN (One Kind Per Name) | MUST | 両方 | NDD OKPN（One Kind Per Name / 1つの名前に1種類の値）（MUST） | R2 OKPN（One Kind Per Name / 1つの名前に1種類の値）（MUST） | 7015aa4 の R2 から NDD へ移った（11-23 で移した） |
| 3 | NDD OMPV（One Meaning Per Value / 1つの値に1つの意味） | OMPV (One Meaning Per Value) | MUST | 両方 | NDD OMPV（One Meaning Per Value / 1つの値に1つの意味）（MUST） | R2 OMPV（One Meaning Per Value / 1つの値に1つの意味）（MUST） | 7015aa4 の R2 から NDD へ移った（11-23 で移した） |
| 4 | NDD 用語集 | Glossary | MUST | 仕様書 | NDD 用語集（NDD で重要となるレビュー観点）（MUST） | NDD 用語集（NDD の基本の考え方）（MUST） | 名の括弧を外した。「使わない言い換え」と日英の品詞をそろえる項目を足した（11-23 の後）。11-23 の「人が確かめた記録」の項目は「命名する人」へ移った |
| 5 | NDD 機械が読む原本 | Machine-readable sources | MUST | 仕様書 | NDD 機械が読む原本（NDD で重要となるレビュー観点）（MUST） | — | 11-23 で新設。11-23 の後に、JSON か DB で持つ境を「製品のコード 10,000 行」から「1 回読む分が AI の窓の約 1 割」に改め、外の規格が形式を定めるなら規格の名とバージョンを引く項目を足した |
| 6 | NDD 文言 ID | Wording IDs | MUST | 両方 | — | — | 新しい行（11-23 の後に新設） |
| 7 | NDD 変わりやすい名前の ID | IDs for names which change often | MUST | 両方 | — | — | 新しい行（11-23 の後に新設） |
| 8 | NDD 用語集の英語 | Glossary in English | SHOULD | 仕様書 | NDD 用語集と SSOT の形（NDD で重要となるレビュー観点）（SHOULD） | NDD 用語集と SSOT の形（NDD の基本の考え方）（SHOULD） | 新しい行（11-23 の後）。7015aa4 と 11-23 の「用語集と SSOT の形」の「英語を正とする」を分けた |
| 9 | NDD 機械が読む原本の JSON | Machine-readable sources in JSON | SHOULD | 仕様書 | NDD 用語集と SSOT の形（NDD で重要となるレビュー観点）（SHOULD） | NDD 用語集と SSOT の形（NDD の基本の考え方）（SHOULD） | 新しい行（11-23 の後）。7015aa4 と 11-23 の「用語集と SSOT の形」の「JSON から図・コード・テストケースを生成する」を分けた。11-23 の「10,000 行以下の見込みなら JSON で持つ」の境を「窓の約 1 割に収まる見込みでも」に改めた |
| 10 | NDD 命名する人 | Who does the naming | MUST | 両方 | — | — | 新しい行（11-23 の後に新設）。7015aa4 と 11-23 の「名前の選び方」は、人が決める項目を持たない |
| 11 | NDD 名前の候補と確かめ | Name candidates and checks | MUST | 両方 | NDD 名前の選び方（NDD: Naming Driven Development）（MUST） | NDD 名前の選び方（NDD）（MUST） | 名を改めた。AI が付けた名前を別の AI が確かめる（敵対的レビュー）項目を足した（11-23 の後） |
| 12 | NDD 仮の名前と一括置き換え | Provisional names and bulk replacement | MUST | 両方 | — | — | 新しい行（11-23 の後に新設） |
| 13 | NDD 改名 | Renaming | MUST | 両方 | NDD 改名（MUST） | — | 11-23 で新設。11-23 の後に、除く所（改名の履歴、変更の記録ほか）と、一括置き換えの道具を使う項目を足した |
| 14 | R1 要求構造品質 | Requirements structural quality | MUST | 仕様書 | R1 要求構造品質（MUST） | R1 要求構造品質（MUST） | 名と Level は同じ。上位の項目（目的、課題、目標）を観察で判定できる文で書く項目を足した（11-23 で足した） |
| 15 | R1 要求の書き方 | How requirements are written | MUST | 仕様書 | R1 要求の書き方（R1a）（MUST） | — | 11-23 で新設。名の括弧を外した |
| 16 | R1 要求の根拠 | Basis of requirements | SHOULD | 仕様書 | — | — | 新しい行（SHOULD。11-23 の後に新設） |
| 17 | R1 文の規則（仕様書の全章） | Sentence rules (all chapters of the spec) | MUST | 仕様書 | R1 文の決まり（仕様書の全章）（MUST） | — | 11-23 で新設。名を「文の決まり」から「文の規則」に改めた（11-23 の後） |
| 18 | R1 曖昧性の排除 | Eliminating ambiguity | MUST | 仕様書 | R1 曖昧性の排除（MUST） | R1 曖昧性の排除（MUST） | 名と Level は同じ |
| 19 | R1 受動態の排除 | Eliminating the passive voice | MUST | 仕様書 | R1 受動態の排除（MUST） | R1 否定形・受動態の排除（SHOULD） | 7015aa4 の SHOULD の 1 行を 11-23 で 2 つの MUST に分けた（受動態の側） |
| 20 | R1 否定形の扱い | Handling negatives | MUST | 仕様書 | R1 否定形の扱い（MUST） | R1 否定形・受動態の排除（SHOULD） | 7015aa4 の SHOULD の 1 行を 11-23 で 2 つの MUST に分けた（否定形の側）。否定形を使ってよい 2 つの場合を決めた |
| 21 | R1 仕様の重複・競合の排除 | Eliminating duplication and conflicts in the spec | MUST | 仕様書 | R1 仕様の重複・競合の排除（MUST） | R1 仕様の重複・競合の排除（MUST） | 名と Level は同じ。要求の間の依存を要求文の条件で書く項目を足した（11-23 で足した） |
| 22 | R1 トレーサビリティ | Traceability | MUST | 両方 | R1 トレーサビリティ（MUST） | R1 トレーサビリティ（MUST） | 名と Level は同じ。11-23 で、子が親の ID を持つこと、ID を振り直さないこと、漏れの数を 0 にすること、`// Spec:` を実装の単位とテストにだけ書くこと、ID 全体での一致を足した。11-23 の後に、ユースケースをすべての鎖に置く項目を足した |
| 23 | R1 要求の記法（EARS） | Requirements notation (EARS) | MUST | 仕様書 | R1 要求の記法（EARS: Easy Approach to Requirements Syntax）（MUST） | R1 要求の記法（EARS: Easy Approach to Requirements Syntax）（MUST） | 名の括弧を短くした。条件の語と組み合わせの順は 11-23 で足した。1 つの要求文に主な動詞 1 つ、応答ごとに要求を分けること、和文の「とき」「場合」の使い分けは 11-23 の後に足した |
| 24 | R1 異常系・準正常系の網羅 | Covering abnormal and semi-normal cases | MUST | 仕様書 | R1 異常系・準正常系の網羅（SHOULD） | R1 異常系・準正常系の網羅（SHOULD） | Level を SHOULD から MUST に上げた（11-23 の後）。故障でユースケースを終えられないときの扱いは 11-23 で、観点の「重複」は 11-23 の後に足した |
| 25 | R1 完全性の検証 | Checking completeness | MUST | 仕様書 | R1 完全性の検証（SHOULD） | R1 完全性の検証（SHOULD） | Level を SHOULD から MUST に上げた（11-23 の後） |
| 26 | R1 ユースケース品質 | Use Case Quality | MUST | 仕様書 | R1 ユースケース品質（R1c）（MUST） | — | 11-23 で新設。名の括弧を外した。ユースケースの無い仕様書も FAIL にし、NA にしない（11-23 の後） |
| 27 | R2 Naming（設計とコードの命名規約） | Naming — Naming Rules for Design and Code | MUST | 両方 | R2 Naming（設計とコードの命名規約）（MUST） | R2 Naming（設計とコードの命名規約）（MUST） | 名と Level は同じ。真偽の名の形（can / has / 三人称の動詞 / is）を決めた（11-23 の後） |
| 28 | R2 SRP（Single Responsibility Principle / 単一責任原則） | SRP (Single Responsibility Principle) | MUST | 両方 | R2 SRP（Single Responsibility Principle / 単一責任原則）（MUST）<br>R2 SRP（責務文）（MUST）<br>R2 SRP（上位の要素）（MUST） | R2 SRP（Single Responsibility Principle / 単一責任原則）（MUST）<br>R2 SRP（責務文）（MUST）<br>R2 SRP（上位の要素）（MUST） | 3 行を 1 行にまとめた |
| 29 | R2 SRP（クラスの形） | SRP (class shape) | SHOULD | コード | — | — | 新しい行（SHOULD。11-23 の後に新設） |
| 30 | R2 OCP（Open-Closed Principle / 開放閉鎖原則） | OCP (Open-Closed Principle) | SHOULD | 両方 | R2 OCP（Open-Closed Principle / 開放閉鎖原則）（SHOULD） | R2 OCP（Open-Closed Principle / 開放閉鎖原則）（SHOULD） | 名と Level は同じ |
| 31 | R2 LSP（Liskov Substitution Principle / リスコフ置換原則） | LSP (Liskov Substitution Principle) | SHOULD | コード | R2 LSP（Liskov Substitution Principle / リスコフ置換原則）（SHOULD） | R2 LSP（Liskov Substitution Principle / リスコフ置換原則）（SHOULD） | 名と Level は同じ |
| 32 | R2 ISP（Interface Segregation Principle / インターフェース分離原則） | ISP (Interface Segregation Principle) | SHOULD | 両方 | R2 ISP（Interface Segregation Principle / インターフェース分離原則）（SHOULD） | R2 ISP（Interface Segregation Principle / インターフェース分離原則）（SHOULD） | 名と Level は同じ |
| 33 | R2 DIP（Dependency Inversion Principle / 依存性逆転原則）・Testability | DIP (Dependency Inversion Principle) and Testability | SHOULD | 両方 | R2 DIP（Dependency Inversion Principle / 依存性逆転原則）・Testability（SHOULD） | R2 DIP（Dependency Inversion Principle / 依存性逆転原則）（SHOULD） | 7015aa4 から名に「・Testability」を足した（11-23 で足した） |
| 34 | R2 DRY（Don't Repeat Yourself / 繰り返しを避ける） | DRY (Don't Repeat Yourself) | MUST | コード | R2 DRY（1 か所）（MUST）<br>R2 DRY（公開面）（MUST） | R2 DRY（1 か所）（MUST）<br>R2 DRY（公開面）（MUST） | MUST の 2 行を 1 行にまとめ、略さない名を取った |
| 35 | R2 DRY（重複と定数） | DRY (duplication and constants) | SHOULD | コード | R2 DRY（Don't Repeat Yourself / 繰り返しを避ける）（SHOULD） | R2 DRY（Don't Repeat Yourself / 繰り返しを避ける）（SHOULD） | SHOULD の行の名を改めた（略さない名は MUST の行へ移った） |
| 36 | R2 最小構成との比較（Minimal Comparison） | Comparison with the Minimum Configuration (Minimal Comparison) | MUST | 仕様書 | R2 最小構成との比較（Minimal Comparison）（MUST） | R2 最小構成との比較（MUST） | 7015aa4 から名に「（Minimal Comparison）」を足した。ADR の番号を `ADR-000` から `ADR-0` に改めた |
| 37 | R2 SoC（Separation of Concerns / 関心の分離） | SoC (Separation of Concerns) | MUST | 両方 | R2 SoC（Separation of Concerns / 関心の分離）（MUST） | R2 SoC（Separation of Concerns / 関心の分離）（MUST） | 名と Level は同じ |
| 38 | R2 SLAP（Single Level of Abstraction Principle / 単一抽象レベル原則） | SLAP (Single Level of Abstraction Principle) | MUST | コード | R2 SLAP（Single Level of Abstraction Principle / 単一抽象レベル原則）（MUST） | R2 SLAP（Single Level of Abstraction Principle / 単一抽象レベル原則）（MUST） | 名と Level は同じ |
| 39 | R2 POLA（Principle of Least Astonishment / 最小驚き原則） | POLA (Principle of Least Astonishment) | MUST | コード | R2 POLA（Principle of Least Astonishment / 最小驚き原則）（MUST） | R2 POLA（Principle of Least Astonishment / 最小驚き原則）（MUST） | 名と Level は同じ |
| 40 | R2 PIE（Program Intently and Expressively / 意図を明確に表現する） | PIE (Program Intently and Expressively) | MUST | コード | R2 PIE（Program Intently and Expressively / 意図を明確に表現する）（MUST） | R2 PIE（Program Intently and Expressively / 意図を明確に表現する）（MUST） | 名と Level は同じ |
| 41 | R2 CA（Clean Architecture / クリーンアーキテクチャ / レイヤードアーキテクチャ）・Dependency Direction・SDP（Stable Dependencies Principle） | CA (Clean Architecture / Layered Architecture), Dependency Direction, SDP (Stable Dependencies Principle) | MUST | 両方 | R2 CA（Clean Architecture / クリーンアーキテクチャ / レイヤードアーキテクチャ）・Dependency Direction・SDP（Stable Dependencies Principle）（MUST） | R2 CA（Clean Architecture / クリーンアーキテクチャ / レイヤードアーキテクチャ）（MUST） | 7015aa4 から名に「・Dependency Direction・SDP」を足した（11-23 で足した） |
| 42 | R2 コンポーネント境界 | Component Boundaries | MUST | 両方 | R2 コンポーネント境界（MUST） | R2 コンポーネント境界（MUST） | 名と Level は同じ。要素の一覧（名前、責務、公開面、親の ID）と色分けを足した（11-23 で足した。NDD 図と表から移った） |
| 43 | R2 キャッシュ方針 | Cache Policy | MUST | 両方 | R2 キャッシュ方針（MUST） | R2 キャッシュ方針（MUST） | 名と Level は同じ |
| 44 | R2 互換性とバージョン（Compatibility） | Compatibility and Versions (Compatibility) | MUST | 両方 | R2 互換性とバージョン（Compatibility）（MUST） | R2 互換性とバージョン（MUST） | 7015aa4 から名に「（Compatibility）」を足した |
| 45 | R2 ビルドのバージョン | Build Versions | MUST | コード | R2 ビルドのバージョン（MUST） | R2 ビルドのバージョン（MUST） | 名と Level は同じ。推奨の 2 項目を新しい行「ビルドのバージョンの形式」へ移した |
| 46 | R2 ビルドのバージョンの形式 | Format of build versions | SHOULD | コード | — | — | 新しい行（SHOULD。11-23 の後に新設）。7015aa4 と 11-23 の「ビルドのバージョン」の推奨を行にした |
| 47 | R2 KISS（Keep It Simple, Stupid / シンプルに保つ） | KISS (Keep It Simple, Stupid) | SHOULD | コード | R2 KISS（Keep It Simple, Stupid / シンプルに保つ）（SHOULD） | R2 KISS（Keep It Simple, Stupid / シンプルに保つ）（SHOULD） | 名と Level は同じ |
| 48 | R2 YAGNI（You Aren't Gonna Need It / 必要になるまで作らない） | YAGNI (You Aren't Gonna Need It) | SHOULD | 両方 | R2 YAGNI（You Aren't Gonna Need It / 必要になるまで作らない）（SHOULD） | R2 YAGNI（You Aren't Gonna Need It / 必要になるまで作らない）（SHOULD） | 名と Level は同じ |
| 49 | R2 デザインパターン（使う条件） | Design Patterns (conditions of use) | SHOULD | 両方 | R2 デザインパターン（Design Patterns。使う条件）（SHOULD） | R2 デザインパターン（使う条件）（SHOULD） | 11-23 の名の括弧の「Design Patterns。」を外した（7015aa4 の名に戻った） |
| 50 | R2 デザインパターン（シングルトン） | Design Patterns (singletons) | SHOULD | コード | R2 デザインパターン（シングルトン）（SHOULD） | R2 デザインパターン（シングルトン）（SHOULD） | 名と Level は同じ |
| 51 | R2 LoD（Law of Demeter / デメテルの法則 / 最小知識の原則） | LoD (Law of Demeter / Principle of Least Knowledge) | SHOULD | コード | R2 LoD（Law of Demeter / デメテルの法則 / 最小知識の原則）（SHOULD） | R2 LoD（Law of Demeter / デメテルの法則 / 最小知識の原則）（SHOULD） | 名と Level は同じ |
| 52 | R2 CQS（Command-Query Separation / コマンド・クエリ分離） | CQS (Command-Query Separation) | SHOULD | コード | R2 CQS（Command-Query Separation / コマンド・クエリ分離）（SHOULD） | R2 CQS（Command-Query Separation / コマンド・クエリ分離）（SHOULD） | 名と Level は同じ |
| 53 | R2 Prompt Engineering | Prompt Engineering | SHOULD | 両方 | R2 Prompt Engineering（SHOULD） | R2 プロンプト工学（SHOULD） | 7015aa4 の名「プロンプト工学」を英語の名に改めた（11-23 で改めた） |
| 54 | R3 エラーハンドリング（Error Propagation） | Error Handling (Error Propagation) | MUST | コード | R3 エラーハンドリング（Error Propagation）（MUST） | R3 エラーハンドリング（MUST） | 7015aa4 から名に「（Error Propagation）」を足した |
| 55 | R3 エラーメッセージ | Error Messages | MUST | コード | R3 エラーメッセージ（MUST） | R3 エラーメッセージ（MUST） | 名と Level は同じ |
| 56 | R3 ログと観測 | Logging and Observability | MUST | コード | R3 ログと観測（MUST） | R3 ログと観測（MUST） | 名と Level は同じ |
| 57 | R3 防御的プログラミング | Defensive Programming | MUST | コード | R3 防御的プログラミング（MUST） | R3 防御的プログラミング（MUST） | 名と Level は同じ |
| 58 | R3 境界とインデックス | Boundaries and Indexes | MUST | コード | R3 境界とインデックス（MUST） | R3 境界とインデックス（MUST） | 名と Level は同じ |
| 59 | R3 資源の生存期間（Resource Lifecycle） | Resource Lifetime (Resource Lifecycle) | MUST | コード | R3 資源の生存期間（Resource Lifecycle）（MUST） | R3 資源の生存期間（MUST） | 7015aa4 から名に「（Resource Lifecycle）」を足した |
| 60 | R3 時刻 | Time | MUST | コード | R3 時刻（MUST） | R3 時刻（MUST） | 名と Level は同じ |
| 61 | R3 Null Trap（null の罠） | Null Trap | MUST | 両方 | R3 Null Trap（MUST） | R3 Null Trap（MUST） | 名に「（null の罠）」を足した。対象を保存・交換するデータと公開 API のデータ要素に絞り、書き方を新しい行「Null Trap の書き方」へ分けた（どれも 11-23 の後） |
| 62 | R3 Null Trap の書き方 | Null Trap: Writing Data Elements with No Value | SHOULD | 両方 | — | — | 新しい行（SHOULD。11-23 の後に新設）。「Null Trap」の書き方の項目を分けた |
| 63 | R3 コメント（種類） | Comments (Kinds) | MUST | コード | R3 コメント（種類）（MUST） | R3 コメント（種類）（MUST） | 名と Level は同じ。複数行のコメントで種類を最初の行にだけ書く項目を足した（11-23 で足した）。重大度は Medium（形式の MUST） |
| 64 | R3 コメント（Why と言い換え） | Comments (Why and restating) | MUST | コード | R3 コメント（Why と言い換え）（MUST） | R3 コメント（Why と言い換え）（MUST） | 名と Level は同じ |
| 65 | R3 コメント（Spec） | Comments (Spec) | MUST | コード | R3 コメント（Spec）（MUST） | R3 コメント（Spec）（MUST） | 名と Level は同じ |
| 66 | R3 コメント（Temporary） | Comments (Temporary) | MUST | コード | R3 コメント（Temporary）（MUST） | R3 コメント（Temporary）（MUST） | 名と Level は同じ |
| 67 | R3 コメント（Unimplemented と Provisional） | Comments (Unimplemented and Provisional) | MUST | 両方 | R3 コメント（Unimplemented と Provisional）（MUST） | — | 11-23 で新設。未決事項の ID の例を `OPQ` から `OPI` に改めた |
| 68 | R3 コメント（Summary） | Comments (Summary) | SHOULD | コード | R3 コメント（Summary）（SHOULD） | R3 コメント（Summary）（SHOULD） | 名と Level は同じ |
| 69 | R4 デッドロック（Concurrency Safety） | Deadlock (Concurrency Safety) | MUST | 両方 | R4 デッドロック（Concurrency Safety）（MUST） | R4 デッドロック（MUST） | 7015aa4 から名に「（Concurrency Safety）」を足した |
| 70 | R4 レースコンディション（Concurrency Safety） | Race Condition (Concurrency Safety) | MUST | 両方 | R4 レースコンディション（Concurrency Safety）（MUST） | R4 レースコンディション（MUST） | 7015aa4 から名に「（Concurrency Safety）」を足した |
| 71 | R4 グリッチ（Concurrency Safety） | Glitch (Concurrency Safety) | MUST | 両方 | R4 グリッチ（Concurrency Safety）（MUST） | R4 グリッチ（MUST） | 7015aa4 から名に「（Concurrency Safety）」を足した |
| 72 | R4 ステートマシン（命名） | State Machine (Naming) | MUST | 両方 | R4 ステートマシン（State Machine。命名）（MUST） | R4 ステートマシン（命名）（MUST） | 11-23 の名の括弧の「State Machine。」を外した（7015aa4 の名に戻った） |
| 73 | R4 ステートマシン（状態の定義） | State Machine (Defining States) | MUST | 両方 | R4 ステートマシン（状態の定義）（MUST） | R4 ステートマシン（状態の定義）（MUST） | 名と Level は同じ |
| 74 | R4 ステートマシン（履歴擬似状態） | State Machine (History pseudostates) | MUST | 両方 | R4 ステートマシン（履歴擬似状態。状態の定義）（MUST） | R4 ステートマシン（履歴擬似状態。状態の定義）（MUST） | 名の括弧の「。状態の定義」を外した（11-23 の後）。7015aa4 の「使うなら NA とし Remark に理由を書く」を、「避けられない理由を Remark に書いたときだけ使う」に改めた（11-23 で改めた） |
| 75 | R4 ステートマシン（処理とタイマー） | State Machine (Actions and Timers) | MUST | 両方 | R4 ステートマシン（処理とタイマー）（MUST） | R4 ステートマシン（処理とタイマー）（MUST） | 名と Level は同じ |
| 76 | R4 ステートマシン（複数のステートマシン） | State Machine (Multiple State Machines) | MUST | 両方 | R4 ステートマシン（複数のステートマシン）（MUST） | R4 ステートマシン（複数のステートマシン）（MUST） | 名と Level は同じ |
| 77 | R4 ステートマシン（状態遷移表とテスト） | State Machine (State Transition Tables and Tests) | MUST | 両方 | R4 ステートマシン（状態遷移表とテスト）（MUST） | R4 ステートマシン（状態遷移表と試験）（MUST） | 7015aa4 の「試験」を「テスト」に改めた（11-23 で改めた）。終わりの状態とイベントの組を交点から除いた |
| 78 | R4 ステートマシン（状態遷移表の形式） | State Machine (Format of the State Transition Table) | SHOULD | 仕様書 | R4 ステートマシン（状態遷移表の形。状態遷移表とテスト）（SHOULD） | R4 ステートマシン（状態遷移表の形。状態遷移表と試験）（SHOULD） | 名を「状態遷移表の形式」に改め、括弧の後ろの節の名を外した |
| 79 | R4 ステートマシン（故障時） | State Machine (Faults) | MUST | 両方 | R4 ステートマシン（故障時）（MUST） | R4 ステートマシン（故障時）（MUST） | 名と Level は同じ |
| 80 | R4 ステートマシン（実装） | State Machine (Implementation) | SHOULD | コード | R4 ステートマシン（実装。ステートマシンの基本の考え方・命名）（SHOULD） | R4 ステートマシン（実装。ステートマシンの基本の考え方・命名）（SHOULD） | 名の括弧の後ろの節の名を外した |
| 81 | R5 アルゴリズム・データ構造 | Algorithms and Data Structures | MUST | 両方 | R5 アルゴリズム・データ構造（MUST） | R5 アルゴリズム・データ構造（MUST） | 名と Level は同じ |
| 82 | R5 データベース・I/O | Database and I/O | SHOULD | 両方 | R5 データベース・I/O（SHOULD） | R5 データベース・I/O（SHOULD） | 名と Level は同じ |
| 83 | R5 メモリ・リソース（Resource Efficiency） | Memory and Resources (Resource Efficiency) | MUST | コード | R5 メモリ・リソース（Resource Efficiency）（MUST） | R5 メモリ・リソース（MUST） | 7015aa4 から名に「（Resource Efficiency）」を足した。資源の使用量を非機能要求の値に収める項目を足した（どちらも 11-23 で足した） |
| 84 | R5 ネットワーク・フロントエンド | Network and Frontend | SHOULD | コード | R5 ネットワーク・フロントエンド（SHOULD） | R5 ネットワーク・フロントエンド（SHOULD） | 名と Level は同じ |
| 85 | R6 独立性 | Independence | MUST | コード | R6 独立性（MUST） | R6 独立性（MUST） | 名と Level は同じ |
| 86 | R6 網羅 | Coverage | MUST | 両方 | R6 網羅（MUST） | R6 網羅（MUST） | 名と Level は同じ。テストが確かめる親の ID をコメントかタグで持つ項目を足した（11-23 で足した） |
| 87 | R6 テストの名前 | Test names | MUST | コード | R6 テストの名前（MUST） | R6 テストの名前（MUST） | 名と Level は同じ |
| 88 | R6 Gherkin | Gherkin | MUST | 仕様書 | R6 Gherkin（MUST） | R6 Gherkin（SHOULD） | 7015aa4 の SHOULD を 11-23 で MUST に上げた。ユースケースの無い仕様書は FAIL（11-23 の後） |
| 89 | R6 テスト記録と `@manual` | Test records and `@manual` | MUST | 両方 | R6 テスト記録と `@manual`（MUST） | — | 11-23 で新設。テスト記録にするツールの報告を、フェーズ遷移と受入の判定に使う実行の物に絞った（11-23 の後） |
| 90 | R7 純粋性の分類（Pure / Semi-pure-immutable / Semi-pure-mutable / Non-pure） | Purity Classification (Pure / Semi-pure-immutable / Semi-pure-mutable / Non-pure) | MUST | コード | R7 純粋性の分類（Pure / Semi-pure-immutable / Semi-pure-mutable / Non-pure）（MUST） | R7 純粋性の分類（MUST） | 7015aa4 から名に 4 値の括弧を足した |
| 91 | R7 計算ロジックの純粋性（functional core / imperative shell） | Purity of Calculation Logic (functional core / imperative shell) | MUST | 両方 | R7 計算ロジックの純粋性（functional core / imperative shell）（MUST） | R7 計算ロジックの純粋性（MUST） | 7015aa4 から名に括弧を足した |
| 92 | R7 外部読取の引き上げ | Lifting External Reads | SHOULD | コード | R7 外部読取の引き上げ（SHOULD） | R7 外部読取の引き上げ（SHOULD） | 名と Level は同じ |
| 93 | R7 収集と処理の分離（Collect-Process Separation / State Transition） | Separation of Collection and Processing (Collect-Process Separation / State Transition) | MUST | 両方 | R7 収集と処理の分離（Collect-Process Separation / 収集後処理・State Transition）（MUST） | R7 収集と処理の分離（MUST） | 7015aa4 から名に括弧を足した（11-23 の「収集後処理・」を外した） |
| 94 | R7 純粋側クラスの不変性（Immutability） | Immutability of Pure-Side Classes (Immutability) | MUST | コード | R7 純粋側クラスの不変性（Immutability）（MUST） | R7 純粋側クラスの不変性（MUST） | 7015aa4 から名に「（Immutability）」を足した |
| 95 | R7 `@purity` タグ | `@purity` Tag | MUST | コード | R7 `@purity` タグ（MUST） | R7 `@purity` タグ（MUST） | 名と Level は同じ |
| 96 | R7 構造の分離（並び順） | Structural Separation (order) | SHOULD | コード | R7 構造の分離（並び順）（SHOULD） | R7 構造の分離（並び順）（SHOULD） | 名と Level は同じ |
| 97 | R7 構造の分離（状態と計算） | Structural Separation (state and calculation) | SHOULD | コード | R7 構造の分離（状態と計算）（SHOULD） | R7 構造の分離（状態と計算）（SHOULD） | 名と Level は同じ |
| 98 | R7 構造の分離（ファイル） | Structural Separation (files) | SHOULD | コード | R7 構造の分離（ファイル）（SHOULD） | R7 構造の分離（ファイル）（SHOULD） | 名と Level は同じ |
| 99 | R7 失敗の表現 | Failure Representation | SHOULD | コード | R7 失敗の表現（SHOULD） | R7 失敗の表現（SHOULD） | 名と Level は同じ |
| 100 | R8 秘密情報 | Secrets | MUST | コード | R8 秘密情報（MUST） | R8 秘密情報（MUST） | 名と Level は同じ。秘密の読み先、通信の暗号化、パスワードのハッシュ、暗号論的な乱数、耐量子暗号を含む標準の項目を足した（11-23 の後） |
| 101 | R8 入力と注入 | Input and Injection | MUST | コード | R8 入力と注入（MUST） | R8 入力と注入（MUST） | 名と Level は同じ |
| 102 | R8 認証と認可（Least Privilege: Principle of Least Privilege） | Authentication and Authorization (Least Privilege: Principle of Least Privilege) | MUST | 両方 | R8 認証と認可（Least Privilege: Principle of Least Privilege）（MUST） | R8 認証と認可（MUST） | 7015aa4 から名に「（Least Privilege: …）」を足した |
| 103 | R8 依存と OSS | Dependencies and OSS | MUST | コード | R8 依存と OSS（MUST） | R8 依存と OSS（MUST） | 名と Level は同じ |
| 104 | A.3 仕様が決めていない振る舞い | Behavior the spec does not decide | MUST | 両方 | NDD 仕様が決めていない振る舞い（MUST） | — | 11-23 の NDD の行を付録 A.3 へ移し、章の列を「A.3」にした |
| — | （無い） | — | — | — | NDD 図と表（NDD で重要となるレビュー観点）（MUST） | NDD 図と表（NDD の基本の考え方）（MUST） | 行を除いた。中身は R2 コンポーネント境界（コンポーネントの定義）、R1 要求の記法（シーケンス図）、R1 トレーサビリティ（図と表を ID で辿る）へ移った |
