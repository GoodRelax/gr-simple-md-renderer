# .exe と設定の台本が出す短い文の一覧

全部で43項目です。LMSG-21は別の文ではなく、小さなエラー画面の表示方法です。  
直したい文があれば、番号と希望をチャットに書いてください。すべてよければ、返事はいりません。  
画面に出す文は英語のままです。

`< >` の中には、ファイルの場所や原因などが入ります。原因はWindowsの言語で表示します。

## 小さなエラー画面

| 番号 | どんな時に出るか | 英語の文 | 日本語の意味 |
|---|---|---|---|
| LMSG-10 | 開くファイルが見つかりません。 | `File not found: <path>. Check the name and the folder.` | ファイルが見つかりません。名前とフォルダーを確認してください。 |
| LMSG-11 | ファイルの代わりにフォルダーを選びました。 | `This is a folder: <path>. Open a file in it.` | これはフォルダーです。中のファイルを開いてください。 |
| LMSG-12 | ファイルが大きすぎます。 | `The file is too large: <path>. GRSMD opens files up to 5 MB.` | ファイルが大きすぎます。GRSMDは5メガバイトまでのファイルを開きます。 |
| LMSG-13 | ファイルを読めません。 | `Could not read <path>: <reason>. Close other programs that use the file, then try again.` | ファイルを読めませんでした。ファイルを使っているほかのプログラムを閉じ、もう一度試してください。 |
| LMSG-14 | GRSMDの本体が見つかりません。 | `GRSMD.html not found: <path>. Put it back, or run Register-Grsmd.ps1 again from its new folder.` | GRSMD.htmlが見つかりません。元に戻すか、新しいフォルダーでRegister-Grsmd.ps1をもう一度実行してください。 |
| LMSG-15 | 一時コピーを残す時間が短すぎます。 | `-KeepSeconds is too small. Give 5 or more, or add -NoStart.` | 指定した時間が短すぎます。5以上を指定するか、`-NoStart`を追加してください。 |
| LMSG-16 | GRSMDの本体が古すぎます。 | `This GRSMD.html is too old: <path>. Download the newest one.` | このGRSMD.htmlは古すぎます。最新版を入手してください。 |
| LMSG-17 | 一時コピーを作れません。 | `Could not write the temporary copy in <folder>: <reason>. Check the folder and the free space, then try again.` | 一時コピーを作れませんでした。フォルダーと空き容量を確認し、もう一度試してください。 |
| LMSG-18 | 指定したブラウザーが見つかりません。 | `<Edge or Chrome or Firefox> was not found. Install it, or choose another browser with -Browser.` | 指定したブラウザーが見つかりません。インストールするか、別のブラウザーを指定してください。 |
| LMSG-19 | ブラウザーを起動できません。 | `Could not start the browser: <reason>. Choose a default browser in the Windows Settings, then try again.` | ブラウザーを起動できませんでした。Windowsの設定で既定のブラウザーを選び、もう一度試してください。 |
| LMSG-21 | ファイルを開けず、小さな画面にエラーを出します。 | `<the error of LMSG-10 to LMSG-19, LMSG-30 or LMSG-41 without "Open-Grsmd: " or "Grsmd: ">` | 画面のタイトルは「GRSMD」です。指定されたエラーの文を、先頭のプログラム名なしで表示します。LMSG-35とLMSG-36も状況によりこの画面に出ます。 |
| LMSG-30 | ほかの理由でファイルを開けません。 | `Could not open the file: <reason>. Try again.` | ファイルを開けませんでした。もう一度試してください。 |
| LMSG-35 | プログラムへの指示を理解できません。 | `Could not understand the command: <the wrong argument>. Check the command, then try again.` | 指示を理解できませんでした。指示を確認し、もう一度試してください。 |
| LMSG-36 | 場所の名前が末尾の点や空白のために使えません。 | `Could not read <path>: a name in it ends with a dot or a space. Rename it, then try again.` | 場所の名前が点か空白で終わっています。名前を変え、もう一度試してください。 |
| LMSG-41 | 「プログラムから開く」の準備ができていません。 | `GRSMD is not ready for Open with. Run Register-Grsmd.ps1 again from your GRSMD folder.` | 「プログラムから開く」の準備ができていません。GRSMDのフォルダーでRegister-Grsmd.ps1をもう一度実行してください。 |

これらのエラーを文字の画面に出す場合は、文の先頭に `Open-Grsmd: ` または `Grsmd: ` が付きます。

## 設定の質問と結果

| 番号 | どんな時に出るか | 英語の文 | 日本語の意味 |
|---|---|---|---|
| LMSG-32 | 高速に開いて直接保存するためのプログラムを作る前に尋ねます。 | `Build a small program on this PC? It opens .md files faster and lets Save write to your file without a dialog. It is made from Grsmd.cs by the C# compiler of Windows and is kept in <folder>. Nothing is downloaded. [y/N]` | このパソコンに小さなプログラムを作りますか。ファイルを速く開き、保存先を尋ねずに保存できます。Windowsの機能で作り、指定のフォルダーに置きます。何もダウンロードしません。 |
| LMSG-33 | プログラムの準備ができました。 | `Ready: GRSMD opens .md files with the new program and saves without a dialog.` | 準備ができました。新しいプログラムでファイルを開き、保存先を尋ねずに保存します。 |
| LMSG-34 | プログラムを作らないと答えました。 | `Not built. PowerShell opens .md files, and Save will ask where to save, as before.` | プログラムは作りませんでした。これまでどおりファイルを開き、保存先を尋ねます。 |
| LMSG-38 | プログラムを準備できません。 | `Could not prepare the program: <reason>. PowerShell opens .md files, and Save will ask where to save.` | プログラムを準備できませんでした。別の方法でファイルを開き、保存先を尋ねます。 |

## Windowsへの登録

| 番号 | どんな時に出るか | 英語の文 | 日本語の意味 |
|---|---|---|---|
| LMSG-22 | WindowsにGRSMDを登録しました。 | `Windows now offers GRSMD for .md and .markdown files. Choose GRSMD for .md in the Windows Settings.` | Windowsが対象ファイルの候補にGRSMDを表示します。Windowsの設定で `.md` にGRSMDを選んでください。 |
| LMSG-23 | WindowsからGRSMDの登録を外しました。 | `Windows no longer offers GRSMD for .md and .markdown files. To add GRSMD again, run the script without -Remove.` | Windowsの候補からGRSMDを外しました。再び追加するには、`-Remove` を付けずに設定の台本を実行してください。 |
| LMSG-25 | 登録に必要なファイルが見つかりません。 | `Register-Grsmd: File not found: <path>. Put Register-Grsmd.ps1, Open-Grsmd.ps1 and GRSMD.html in one folder, then try again.` | 必要なファイルが見つかりません。3つのファイルを同じフォルダーに置き、もう一度試してください。 |
| LMSG-26 | フォルダーの場所に `%` が入っています。 | `Register-Grsmd: The path of the folder has a % sign: <folder>. Copy the files to another folder, then try again.` | フォルダーの場所に `%` があります。別のフォルダーにファイルをコピーし、もう一度試してください。 |
| LMSG-27 | Windowsのアカウント設定を変えられません。 | `Register-Grsmd: Could not change the settings of your Windows account: <reason>. Run the command again.` | Windowsのアカウント設定を変えられませんでした。もう一度実行してください。 |
| LMSG-28 | Windowsの設定画面を開けません。 | `Could not open the Windows Settings: <reason>. Open them yourself, and choose GRSMD for .md under Default apps.` | Windowsの設定を開けませんでした。自分で設定を開き、「既定のアプリ」で `.md` にGRSMDを選んでください。 |
| LMSG-29 | Windowsのファイル画面に変更を知らせられません。 | `Could not tell the Explorer about the change: <reason>. Sign out of Windows and sign in again.` | Windowsに変更を知らせられませんでした。Windowsからサインアウトし、もう一度サインインしてください。 |
| LMSG-37 | 登録を外す際に、使用中のファイルを削除できません。 | `<reason>. Close all GRSMD tabs, then run this command again.` | 示された原因で処理できませんでした。GRSMDのタブをすべて閉じ、この指示をもう一度実行してください。 |
| LMSG-39 | ほかの人がGRSMDのファイルを変更できる可能性があります。 | `Register-Grsmd: Other people may be able to change the files in <folder>. Copy the folder into your user folder, then run the script there.` | ほかの人がファイルを変更できる可能性があります。自分のユーザーフォルダーにフォルダーをコピーし、そこで設定の台本を実行してください。 |
| LMSG-40 | 「プログラムから開く」の登録ができました。 | `For other file types, choose <full path to GRSMD.exe> in Open with, then choose Always.` | ほかの種類のファイルには、「プログラムから開く」で示されたGRSMD.exeを選び、「常に使う」を選んでください。 |
| LMSG-42 | WindowsからGRSMDの登録を外しました。 | `Windows may remember file types you chose yourself. Choose another app for them in Windows Settings.` | Windowsが自分で選んだファイルの種類を覚えている場合があります。Windowsの設定で別のアプリを選んでください。 |
| LMSG-43 | 新しい登録ができず、以前の登録が残っています。 | `Open with still uses the previous installation of GRSMD.` | 「プログラムから開く」は、引き続き以前のGRSMDを使います。 |

## 文字の画面だけに出る文

| 番号 | どんな時に出るか | 英語の文 | 日本語の意味 |
|---|---|---|---|
| LMSG-1 | ファイルを開きました。 | `Opened in GRSMD: <full path of the target file>` | 示されたファイルをGRSMDで開きました。 |
| LMSG-2 | ファイルを開き、保存方法を知らせます。 | `Press [Save] in GRSMD to save over the file.`<br>`To save over the file, press [Save] in GRSMD and paste the path with Ctrl+V as the file name.` | 直接保存できる場合は、GRSMDの保存ボタンを押します。それ以外は、保存ボタンを押し、ファイル名に場所を貼り付けます。 |
| LMSG-3 | 一時コピーを作りました。 | `Temporary copy: <full path of the copy>` | 一時コピーの場所を示します。 |
| LMSG-4 | 一時コピーを残す時間を知らせます。 | `The temporary copy is deleted in <KeepSeconds> s.`<br>`The temporary copy is deleted in <KeepSeconds> s (Ctrl+C deletes it now).` | 指定した秒数の後に一時コピーを削除します。後者の場合は、Ctrl+Cですぐに削除できます。 |
| LMSG-5 | 一時コピーを削除しました。 | `Deleted the temporary copy: <full path of the copy>` | 示された一時コピーを削除しました。 |
| LMSG-6 | 古い一時コピーを削除しました。 | `Deleted an old temporary copy: <full path of the copy>` | 示された古い一時コピーを削除しました。 |
| LMSG-7 | 古い一時コピーを削除できません。 | `Could not delete an old temporary copy: <path>. GRSMD tries again the next time you open a file.` | 古い一時コピーを削除できませんでした。次にファイルを開く時にもう一度試します。 |
| LMSG-8 | 今回の一時コピーを削除できません。 | `Could not delete the temporary copy: <path>. GRSMD tries again the next time you open a file.` | 一時コピーを削除できませんでした。次にファイルを開く時にもう一度試します。 |
| LMSG-9 | 個人用のヘルプを作れません。 | `Could not write <path of the personal help>: <reason>. Your file opens anyway.` | 個人用のヘルプを作れませんでした。ファイルは開きます。 |
| LMSG-31 | 保存ボタンを元のファイルにつなげられません。 | `Could not connect Save to the file: <reason>. Save will ask where to save.` | 保存ボタンを元のファイルにつなげられませんでした。保存時に保存先を尋ねます。 |

## 開発者向けの文

| 番号 | どんな時に出るか | 英語の文 | 日本語の意味 |
|---|---|---|---|
| LMSG-20 | GRSMDが起動用のファイルを読めません。 | `GRSMD: the launch file could not be read.` | 起動用のファイルを読めませんでした。ブラウザーの開発者向け画面に出ます。 |
| LMSG-24 | 変更内容の確認だけを行いました。 | `Nothing was changed. To make the changes, run the command without -Plan.` | 何も変更していません。変更するには、`-Plan` を付けずに実行してください。 |

## 気になる文

| 番号 | 気になる点 | 短い文の案 |
|---|---|---|
| LMSG-9 | ヘルプを作れない時に、次に何をすればよいか分かりません。 | `Could not create your help file: <reason>. Your document will still open.` |
| LMSG-13 | 別のプログラムが原因とは限りません。 | `Could not read <path>: <reason>. Check access to the file, then try again.` |
| LMSG-19 | 既定のブラウザーを選んでも、原因が解決しない場合があります。 | `Could not start the browser: <reason>. Check your browser settings, then try again.` |
| LMSG-30 | 「もう一度試す」だけでは、原因が続く時の対処が分かりません。 | `Could not open the file: <reason>. Check the file and try again.` |
| LMSG-32 | 質問が長く、作るかどうかの判断に時間がかかります。 | `Build a local program for faster opening and direct saving? Nothing is downloaded. [y/N]` |
| LMSG-37 | 原因の内容によっては、タブを閉じるだけで解決するか分かりません。 | `<reason>. Close all GRSMD tabs and try again. If it persists, check the reason above.` |
| LMSG-40 | 「ほかの種類」が何を指すか分かりにくいです。 | `To open other file types, choose <full path to GRSMD.exe> in Open with, then Always.` |
| LMSG-43 | 以前の登録を使い続ける理由と、次にできることが分かりません。 | `Open with still uses the previous GRSMD installation. Run registration again to update it.` |