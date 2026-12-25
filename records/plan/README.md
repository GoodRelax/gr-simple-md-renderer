# GRSMD 計画（GRS JSON）

- `grsmd-plan.json` が生きた計画。GoodRelax Scheduler（GRS）の JSON。形式は β 版（`schemaVersionUtc` 2026-11-29）。版は `scheduleData.project.revision` と `changeLogEntries` と git の履歴で追う。
- 書く者は GRSMD PMO。コミットと push は GRSMD BOSS。
- 個人名・個人の絶対パス・メール・秘密を入れない（公開リポジトリ）。

## 形式の履歴

- 版 145 までは α 版（`schemaVersion` 2026-10-19）。版 146（2026-12-12）で、gr-scheduler の `tools/grs-json-converter/grs-json-convert.mjs` を使って β 版へ変換した。α 版の版 145 は git の履歴に残る。
- 変換で落ちた物（変換の知らせ 4 つ）:
  1. 吹き出し 2 つの「固定点の予備」（`anchorDate` と `anchorTaskGroupId`）。β 版は固定する先だけを持つ。
  2. 吹き出しの引き出し線の形（`leaderShapeKind`）。
  3. 時間軸の文字の大きさ（14 px）。β 版は文字の大きさの段から決める。
  4. 時間軸の高さ（48 px）。同じく段から決める。
- 計画の中身（タスク・グループ・依存・実績・基準線）は落ちていない。

## 点検に使う schema の版

- 点検は gr-scheduler の commit `999d000ec` の `docs/spec/_source/grs-document.schema.json`（CR-905 の前）で回す。`git -C <gs> show 999d000ec:docs/spec/_source/grs-document.schema.json > <一時ファイル>` で取り出し、下の 1 と 2 に渡す（gr-scheduler は書き換えない）。
- 理由: 公開中の GRS に合わせて、計画は β 版（`schemaVersionUtc`）のままにする。gr-scheduler の develop は CR-905（12-20）で `grsJsonVersion` 1.0.0 を必須にしたので、今の develop の schema ではこの計画に誤りが出る。公開中の GRS が 1.0.0 になったら、計画を変換し、この節を直す。

## 点検（書くたびに 4 つ）

gr-scheduler の checkout を `<gs>` とする（読むだけ。書き換えない）。

1. `node tools/check-plan.cjs <gs>/node_modules/ajv <gs>/docs/spec/_source/grs-document.schema.json grsmd-plan.json`（schema と構造の確かめ）
2. `python -I <gs>/tools/schema-only-writer/validate.py <gs>/docs/spec/_source/grs-document.schema.json grsmd-plan.json`
3. `node tools/delays.cjs grsmd-plan.json`（遅れの数え）
4. 個人情報の数え（名前・絶対パス・メール・秘密 = 0 件）

`tools/t1count.cjs` は T1 の数え（読むだけ）。

## 決まり

- ベースライン（`baselineTasks`、版 41）は上書きしない。新しくするのは、オーナーか BOSSBOSS が求めた時だけ。
- 日時が仮置きの行は、注に「日時は仮置き」と書く。

## Change rule (owner ruling 2026-12-25)

- Before any plan change (dates, order, adding or removing tasks), copy the current tasks into `scheduleData.baselineTasks` (the previous record).
- After a plan change, or when a milestone is reached, raise `project.revision`, run the four checks, and hand the file to the BOSS, who counts private information, then commits it to develop and pushes.
- A progress-only update (actual dates, percent) needs no new revision and no commit.
