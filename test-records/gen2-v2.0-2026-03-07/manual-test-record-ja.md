# GRSMD 手のテスト記録: Gen2 v2.0 のプレリリースの試験 (2026-03-07)

この記録は、試験仕様 `spec/gen2_prerelease_test_spec_ja.md` v2.62 までが各 PRT の「判定」の欄に持っていた値を移したものである (試験仕様 v2.63)。値は 2026-03-07 の Gen2 のプレリリースの試験 (コミット `39e1cba` の頃) で入った判定で、`c0c9e3c` までに手順を改めていない 27 件だけが残っていた。

- バージョン: 無い (仕様の 1.7 のバージョンの規則より前の試験)。
- ツールの報告: 無い (JUnit の XML の reporter より前の試験)。
- Result: 前の値の Pass を Cucumber の値の passed に読み替えた。ほかの PRT は前の判定が空欄 (未実施) だったので、この記録に載せない。

| ID | 名前 | Result | Remark |
| --- | --- | --- | --- |
| PRT-A02 | タイトルリンク | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-B02 | AI 出力前処理 (preprocessInput) | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-C02 | .md D&D で preprocessInput 適用 | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-D01 | Light ボタン (初期状態から) | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-D03 | [Light] ボタン (editor 空の場合) | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-E05 | 5MB 超過ファイルの拒否 | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-G02 | Markdown 表示中の r キー / Reload ボタン | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-G04 | 初期状態での r キー | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-H01 | Clear (c キー) | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-H02 | Clear ボタン | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-H03 | New Tab (n キー) | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-H04 | New Tab ボタン | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-I01 | Markdown でのスムーススクロール | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-I02 | コードビューでのスムーススクロール + ホバー抑制 | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-I03 | 初期状態ではスクロールしない | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-K02 | キーヒントの早期消去 | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-L02 | MCBSMD プロンプトモーダル (長押し) | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-M01 | Mermaid ダイアグラム描画 | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-M03 | ダイアグラム ズーム / パン / リセット | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-N01 | Markdown → Code → Clear → Markdown | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-N02 | Code → l/d キー → .py の内容が表示される | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-P01 | Markdown 再レンダリング時のスクロール位置保持 | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-Q02 | タッチペーストアシスト (FS-16) - テキスト部分タップ | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-Q03 | タッチペーストアシスト (FS-16) - 空白部分タップ | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-Q04 | タッチペーストアシスト (FS-16) - レンダリング後は無効 | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-Q05 | タッチペーストアシスト (FS-16) - ピンチアウト非干渉 | passed | v2.0 (2026-03-07) の判定 Pass を移した |
| PRT-Q06 | PC プレビュークリック -> エディタフォーカス (FS-16 リグレッション) | passed | v2.0 (2026-03-07) の判定 Pass を移した |
