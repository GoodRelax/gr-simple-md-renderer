JGQAU

# GRSMD の GQA

> 「回答:」の後ろに答えを書いて保存し、1 行目の JGQAU をコピーしてチャットに貼ってください。
> 凡例: ❓回答待 ✅回答済 🔄変化点 ★強調(ユーザー専用)

🔄 *作成 2026-10-31。2026-12-26 に、終わった章と前の決定を `rulings.md` へ移し、待っている問だけにした。*

🔄 *残 6（❓ で検索）*

***

## 🔄 *決定事項*

### [structure] 🔄 *部品の作り直しと、正式版までの日程*

### [leftovers] 🔄 *残す不具合と、後回しの期限*

### [root-cause] 設計が基準書から外れた原因と、再発防止

| 問 | 決まったこと | 裁定 |
|:---|:---|:---|
| 🔄 *問 RC1: 名の決まり* | 🔄 *今ある名にも、層ごとの名の決まりを当てる。正式版の前に、今回で直す。N4（11-08）の「今の名は変えない」は終わり。替える名は、部品の表と一緒に JGQA で見せる* | 🔄 *「a 過去の裁定は暫定だった。 いつまでやるか不明確にしたのがまずかったな。 今回で直そう。」2026-12-26* |
| 🔄 *RC1 から出た決まり* | 🔄 *暫定の決まりには、「いつ、または何が起きたら終わるか」を必ず書く。期限の無い暫定の決まりが残っていないかを、全部の記録で探す* | 🔄 *同じ答えから、BOSS* |
| 🔄 *問 RC2: MUST の違反* | 🔄 *BOSS は後回しにできない。直すか、オーナーに聞く。後回しにした物の一覧を、JGQA の 1 つの表で見せる* | 🔄 *a 2026-12-26* |
| 🔄 *問 RC3: 広げる範囲* | 🔄 *GRS・GRWB にも同じ点検を知らせ、基準書（NDD）に 2 つを足す提案を出す（役割だけの名を禁じる、設計は別の人が照らしてから進む）* | 🔄 *a 2026-12-26* |

***

## 🔄 *QA*

### [structure] 🔄 *部品の作り直しと、正式版までの日程（❓ 2）*

🔄 *2 人の AI が、別々に、206 のファイル全部を基準書（NDD）で見直しました。直す所は **207** で、うち **169** は「必ず守る（MUST）」の違反です。画面に出ている不具合の数ではなく、部品の作りの問題の数です。*

| 🔄 *根の原因* | 🔄 *直し方* |
|:---|:---|
| 🔄 *仕様書が、部品の層を「画面に触るか」で分けていた。基準書は「何の決まりか」で分ける* | 🔄 *仕様書の層の決め方を、基準書に合わせて直す（最初に行う）* |
| 🔄 *編集・保存・同意の決まりが、画面の部品の中に残った* | 🔄 *決まりを、画面を知らない中心の部品へ移す* |
| 🔄 *自動の試験が、これを見ていなかった* | 🔄 *同じ違反が増えたら赤になる試験を足す* |

🔄 *設計は、作った人とは別の人が基準書に照らしました。編集とページの入力は 2 回、保存と同意は 1 回です。見つかった所を直してから作ります。*

#### 🔄 *❓ 問 SW1. 正式版の前に、どこまで直すか*

🔄 *前の答えは「連休中に直せるものは全部直した後、UATする」でした。全部直すと、1/2 までの余裕がほとんどありません。日時は AI の見積もりです。どれを選んでも、12-28 の朝までの仕事はほぼ同じです。*

- 🔄 ***a を推す理由:** 大きい作り替えの実績が、まだ 2 つしかありません。12-28 には 4 つほど増え、残りの日を正しく言えます。*
- 🔄 ***a の良くない所:** 「入れる」と決めた時は、b より 1 日遅くなり、1/2 までの余裕が 0 です。縮めるために、残りの設計と「前と後の動きを比べる道具」を、今から進めておきます。*
- 🔄 ***後に回るかもしれない物:** ファイルを開く順、上の入力欄、表のセルなど。書いた字を失う道なので、急いで直すと危ない所です。*
- 🔄 *どの案でも、「制限」と呼んで残していた不具合 10 個は、正式版の前に直します（問 DF2）。*
- 🔄 *間に合わない見込みが出たら、BOSS は自分で決めずに、残る物の表と日を出して聞きます。*

| 🔄 *選択* | 🔄 *残る「必ず守る」の違反* | 🔄 *UAT* | 🔄 *公開と引っ越し* | 🔄 *作業が 1.5 倍に延びたら* |
|:---|:---|:---|:---|:---|
| 🔄 ***a（推奨）大事な 96 か所を先に直し、12-28（月）09:00 に、残りも入れるかを決める*** | 🔄 *入れる: 0、入れない: 86* | 🔄 *入れる: 1-1 09:00、入れない: 12-29 09:00* | 🔄 *入れる: 1-2 11:45、入れない: 12-30 11:45* | 🔄 *入れる: 1-3、入れない: 1-1* |
| 🔄 *b 今、全部を直すと決める* | 🔄 *0* | 🔄 *12-31 09:00* | 🔄 *1-1 11:45* | 🔄 *1-3* |
| 🔄 *c 編集の部品だけを直す* | 🔄 *160* | 🔄 *12-29 09:00* | 🔄 *12-30 11:45* | 🔄 *12-30* |

回答:

#### 🔄 *❓ 問 NM3. 新しい部品の名*

🔄 *部品を、仕事と層ごとに分けます。画面の動きは変えません。名は、コードと仕様書にだけ出ます。*

🔄 ***層は 4 つです。** Entity（文書の物と決まり）、Use Case（いつ、何をするかの決まり）、Adapter（ブラウザやライブラリとのつなぎ）、Framework（画面の部品）。「層の外」は、部品を作ってつなぐだけの物です。*

| 🔄 *する事* | 🔄 *層* | 🔄 *新しい名* | 🔄 *今の名* |
|:--|:--|:--|:--|
| 🔄 *今の文書、開いたブロックの元の字、ファイルの参照を持つ* | 🔄 *Entity* | 🔄 *`CurrentCodeDocument`、`OpenedBlock`、`fileReference.ts`* | 🔄 *`CodeEditController`、`BlockEditController`、（無い）* |
| 🔄 *ブロックを開き、打った字を失わずに本文へ入れ、新しいブロックを足す* | 🔄 *Use Case* | 🔄 *`SwitchBlockEditState`、`EditBlockMarkdown`、`InsertNewBlock`、`OpenBlockAfterRender`* | 🔄 *`BlockEditController`* |
| 🔄 *選んだ所を写す・切る・消す、書式とリンクを付ける* | 🔄 *Use Case* | 🔄 *`CopyCutOrDeleteBlocks`、`FormatSelectedText`、`PasteClipboardLink`* | 🔄 *`BlockEditController`、`BlockClipboard`* |
| 🔄 *ブロックの入力欄を出し、高さと波線を合わせ、押した所を受ける* | 🔄 *Framework* | 🔄 *`BlockTextarea`、`BlockTextareaHeight`、`BlockTextareaSpellMarks`、`BlockPressListener`* | 🔄 *`BlockEditController`* |
| 🔄 *ページの入力を順に渡し、文書を始め、打った字を確定し、失敗を知らせる* | 🔄 *Use Case* | 🔄 *`OfferInputToPartsInOrder`、`StartDocumentOnEmptyPage`、`CommitTypedText`、`TellCommitFailure`* | 🔄 *`UIController`、`inputRoutes.ts`* |
| 🔄 *字が変わった時と、編集モードの出入りに、道具を合わせる* | 🔄 *Use Case* | 🔄 *`RefreshToolsAfterTextChange`、`MatchToolsToEditMode`* | 🔄 *`UIController`* |
| 🔄 *ページのボタン・ドロップ・リンクを受ける* | 🔄 *Framework* | 🔄 *`PageInputListener` ※、`DocumentLinkPress`* | 🔄 *`UIController`* |
| 🔄 *コードの文書を読む・見せる・編集する・たたむ・保存する* | 🔄 *Use Case* | 🔄 *`ReadCodeFile`、`ShowCodeText`、`SwitchCodeEditMode`、`EditCodeText`、`FoldOrUnfoldJson`、`TellColoringDisabled`、`SaveCodeDocument`* | 🔄 *`CodeEditController`* |
| 🔄 *失う字を確かめる、文書を替える、上書きを尋ねる、ファイルの変化を知らせる* | 🔄 *Use Case* | 🔄 *`CheckUnsavedText`、`SwitchDocument`、`ConfirmOverwrite`、`TellFileChangedOnDisk`* | 🔄 *`UnsavedMark`（印の分は残す）、`DocumentChange`、`CheckFileChange`（残す）、`DiskChangeNotice`* |
| 🔄 *保存とコードの知らせの文を出す、ボタンを合わせる、タブへ戻った時を受ける* | 🔄 *Framework* | 🔄 *`saveNotices.ts`、`codeEditNotices.ts`、`PaletteButtonRefresh`、`TabReturnListener`* | 🔄 *`WriteDocumentFile`（残す）、`CodeEditController`、`UnsavedMark`、`DiskChangeNotice`* |
| 🔄 *図を送ってよいか、画像を読んでよいかを聞く時を決める* | 🔄 *Use Case* | 🔄 *`AskToSendDiagrams`、`AskToLoadImages`* | 🔄 *`PlantUMLRenderer`（描く分は残す）、`ExternalImageGate`* |
| 🔄 *その問いの窓を出す* | 🔄 *Framework* | 🔄 *`ConsentDialog`* | 🔄 *`PlantUMLRenderer`、`ExternalImageGate`* |
| 🔄 *外の画像の代わりに枠を置き、許しの前の読み込みを止める* | 🔄 *Adapter* | 🔄 *`DomImagePlaceholder`、`elementRequests.ts`* | 🔄 *`ExternalImageGate`* |
| 🔄 *窓、図のボタン・ドラッグ・拡大、入力欄の印を受け持つ* | 🔄 *Framework* | 🔄 *`ModalWindow`、`DiagramCopyButtons`、`DiagramDragPan`、`DiagramZoomGestures`、`TextareaMarkLayer`* | 🔄 *`ModalController`、`Diagram〜Controller` 3 つ、`InvisibleCharOverlay`* |
| 🔄 *ブラウザの機能を使う（図を写す、滑らかに動かす、近い図を知る、保存を記録する、裏の仕事、新しいタブ、保存の窓の種類）* | 🔄 *Adapter* | 🔄 *`ClipboardDiagramWriter`、`AnimationFrameScroller`、`NearViewportWatcher`、`ConsoleSaveLogger`、`WorkerTaskRunner`、`browserTabOpener.ts`、`pickerFileTypes.ts`* | 🔄 *`DiagramCopyController`、`SmoothScrollEngine`、`NearView`、`SaveTrace`、`BackgroundTask`、`UIController`、`CodeEditController`* |
| 🔄 *状態の移り変わりの表と、画面に頼む事の一覧を持つ* | 🔄 *Use Case* | 🔄 *`blockEditTransitions.ts`、`codeEditTransitions.ts`、`pageStartupTransitions.ts`、`blockEditPorts.ts`、`pageToolPorts.ts` ※、`codeEditPorts.ts`、`consentPorts.ts`* | 🔄 *`BlockEditController`、`CodeEditController`、`LibraryLoader`（残す）* |
| 🔄 *部品を作ってつなぐ* | 🔄 *層の外* | 🔄 *`blockEditWiring.ts`、`pagePartsWiring.ts` ※、`codeEditWiring.ts`、`ShownDocumentParts`* | 🔄 *`BlockEditController`、`UIController`、`CodeEditController`、`drawingSide.ts`* |

- 🔄 *背景を知らない別の AI に、名だけを読ませて選びました。※ の 3 つは、読み手が「ほかの仕事も入りそう」とも答えました。似た部品と名の形をそろえるために選びました。*
- 🔄 *`ShownDocumentParts` は、前に決めた名（NM2-2）です。ただ、名だけの読みで伝わりませんでした。代わりの案は `renderingWiring.ts`（描く部品をつなぐ）です。替える時は、b にそう書いてください。*

| 🔄 *選択* | 🔄 *内容* |
|:--|:--|
| 🔄 ***a（推奨）この名で進める*** | 🔄 *`ShownDocumentParts` も、前の答えのまま使います* |
| 🔄 *b 直したい名を書く* | 🔄 *1 行に 1 つ、「今の案 → 直した名」と書いてください。書いていない名は a と同じです* |

回答:

### [leftovers] 🔄 *残す不具合と、後回しの期限（❓ 3）*

🔄 *BOSS が後回しにしていた物を、記録の全部から探しました。オーナーの答えがまだ無い物と、期限の無い物を、ここで決めます。*

#### 🔄 *❓ 問 DF2. 直さずに残したい不具合 4 個*

🔄 *BOSS は、14 個の小さい不具合を「制限」と呼んで残し、オーナーに見せていませんでした。申し訳ありません。**10 個は、正式版の前に直します。** 次の 4 個は、残す事を勧めます。*

| 🔄 *#* | 🔄 *何が起きるか* | 🔄 *残す理由* | 🔄 *いつまで* |
|:---|:---|:---|:---|
| 🔄 *1* | 🔄 *始めの画面で打っただけの字は、ページを読み直すと消える。消える前に確認が出る* | 🔄 *字を戻すには、ブラウザに字を保存する事になる。README の「何も保存しない」を破る* | 🔄 *約束を変える時まで。UAT で、iPad でも確認が出るかを見る* |
| 🔄 *2* | 🔄 *Firefox と Safari で、[New Tab] で開いたタブが止まると、元のタブも止まる* | 🔄 *ブラウザが決める動きで、GRSMD からは変えられない* | 🔄 *2027-06-30 にもう一度見る* |
| 🔄 *3* | 🔄 *漢字だけの短い壊れたファイルで、違う文字コードを先に勧める。選び直せる* | 🔄 *短すぎて、判断の材料が無い* | 🔄 *使う人の報告が来た時か、2027-06-30* |
| 🔄 *4* | 🔄 *コードの編集で、まれに、打つのを止めた後に 1 回だけ数秒止まる。本物のコードでは見つかっていない* | 🔄 *直すと、普通のコードで打つたびに色がちらつくおそれがある* | 🔄 *2027-02-28。色の部品を作り直す時に直す* |

| 選択 | 内容 |
|:---|:---|
| 🔄 ***a（推奨）4 個を期限つきで残す*** | 🔄 *10 個は約 6 時間で直す。部品の作り直しと並べて進める* |
| 🔄 *b 4 も正式版の前に直す* | 🔄 *さらに 1 時間 40 分。色がちらつくおそれがある* |

回答:

#### 🔄 *❓ 問 DF1. 仕様書の書き方の直しを、次の版へ送ってよいか*

🔄 *基準書は、仕様書に「使う人の場面」を書く事と、「など」「この」のようなあいまいな言葉を使わない事を求めます。今の仕様書は、どちらも満たしていません。画面の動きには関わりません。*

| 選択 | 内容 |
|:---|:---|
| 🔄 ***a（推奨）次の版で直す。2027-01-31 まで*** | 🔄 *正式版の日は変わらない。1/31 に終わらなければ、BOSS がもう一度聞く* |
| 🔄 *b 正式版の前に直す* | 🔄 *約 22 時間かかる見積もり。1/2 の引っ越しに間に合わないおそれがある* |

回答:

#### 🔄 *❓ 問 DF3. 前に決めた後回し 5 つに、終わりの日を付けてよいか*

🔄 *オーナーが前に「a」や「保留」と答えた物に、終わりの日が書いてありませんでした。日が来たら、BOSS がもう一度測り、続けるか直すかを聞きます。*

| 🔄 *#* | 🔄 *後回しにしている物* | 🔄 *なぜ* | 🔄 *終わりの日（案）* |
|:---|:---|:---|:---|
| 🔄 *1* | 🔄 *5,000 行ほどのコードのブロックで、打った字が少し遅れる* | 🔄 *ブラウザが大きな欄を並べ直すため* | 🔄 *編集の部品を作り直した時に測る。その次は 2027-06-30* |
| 🔄 *2* | 🔄 *Safari で、長い行の多いコードを打つと遅れる* | 🔄 *「画面の近くの行だけ色付け」を作る時に測り直す* | 🔄 *2027-01-13* |
| 🔄 *3* | 🔄 *12.5 万行のコードを開いた後、3.8〜6.3 秒止まる* | 🔄 *2 と同じ* | 🔄 *2027-01-13* |
| 🔄 *4* | 🔄 *速さの試験を、PC の速い方の部品だけで測る* | 🔄 *測るたびに数が揺れるのを防ぐ* | 🔄 *2027-06-30 か、測る PC を替える時* |
| 🔄 *5* | 🔄 *保存の窓が、別のフォルダから始まる事がある* | 🔄 *Edge が前のフォルダを覚えるため* | 🔄 *2027-06-30 までに求めが無ければ閉じる* |

| 選択 | 内容 |
|:---|:---|
| 🔄 ***a（推奨）表の日にする*** | 🔄 *過ぎたら、次の版を出す道具が止まる* |
| 🔄 *b 日を変える* | 🔄 *番号と日を書いてください* |

回答:

### [root-cause] 🔄 *設計が基準書から外れた原因と、再発防止 ✅*

***

## ❓ 自由記述欄

気づいたこと、聞きたいことがあれば、ここに書いてください。

回答:
