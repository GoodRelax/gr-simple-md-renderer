

# GRSMD のテストの GQA

> 「回答:」の後ろに答えを書いて保存し、1 行目の JGQA2 を切り取ってください。
> 凡例: ❓回答待 ✅回答済 🔄変化点 ★強調(ユーザー専用)

作成 2026-10-31。オーナーの指示（10-31 23:23「テストのGQAはファイルを分けろ！」）で、試験の問いを JGQA から分けた。ほかの分野の試験の問いも、後で分野としてここに入る。

🔄 *残 1（❓ で検索）*

**分野の一覧**

| 分野 | 空の回答欄 | 期限 | 担当の SUB |
|:---|:---|:---|:---|
| 正式版の確かめ | 🔄 *0* | 🔄 *済み（17 問合格。オーナーが正式版の PR #7 をマージする）* | [ipad-check](#local_507e6290-7c0f-4091-8b7c-58e2c21363b3) |

**書き込みの決まり（SUB が守る）**

GQA の SKILL（grsmd-qa）の `scripts/` の 3 つのスクリプトを使う。パスは、このファイルのフォルダ（`temp/qa/`）から見たもの。

1. この GQA は、上から「ヘッダー」「分野別の確定事項」「分野別の QA」「自由記述欄」の 4 つで、間を `---` で区切る。各 SUB が書き換える所は、次の 3 つ: (a) 「分野別の確定事項」の自分の分野（自分の `###` の見出しから、次の `###` の見出しか `---` の手前まで）、(b) 「分野別の QA」の自分の分野（同じ範囲。見出しの最後の「（❓ N）」も含む）、(c) ヘッダーの「分野の一覧」の自分の行と「残 N」の行。「自由記述欄」は BOSS が書き換える。SUB は、ほかの所を書き換えない。
2. SUB は、書く前に `lock_sheet.py acquire goodrelax-qa-j2-tests.md JSUB-<セッション名>` でロックを取る。SUB は `OK locked` が出てから先へ進む。`BUSY` なら BOSS に伝えて止まる。`TOOK-OVER` なら、古い行をチームの台帳に書く。オーナーはロックを取らず、ただ保存する。
3. SUB は、書く直前に `backup_sheet.py goodrelax-qa-j2-tests.md` でバックアップを取る。
4. SUB は、今のファイルを `old/goodrelax-qa-j2-tests.last-written.md` と比べる。違えば、オーナーが保存した。そのとき SUB は、今のファイルを `old/goodrelax-qa-j2-tests.owner-saved.md` に写し、自分の分野の答えを読む。
5. SUB は、ファイルを読み直し、自分の分野だけを置き換えて書く。書く直前に、ファイルが 3 のバックアップと同じかを確かめ、違えば 3 からやり直す。
6. SUB は、`mark_changes.py old/goodrelax-qa-j2-tests.owner-saved.md goodrelax-qa-j2-tests.md` で印を付け、`mark_changes.py --check old/goodrelax-qa-j2-tests.owner-saved.md goodrelax-qa-j2-tests.md` が 0 件を返すことを確かめる。
7. SUB は、書いたファイルを `old/goodrelax-qa-j2-tests.last-written.md` に写し、もう一度 `backup_sheet.py goodrelax-qa-j2-tests.md` を走らせ、`lock_sheet.py release goodrelax-qa-j2-tests.md JSUB-<セッション名>` でロックを返す。SUB はロックのファイルを手で消さない。

---

## 分野別の確定事項

### 正式版の確かめ

| 項目 | 内容 | 出どころ |
|:---|:---|:---|
| 対象 | 🔄 *ベータ版 https://goodrelax.github.io/gr-simple-md-renderer/grsmd-beta.html の beta4（develop `7b21430` と同じ中身。GitHub 連携を隠した版）。オーナーが [PR #6](https://github.com/GoodRelax/gr-simple-md-renderer/pull/6) をマージすると、Pages が beta4 を出す* | 🔄 *[GRSMD の BOSS](#local_5c1630ce-edfa-4b87-9a92-c3e8ce528d01)* |
| 機械 | 🔄 *PC の Chrome。問 1・2・4・17 は Edge も使う。iPad の確かめは後回しのまま* | 🔄 *[GRSMD の BOSS](#local_5c1630ce-edfa-4b87-9a92-c3e8ce528d01)* |
| 中身 | 🔄 *beta4 で入った保存の直し（Save as の保存のダイアログが書けなかったときの [Download] と、保存のログ。R5、INV-108・INV-109）、beta3（develop `3e1126d`）からの変わり目（GitHub 連携を隠した D40、ヘルプの削減と Find の名、ライセンス Apache-2.0、iPad の直しの PC の分、上部バーのボタン、表のセルの上寄せ）、beta3 で入った所（見えない文字、開けるファイルの表、起動役）、基本の流れ* | 🔄 *develop の CHANGELOG と、ログ `3e1126d..7b21430`* |
| 🔄 *保存の確かめを先に* | 🔄 *問 1・2 は、試験仕様 v2.42 の PRT-W24・PRT-W25 を、オーナーが手で行える形にした* | 🔄 *オーナーの裁定（JGQA の問 7-7「この不具合確認を最優先で行う」、問 R-1 = a）* |
| 合格の後 | 🔄 *17 問すべて合格した。オーナーが正式版の [PR #7](https://github.com/GoodRelax/gr-simple-md-renderer/pull/7) をマージする。締めは 11-01 18:00* | 🔄 *[GRSMD の BOSS](#local_5c1630ce-edfa-4b87-9a92-c3e8ce528d01)* |
| 不合格のとき | 🔄 *[ipad-check](#local_507e6290-7c0f-4091-8b7c-58e2c21363b3) は中身を [GRSMD の BOSS](#local_5c1630ce-edfa-4b87-9a92-c3e8ce528d01) に渡すだけで、直さない。直すかどうかは [GRSMD の BOSS](#local_5c1630ce-edfa-4b87-9a92-c3e8ce528d01) が決める* | 🔄 *[GRSMD の BOSS](#local_5c1630ce-edfa-4b87-9a92-c3e8ce528d01) の依頼* |
| 並び | 🔄 *保存の確かめ（問 1・2）を最初に置き、その後は大事な順。時間の目安は、準備 10 分と問い 130 分（合わせて 140 分）。時間が足りなければ、下の問いから c にしてよい* | 🔄 *[ipad-check](#local_507e6290-7c0f-4091-8b7c-58e2c21363b3)* |


🔄 ***結果（2026-11-01 14:00〜14:40。オーナーがチャットで答え、残りを e2e で確かめた）: 17 問すべて合格***

| 🔄 *問* | 🔄 *結果* | 🔄 *確かめ方* |
|:---|:---|:---|
| 🔄 *1 Edge の Save as の [Download]（PRT-W24）* | 🔄 *合格（b: 書けた。R5 は起きなかった）。置き換えの確認は出た。Edge と Chrome のキャンセルで「Not saved.」と [Download] が出て、`* ` は残った。キャンセルから押した [Download] のファイルは、直しと BOM と CRLF を持った* | 🔄 *オーナー（Edge 156・Chrome 156）* |
| 🔄 *2 保存のログ（PRT-W25）* | 🔄 *合格。Save as・Ctrl+S・`.py` の Save as・キャンセルの行が仕様のとおり出た。名前・パス・中身は無い。Local / Session storage・IndexedDB・Cookies は空* | 🔄 *オーナー* |
| 🔄 *3 版* | 🔄 *合格（開発版 2026-11-01T04:30:59Z (UTC)）* | 🔄 *オーナー* |
| 🔄 *4 GitHub 連携が出ない* | 🔄 *合格（Chrome と Edge）* | 🔄 *オーナー* |
| 🔄 *5〜15・17* | 🔄 *合格。e2e は 429 件が合格、失敗は 0 件（Chromium と WebKit。飛ばした 43 件は、性能の任意の試験、D40 で隠した GitHub 編集、WebKit で動かない起動役と長押し）。e2e のビルドは公開の beta4 とバイト単位で同じ* | 🔄 *[ipad-check](#local_507e6290-7c0f-4091-8b7c-58e2c21363b3) の e2e と、ファイルの読み取り* |
| 🔄 *16 起動役と [Save]* | 🔄 *合格。ツールチップ、貼ったフルパス、「Saved: save-test.md」、一時の写しの削除* | 🔄 *オーナー（Edge）* |

| 🔄 *気づいたこと* | 🔄 *中身* |
|:---|:---|
| 🔄 *Edge の Ctrl+Shift+S* | 🔄 *Edge は Ctrl+Shift+S を自分の「Web キャプチャ」に使い、GRSMD にキーが届かない。オーナーはパレットの Save as で代えた。Chrome では効いた* |
| 🔄 *favicon の 404* | 🔄 *Chrome の Console が `/favicon.ico` の 404 を 1 行出す。ブラウザが自分で取りに行く分で、GRSMD の動きにかかわらない* |

---

## 分野別の QA

### 🔄 *正式版の確かめ（❓ 0）*

- 🔄 *空の回答欄: 0（17 問すべて合格。結果は「分野別の確定事項」の表にある）*
- 🔄 *期限: 11-01 18:00（オーナーが正式版の [PR #7](https://github.com/GoodRelax/gr-simple-md-renderer/pull/7) をマージする）*
- 担当の SUB: [ipad-check](#local_507e6290-7c0f-4091-8b7c-58e2c21363b3)

---

## ❓ 自由記述欄

気づいたこと、聞きたいことがあれば、ここに書いてください。

回答:
