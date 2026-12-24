# 名前の監査の報告

- 日付: 2026-12-22。対象: コミット `e0b24eb` の `src/js`。
- 名前を付けた AI と別の AI が判じた。製品のコードは変えていない。
- 名前ごとの記録 `name-audit.json` は、リポジトリに入れていない。改めた名は、仕様の付録 B.1 にある。

## 1. 結果

| 項目 | 数 |
|:--|--:|
| 判じた名前 | 1,611 |
| 合う | 1,414 |
| 不適切（形） | 87 |
| 不適切（意味） | 106 |
| 裁定を待つ | 4 |

- 判じた名前の内訳: クラス 54、公開メソッド 568、内部のメソッド 601、モジュールの関数 337、クラスの真偽のフィールド 51。
- 不適切（形）の内訳: 真偽のフィールド 32、真偽を返すクエリ 44、汎用の名とやめた用語 11。
- 不適切の 193 個のうち 4 個は、後の段で消えるので改めない。改めるのは 189 個である。
- 改める段は 127 ファイルに触る: 製品 55、単体の試験 66、e2e 2、仕様 4。

## 2. やり方

1. **名前を取り出す。** TypeScript のコンパイラの API（5.9.3）を使うスクリプトで、名前・場所・JSDoc・`@purity`・戻り値の型を読んだ。
2. **確かめ 1（形）。** 基準は、上流の基準 R2 の「Naming」と NDD の NEIM である。スクリプトが、真偽の名の形と汎用の語を挙げ、監査役が全部を読んで判じた。
   - 状態を変えるコマンドが成否を真偽で返す時（例: `undo`）は、真偽の名の形を求めない。
   - ブラウザのイベントを受ける名（例: `_handlePointerDown`）は、受ける物を言うので、形では不適切としない。
3. **確かめ 2（意味）。** クラスとモジュールの名と、メソッドと関数の名だけを、60 個ずつ、文脈を渡さない AI に見せた。AI は、何をする物かを 1 文ずつ書いた。監査役が、答えを仕様 3.2 の責務、JSDoc の Summary、コードと比べた。
4. **2 回目の読み。** 合わない物と迷う物 198 個を、別の AI がもう 1 回読んだ。2 回とも合わない物と、2 回とも広すぎる物を、不適切（意味）とした。2 回目で合った物は改めない。
5. **新しい名前の確かめ。** 新しい名前が、クラスの中（関数では、使うファイルの中）で空いていて、用語集のキーと重ならないことを、スクリプトで確かめた。重なりは 0 件。真偽のフィールドを除く新しい名前は、文脈を渡さない AI にも読ませ、読み違えた 28 個を付け直して、もう 1 回読ませた。
6. **ファイルの数え方。** 参照は、TypeScript の言語サービスで数えた。型の無い所（試験・e2e・仕様）は、同じ名がほかに無い名だけを、文字で探した。だから、実際の数は少し増えうる。

| 役 | モデル | 回数 |
|:--|:--|--:|
| 監査役 | Claude Opus 5.6 | 1 |
| 1 回目の読み手 | Claude Haiku（60 個ずつ） | 26 |
| 2 回目の読み手 | Claude Sonnet（60 個まで） | 4 |
| 新しい名前の読み手 | Claude Haiku | 4 |

## 3. 効きの大きい改名 10 個

| 古い名 | 新しい名 | 理由 |
|:--|:--|:--|
| `ScrollMemento.save` | `readScrollTop` | 何も覚えないのに「覚える」と読まれる |
| `DocumentSession.getBodyText` | `getBaselineBodyText` | 基準の本文なのに「今の本文」と読まれる。古い本文を保存する誤りを招く |
| `diskTarget`（3 クラス） | `diskCheckTarget` | 「保存する先」と読まれる |
| `BlockEditController._run` | `_performTransition` | 何を動かすかを言わない（RVF-7） |
| `DocumentSearch._run` | `_searchDocument` | 同じ（RVF-7） |
| `EditPalette._runAction` | `_runGestureAction` | ボタンの機能の実行と取り違える |
| `ColorStandOff` | `CaretGapMeter` | 「色を離す物」と読まれる |
| `LongLineColors` | `LongLineSyntaxColors` | 「長すぎる行の目印の色」と読まれる |
| `PlantUMLRenderer.applyTheme` | `addThemeLine` | 文字を返すだけ。`utils.applyTheme` と同じ名 |
| `ScrollMemento.shownTop` ほか 2 つ | `shownTopEdge` ほか | 「見えているか」と読まれる。多くのクラスが使う |

## 4. 不適切な名前の一覧

### 4.1 形: 真偽のフィールド（32）

| 場所 | 古い名 | 新しい名 | 理由 | 触るファイル | 後の段 |
|:--|:--|:--|:--|--:|:--|
| `BlockEditController`:430 | `_commitsAtClick` | `_isCommitDueAtClick` | 三人称の動詞の形。クリックを待って確定する状態を表す | 1 |  |
| `BlockEditController`:432 | `_composing` | `_isComposing` | is が無い | 1 |  |
| `BlockEditController`:443 | `_hasTapOpened` | `_isOpenedByTap` | has + 過去分詞の完了形 | 1 |  |
| `BlockGapInsert`:43 | `_moveScheduled` | `_isMoveScheduled` | is が無い | 1 |  |
| `BlockGapInsert`:46 | `_pressed` | `_isPressed` | is が無い | 1 |  |
| `BlockGapInsert`:47 | `_enabled` | `_isEnabled` | is が無い | 1 |  |
| `BlockRangeSelection`:94 | `_enabled` | `_isEnabled` | is が無い | 1 |  |
| `BlockRangeSelection`:95 | `_scheduled` | `_isUpdateScheduled` | is が無く、何の予定かも言わない | 1 |  |
| `CodeDocument`:30 | `bom` | `hasBom` | 名詞だけの真偽。DocumentSession.hasBom と同じ物を別の形で呼ぶ | 4 |  |
| `CodeEditController`:112 | `_dirty` | `_isDirty` | is が無い | 1 |  |
| `CodeEditController`:118 | `_saving` | 改めない | is が無い | 1 | C6 で消える |
| `CodeEditController`:121 | `_toldSlow` | `_isSlowToastShown` | is が無く、何を知らせたかも言わない | 1 |  |
| `CodeEditController`:122 | `_toldPlain` | `_isPlainToastShown` | is が無く、何を知らせたかも言わない | 1 |  |
| `CodeEditor`:177 | `_typing` | `_isTyping` | is が無い | 1 |  |
| `CodeEditor`:178 | `_hidden` | `_isLayerHidden` | is が無く、隠れる物（色の層）を言わない | 1 |  |
| `DiagramPanController`:13 | `hasPanned` | `isPanned` | has + 過去分詞の完了形 | 1 |  |
| `DiskChangeNotice`:15 | `_running` | `_isRunning` | is が無い | 1 |  |
| `DocumentSearch`:139 | `_stale` | `_isStale` | is が無い | 1 |  |
| `ExternalImageGate`:107 | `_granted` | `_isGranted` | is が無い | 1 |  |
| `InvisibleCharOverlay`:42 | `_attached` | `_isAttached` | is が無い | 1 |  |
| `LibraryLoader`:140 | `_idleTurnRequested` | `_isIdleTurnRequested` | is が無い | 1 |  |
| `MarkdownRenderer`:84 | `_bodyStartsWithBom` | `_hasBomAtBodyStart` | 三人称の動詞の形 | 1 |  |
| `MermaidRenderer`:11 | `_missing` | `_isLibraryMissing` | is が無く、何が無いかも言わない（MarkdownRenderer._missing は集合で、種類も違う） | 1 |  |
| `SourceFileRenderer`:126 | `_missing` | `_isLibraryMissing` | is が無く、何が無いかも言わない | 1 |  |
| `RendererOrchestrator`:102 | `_redrawsAll` | `_isFullRedrawDue` | 三人称の動詞の形 | 1 |  |
| `ScrollMemento`:28 | `useDocumentScroll` | `isDocumentScrollUsed` | 命令の形で、操作に見える | 2 |  |
| `SmoothScrollEngine`:44 | `_keyHeld` | `_isKeyHeld` | is が無い | 3 |  |
| `SourceFileRenderer`:121 | `_fileHandleSupported` | `_isFileHandleSupported` | is が無い | 2 |  |
| `TableCellEditor`:148 | `_composing` | `_isComposing` | is が無い | 1 |  |
| `UIController`:136 | `_editorChangedSinceRender` | 改めない | is が無い | 6 | C4c で消える |
| `UIController`:137 | `_paletteStatesPending` | `_isPaletteUpdatePending` | is が無い | 1 | C4e で書き換わる |
| `UIController`:138 | `_buttonStatesDeferred` | 改めない | is が無い | 1 | C4e で消える |

### 4.2 形: 真偽を返すクエリ（44）

| 場所 | 古い名 | 新しい名 | 理由 | 触るファイル | 後の段 |
|:--|:--|:--|:--|--:|:--|
| `BlockEditController`:1991 | `_reachesOutOfView` | `_isPartlyOutOfView` | 真偽のクエリが三人称の動詞 | 1 |  |
| `BlockEditController`:2079 | `_onlyInserted` | `_isOnlyInsertion` | 真偽のクエリに is が無い | 1 |  |
| `ClipboardLink`:136 | `_balanced` | `_hasBalancedParentheses` | 真偽のクエリに has が無く、何がつり合うかも言わない | 1 |  |
| `ClipboardLink`:146 | `_sameUrl` | `_isSameUrl` | 真偽のクエリに is が無い | 1 |  |
| `CodeEditHistory`:101 | `startsStep` | `isNextTypingNewStep` | 真偽のクエリが三人称の動詞 | 2 |  |
| `CodeEditController`:865 | `_mayOverwrite` | `_confirmOverwrite` | may の形。実際は利用者に問う操作 | 1 |  |
| `ColorStandOff`:64 | `standsOff` | `checkGapOverLimit` | 真偽を返す読み取りが三人称の動詞。読み手は 2 回とも「色の間隔」と読んだ | 7 |  |
| `ColorStandOff`:186 | `_readWidthError` | `_checkWidthErrorExists` | 真偽を返すのに、読み手は 2 回とも誤差の値と読んだ | 1 |  |
| `DocumentLifecycle`:126 | `savesByDownload` | `isSavedByDownload` | 真偽の getter が三人称の動詞 | 3 |  |
| `DocumentSearch`:349 | `_same` | `_isSameSearch` | 真偽のクエリに is が無く、何を比べるかも言わない | 1 |  |
| `EditPalette`:609 | `contains` | `isPaletteNode` | 真偽のクエリに is が無い。ポートの isPaletteNode と同じ問い | 4 |  |
| `TableCellEditor`:232 | `containsNode` | `isInOpenCell` | 真偽のクエリに is が無い | 3 |  |
| `FileChangeCheck`:87 | `_stillShown` | `_checkFileUnchanged` | 真偽の読み取りに動詞が無い。「まだ画面に出ているか」と読まれた | 1 |  |
| `FileChangeCheck.ts`:119 | `sameBytes` | `isSameBytes` | 真偽のクエリに is が無い | 3 |  |
| `FileChangeCheck.ts`:131 | `sameStamp` | `isSameStamp` | 真偽のクエリに is が無い | 4 |  |
| `InlineRuns`:418 | `_touches` | `_isRunInRange` | 真偽のクエリが三人称の動詞で、対象を言わない | 1 |  |
| `InlineRuns`:425 | `_cutsRun` | `_isInsideRun` | 真偽のクエリが三人称の動詞 | 1 |  |
| `InlineRuns`:1087 | `_sameMark` | `_isSameMark` | 真偽のクエリに is が無い | 1 |  |
| `InlineRuns`:927 | `_works` | `_isFlankingDelimiter` | 真偽のクエリが三人称の動詞。何が働くかを読めない | 1 |  |
| `LibraryLoader`:250 | `hasFailed` | `isFailed` | has + 過去分詞の完了形 | 5 |  |
| `MarkdownTextOps`:460 | `_outsideRowPipes` | `_isOutsideRowPipes` | 真偽のクエリに is が無い | 1 |  |
| `MarkdownTextOps`:473 | `_addsOneParagraph` | `_isOneParagraphAdded` | 真偽のクエリが三人称の動詞 | 1 |  |
| `MarkdownTextOps`:615 | `_readsAsMeant` | `_isLexedAsExpected` | 真偽のクエリが三人称の動詞 | 1 |  |
| `MarkdownTextOps`:884 | `_opensMath` | `_isMathOpener` | 真偽のクエリが三人称の動詞 | 1 |  |
| `MarkdownTextOps`:1053 | `_refusesIn` | `_isLineInBlockOfTypes` | 真偽のクエリが三人称の動詞。何を断るかを読めない | 1 |  |
| `MarkdownTextOps`:1037 | `_refusesInside` | `_isLineInNestedBlockOfTypes` | 真偽のクエリが三人称の動詞。何を断るかを読めない。_refusesIn と区別できない | 1 |  |
| `MarkdownTextOps`:1203 | `_cutsInlineSyntax` | `_isInlineSyntaxCut` | 真偽のクエリが三人称の動詞 | 1 |  |
| `MarkdownTextOps`:1253 | `_cutsLinkSyntax` | `_isInsideLinkSyntax` | 真偽のクエリが三人称の動詞 | 1 |  |
| `MarkdownTextOps`:1284 | `_cutsInsertion` | `_isInsideInlineToken` | 真偽のクエリが三人称の動詞。実際は「平文でないトークンの中か」 | 1 |  |
| `MarkdownTextOps`:1304 | `_cutsTextPart` | `_isInsideTextPart` | 真偽のクエリが三人称の動詞 | 1 |  |
| `MarkdownTextOps`:1641 | `usesHardBreaks` | `canHoldHardBreaks` | 真偽のクエリが三人称の動詞 | 3 |  |
| `RendererOrchestrator`:1113 | `_onlyAnchorChanged` | `_isOnlyAnchorBlockReplaced` | 真偽のクエリに is が無い。「アンカーの位置が変わった」と読まれた | 1 |  |
| `ScrollMemento`:455 | `_inFlow` | `_isInFlow` | 真偽のクエリに is が無い | 1 |  |
| `TableCellEditor`:648 | `_linkStaysAfter` | `_isLinkRecognizedAfter` | 真偽のクエリが三人称の動詞 | 1 |  |
| `TableCellEditor`:765 | `_sameFormats` | `_hasSameFormats` | 真偽のクエリに has が無い | 1 |  |
| `TableCellEditor`:778 | `_plainFormats` | `_hasOnlyAllowedAttributes` | 真偽のクエリに見えない。「書式の値を返す」と読まれた | 1 |  |
| `TableCellEditor`:787 | `_onlyFormats` | `_hasOnlyAllowedFormats` | 真偽のクエリに見えない。「書式だけを残す」と読まれた | 1 |  |
| `TableCellEditor`:1172 | `_needsRemark` | `_hasStaleMarks` | 真偽のクエリが三人称の動詞 | 1 |  |
| `TableCellEditor`:1344 | `_sameHref` | `_isSameHref` | 真偽のクエリに is が無い | 1 |  |
| `earlyInput.ts`:25 | `pasteStartsDocument` | `canPasteStartDocument` | 真偽のクエリが三人称の動詞 | 4 |  |
| `hiddenChars.ts`:60 | `mayHoldHiddenChars` | `canHoldHiddenChars` | may は真偽の名の形に無い | 4 |  |
| `textEncoding.ts`:29 | `containsNul` | `hasNul` | 真偽のクエリが三人称の動詞 | 4 |  |
| `textEncoding.ts`:156 | `endsLineAt` | `isLineEndAt` | 真偽のクエリが三人称の動詞 | 1 |  |
| `textWidth.ts`:54 | `inRanges` | `isInRanges` | 真偽のクエリに is が無い | 1 |  |

### 4.3 形: 汎用の名と、やめた用語（11）

| 場所 | 古い名 | 新しい名 | 理由 | 触るファイル | 後の段 |
|:--|:--|:--|:--|--:|:--|
| `BlockEditController`:919 | `_run` | `_performTransition` | 汎用の動詞 run。何を動かすかを言わない（台帳 RVF-7） | 1 | C4e で書き換わる |
| `DocumentSearch`:381 | `_run` | `_searchDocument` | 汎用の動詞 run。何を動かすかを言わない（台帳 RVF-7） | 1 | C4e で書き換わる |
| `LibraryLoader`:293 | `_handle` | 改めない | 汎用の動詞 handle（台帳 RVF-7）。C5 で無くなるので改めない | 1 | C5 で消える |
| `BackgroundTask`:101 | `_runAction` | `_runTransitionAction` | 何の action かを言わない | 2 |  |
| `CodeEditController`:332 | `_runAction` | `_runTransitionAction` | 何の action かを言わない | 2 |  |
| `EditPalette`:673 | `_runAction` | `_runGestureAction` | 何の action かを言わない。2 回とも「ボタンの機能を実行する」と読まれた | 1 |  |
| `UIController`:585 | `handleRender` | `renderWithTheme` | 汎用の動詞 handle。イベントを受ける物でなく、描画を進める操作 | 16 | C7 で移りうる |
| `UIController`:607 | `handleReload` | `reloadDocument` | 汎用の動詞 handle。イベントを受ける物でなく、読み直す操作 | 18 | C7 で移りうる |
| `UIController`:697 | `doClear` | `clearDocument` | 汎用の動詞 do。何を消すかを言わない | 10 | C7 で移りうる |
| `UIController`:247 | `preprocessInput` | `unwrapMarkdown` | 汎用の動詞 process。実際は外側の markdown の囲みを外すだけ | 5 | C7 で移りうる |
| `UIController`:705 | `_resetToInitial` | `_resetToUnrendered` | やめた状態の名「初期」が残る。状態の名は unrendered（台帳 RVF-7） | 2 | C7 で移りうる |

### 4.4 意味（106）

| 場所 | 古い名 | 新しい名 | 理由 | 触るファイル | 後の段 |
|:--|:--|:--|:--|--:|:--|
| `BackgroundTask`:149 | `_watch` | `_startLimitTimer` | 「進み具合を見張る」と読まれた。実際は時間切れのタイマーを始める | 1 | C5 で書き換わる |
| `BlockCaretMap`:63 | `pointAt` | `textPlaceAtPoint` | caretAt と同じ「画面の点のカーソルの位置」と読まれた。実際は、点の前の文字の数と行の上端 | 2 |  |
| `BlockCaretMap`:101 | `lineOffsetOf` | `lineTopOfPlace` | offset が文字の数か px か読めない。実際は行の上端 | 3 |  |
| `BlockCaretMap`:132 | `caretOffsetIn` | `caretTextLineTopIn` | 「カーソルの文字の位置」と読まれた。実際は行の上端 | 4 |  |
| `BlockCaretMap`:167 | `lineAnchor` | `anchorMovedToCaretLine` | 「行のアンカーの要素を返す」と読まれた。実際はアンカーの上端をカーソルの行へ移す | 5 |  |
| `BlockEditController.ts`:161 | `isPressedControl` | `isPressedElement` | 「Ctrl キー」「部品かどうか」と読まれた。実際は押された要素と同じか | 1 |  |
| `BlockEditController.ts`:172 | `addressOf` | `linkAddressOf` | 「ブロックの場所」と読まれた。実際はリンクの行き先 | 1 |  |
| `BlockEditController`:609 | `readBlockRange` | `readSelectedBlockRange` | 「範囲の原文を読む」と読まれた。実際は今の選択が作る範囲 | 4 |  |
| `BlockEditController`:697 | `linkTarget` | `linkPasteTarget` | 「リンクの行き先」と読まれた。実際は Paste link が書き換える所 | 4 |  |
| `TableCellEditor`:613 | `linkTarget` | `linkPasteTarget` | 「リンクの行き先」と読まれた。実際は Paste link が書き換える所 | 2 |  |
| `BlockEditController`:865 | `_guardReader` | `_createGuardEvaluator` | 「読む物を守る」と読まれた。実際はガードを読む関数を作る | 1 |  |
| `BlockEditController`:1190 | `_settle` | `_enterReachedState` | 「編集を終わらせる」と読まれた。実際は、着いた状態に入る | 1 | C4e で書き換わる |
| `BlockEditController`:1287 | `_caretOf` | `_readPressPoint` | 「カーソルの位置」と読まれた。実際は押した点とセルの上端 | 1 |  |
| `BlockEditController`:1326 | `_pick` | `_pickStyleProps` | 対象が無い。「ブロックを選ぶ」と読まれた | 1 |  |
| `BlockEditController`:1584 | `_committedText` | `_textToCommit` | 「確定した後の文字」と読まれた。実際はこれから確定する文字 | 1 |  |
| `BlockEditController`:1701 | `_tapEvent` | `_eventNameForTarget` | 「タップか判じる」「イベントを扱う」と読まれた。実際は 11-c のイベントの名を返す | 1 | C4c で書き換わる |
| `BlockRangeSelection`:207 | `_previewSelection` | `_readSelectionInPreview` | 2 回とも「選択を仮に見せる」と読まれた。実際はプレビューの中の選択の端を読む | 1 |  |
| `BlockRangeSelection`:364 | `_findKindAt` | `_findButtonKindAt` | 何の種類かを言わない。「ブロックの種類」と読まれた | 1 |  |
| `CodeEditController`:450 | `_editorHost` | `_createEditorCallbacks` | 2 回とも「編集欄を入れる要素」と読まれた。実際はポートの実装を作る | 1 |  |
| `CodeEditController`:475 | `_tellPlain` | `_tellNoColorsReason` | 「平文に切り替える」と読まれた。実際は色が無い理由を知らせる | 1 |  |
| `CodeEditController`:572 | `reloadReader` | `createReloadReader` | 2 回とも「読む画面を読み直す」と読まれた。実際は、読み直しに使う読み手を作る | 5 |  |
| `CodeEditController`:832 | `_unencodable` | `_tellUnencodable` | 名詞の形のコマンド。「書けない文字を返す」と読まれた | 1 |  |
| `CodeEditController`:884 | `diskTarget` | `diskCheckTarget` | 2 回とも「保存する先」と読まれた。実際はディスクの変化を確かめる対象 | 4 |  |
| `DocumentLifecycle`:244 | `diskTarget` | `diskCheckTarget` | 2 回とも「保存する先」と読まれた。実際はディスクの変化を確かめる対象 | 4 |  |
| `UIController`:2066 | `diskTarget` | `diskCheckTarget` | 2 回とも「保存する先」と読まれた。実際はディスクの変化を確かめる対象 | 3 | C7 で移りうる |
| `CodeEditHistory`:183 | `settle` | `shrinkClosedSteps` | 「開いた記録を閉じる」と読まれた。実際は、閉じた記録を変わった所だけに縮める | 3 |  |
| `CodeEditHistory`:245 | `_edit` | `_replaceTextPart` | 2 回とも「編集を履歴に記録する」と読まれた。実際は文字の一部を置き換える | 1 |  |
| `CodeEditHistory`:279 | `_compact` | `_shrinkStep` | 2 回とも「古い記録をまとめる」と読まれた。実際は 1 つの記録を縮める | 1 |  |
| `CodeEditor.ts`:149 | `gutterOffset` | `lineNumberCharIndex` | 2 回とも「行番号の列の px」と読まれた。実際は行番号の文字列の中の位置 | 1 |  |
| `CodeEditor`:533 | `_addLines` | `_addRoomForLines` | 2 回とも「行を足す」と読まれた。実際は層の高さの余白を足す | 1 |  |
| `CodeEditor`:595 | `_writeInText` | `_writeEditInLayer` | 「入力欄の文字に書く」と読まれた。実際は色の層に書く | 2 |  |
| `クラス`:37 | `ColorStandOff` | `CaretGapMeter` | 2 回とも「色を離して見やすくする物」と読まれた。実際は、色の文字とカーソルのずれを測る | 8 |  |
| `ColorStandOff`:83 | `viewChanged` | `forgetMeasures` | 「間隔を直す」と読まれた。実際は測った値を捨てる | 5 |  |
| `ColorStandOff`:135 | `_readGap` | `_measureCaretGap` | 何のすき間かを言わない | 1 |  |
| `DiskChangeNotice`:78 | `_isCurrent` | `_isTargetCurrentDocument` | 2 回とも「ファイルがディスクと同じか」と読まれた。実際は、読んだ対象が今も確かめる文書か | 2 |  |
| `DocumentIndex`:244 | `_codeEntry` | `_createOutlineEntry` | 何をするか読めない（1 回目は不明）。実際は行のボタンを作る | 1 |  |
| `DocumentIndex`:286 | `_entriesOf` | `_headingEntriesOf` | 「文書の全部の行」と読まれた。実際は 1 ブロックの見出しの行 | 2 |  |
| `DocumentSearch`:339 | `_isOn` | `_isTogglePressed` | 2 回とも「検索が有効か」と読まれた。実際はボタンが押されているか | 1 |  |
| `DocumentSearch`:723 | `_startsToReplace` | `_matchStartsToReplace` | 1 回目は真偽と読まれた。実際は置き換える一致の位置の配列 | 1 |  |
| `DocumentSession`:101 | `getBodyText` | `getBaselineBodyText` | 2 回とも「今の本文」と読まれた。実際は最後に保存した（基準の）本文 | 8 |  |
| `EditPalette`:819 | `_openPopoverKey` | `_findOpenPopoverKey` | 2 回とも「ポップオーバーを開く」と読まれた。実際は開いている物のキーを読む | 1 |  |
| `ExternalImageGate`:304 | `_placeholderFrom` | `_findPlaceholderOf` | 2 回とも「枠を作る」と読まれた。実際は、押した要素を含む枠を探す | 1 |  |
| `InlineRuns`:449 | `_linkUnits` | `_applyLinkToUnits` | 2 回とも「リンクの要素を返す」と読まれた。実際は要素にリンクを付ける | 1 |  |
| `InlineRuns`:780 | `_spanTag` | `_parseSpanTag` | 2 回とも違う読み。実際は span タグの種類を読む | 1 |  |
| `InlineRuns`:865 | `_mapLinkText` | `_mapLinkRunsToSource` | 何から何へ写すかを言わない | 1 |  |
| `InlineRuns`:1081 | `_destination` | `_writeDestination` | 2 回とも「行き先を取り出す」と読まれた。実際は書き出す | 1 |  |
| `クラス`:113 | `LongLineColors` | `LongLineSyntaxColors` | 2 回とも「長すぎる行に付ける目印の色」と読まれた。実際は、とても長い行の構文の色 | 6 |  |
| `LongLineColors`:265 | `putChunks` | `recolorChunks` | 2 回とも「塊を入れる」と読まれた。実際は、編集の後の塊に色を付け直す | 4 |  |
| `MarkdownTextOps`:275 | `cutLineEndBreak` | `lineEndBreakLength` | 2 回とも「行末の改行を消す」と読まれた。実際は、除く文字の数を返すだけ | 5 |  |
| `MarkdownTextOps`:1127 | `_leafTable` | `_leafLineTable` | 2 回とも「Markdown の表」と読まれた。実際は、行ごとの葉のブロックの一覧 | 3 | C3 で書き換わる |
| `MarkdownTextOps`:1149 | `_lineAt` | `_findLineIndex` | 2 回とも「行の文字を返す」と読まれた。実際は行の番号 | 1 |  |
| `MarkdownTextOps`:1165 | `_mapLeaves` | `_fillLeafLines` | 2 回とも「新しい木を返す」と読まれた。実際は、渡された配列を埋める | 3 |  |
| `MarkdownTextOps`:1342 | `_innerOf` | `_innerRangeOf` | 2 回とも「中の文字を返す」と読まれた。実際は位置の範囲 | 1 |  |
| `MarkdownTextOps`:1460 | `_toInline` | `_inlineOffsetOf` | 2 回とも「文字を変換する」と読まれた。実際は位置を写す | 1 |  |
| `MarkdownTextOps`:1475 | `_regionOf` | `_regionToRewrite` | 何の範囲かを言わない。実際は書き直すトークンの範囲 | 1 |  |
| `MarkdownTextOps`:1581 | `_stripGroup` | `_stripBreaksOfGroup` | 何を外すかを言わない。実際は、意味の無い行末の空白 | 2 |  |
| `PlantUMLRenderer`:271 | `applyTheme` | `addThemeLine` | 2 回とも「図の色を変える」と読まれた。実際は、図の原文に !theme の行を足した文字を返す。utils.applyTheme とも同じ名 | 1 |  |
| `RendererOrchestrator`:302 | `_settleLibraries` | `_requestMissingLibraries` | 2 回とも「読み込みを待つ」と読まれた。実際は、足りないライブラリを求める | 1 | C5 で書き換わる |
| `RendererOrchestrator`:480 | `_codeViewIsCurrent` | `_createCodeViewCheck` | 2 回とも真偽と読まれた。実際は、後で確かめる関数を返す | 2 |  |
| `RendererOrchestrator`:490 | `_settleCodeView` | `_requestCodeViewLibraries` | 2 回とも「コードビューを仕上げる」と読まれた。実際は、足りないライブラリを求める | 2 | C5 で書き換わる |
| `RendererOrchestrator`:937 | `_capture` | `_captureElementAnchor` | 何を写し取るかを言わない | 1 |  |
| `ScrollMemento`:45 | `save` | `readScrollTop` | 2 回とも「位置を覚える」と読まれた。実際は今の値を返すだけで、何も覚えない | 4 |  |
| `ScrollMemento`:376 | `shownRight` | `shownRightEdge` | 2 回とも違う読み。実際は見えている範囲の右端の位置 | 6 |  |
| `ScrollMemento`:385 | `shownTop` | `shownTopEdge` | 2 回とも違う読み。実際は見えている範囲の右端の位置。上端 | 12 |  |
| `ScrollMemento`:395 | `shownBottom` | `shownBottomEdge` | 2 回とも違う読み。実際は見えている範囲の右端の位置。下端 | 7 |  |
| `ScrollMemento`:446 | `_placeFrom` | `_placeIndexFrom` | 2 回とも「場所を作る」と読まれた。実際は子の番号 | 1 |  |
| `ScrollMemento`:543 | `_scrollSearchSpan` | `_scrollSearchSpanPx` | 2 回とも違う読み（1 回は動詞）。実際は、探す幅の px | 2 |  |
| `SourceFileRenderer`:472 | `_hljsReady` | `_waitForHljs` | 2 回とも真偽と読まれた。実際は待つ操作 | 2 |  |
| `SourceFileRenderer`:546 | `_backgroundColors` | `_storedColorHtml` | 2 回とも「背景の色」と読まれた。実際は、裏で作った色付きの HTML | 1 |  |
| `SourceFileRenderer`:602 | `_awaitColors` | `_startMissingColors` | 2 回とも「色を待つ」と読まれた。実際は、色が無ければ色付けを始める。_waitForColors とも区別できない | 1 |  |
| `SourceFileRenderer`:657 | `_tellEditingOff` | `_tellColorsOffInEditor` | 2 回とも「編集できない」と読まれた。実際は、編集中の色が無い知らせ | 1 |  |
| `TableCellEditor`:316 | `planFor` | `canKeepTableId` | 2 回とも「計画を返す」と読まれた。実際は計画を持ち、表の ID を保てるかを返す | 3 |  |
| `TableCellEditor`:528 | `_sampleCells` | `_createSampleCells` | 2 回とも「セルを抜き出す」と読まれた。実際は見本のセルを作る | 1 |  |
| `TableCellEditor`:553 | `cellAt` | `cellPositionOf` | 2 回とも「位置からセルを返す」と読まれた。実際は、要素から行と列を返す | 4 |  |
| `TableCellEditor`:566 | `cellAfter` | `cellPositionAfterOperation` | 2 回とも「次のセル」と読まれた。実際は、表の操作の後の行と列 | 2 |  |
| `TableCellEditor`:805 | `_normalized` | `_normalizedHtml` | 何を整えるかを言わない | 1 |  |
| `TableCellEditor`:1244 | `_pointAt` | `_domPointAt` | 2 回とも「画面の点」と読まれた。実際は、文字の位置を DOM の位置に直す | 1 |  |
| `TableCellEditor`:1387 | `_rawContext` | `_formatContext` | 2 回とも「まわりの原文」と読まれた。実際は書式の処理に渡す道具。BlockEditController の名とそろえる | 1 |  |
| `TableCellEditor`:1414 | `_block` | `_modelBlock` | 2 回とも画面の要素と読まれた。実際はモデルのブロック | 1 |  |
| `UIController`:1001 | `_saveKeyAction` | `_actionForSaveKey` | 2 回とも「保存を行う」と読まれた。実際は、行う関数を返す | 1 | C7 で移りうる |
| `UIController`:1159 | `_writeClipboardLater` | `_writeClipboardAsync` | 2 回とも「時間を置いて書く」と読まれた。実際は、非同期の API で今すぐ書く | 1 | C7 で移りうる |
| `BackgroundTask.ts`:24 | `background` | `backgroundTaskTransitions` | 2 回とも「裏で動かす」と読まれた。実際は 11-j の表の 1 行を作る | 1 |  |
| `CodeEditController.ts`:28 | `mode` | `codeEditModeTransitions` | 2 回とも「今のモード」と読まれた。実際は 11-h の表の 1 行を作る | 1 |  |
| `EditPalette.ts`:234 | `gesture` | `gestureTransitions` | 2 回とも「操作を扱う」と読まれた。実際は 11-d の表の 1 行を作る | 1 |  |
| `EditPalette.ts`:284 | `display` | `displayTransitions` | 2 回とも「パレットを出す」と読まれた。実際は 11-f の表の 1 行を作る | 1 |  |
| `LibraryLoader.ts`:51 | `library` | `libraryTransitions` | 2 回とも「ライブラリを返す」と読まれた。実際は 11-g の表の 1 行を作る | 1 |  |
| `LibraryLoader.ts`:76 | `page` | `pageStartupTransitions` | 2 回とも「ページを返す」と読まれた。実際は 11-g の表の 1 行を作る | 1 |  |
| `BlockEditController.ts`:216 | `moveCells` | `moveCellTransition` | 2 回とも「セルを動かす」と読まれた。実際は表の交点を作る | 1 |  |
| `EditPalette.ts`:286 | `toMenu` | `popoverSwitchTransition` | 2 回とも画面の操作と読まれた。実際は表の交点を作る | 1 |  |
| `EditPalette.ts`:288 | `closeMenu` | `popoverCloseTransition` | 2 回とも画面の操作と読まれた。実際は表の交点を作る | 1 |  |
| `EditPalette.ts`:291 | `resized` | `resizeTransition` | 2 回とも画面の操作と読まれた。実際は表の交点を作る | 1 |  |
| `MarkdownBlockModel.ts`:114 | `alignPart` | `alignTokensToBody` | 2 回とも「表の列そろえ」と読まれた。実際は、トークンを本文の位置に合わせる | 1 |  |
| `MarkdownBlockModel.ts`:205 | `sameLinks` | `keptOrFreshLinks` | 2 回とも真偽と読まれた。実際は、同じなら古い物、違えば新しい物を返す | 3 |  |
| `MarkdownRenderer.ts`:51 | `assignLinksId` | `linksIdOf` | 2 回とも「リンクに ID を付ける」と読まれた。実際は、定義の組の ID を返す | 1 |  |
| `SaveTrace.ts`:144 | `typeOf` | `fileTypeOf` | 2 回とも「値の型」と読まれた。実際はファイルの拡張子 | 3 |  |
| `backgroundTasks.ts`:30 | `withEnd` | `withEndMatch` | 2 回とも「終わりの処理を足す」と読まれた。実際は、末尾でも一致する正規表現を返す | 1 |  |
| `backgroundTasks.ts`:95 | `replaceWatched` | `replaceAllChecked` | 2 回とも違う読み。実際は、エンジンのあきらめを確かめながら置き換える | 2 |  |
| `earlyInput.ts`:36 | `dropHandlePromise` | `requestDroppedHandle` | 2 回とも違う読み（drop を動詞と読んだ）。実際は、落とした物のファイルの handle を求める | 4 |  |
| `earlyInput.ts`:98 | `utf8Of` | `textFromBase64` | 2 回とも向きが逆に読まれた。実際は Base64 を文字に戻す | 1 |  |
| `jsonFold.ts`:98 | `pairMembers` | `membersInBrackets` | 2 回とも「キーと値を組にする」と読まれた。実際は、かっこの間の要素を返す | 1 |  |
| `lazyMath.ts`:60 | `drawFormula` | `formulaHtml` | 2 回とも「画面に描く」と読まれた。実際は HTML の文字を返す | 2 |  |
| `nestingLimit.ts`:20 | `quickRuleLine` | `createQuickRulePattern` | 2 回とも読めない。実際は速い正規表現を返す | 1 |  |
| `nestingLimit.ts`:38 | `nestingLimit` | `createNestingLimiter` | 2 回とも「深さの上限の数」と読まれた。実際は marked の拡張を作る | 9 |  |
| `urlEnds.ts`:6 | `stripUrlEnds` | `trimUrlWhitespace` | 2 回とも「句読点を外す」と読まれた。実際は、前後の空白と制御文字を除く | 8 |  |
| `utils.ts`:299 | `isPastActivation` | `isBeyondDragThreshold` | 2 回とも「時間や時点」と読まれた。実際は、動いた距離が閾値を超えたか | 9 |  |
| `utils.ts`:319 | `diagramControllersFor` | `enabledDiagramControls` | 2 回とも「コントローラを返す」と読まれた。実際は、使う操作の真偽の組を返す | 5 |  |

## 5. 裁定を待つ名前（4）

| 名前 | 中身 |
|:--|:--|
| `DocumentLifecycle`・`RendererOrchestrator`・`FileChangeCheck` | Use Case の層なのに、名が動詞句でない（R2 Naming の「レイヤー別のコンポーネント・クラス名」）。読み手は意味を正しく読んだ。前の 2 つは、責務が 1 つの動詞句に収まらない。`FileChangeCheck` の案は `CheckFileChange` |
| `UIController._onTransitionEnded` | CSS の transition と取り違えられた。C4e で消えるので、改めない |

## 6. 後の段で消えるか、書き換わる名前

- 消える名前と書き換わる名前には、`name-audit.json` の `laterStep` に段を書いた。C8 は、その時点で残る名前だけを改める。
- 「書き換わる」の名前は、その段が新しい名前を使ってよい。使えば、C8 で 2 回改めずに済む。
- C2 が作るポート（`renderingPorts.ts`）は、今のメソッドの名を写す。C8 は、ポートの側も一緒に改める。
- C2〜C8 で生まれた名前は、C9 の 2 回目の監査で見る。

## 7. 監査の範囲の外で見つけた物

設計 4 章の範囲に無い名前は、形だけを見た（`name-audit.json` の `formOnlyNames`、123 個）。真偽の名の形でない物が 26 個ある。改めるかは決めていない。

| 場所 | 型 | 名 | 案 |
|:--|:--|:--|:--|
| `classes/BlockEditController.ts:32` | TextPlace | `afterSpace` | `isAfterSpace` |
| `classes/BlockEditController.ts:53` | CellTarget | `selectAll` | `selectsAll` |
| `classes/BlockEditController.ts:94` | OpenEditor | `matched` | `isStyleMatched` |
| `classes/CodeEditHistory.ts:55` | OpenStep | `changed` | `isChanged` |
| `classes/DocumentIndex.ts:221` | 関数の中 | `sameAt` | `isSameAt` |
| `classes/DocumentLifecycle.ts:50` | SaveResult | `applied` | `isApplied` |
| `classes/DocumentSearch.ts:46` | SearchConditions | `matchCase` | `matchesCase` |
| `classes/InlineRuns.ts:48` | InlineRun | `closing` | `isClosing` |
| `classes/InlineRuns.ts:62` | InlineContext | `inTableCell` | `isInTableCell` |
| `classes/InlineRuns.ts:74` | InlineOp | `strictEnds` | `hasStrictEnds` |
| `classes/MarkdownBlockModel.ts:21` | TableReplacePlan | `keptId` | `isIdKept` |
| `classes/MarkdownTextOps.ts:48` | LexContext | `localCheck` | `checksLocally` |
| `classes/MarkdownTextOps.ts:58` | LeafInfo | `quote` | `isInQuote` |
| `classes/MarkdownTextOps.ts:58` | LeafInfo | `list` | `isInList` |
| `classes/MarkdownTextOps.ts:62` | InlineRange | `inTableCell` | `isInTableCell` |
| `classes/MarkdownTextOps.ts:78` | RewriteWork | `inTableCell` | `isInTableCell` |
| `classes/MarkdownTextOps.ts:80` | RewriteWork | `localCheck` | `checksLocally` |
| `classes/MarkdownTextOps.ts:759` | 関数の中 | `inLeaf` | `isInLeaf` |
| `classes/MarkdownTextOps.ts:829` | 関数の中 | `breaksAt` | `isBreakAt` |
| `classes/MarkdownTextOps.ts:1489` | 関数の中 | `merges` | `isMergeable` |
| `classes/RendererOrchestrator.ts:25` | PendingAnchor | `afterSpace` | `isAfterSpace` |
| `classes/SaveTrace.ts:7` | SaveTraceContext | `id` | `hasPickerId` |
| `classes/SaveTrace.ts:7` | SaveTraceContext | `startIn` | `hasStartIn` |
| `classes/ScrollMemento.ts:22` | ScrollWatch | `moving` | `isMoving` |
| `spellCheck.ts:108` | 関数の中 | `has` | `isInDictionary` |
| `wheelForwarding.ts:32` | 関数の中 | `scrolls` | `isScrollable` |

## 8. この監査の限界

- 読み手の AI には、プロジェクトの短い説明（製品の種類とクラスの名の一覧）が、起動の時に自動で渡っていた可能性がある。仕様とコードは渡していない。
- 同じ種類の AI が読んだので、人の読み方とは違いうる。
- 品詞だけが表と違い、読み手が正しく読んだ名前は「合う」とした。例: 画面を読むのに名詞句の名（最大 118 個）、過去分詞で終わる名（例: `SourceFileRenderer._coloringEnded`、約 10 個）。
- 引数と局所変数の名は見ていない。画面に出る名前は、判じていない。

## 9. 2 回目の監査（2026-12-24）

- 対象: コミット `47ed5b9` の、1 回目の後の改名（C8）より後に増えた名と、ライブラリを呼ぶクラスの名。69 個。
- やり方は 1 回目と同じ。形を読み、名だけを文脈を渡さない AI 2 人（Claude Haiku と Claude Sonnet）に読ませ、2 回とも合わない物を不適切（意味）とした。
- 判じた人は Claude Opus 5.6。そのうち `_sourceCellBelow` と `_softBreakAt` は、判じた人が付けた名なので、調整役も判じた。
- 1 回目の読み手には、名を 2 つ誤って渡した（`HljsColorizer` と `PlantUmlTextEncoder`）。2 回目の読み手が正しい名を読み、どちらも合った。

| 項目 | 数 |
|:--|--:|
| 判じた名前 | 69 |
| 合う | 54 |
| 不適切（形） | 2 |
| 不適切（意味） | 13 |

| 場所 | 古い名 | 新しい名 | 理由 |
|:--|:--|:--|:--|
| `HljsColorizer` | `knows` | `isKnownLanguage` | 真偽のクエリが三人称の動詞 |
| `HljsColorizer` | `namesLanguage` | `hasLanguageName` | 真偽のクエリが三人称の動詞 |
| `mermaidLimits.ts` | `limitKinds` | `applyKindLimits` | 「種類の一覧を返す」と読まれた。実際は、種類に上限を付ける |
| `mermaidLimits.ts` | `limitedLook` | `limitedHandDrawnPlugin` | 「上限の値」「簡単な見た目」と読まれた。実際は、手書き風の部品 |
| `mermaidLimits.ts` | `SLOW_KINDS` | `SLOW_DIAGRAM_LIMITS` | 「遅い種類の一覧」と読まれた。実際は、数の上限 |
| `mermaidLimits.ts` | `PLAIN` | `UNLIMITED_KINDS` | 「素の文字」と読まれた。実際は、上限の無い元の関数 |
| `mermaidLimits.ts` | `startDrawing` | `resetSpent` | 「描き始める」と読まれた。実際は、数を 0 に戻す |
| `mermaidLimits.ts` | `lengthOf` | `extentOf` | 「文字の長さ」と読まれた。実際は、最大と最小の差 |
| `mermaidLimits.ts` | `filledLength` | `filledWidthPlusHeight` | 「線の長さ」と読まれた。実際は、塗る図形の幅と高さの和 |
| `mermaidLimits.ts` | `withoutAliasLines` | `withoutAliasTargets` | 「文字の行を消す」と読まれた。実際は、別名の行き先を切る |
| `openMermaid.ts` | `NO_KINDS` | `NOT_DIAGRAM_KINDS` | 「空の集まり」と読まれた |
| `openMermaid.ts` | `WITH_INNER` | `NESTED_DIAGRAM_SAMPLE` | 「種類の集まり」と読まれた。実際は、中に図を持つ見本の文 |
| `formulaLimits.ts` | `countPieces` | 数式の上限の作業（RVF-107）が改める | 「数えて返す」と読まれた。実際は、数える仕掛けを付ける |
| `MarkdownTextOps` | `_softBreakAt` | `_editWithSoftBreak` | 「位置を返す」と読まれた。実際は、書き換えを返す |
| `BlockEditController` | `_sourceCellBelow` | `_cellBelowOffset` | 「セルの原文を返す」と読まれた。実際は位置 |
