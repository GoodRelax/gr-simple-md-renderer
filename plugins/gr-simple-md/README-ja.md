# GoodRelax Simple Markdown

このプラグインには、次の物が入っています。

- **GRSMD** (GoodRelax Simple Markdown): ブラウザで Markdown を読み書きする、1 ファイルの道具
- スキル **grsmd-qa** (`/gr-simple-md:grsmd-qa`): Claude の質問に、1 枚の紙でまとめて答える
- スキル **mcbsmd** (`/gr-simple-md:mcbsmd`): 図やコードの入った文書を、1 つの Markdown にまとめて作る
- スキル **grsmd-setup** (`/gr-simple-md:grsmd-setup`): ダブルクリックで Markdown を開く Windows 用のプログラムを入れる、更新する、取り除く

以下は、質問の紙 (GQA と呼びます) の使い方です。Claude が質問をたくさんしてくる時、チャットで 1 つずつ答えるのは大変です。grsmd-qa を使うと、Claude は質問を 1 枚の紙に並べます。空いた所に a か b と書き、1 行目の ID に `U` を足して保存し、その合言葉をチャットに書きます。

## 入れる (1 回だけ)

Claude Code の文字を打つ欄に、次の 2 行を 1 行ずつ打って、Enter を押します。

```text
/plugin marketplace add GoodRelax/gr-simple-md-renderer
/plugin install gr-simple-md@gr-simple-md
```

打っても使えないと出たら、Claude にこう頼みます。「https://github.com/GoodRelax/gr-simple-md-renderer のプラグイン gr-simple-md を入れてください。」

終わったら、Claude を閉じて、開き直します。

## 初めの 1 回

1. Claude に頼みます。例: 「来月の社内セミナーの準備を手伝って。質問は GQA でまとめて聞いて。」
2. 「Python という無料の道具を入れてよいですか」と聞かれたら、「はい」と答えます。もう入っていれば、聞かれません。
3. 「決まったことを、どこに残しますか」と聞かれます。迷ったら `a` と答えます。
4. 質問の紙がブラウザに開きます (Mac と Linux では、横に開いたフォルダーから、ファイルをブラウザの画面へ落とします)。
5. 右上の **Edit** を押し、`回答:` をダブルクリックして、後ろに `a` や `b` と書きます。聞き返しても、条件を付けてもかまいません。分からない所は空のままにします。
6. 紙の 1 行目の ID に `U` を足してから **Save** を押します (`GQA` なら `GQAU`)。Windows 用のプログラムが元のファイルにつないでいれば、そのまま保存できます。Windows で保存先を聞かれたら、ファイル名の欄で Ctrl+V を押し、「保存」「はい」の順に押します。
7. `U` を足した合言葉を Claude のチャットに書きます。`U` を足し忘れたら、チャットで答え終わったと伝えれば大丈夫です。

Claude は、決まったことを紙の上の表に写し、残った質問だけを聞き直します。残りが 0 になるまで、5 から 7 を繰り返します。

## 困った時

| こんな時 | こうします |
|:---|:---|
| 紙が開かない | 「GQA を画面に出して」と頼む |
| 保存したら、別の名前になった | Claude に「別の名前で保存した」と言う |
| 紙を直すより、口で言いたい | チャットに「問 3 は b」と書く。紙に書いたのと同じに扱われる |
| 印の意味が分からない | ❓ 答えを待っている、✅ 済み、🔄 前から変わった所 |

紙と答えは、あなたの PC の中のファイルです。このプラグインの道具と GRSMD は、クリックで許した PlantUML の図と外の画像を除き、中身を外へ送りません (質問を作る Claude には、ふだんのチャットと同じに届きます)。上書き保存ができるブラウザは Edge と Chrome です。Firefox と Safari は写しをダウンロードするので、元のファイルと置き換えます。

## 要る物・更新・ライセンス

- 要る物: Claude Code と Python 3.8 以上 (無ければ、Claude が聞いてから入れます)。
- 更新: `/plugin` と打ち、Marketplaces、gr-simple-md、Update marketplace の順に選びます。
- ライセンス: Apache-2.0。
