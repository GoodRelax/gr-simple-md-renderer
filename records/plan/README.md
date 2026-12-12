# GRSMD 計画（GRS JSON）

- `grsmd-plan.json` が生きた計画。GoodRelax Scheduler（GRS）の JSON。版は `changeLog` と git の履歴で追う。
- 書く者は GRSMD PMO。コミットと push は GRSMD BOSS。
- 個人名・個人の絶対パス・メール・秘密を入れない（公開リポジトリ）。

## 点検（書くたびに 4 つ）

gr-scheduler の checkout を `<gs>` とする。

1. `node tools/check-plan.cjs <gs>/node_modules/ajv <gs>/docs/spec/_source/grs-document.schema.json grsmd-plan.json`（スキーマと不変条件）
2. `python -I <gs>/tools/schema-only-writer/validate.py <schema> grsmd-plan.json`
3. `node tools/delays.cjs grsmd-plan.json`（遅れの数え）
4. 個人情報の数え（名前・絶対パス・メール・秘密 = 0 件）

`tools/t1count.cjs` は T1 の数え（読むだけ）。
