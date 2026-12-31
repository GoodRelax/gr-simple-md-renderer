# GRSMD 計画（GRS JSON）

- `grsmd-plan.json` が生きた計画。GoodRelax Scheduler（GRS）の JSON。形式は GRS JSON 2.0.0（`grsJsonVersion`、版 204 から）。版は `scheduleData.project.revision` と `changeLogEntries` と git の履歴で追う。
- 書く者は GRSMD PMO。コミットと push も GRSMD PMO が行う。枝は `develop` だけで、個人情報の数えが 0 件の時だけ。
- 個人名・個人の絶対パス・メール・秘密を入れない（公開リポジトリ）。

## 形式の履歴

- 版 145 までは α 版（`schemaVersion` 2026-10-19）。版 146（2026-12-12）で、gr-scheduler の `tools/grs-json-converter/grs-json-convert.mjs` を使って β 版へ変換した。α 版の版 145 は git の履歴に残る。
- 変換で落ちた物（変換の知らせ 4 つ）:
  1. 吹き出し 2 つの「固定点の予備」（`anchorDate` と `anchorTaskGroupId`）。β 版は固定する先だけを持つ。
  2. 吹き出しの引き出し線の形（`leaderShapeKind`）。
  3. 時間軸の文字の大きさ（14 px）。β 版は文字の大きさの段から決める。
  4. 時間軸の高さ（48 px）。同じく段から決める。
- 計画の中身（タスク・グループ・依存・実績・基準線）は落ちていない。
- 版 204（2026-12-29）で、GRS CLI（`grs-cli.mjs`）で書いて 2.0.0 にした。版 203（β 版の最後）は git の履歴に残る。

## 開く GRS

- 2.0.0 の計画は、古い GRS（1.1.0 まで）では開けない。2027-01-03 までは試し版 `GRS-develop-49fd23584.html` で開く。

## 完了率

- 完了率（`percentComplete`）は、GRS が開く時に「実績の稼働時間 ÷ 予定の稼働時間」で数え直す値。完了した行でも 100 とは限らない。終わったかは実績の終了（`actualFinish`）で見る。
- 進行中の行には `stop` を入れる（無いと 0 になる）。

## 点検に使う schema の版

- 点検の schema は、計画を書いた GRS CLI が出す物を使う: `node <grs-cli.mjs> readSchema --returnsWholeSchema true --part document > <一時ファイル>`。このファイルを下の 1 と 2 に渡す。

## 点検（書くたびに 4 つ）

gr-scheduler の checkout を `<gs>`（読むだけ。書き換えない）、上の節の schema を `<schema>` とする。

1. `node tools/check-plan.cjs <ajv> <schema> grsmd-plan.json`（schema と構造の確かめ）。`<ajv>` は `dist/2020.js` を持つ ajv のフォルダ。`<gs>/node_modules/ajv` に無い時は、別の checkout の物を読むだけで使う。
2. `python -I <gs>/tools/schema-only-writer/validate.py <schema> grsmd-plan.json`
3. `node tools/delays.cjs grsmd-plan.json`（遅れの数え）
4. 個人情報の数え（名前・絶対パス・メール・秘密 = 0 件）

`tools/t1count.cjs` は T1 の数え（読むだけ）。

## 決まり

- ベースライン（`baselineTasks`）は前回記録。予定を変える前に、今のタスクを写して置き換える（下の Change rule）。
- 日時が仮置きの行は、注に「日時は仮置き」と書く。

## Change rule (owner ruling 2026-12-25)

- Before any plan change (dates, order, adding or removing tasks), copy the current tasks into `scheduleData.baselineTasks` (the previous record).
- After a plan change, or when a milestone is reached, raise `project.revision`, run the four checks (including the private information count), and, only when the count is 0, commit to develop and push.
- A progress-only update (actual dates, percent) needs no new revision and no commit.
