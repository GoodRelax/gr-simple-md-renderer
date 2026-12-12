# GitHub 連携のコードを外した試しのレポート

- 日付: 2026-12-12
- 枝: `feature/github-code-removal`（develop `e52fb38` から）
- 根拠: オーナーの裁定 D40（2026-10-31。正式版では GitHub 連携を出さない）、JGQA 問 1 = a（コードは正式版の後に外す）、問 2（PT-2 の 3 つを捨てる）、残件の順 PT-4 の 8 番（クラス 4 つ・モジュール 2 つと試験を消し、レポートを `spec/reports/` に書く）

## 1. 結論

1. GRSMD は、GitHub 連携のクラス 4 つ・モジュール 2 つ・試験のファイル 4 つを消した。画面のボタンと 4 つの画面、CSS、`CONFIG.github`、キー `o`、キーのヒントの GitHub の 3 つも消した。
2. 保存のステートマシン 11-e は、`pushing` の状態と `pushRequested`・`pushFinished` の出来事を失い、2 つの状態 × 7 の出来事（14 の交点）になった。
3. 仕様は、外した ID（SC-28・OS-19・CON-16・INV-93〜INV-100・G-11・FS-24・節 5.20）を欠番の行と見出しとして残す。番号は使い回さない。
4. PT-2 の 3 つ（409 の文・R-4 のトークンの欄・ヘルプ R-1〜R-3）は、コードと一緒に無くなった。ヘルプ R-1〜R-3 の層は、D40 のときに外してあった。
5. 利用者から見た動きは変わらない。正式版はもともと GitHub 連携を隠していた。

## 2. 外した物の数

| 種類 | 数 | 中身 |
|:--|--:|:--|
| クラス | 4 | `GitHubController`・`GitHubContentsClient`・`GitHubFileRef`・`GitHubLink` |
| モジュール | 2 | `gitHubUrl.js`・`base64Text.js`（使っていたのは `GitHubContentsClient` だけ） |
| 試験のファイル | 4 | `GitHubController.test.js`・`gitHub.test.js`・`UIController.gitHub.test.js`・`e2e/gitHub.e2e.js`（`it` / `test` の 76 件。e2e の 6 件は D40 から skip だった） |
| ほかの試験の件 | 9 | AT-STA-21、`#controls button[hidden]` の検査（INV-100）、AT-SSM-09 の 2 件、AT-DLC-26、`UIController.imageReload` の (e)、AT-HLP-26 の 3 件（description の検査は AT-HLP-28 に移した）。足した試験は AT-HLP-28 と AT-KEY-09 の `o` の 1 件 |
| 消したファイルの大きさ | 97,949 B | 上の 10 ファイルの合計 |
| 画面 | 5 | `gitHubBtn` と `<dialog>` 4 つ（Open・Push・Reload・Drop。トークンの欄 3 つを含む） |
| 設定 | 2 | `CONFIG.github`、`CONFIG.keyHints` の `markdownGitHub`・`codeGitHub`・`codeAppleGitHub` |
| 共有のコード | 3 | `DocumentLifecycle` の push と GitHub のバージョン、`MarkdownRenderer.setRelativeUrlResolver`、`UIController` の GitHub の分岐（キー `o`、Reload、ドロップの 3 択、`_gitHubHost`） |
| 仕様の欠番 | 15 | SC-28、OS-19、CON-16、INV-93〜INV-100（8）、G-11、FS-24、節 5.20（FS-25・INV-103 は前から欠番。その文から外した層の名を除いた） |
| 試験仕様 | 12 + 1 | セクション AK の PRT-AK01〜AK12（11,773 B）と結果の表の 12 行、AT-GH の族 |

## 3. ファイルの大きさの差

ソース（改行は LF で数えた）:

| ファイル | 前 (B) | 後 (B) | 差 (B) |
|:--|--:|--:|--:|
| `src/index.html` | 52,038 | 45,309 | -6,729 |
| `src/css/style.css` | 56,669 | 53,162 | -3,507 |
| `src/js/config.js` | 32,093 | 27,019 | -5,074 |
| `src/js/main.js` | 14,523 | 11,244 | -3,279 |
| `src/js/classes/UIController.js` | 88,121 | 83,876 | -4,245 |
| `src/js/classes/DocumentLifecycle.js` | 16,992 | 13,091 | -3,901 |
| `src/js/classes/MarkdownRenderer.js` | 32,422 | 31,365 | -1,057 |
| `spec/grsmd_gen2_spec_ja.md` | 1,206,499 | 1,167,396 | -39,103 |
| `spec/gen2_prerelease_test_spec_ja.md` | 588,929 | 571,748 | -17,181 |

ビルドの成果物（`npm run build:e2e` の `output/e2e/index.html`。`docs/` は正式版のときだけ作るので作らない）:

| 測り方 | 前 (develop `e52fb38` と同じソースの `1301a40` の出力) | 後 | 差 |
|:--|--:|--:|--:|
| 生の大きさ | 4,872,532 B | 4,840,768 B | -31,764 B |
| gzip（Node の zlib、レベル 9。両方を同じ式で測った） | 1,487.61 kB | 1,479.05 kB | -8.56 kB |
| Vite の表示（後だけ） | — | 4,840.76 kB / gzip 1,497.64 kB | — |

Vite の表示は上限（1,510 kB）の下にある。Vite と zlib の gzip の数は式が違うので、差は同じ式の zlib の行で見る。

## 4. 残った GitHub の語の数と理由

`git grep -i "github\|gh-"` で、外した後に数えた（`docs/`・`node_modules/`・`tools/third-party-licenses/`・`package-lock.json` を除く）。

| 場所 | 行 | 理由 |
|:--|--:|:--|
| `spec/studies/github-edit-study-ja.md` | 159 | 2026-10-10 の調べの記録。仕様ではない |
| `records/plan/grsmd-plan.json` | 91 | 計画の履歴。PT-2 の行を消すのは PMO / BOSS |
| `spec/gen2_prerelease_test_spec_ja.md` | 40 | 版の注の履歴 8、GitHub Pages・Release の手順、GitHub の配色（PRT-X11・X16・Y08）、欠番の注 |
| `spec/grsmd_gen2_spec_ja.md` | 38 | 改訂の履歴 17、GitHub Pages・リポジトリ・Release の URL、GitHub (Primer) の配色、GitHub の描画との比べ（`style` を除く、脚注、行間 1.6）、クリップボードの許可のオリジン `goodrelax.github.io`、外部画像の `token` の引数（INV-110 (3)） |
| `records/owner-qa/*.md` | 25 | オーナーの裁定の記録 |
| `src/index.html` | 18 | リポジトリ・Pages・Release の URL、ヘルプのダウンロードとクリップボードの文 |
| `CHANGELOG.md` | 13 | 履歴と、この変更の行 |
| `README.md` | 8 | Pages の URL と履歴 |
| `src/css/style.css` | 4 | GitHub (Primer) の配色と行間 |
| `spec/grsmd_review_standards_ja.md` | 4 | gzip の上限の履歴、R1 の外部のシステムの例 |
| `TODO.md` | 4 | 台帳の履歴、D1 の条件（「GitHub のコードを外した後に」） |
| `.github/workflows/`、`skills/`、`.gitignore` | 16 | リポジトリの設定と別の道具 |
| 試験（`themeColors`・`imageReloadMark`・`HelpLanguageSwitch`・`srcset`・`hljsThemePlugin`・`cspPlugin`・`ExternalImageGate`・e2e の theme・help・uiFixes） | 22 | 配色の試験、Pages の URL の固定値、`raw.githubusercontent.com` の `token` の固定値、CSP に `api.github.com` が無いことの番 |
| `src/__tests__/ApplicationState.test.js` | 2 | `high-contrast` の `gh-` の偽の当たり |
| `src/js/imageReloadMark.js`、`src/js/classes/MarkdownRenderer.js` | 2 | `token` の引数のコメント、GitHub の描画との比べのコメント |
| `spec/grsmd_launcher_spec_en.md`、`spec/upstream_review_standards_ja.md` | 3 | Pages と Release、上流のリポジトリの URL |

GitHub 連携（開く・push・PAT・`api.github.com` への送信）を実装する、または求める行は 0 である。

## 5. 残した物（裁定の後の判断）

- 外部画像の Reload の印の引数 `token`（INV-110 (3)）: どの文書の外部画像にも効くので残した。
- CSP の `form-action 'none'`: 一般の守りなので規則を残し、GitHub のフォームについてのコメントだけを消した。
- `cspPlugin.test.js` の `api.github.com` が無いことの検査: CSP の番として残した。
- `DocumentSession.withSaved` の `fileBytes` の既定値（基準のバイト列を保つ）: 動きを変えないために残し、push の文だけを消した。
- AT-HLP-26: GitHub の層と文が無いことの検査と一緒に外した（番号は使い回さない）。meta の description が「PlantUML と外部の画像を許したときのほかは何も送らない」と書くことの検査は、AT-HLP-28（新）に移した。
- キー `o`: 何もしないキーにした。`ONE_KEY_SHORTCUTS` からも外した。`gitHub.e2e.js` が見ていた「`o` で画面が出ない」は、AT-KEY-09 に単体試験 1 件（`o` で画面も窓も通信も起きず、キーを取らない）として足した。

## 6. 確かめ

- 公開前の点検: 加えた行に、個人名 0、個人の絶対パス 0、メール 0、秘密 0。試験の固定値に、本物らしいトークン（`github_pat_`・`ghp_` などの長い形）は 0。
- コメントの lint（2026-12-12 21:03）: `GRSMD_COMMENT_BASELINE=update` で基準を下げた。増えた数は 0、下がったファイルは 8（`UIController.js` 217→206、`config.js` 118→106 など）。消したファイルの 10 行も除いた。基準を下げた後の `commentKinds` は 66 件とも合格。
- 全件の `npm test`（21:04）: 139 ファイル、4,533 件のうち 4,515 合格・17 skip・1 不合格。不合格は AT-PUR-04 だけで、`git ls-files` がまだ消した物（コミット前で index に残る）を返し、`e2e/gitHub.e2e.js` を読めなかったため。消した物を一時の index（`GIT_INDEX_FILE`）で外して回すと、`purityTags.test.js` は 29 件とも合格。コミットの後は通る。
- `npm run build:e2e`（21:05）: 成功。大きさは 3 章。
- e2e の全件（chromium、21:07）: 258 合格・18 skip・0 不合格（1.3 分）。
- レビューの Low 3 件の直しの後（21:08〜21:09）: `UIController.keyboard.test.js`・`HelpLanguageSwitch.test.js`・`commentKinds.test.js` の 106 件、`UIController.shortcuts`・`UIController.palette` の 90 件、`UIController.index` の 5 件が合格。
