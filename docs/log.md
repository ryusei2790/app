- 2026-10-21 dev-12: NEXT_PUBLIC_GOOGLE_CLIENT_ID を Vercel に追加（本番・Preview）

## 2026-10-25 dev-14: 週1の定期バックアップ（mywork#764 ②）
- 何を: `src/lib/backup/weekly.ts`（ファイル名・age 暗号化/復号・間引き）、`scripts/backup/`（weekly-backup.ts・restore-drill.ts・run.sh・check-fresh.sh・setup.sh）、テスト `tests/unit/backup.test.ts`・`tests/db/backup.test.ts`
- なぜ: 設計書（kakebo_next/docs/2026-10-24_定期バックアップ_設計.md）の決定 A（Mac launchd 週1＋Google Drive・age・直近8週＋月初12か月）
- 決めたこと: 暗号化は npm の age-encryption（age CLI と同じ形式。brew の age を入れなくても動く）。8日監視は gh-local-bridge を書き換えず、毎日 12:00 の launchd（check-fresh.sh）にした（bridge.sh は他セッションの未コミット変更があり、同じ PR に入れられないため）。復元テストの一致判定は件数（共通カテゴリーの id は DB ごとに違うので、本番のファイルではハッシュは一致しなくてよい）

## 2026-10-25 dev-8: 運用手順書（mywork#764 ⑤）
- 何を: docs/procedures.md（デプロイ・migration・鍵の更新・費用の上限・バックアップ/監視の確認と復元・困ったとき）
- なぜ: 本番の手順が kakebo_next/docs と README に散らばっていたので、app リポの中に1か所にまとめた

## 2026-10-25 dev-8: 更新履歴とデータの持ち方（mywork#764 ⑥）
- 何を: /about/changes（lib/changes/history.ts）、メニューと about ヘッダに導線、テスト C1〜C3
- なぜ: 本番アプリとして何が変わったか・データをどこに置きどう消せるかを本人が読めるように

## 2026-10-29 第3弾 質問して集計（mywork#500、dev-3）
- /ask と POST /api/v1/ask を追加。質問はルールで読み（lib/ask/reader.ts）、数字は summarize（画面・MCP と同じ）で出す。外部 AI は使わない
- スマホ幅の通し操作で直した点: 横の余白・入力欄の位置・送信中の表示・文と棒の重複・期間を変えたら比較を外す・1カテゴリーの内訳は月別

## 2026-11-01 定期バックアップが Drive の一覧で止まる（mywork#1031）
- 何を: 11/1 10:00 の launchd 実行が、暗号化ファイルを書いた後の readdir で11時間止まり、ok 行が出ず監視が失敗と判定した。一覧を ls の子プロセス＋30秒の時間制限に変えた
- なぜ: launchd からの Drive の open(2) は EPERM（#839）だけでなく返らないことがある。node の readdir はスレッドプールで止まるので中からは切れない
- 結果: 時間切れ・拒否は整理だけ飛ばして ok:true で終わる

## 2026-11-01 tsx の固定と台帳での整理（mywork#1033）
- 何を: tsx を devDependencies に完全固定し run.sh は node_modules/.bin/tsx を直接呼ぶ。古いファイルは台帳 ~/.config/kakebo-backup/written.txt と rm（時間制限つき）で消す
- なぜ: npx は未固定の版を取得しうるので DATABASE_URL 入りの環境で使わない。launchd の一時ジョブで試すと Drive への書き込みと rm は成功し ls だけ返らなかった。TCC で bash や node に権限を与えると範囲が広いので台帳にした
- 結果: 一覧が取れないときも整理が動く。削除の失敗はログの deleteFailed に出し、バックアップは成功扱い

## 2026-11-05 標準3つ＋拡張機能（mywork#1150 第1弾）
- 何を: catalog.ts を「標準3つ（手入力 /entry・レシート・今月の決算 /closing）＋常設（チャット・設定）＋拡張機能」に。カレンダー・収支一覧は拡張機能へ。ホーム /start（大きいボタン3つ＋拡張機能＋右下チャット）、拡張機能の ON/OFF・並べ替え画面 /extensions（PUT /api/v1/menu を流用）、ログイン後・PWA の起動先を /start に。migration で既存ユーザーに home・transactions を先頭に入れる
- なぜ: 本人「メニューがぐちゃぐちゃ。標準は3つだけ、他は消さずに拡張機能」。設計 Q1〜Q8 は本人「全部推し」（#1150）
- 結果: 決算は場所だけ（提案ボットは第2弾）。機能は1つも消していない（OFF でも URL・API・cron は動く）

## 2026-11-05 第2弾の反映（dev-4）
- 本人 A（#1150）。migration dry-run は closing_reports 1本。`supabase db push` が自動モードで拒否→本人に実行を依頼し、マージは migration 後に回した（表が無いと決算画面が落ちるため）

## 2026-11-10 レシートの消費税の方式を金額の整合で決める（app#42、dev-15）
- 何を: AI の出力に `subtotal`（小計の印字）を追加し、`tax_lines` は内税・外税とも税率ごとの税額を読ませる。`judgeTax`（schema.ts）で 小計=合計→内税／小計＋消費税=合計→外税（税込の合計を登録・税を明細に按分）／どちらでも合わない→従来の不整合の扱い。小計の候補は印字の小計→値引き後の明細の和の順。外税の税の行があるのに 合計=小計なら「合計の欄に小計を読んだおそれ」で確認へ。確認画面の合計の下に式を表示
- なぜ: 本人 app#42「小計の後に消費税を足すレシートで、小計の金額を登録してしまう可能性」。店ごとに方式を定義せず金額同士で決める。AI の tax_mode の取り違え（外税を内税・分からない）も金額で直る
- 1円のずれ: 許さない（完全一致だけ）。税額は印字の丸め済みの値を読むので正しく読めれば必ず合う。ずれたら警告で確認へ（合計の欄は読めた合計のまま）
- DB: 変更なし（migration 不要）

## 2026-12-03 パスワードを忘れたときの再設定（mywork#1680 選ぶ点4、dev-6）
- 何を: ログイン画面に「パスワードを忘れた方」。/forgot-password（メールを入れる）→ メールのリンク /reset-password?token=…（新しいパスワードを2回）→ /login?reset=done。API `POST /api/auth/password-reset/request`・`/confirm`（本体 `src/lib/auth/password-reset.ts`）
- なぜ: UX 調査 KU13「パスワードを忘れた入口が無い（本番も）」。本人 12/2 13:31「全部押しで」・12/3「全部推しでやりたい…」＝選ぶ点4 A（メールの設定は公式 LINE の課 #999 と同じ時に1回で）
- 決めたこと:
  - Supabase の resetPasswordForEmail（Supabase がメールを送る）は使わない。使うと本番の認証の設定（SMTP・リダイレクト URL・文面）を変えることになり、本番は「Require current password when updating」が ON（運用手順書 7.）で、再設定の画面から updateUser を呼ぶと今のパスワードを求められうる。ブラウザの PKCE のリンクは頼んだブラウザでしか開けない（ホーム画面のアプリで頼んでメールから開くと失敗）
  - 代わりに Supabase には `admin.generateLink({type:"recovery"})` で合言葉（hashed_token）だけを作らせ（メールは送らない）、メールは CompanyBrain（#999）と同じ Resend・mail.frural.jp で送る。確定はサーバーで `verifyOtp` → `admin.updateUserById`。確かめに出来たセッションは閉じる（ほかの端末・AI との接続はそのまま）
  - 要る環境変数（サーバーだけ）: `RESEND_API_KEY`・`MAIL_FROM`・`SUPABASE_SERVICE_ROLE_KEY`。どれかが無いあいだは受付が 503（`mail_not_configured`）で、画面は「いまはメールでの再設定を受け付けていません（メールは送っていません）」。嘘の「送りました」は出さない。送信の失敗は 502
  - ⚠ `SUPABASE_SERVICE_ROLE_KEY` は RLS を通らない鍵。このアプリで初めて本番に入れる。使うのは再設定の2か所だけ（合言葉を作る・パスワードを書く）
  - 登録が無いメールでも同じ 200（「登録されているアドレスなら送りました」）。回数の上限（同じメール 1時間3回・同じ IP 10回）は登録の有無を見る前に数える
  - リンクの origin は本番固定（https://kakebo-omega.vercel.app）。Host を偽ったリンクを送らせない
  - 確定ではログインさせない（ブラウザのパスワード保存に新しい値を入れてもらうため）。合言葉は読んだらアドレス欄から消す。新しいパスワードは 8〜72 文字
- DB の変更なし。Supabase の本番の認証の設定は触っていない
- 「何が外に出るか」の表（DATA_FLOW）に「パスワードを忘れたとき → Resend」の行を足した（S13 が api.resend.com を見つけて落ちたため）。本番の URL はこのアプリ自身なので S13 の対象外に
- 結果: 単体 497（496 pass・1 skip。tests/unit/password-reset.test.ts 10件を追加）、DB/API 299/300（tests/api/password-reset-api.test.ts 5件を追加＝本物のローカル GoTrue で受付→リンク→新しいパスワードでログイン・古いのは不可・2回目は不可・登録なしは同じ 200 でメールなし。落ちた1本は R5＝ローカル DB に別ブランチの表が残っているため。前から・範囲外）、E2E 32/32（tests/e2e/password-reset.spec.ts 4件を追加、375px、メールの設定なし）、tsc OK・eslint は前からの warning 2件だけ。ローカル Supabase＋偽の Resend で 375px の通し（写真 docs/pr/1680-password-reset/）
- 本番の環境変数（名前だけ、12/03）に SUPABASE_SERVICE_ROLE_KEY・RESEND_API_KEY・MAIL_FROM はどれも無い＝本番では「送れない」案内だけが出る。届くようにするのは本人の手（#1680 のコメント）


## 2026-12-03 数字で確かめる仕組み（mywork#1680 ⑩ KP3、dev-11）
- 食い違いの確認: UX 調査は「成功・失敗・秒数の記録は残していない」と書いたが、`receipt_parse_logs`（10/08 の回数制限 #229）に1回ごとの status（succeeded・failed・cancelled）と created_at・finished_at があり、**成功・失敗・秒数はもう残っていた**。本番の件数（12/03、READ ONLY で件数だけ。中身・金額は読んでいない）: 50回（成功 49・失敗 1、10/21〜12/03）、秒数の中央値 4.4・最大 18.2。足りないのは「警告の有無」と「失敗の種類」だけ → **新しい表は作らず、この表に列を3つ足す**
- 何を（記録）: migration `20261203100000_receipt_parse_log_outcome.sql`（draft_status・warning_codes・failure_reason。中身は入れない）。`lib/receipt/outcome.ts` で下書きから状態とコードだけを取り出し、`lib/admin-db.ts` が予約を閉じたあとに生の SQL で書く。**列が無い DB（本番に当てる前）でも読み取りは止めない**（書けなければ警告のコードだけログに出して進む。テストで列を隠して確かめた）
- 何を（評価）: `lib/receipt/eval.ts`（採点: 合計・日付・店名・行数・明細の和・警告なし。読めなかった枚も分母に入れる）、`scripts/receipt-eval/run.ts`（手元の評価フォルダの写真をアプリと同じ形にそろえて readReceipt で読む。リポの中のフォルダは拒否・本物の AI は --yes が要る）。置き場所と手順は procedures.md 9.
- 偽の写真での試し: sharp で作った架空のレシート画像 3枚＋壊れたファイル 1枚（スクラッチの一時フォルダ。リポに入れていない）を RECEIPT_PARSER=mock で通した → 読めた 3/4・壊れた1枚は not_image・3000×8000 の写真は縮小されて読めた・合計の正解を違えた枚は「合計が正しい」が 0
- 写真の保存: 本番の Supabase Storage はバケット 0・ファイル 0（12/03）。コードも画像をメモリだけで扱う（P5）→ 過去の写真は使えない。評価セットは本人が新しく 20〜30枚置く
- migration は本番に当てていない。#1680 で本人待ちの「本番 DB の2行」（20261202000000・20261203000000）と同じ `db push` で一緒に当たる（列を足すだけなのでコードより先でも後でもよい）
- 重なり: 古い open の app#31（Stripe、範囲外）が route.ts・admin-db.ts・quota.ts・schema.prisma を触っている。あちらを再開するときに合わせる

## 2026-12-06 定期バックアップの失敗の直しと残し方（mywork#1730、dev-7）
- 何が起きた: 12/06 10:00 の定期バックアップが `{"ok":false,"error":"Cannot read properties of undefined (reading 'findMany')"}`。本番の作業ツリー（~/.local/share/kakebo-backup）の Prisma client は 11/08 に作られたもので、`monthlyGoal` が無かった（index.d.ts に monthlyGoal 0件）。MonthlyGoal は 11/19（#41）に schema へ、書き出し（full-json.ts）が読み始めたのは 12/02（#48）。run.sh は package-lock.json が変わったときだけ `prisma generate` を流していた（lock は 11/05 から不変）
- 直し: run.sh の印を `package-lock.json`＋`prisma/schema.prisma` のハッシュに（どちらかが変われば npm ci＋generate）
- 残し方: 本人 12/06「半年分くらいは残しておこう。バックアップが正常に取得できたら一番古いバックアップを一つ消すって設計にしてよ」→ `KEEP_RECENT=8`＋`KEEP_MONTHS=12` をやめ `KEEP_COUNT=26`。`selectToDelete` は 26本を超えていれば一番古い1本だけを返す。流れを `src/lib/backup/run-weekly.ts` に切り出し（作る→置く→大きさを確かめる→1本消す）、確かめた回だけ消す。大きさは別プロセスの stat（`fileSizeBounded`、Drive で止まっても待ち続けない）
- 決めたこと: 大きさが違う＝置けていない → ok:false（消さない）。確かめられない（stat が拒まれる・時間切れ）→ バックアップは ok:true のまま `verified:false` で消さない（launchd の TCC で stat だけ拒まれた場合に毎週失敗の Issue が立たないように。消さない向きにだけずれる）。一覧が取れたときは台帳ではなく一覧で数える（台帳にだけ残った名前で多く数えて早く消さないため）
- テスト: tests/unit/backup-run-weekly.test.ts（成功→一番古い1本だけ／26本以下は消さない／作る・置く・大きさ違いで失敗→消さない／確かめられない→消さない／一覧が取れないときは台帳で）、backup.test.ts の間引きを書き直し。npm test 612 pass


## 2026-12-06 すぐ移せる作り（mywork#1729 K1、dev-3）
- 何を: 本番の URL を `src/lib/app-origin.ts` の1か所に。環境変数 `APP_ORIGIN`（https の origin）があればそれ、無い・形がおかしいときは今の https://kakebo-omega.vercel.app。パスワード再設定のリンク（`password-reset.ts` の `PRODUCTION_ORIGIN` の直書き）をこれに替えた。テスト `tests/unit/app-origin.test.ts`・`password-reset.test.ts` に2件
- なぜ: 本人の決定（#1729 の 6）「Vercel は当面 Hobby・すぐ移せるように」。frural チームへ移して URL が変わっても、環境変数1つで済むように
- 決めたこと: 形がおかしい値（http・パスつき・ユーザー名つき）は使わず今の URL に戻す（入れ間違いで本番のリンクを壊さない・http のリンクを送らない）。プレビューは今までどおりリクエストの origin（APP_ORIGIN を見ない）
- 手順書: docs/procedures.md 10.（いまのプラン・要る環境変数の名前・A 個人側を Pro に／B frural チームへ移す・URL が変わったとき）
- 確かめたこと（読むだけ）: 家計簿の個人側も CompanyBrain の frural チームも **Hobby**（12/06 `vercel api` の billing.plan）

## 2026-12-06 dev-10: 全員分のバックアップ（mywork#1729 K3）
- 何を: 週1の定期バックアップを本人の分だけ（kakebo-full）から全員分（`YYYY-MM-DD_kakebo-all.json.age`）に。`src/lib/backup/all-users.ts`（形・確かめ・戻す段取り）・`all-users-db.ts`（DB につなぐ）・`restore-args.ts`、`lib/admin-db.ts` に auth.users の一覧、`scripts/backup/restore-all.ts`＋`restore.sh`（1人だけ戻す・全部戻す）、run.sh に `--dry-run` と `KAKEBO_BACKUP_WT`、テスト `tests/unit/backup-all-users.test.ts`・`tests/db/backup-all-users.test.ts`
- なぜ: 公開準備 K3（他人のお金のデータを預かる前に、全員分を自前で残す。本人の決定 6「無料・自前」）
- 決めたこと: pg_dump ではなく「1人分＝画面の書き出しと同じ kakebo-full」を全員分まとめる形にした。1人だけ戻す・全部戻すのどちらも今の restoreBackup（空の帳簿にだけ・1トランザクション）をそのまま使え、1人分に他人の行が混ざらない（RLS の道筋）。pg_dump は DB ごとの完全な写しになるが、1人だけ戻すには別の DB に戻して取り出す手間が要り、pg_dump の版を Supabase に合わせる管理も増える。戻す先は同じ id → 同じメール（作り直した DB で登録し直した人）の順で当てる
- 変えていないこと: 残し方（26本・確かめられた回だけ一番古い1本を消す・失敗時は消さない。mywork#1730）。前の kakebo-full も同じ26本に数える

## 2026-12-15 dev-13: API・MCP 仕様書の書き方と叩き台（mywork#1863 段1）
- 何を: `docs/2026-12-15_API・MCP仕様書の書き方.md`（標準の要点と出典・このリポの型）、`docs/spec/openapi.yaml`（route.ts 49本・67操作を OAS 3.2 で書き起こし、x-audience で画面用／外に出す候補を区別）、`docs/spec/mcp-tools.md`（今の /api/mcp の道具7つ・認可・上限）
- なぜ: 本人が見た動画（OpenAPI＝業界標準の仕様書）の型で、家計簿と CB の API・MCP をそろえる。外に出す範囲・認証・料金は判断ページで本人が決めてから実装（段2）
- 分かったこと: OpenAPI 最新 3.2.1（2026-09-10）、MCP 最新 2026-07-28（状態なし・DCR 非推奨）。公式 TS SDK 1.32.2 は 2025-11-25 版まで。Supabase の OAuth は CIMD を出していない。/api/mcp は Origin を確かめていない（段2で足す）。#1733 の3表は未修正
- 確かめ: Redocly の lint は自動モードに止められ未実行。js-yaml で必須・$ref・operationId・パス引数・route.ts との突き合わせ → 問題なし

## 2026-12-18 dev-5: カレンダーの上の合計に定期の見込みを入れる（mywork#1898）
- 何が起きた: 本人のスクショ（12/18）でウィジェット「12月の収支 ¥51,963 定期の見込み込み／収入 ¥185,150／支出 ¥133,187」、カレンダーの上「収入 ¥25,150／支出 ¥62,759／残り −¥37,609」。差（収入 +160,000・支出 +70,428）は25日の給料・月末の家賃などのまだ来ていない定期の回
- 調べたこと（違い）:
  - ウィジェット（api/v1/widget/summary/handler.ts）: `loadMonthlySummary`（lib/aggregate/load.ts）→ `forecastMonth`（lib/aggregate/forecast.ts）の `forecast.income/expense/balance`＝今日までの実績（summarize）＋定期のまだ取引になっていない今月の回（lib/fixed/upcoming.ts）
  - カレンダーの上（CalendarView.tsx）: 同じ `/api/v1/summary` を読んでいて、応答に同じ `forecast` が入っているのに、実績の `income.total・expense.total・balance` だけを出していた（`monthSummary` は API が読めなかったときの代わりの足し算）。計算が別にあったのではなく、出す欄が違っていた
- 二重に数えないか（forecastMonth・upcomingInMonth で既に守っている。tests/unit/forecast.test.ts AC5）:
  - 展開済みの回は数えない（generated_through の翌日以降だけ見込む）
  - 同じ定期・同じ日の自動の取引（source=auto）があれば外す（印が進む前に落ちた場合）
  - 定期の条件に当てはまる手入力・CSV が同じ期間にあれば見込まない（F7）
  - 月の途中: 今日の回は、展開が済んでいれば実績、まだなら見込み（どちらか1回）。月末の当日も同じ。今日より後の日付で手入力した取引（予定）はウィジェットと同じく合計に入れない
  - 前後の月: 見込みを足すのは今月だけ（period.status=current）。過去の月は月末までの実績、先の月は全部が「予定」で合計 0 のまま（ウィジェットは今月しか出さないので、ここはそろえる対象外。今までどおり）
- 決めたこと（部門長）: カレンダーの上はウィジェットと同じ数字にし、「定期の見込み込み」と出す。今日までの実績だけに切り替える機能は足さない（ダッシュボードには切り替えがある）。日のマスは入れた取引だけのまま
- 直し: `monthTotals(forecast)`（lib/aggregate/forecast.ts）を1か所に作り、ウィジェットとカレンダーの上の両方がこれを通す。定義のページ（KNOWN_LIMITS・残りの where）、使い方（4. 定期）、更新履歴を合わせた
- 気をつけること: ホームの「12月の支出（今日まで）」は実績のまま。定期のまだ来ていない回があると、ホームから押して来たカレンダーの支出とは数字が違う（ラベル「定期の見込み込み」で区別。KUP9 の「同じ数字」は定期が無い月だけ）
