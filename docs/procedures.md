# 運用手順書（本番の家計簿 kakebo）

最終更新: 2026-12-06（10. 置き場を移す、mywork#1729 K1）。1.〜7. は 2026-10-25（mywork#764 ⑤）

本番を動かし続けるための手順を1か所にまとめたもの。開発環境の立ち上げとテストは `README.md`、経緯と細かい決定は `../docs/procedures.md`・`../docs/log.md`（app リポの外、kakebo_next/docs）。
**値（鍵・パスワード・金額）はこのファイル・git・Issue に書かない。**

| もの | 場所 |
|---|---|
| 本番 URL | https://kakebo-omega.vercel.app |
| Vercel | 個人アカウントのプロジェクト `ryusei-uedas-projects/kakebo`（Hobby）。CLI は `--global-config ~/.config/vercel-personal` を付ける |
| Supabase | プロジェクト `kakebo`（東京・Free）ref `vqimpbelkydklhuhhdpg` |
| DB パスワード | Mac のキーチェーン `kakebo-supabase-db` / `postgres` |
| バックアップの鍵 | キーチェーン `kakebo-backup-age` / `kakebo`（控えは本人のパスワード管理アプリ） |

## 1. デプロイ
- main に入れば Vercel が自動で本番に出す。手で `vercel deploy --prod` はしない
- 流れ: 作業ブランチ → PR → テスト Green → 本人 OK → `gh pr merge <N> --rebase`（**Rebase のみ**。単独のコマンドで打つ）
- コミットの作者は `ryusei2790`（このリポは frural 系4リポの「作者 crypto 固定」の対象外）。GitHub の画面で直接編集しない
- マージ後は main の commit status で Vercel が success か確かめる:
  `gh api repos/ryusei2790/app/commits/main/status -q '.statuses[]|select(.context=="Vercel")|.state'`
- 本番 URL への curl は最後に1回だけ（連打すると約10分 403）。`curl -s https://kakebo-omega.vercel.app/api/health` → `{"db":true,"cron":true}`
- 戻す: 直前の良いデプロイを Vercel の画面で「Promote to Production」（本人）か、revert の PR を Rebase マージ

## 2. migration の当て方
- 新しい表・列は `supabase migration new <名前>` で `supabase/migrations/` に SQL を1本足し、`prisma/schema.prisma` を手で合わせて `npx prisma generate`。新しい表には RLS（`auth.uid() = user_id`）を必ず付ける
- ローカルで `supabase db reset` → `npm run test:all`
- 本番（本人 OK 後。1コマンドずつ。autoMode.allow の #229 の行があれば AI も打てる）:
  ```bash
  cd ~/Mywork/dev/kakebo_next/app
  supabase link --project-ref vqimpbelkydklhuhhdpg
  SUPABASE_DB_PASSWORD="$(security find-generic-password -s kakebo-supabase-db -a postgres -w)" supabase db push --dry-run
  SUPABASE_DB_PASSWORD="$(security find-generic-password -s kakebo-supabase-db -a postgres -w)" supabase db push
  ```
- 順番: 列や制約を**広げる**だけの migration はコードより先に当ててよい。狭める・消すものはコードを出して使われなくなってから

## 3. 鍵の更新
本番の環境変数（Production のみ。Preview には入れない）: `NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_ANON_KEY`・`DATABASE_URL`・`CRON_SECRET`・`OWNER_USER_IDS`・`RECEIPT_PARSER`・`RECEIPT_MODEL`・`RECEIPT_PROVIDER_ORDER`・`ANTHROPIC_API_KEY`・`OPENROUTER_API_KEY`・`NEXT_PUBLIC_GOOGLE_CLIENT_ID`。名前の一覧は `vercel env ls production --global-config ~/.config/vercel-personal`（値は出ない）

| 鍵 | 新しくする人と手順 |
|---|---|
| `ANTHROPIC_API_KEY`（レシート読取） | 本人: console.anthropic.com → API Keys → 新しいキー（家計簿専用）を作る → Vercel の kakebo → Settings → Environment Variables で貼り替え（Production・Sensitive）→ 古いキーを Anthropic 側で無効化 |
| `OPENROUTER_API_KEY` | 同じ流れを openrouter.ai → Keys で。今 `RECEIPT_PARSER` が openrouter でなければ使われていない |
| `CRON_SECRET` | AI でよい: `openssl rand -hex 32 \| vercel env add CRON_SECRET production --sensitive --force --global-config ~/.config/vercel-personal`（値を画面に出さない） |
| `DATABASE_URL`・DB パスワード | 本人: Supabase の Database → Reset password → キーチェーン `kakebo-supabase-db` を更新 → Vercel の `DATABASE_URL`（Supavisor 6543）を貼り替え |

- 環境変数を変えただけでは本番に効かない。次の main への push（小さな PR のマージ）で反映される
- 反映後に `/api/health` を1回見る。レシート読取は本人がスマホで1枚読ませて確かめる
- 鍵が漏れたかもしれないときは、上の手順で**すぐ**作り直して古いものを無効化する（漏れた値は git の履歴からも消えないので、消すより無効化）

## 4. 費用の上限
| もの | 上限・無料枠 | 見張り |
|---|---|---|
| Vercel Hobby | 無料。超えると止まる（請求は来ない） | ④の見張りがデプロイ失敗を見る |
| Supabase Free | DB 500MB。7日アクセスが無いと休止 | ④の見張りが毎日 `/api/health` で DB を1回読む＝休止の予防 |
| Anthropic（レシート読取） | **Console の Limits で月の上限を付ける**（$5/月程度）。アプリ側の回数上限 `RECEIPT_QUOTA_USER_DAY`/`_USER_MONTH`/`_GLOBAL_MONTH`（既定 5/30/3000） | 使った額は Console の Usage。アプリの使用回数は設定画面 |
| OpenRouter | Keys のキーごとの上限（$5/月など） | openrouter.ai の Activity |
| Google Drive（バックアップ） | 本人の Drive 容量 | 26本（週1で約半年）を残す。正常に取れて置けたのを確かめた回だけ、超えた分の一番古い1本を消す（mywork#1730） |

## 5. バックアップ・監視の確認と復元（②④）
- 定期バックアップ: 毎週日曜 10:00 `com.ryusei.kakebo-backup` → Drive `マイドライブ/家計簿バックアップ/YYYY-MM-DD_kakebo-all.json.age`（**全員分**。mywork#1729 K3。12/06 までは本人の分だけの `…_kakebo-full.json.age`）。ログ `~/Library/Logs/kakebo-backup.log`（人数・件数とファイル名だけ）
- 中身: `auth.users` の全員について、画面の「完全形式で書き出す」と同じ1人分（kakebo-full）を作り、id・メールと一緒に1つの JSON にまとめて age で暗号化。1人分は RLS（withUserDb）の道筋で読むので他人の行は混ざらない。1人でも作れなければその回は失敗（何も消さない）
- 入らないもの（画面の書き出しと同じ）: ログインのパスワード・決算日の設定・画面の並び・使った回数などのログ・事前登録の一覧
- 試し（本番 DB を読むだけ・Drive に置かない・消さない）: `bash ~/.local/share/kakebo-backup/scripts/backup/run.sh --dry-run` → 人数・件数・大きさ。ログは `~/Library/Logs/kakebo-backup-dryrun.log`（見張りが見る本ログには混ぜない）。マージ前の PR を試すときは `KAKEBO_BACKUP_WT=<その worktree> bash <その worktree>/scripts/backup/run.sh --dry-run`
- 古いファイルの整理（mywork#1730）: 26本（約半年）を残す。作る・置くが成功し、置いたファイルの大きさが書いたバイト数と同じと確かめた回だけ、26本を超えていれば一番古い1本を消す。失敗・途中で止まった回は何も消さない。大きさを確かめられなかった回（stat が拒まれた・時間切れ）はログに `"verified":false` と出て消さない。手で別の日に流して増えた分は多いまま残る（1回1本だけ消すため）。前の `kakebo-full` も同じ26本に数える（一番古いものから消えるので、新しい形が26本たまるまでに自然に入れ替わる）
- 数え方: Drive の一覧が取れればそれで数える。launchd から一覧が取れないときは書いたファイル名の台帳 `~/.config/kakebo-backup/written.txt` で数える。フルディスクアクセスは与えない（mywork#1033）
- Prisma client: run.sh は `package-lock.json` と `prisma/schema.prisma` のどちらかが変わったら `npm ci`＋`prisma generate` をやり直す（印は `node_modules/.lock-hash`）。前は lock だけを見ていて、表を足したあと古い client のまま落ちた（mywork#1730、12/06）
- バックアップの鮮度: 毎日 12:00 `com.ryusei.kakebo-backup-check`。最新が8日より古ければ俺待ち Issue
- 見張り: 毎日 12:30 `com.ryusei.kakebo-monitor`（health・Vercel・バックアップ失敗）。駄目なら俺待ち Issue（同じ題名が開いていれば立てない）。ログ `~/Library/Logs/kakebo-monitor.log`
- 動いているかの確認: `launchctl list | grep kakebo`（3つ出る）、`tail ~/Library/Logs/kakebo-*.log`
- 手で流す: `bash ~/.local/share/kakebo-backup/scripts/backup/run.sh`（端末から流すと結果の1行が画面にも出る）／`bash ~/.local/share/kakebo-backup/scripts/monitor/check.sh`
- 設定し直す（Mac を替えた・壊れた）: `bash scripts/backup/setup.sh` → `bash scripts/monitor/setup.sh`（何度流しても壊れない）
- 止める: `launchctl bootout gui/$(id -u)/<ラベル>`
- **戻す**（全員分のファイルから。mywork#1729 K3）。道具は `scripts/backup/restore.sh`（鍵は run.sh と同じくキーチェーンから読む。復号した JSON はファイルに書かない）。まず `--apply` なしで段取り（誰を・どこへ・件数）を見てから、同じコマンドに `--apply` を付ける
  - 共通の準備: Drive の `家計簿バックアップ/` から戻したい日の `YYYY-MM-DD_kakebo-all.json.age` を選ぶ（Mac の Drive フォルダのパスのままでよい）。戻すのは**空の帳簿の人にだけ**入る（空でなければ `not_empty` で止まり、何も入らない）
  - **1人だけ戻す**（ある人が消してしまった・壊れた）:
    1. その人に、今の分を画面の「完全形式で書き出す」で控えてもらい、「全削除」してもらう（本人の分なら自分で）
    2. 段取り: `bash ~/.local/share/kakebo-backup/scripts/backup/restore.sh "<ファイル.age>" --user <その人のメールか id>` → `to` がその人の id・`matched: "id"` か見る
    3. 戻す: 同じコマンドに `--apply` → `result: "restored"` と件数（`restored`）が `counts` と同じか見る
    4. その人に画面で件数を見てもらう
  - **全部戻す**（DB ごと失った・作り直した）:
    1. 新しい DB に migration を当て、アプリを動かす。前と同じ id の人がいなければ、各人に同じメールで登録し直してもらう（id が変わってもメールで当てる）
    2. 段取り: `bash ~/.local/share/kakebo-backup/scripts/backup/restore.sh "<ファイル.age>" --all` → 1人ずつ `matched`（`id`／`email`／`none`）を見る。`none` の人は登録し直してもらってからもう一度
    3. 戻す: 同じコマンドに `--apply`。1人ずつ別のトランザクションなので、1人が止まっても他の人は戻る。止まった人は `result` の理由（`not_empty`＝空でない／`conflict`＝同じ id の行が既にある／`invalid`＝参照先が無い）を見て、その人だけ1人戻しでやり直す
    4. 新しい DB の接続先が今の本番（`vqimpbelkydklhuhhdpg`）と違うときは、restore.sh の `REF`・接続先を書き換えてから（取り違え防止で、ref が接続先に入っていないと動かない）
  - **戻す先を変える**（その人が別の id で登録し直した・メールも変わった）: `… --user <バックアップの中のメールか id> --to <戻す先の id>`
  - 本人の分だけの古いファイル（`…_kakebo-full.json.age`、12/06 まで）から戻すとき: `../docs/procedures.md`「定期バックアップ・復元」の 1.（復号）→ アプリ → 設定 →「データと書き出し」→「全削除」→「復元」で JSON を選ぶ（空の帳簿にだけ入る。4MB まで）→ 戻した JSON（暗号化されていない）は消す
- 年1回（11月）の復元テストはローカル Supabase だけで: `supabase start` → ローカルに空のユーザーを1人作る → `KAKEBO_RESTORE_LOCAL=1 bash scripts/backup/restore.sh "<ファイル.age>" --user <本人のメール> --to <ローカルのその人の id> --apply` → `restored` が `counts` と同じか見る。古い `kakebo-full` のファイルは `scripts/backup/restore-drill.ts`（使い方はファイル冒頭）。本番では試さない

## 6. 困ったとき
| 症状 | 見るところ |
|---|---|
| 画面が「うまくいきませんでした」 | Vercel の kakebo → Logs（関数のエラー）。`vercel logs kakebo-omega.vercel.app --global-config ~/.config/vercel-personal` |
| 定期の自動作成が止まった | `/api/health` の `cron` が false。Vercel → Cron Jobs の実行履歴、`CRON_SECRET` の有無 |
| DB に繋がらない | Supabase のダッシュボードで休止していないか（休止なら Restore）。`DATABASE_URL` が 6543（Supavisor）か |
| Vercel が Blocked・失敗 | ビルドログ `vercel inspect --logs <URL> --global-config ~/.config/vercel-personal`。直す PR を出して Rebase マージ |
| AI からつながらない（401 が続く） | Supabase → Authentication → OAuth Server が Enable か、Site URL が本番か。`/.well-known/oauth-protected-resource/api/mcp` の `authorization_servers` が本番の Supabase か（7.） |

## 7. AI との接続（/api/mcp、mywork#882）
利用者が自分の AI（Claude・ChatGPT・Claude Code）に `https://kakebo-omega.vercel.app/api/mcp` を登録すると、OAuth（Supabase Auth の OAuth 2.1 サーバー）でログイン・同意して家計簿を読み書きできる。AI ができるのは読むこと・支出の追加・AI が直前に足した1件の取り消しだけ。

| もの | 場所 |
|---|---|
| 窓口 | `src/app/api/mcp/route.ts`（道具は `src/lib/mcp/tools.ts`） |
| 同意画面 | `/oauth/consent`（Supabase の Authorization path と同じ） |
| 呼び出し記録・回数上限 | 表 `mcp_calls`（1人 1分60回・書き込み24時間200回。`src/lib/mcp/rate-limit.ts`） |
| OAuth トークンで DB を直接触らせない守り | 全表の RESTRICTIVE ポリシー `no_oauth_client_direct_access`（**表を足したら同じものを付ける**。付け忘れは `tests/db/mcp-rls.test.ts` の R5 が落ちる） |

- **本番の Auth 設定（本人の GUI）**: OAuth Server を Enable・Authorization path `/oauth/consent`・Dynamic Client Registration を ON／Site URL＝本番／Email の新規登録 ON・Confirm email ON／**Secure password change ON・Require current password when updating ON**（OAuth のトークンでも `/auth/v1/user` は呼べるため、AI 側にパスワードを変えさせない）
- **何人が AI までつないだか**（広告の数字。金額は出ない）: Supabase の SQL Editor で
  `select count(distinct user_id) as users, count(*) as calls from mcp_calls where created_at > now() - interval '14 days';`
- **1人の接続を切る**: 本人なら 設定 →「AI との接続」→「解除」。管理側からは Supabase → Authentication → OAuth Apps で該当のクライアントを削除
- **全員の AI 接続を止める（事故のとき）**: Supabase → Authentication → OAuth Server を Disable（新しい接続も既存のトークンの更新も止まる。発行済みのアクセストークンは最長1時間で切れる）。画面のログインには影響しない
- **月次決算を Claude Code から行う**: `npx --yes tsx@4.23.15 scripts/mcp/connect.ts https://kakebo-omega.vercel.app <書き出す mcp-config.json>` → 出た URL を本人がブラウザで開いて「許可する」→ `claude -p "<決算の指示>" --mcp-config <json> --strict-mcp-config --allowedTools mcp__kakebo`。手順の全体は mywork の `dev/kakebo_next/docs/2026-10-28_MCPで月次決算をする手順.md`
- ローカルで試す: `supabase start`（config.toml で OAuth Server・DCR は ON）→ アプリを 127.0.0.1:3000 で起動 → `scripts/mcp/demo.ts`（ダミーの10月を入れた利用者とトークンを作る）

## 8. パスワードを忘れたときの再設定（mywork#1680 選ぶ点4、2026-12-03）
- 入口: ログイン画面の「パスワードを忘れた方」→ /forgot-password → メールのリンク /reset-password?token=… → /login?reset=done。本体 `src/lib/auth/password-reset.ts`
- 本番で動かすのに要る環境変数（Production・Sensitive。値はここに書かない）: `RESEND_API_KEY`（Resend の mail.frural.jp のキー。CompanyBrain と別のキーを作ると止めやすい）・`MAIL_FROM`（例 `カレンダー家計簿 <kakebo@mail.frural.jp>`）・`SUPABASE_SERVICE_ROLE_KEY`（Supabase kakebo → Project Settings → API keys の secret／service_role）。無いあいだは画面が「送れない」と案内し、ログインは今までどおり
- 入れ方（本人。`!` で打つと値は画面に出ない）: `pbpaste | tr -d '\n' | vercel env add <名前> production --sensitive -Q ~/.vercel-personal`。入れたあとは小さな PR のマージで反映（1. の流れ）
- Supabase の SMTP・リダイレクト URL・メールの文面の設定は使わない（変えなくてよい）。リンクの期限は Supabase の Email OTP の期限（既定1時間）
- 反映後の確かめ: 本人のアドレスで「パスワードを忘れた方」→ メールが届く → リンクで新しいパスワード → ログイン（AI は本番のアカウントのパスワードを変えない）
- 手元で通す: `npm test`（tests/unit/password-reset.test.ts）、`npm run test:db`（tests/api/password-reset-api.test.ts、本物のローカル Supabase で受付→リンク→新しいパスワードでログイン）、`npm run test:e2e`（tests/e2e/password-reset.spec.ts、375px、メールの設定なし）


## 退会（アカウントごと消す。mywork#1729 K4、2026-12-06）
- 入口: 設定 →「データと書き出し」の一番下「退会（アカウントごと消す）」→ ①完全形式を保存 → ②「退会」と入力 → ③退会する → /login?deleted=done。API は `POST /api/v1/account/delete-account`（本文 `{ "confirm": "退会" }`）、本体 `src/lib/account/delete-account.ts`
- 消すもの: 全削除と同じ帳簿（deleteAllData）＋ auth のユーザー。アプリの表はどれも `auth.users` を ON DELETE CASCADE で参照しているので、profiles・決算日の設定・要望・読み取り回数の記録・MCP の記録・ログインの記録（sessions・identities）も一緒に消える。**1つのトランザクション**なので、途中で失敗すれば何も消えない
- 消し方は DB の関数 `app_private.delete_own_account()`（migration `20261206000000_delete_own_account.sql`。SECURITY DEFINER・引数なしで auth.uid() の本人だけ・API に出していないスキーマ）。service_role の鍵は使わない
- 本番で動かすには migration を当てる（2. の手順。`supabase db push --dry-run` に `20261206000000_delete_own_account.sql` の1本だけが出ることを確かめてから push）。**当てる前に押されても 503「準備ができていません（何も消えていません）」で何も消えない**
- 管理者（`OWNER_USER_IDS`）は画面にボタンが出ず、API も 403。管理者のアカウントを消すときは Supabase の画面（Authentication → Users）から本人が消す
- 消したあとも残るもの: 定期バックアップ（Google Drive・暗号化、K3 がマージされれば全員分・約半年＝26本）の中。プライバシーに書く（K5）。ほかに Vercel・Anthropic に残るのはログだけ（お金のデータの中身はログに出していない）
- Stripe（K9）ができたら: route の「（K9）」の行で、消す前に解約を呼ぶ。解約に失敗したら消さない
- 手元で通す: `npm test`（tests/unit/delete-account.test.ts）、`npm run test:db`（tests/api/delete-account-api.test.ts）、`npm run test:e2e`（tests/e2e/delete-account.spec.ts、375px）

## 9. レシートの評価（評価セットと読み取りの記録。mywork#1680 ⑩ KP3、2026-12-03）
- **評価セットは手元だけ**。このリポは公開なので、本人のレシートの写真と正解はリポに入れない。置き場所は `~/.local/share/kakebo-receipt-eval/`（リポの中のフォルダを渡すとスクリプトが止まる）
  ```
  ~/.local/share/kakebo-receipt-eval/
    photos/<名前>.jpg|.jpeg|.png|.webp|.heic   レシートの写真（iPhone の HEIC のままでよい）
    answers/<名前>.json                        正解。例 {"merchant":"ファミリーマート","date":"2026-11-30","total":598,"itemCount":3}（どれも省略可）
    results/                                   結果（自動で作る）
  ```
- 写真を足す（本人）: Finder で photos/ に 20〜30枚コピーする。長い・しわ・暗い・外税・割引入りなど、ふだん困るものを混ぜる。正解は AI が写真を見て下書きし、本人が直してもよい
- 回す（AI か本人）:
  ```bash
  cd ~/Mywork/dev/kakebo_next/app
  # 1. 枚数だけ確かめる（お金はかからない）
  RECEIPT_PARSER=mock node_modules/.bin/tsx --tsconfig tsconfig.json scripts/receipt-eval/run.ts --dry-run
  # 2. 本物の AI で読む（1枚あたり数円〜十数円。30枚で数十〜百円台）。鍵は画面に出さない
  RECEIPT_PARSER=anthropic RECEIPT_MODEL=claude-sonnet-5-5 ANTHROPIC_API_KEY="$(security find-generic-password -s <鍵の名前> -w)" \
    node_modules/.bin/tsx --tsconfig tsconfig.json scripts/receipt-eval/run.ts --yes
  ```
  - 写真はアプリと同じ形（長辺 1,568px・JPEG 品質80、macOS の sips）にそろえてから、アプリと同じ readReceipt（30秒で打ち切り・1回だけ再試行）で読む
  - 画面に出るのは割合だけ（合計・日付・店名・行数が正しい／明細の和が合計と合う／警告なしで読めた／警告の種類／秒数／費用）。`results/` には1枚ごとの採点の印（CSV）と要約（JSON）。読み取った店名・金額は書かない
  - 直す前後を比べるときは、同じ写真で1回ずつ回して `results/` の要約を並べる
- **本番の読み取りの記録**（`receipt_parse_logs`、10/08 から）: 1回ごとに成功・失敗（status）と秒数（finished_at − created_at）。migration `20261203100000_receipt_parse_log_outcome.sql` を当てたあとは、警告の有無（draft_status）・警告の種類のコード（warning_codes）・失敗の種類（failure_reason）も入る。レシートの中身・写真は入れない（P5）。当てる前もアプリは今までどおり動く（種類の記録だけ飛ばす）
  - 数える SQL（読むだけ。本人の家計簿の中身には触れない）:
    ```sql
    SELECT status, draft_status, count(*),
           round(avg(extract(epoch FROM finished_at - created_at))::numeric, 1) AS avg_s
      FROM receipt_parse_logs WHERE created_at >= now() - interval '30 days'
     GROUP BY 1, 2 ORDER BY 1, 2;
    SELECT code, count(*) FROM receipt_parse_logs, unnest(warning_codes) AS code GROUP BY 1 ORDER BY 2 DESC;
    ```
- 写真は本番に残していない（12/03 確認: Supabase Storage のバケット 0・ファイル 0。コードも画像をメモリだけで扱う）。過去のレシートを評価に使うことはできないので、評価セットは本人が新しく置く

## 10. 置き場を移す（すぐ移せる作り。mywork#1729 K1、2026-12-06）
本人の決定（#1729 の 6）: **Vercel は当面 Hobby（無料）のまま・すぐ移せる作りにしておく**。有料の人が出てきたら有料プランへ。ここはそのときの手順。**プランを変える・プロジェクトを動かすのは本人**（AI はしない）。

### 10.1 いまのプラン（2026-12-06、読むだけの `vercel api` で確かめた）
| もの | Vercel のアカウント／チーム | プラン | 本番の URL |
|---|---|---|---|
| 家計簿 `kakebo` | 個人側（`ryusei-uedas-projects`。CLI は `-Q ~/.vercel-personal`） | **Hobby** | https://kakebo-omega.vercel.app |
| CompanyBrain `tenant-rag-learning-app` | frural チーム（`frural`。ふつうの `vercel`） | **Hobby** | https://company.frural.jp |

- 確かめ方（読むだけ。プランは変わらない）:
  `vercel api /v2/teams/ryusei-uedas-projects -Q ~/.vercel-personal`・`vercel api /v2/teams/frural` の `billing.plan`
- Vercel の規約では Hobby は個人・非商用だけ。課金を始める前に Pro（$20／月・1席。$20 分の使用量込み）にする — [Hobby](https://vercel.com/docs/plans/hobby)・[Pro](https://vercel.com/docs/plans/pro-plan)

### 10.2 本番の URL は環境変数 `APP_ORIGIN`
- コードの中で本番の URL を使うのは、パスワード再設定のメールのリンクだけ（`src/lib/app-origin.ts` → `src/lib/auth/password-reset.ts`）
- `APP_ORIGIN`（Production だけ。例 `https://kakebo.frural.jp`）が無い・空・形がおかしい（http・パスつきなど）ときは今の https://kakebo-omega.vercel.app を使う。形がおかしいときはログに1行（値は出さない）
- AI との接続（`/api/mcp` の OAuth の案内）は、来たリクエストの Host から URL を作るので、移しても直しは要らない
- 画面のリンク・ログイン後の行き先は相対パスなので、移しても直しは要らない

### 10.3 要る環境変数（名前だけ。値はここ・git・Issue に書かない）
本番（Production）。Vercel の kakebo → Settings → Environment Variables。名前の一覧は `vercel env ls production -Q ~/.vercel-personal`（値は出ない。`~/Mywork/dev/kakebo_next/app` の中で打つ）

| 名前 | 何のため | 無いとき | 12/06 本番に |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase（ログイン・データ） | 動かない | ある |
| `DATABASE_URL` | Prisma から DB（Supavisor 6543） | 動かない | ある |
| `CRON_SECRET` | 毎日の定期の自動作成（vercel.json の crons） | 定期の自動作成が止まる | ある |
| `OWNER_USER_IDS` | 本人のアカウント（上限なし） | 本人にも上限がかかる | ある |
| `RECEIPT_PARSER`・`RECEIPT_MODEL`・`RECEIPT_PROVIDER_ORDER` | レシートを読む AI の選び方 | 既定の AI | ある |
| `ANTHROPIC_API_KEY`・`OPENROUTER_API_KEY` | レシート・チャット・決算の AI | AI の機能が止まる | ある |
| `CHAT_MODEL`・`CLOSING_MODEL` | チャット・決算の AI の型 | コードの既定 | 無い（既定で動く） |
| `RECEIPT_QUOTA_USER_DAY`・`RECEIPT_QUOTA_USER_MONTH`・`RECEIPT_QUOTA_GLOBAL_MONTH`・`CHAT_QUOTA_USER_DAY`・`CLOSING_QUOTA_USER_MONTH` | 回数の上限 | コードの既定（5・30・3000・30・3） | 無い（既定で動く） |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID`・`NEXT_PUBLIC_GOOGLE_LOGIN` | Google でログイン（`on` のときだけボタンを出す） | ボタンを出さない | ID だけある |
| `WIDGET_TOKEN`・`WIDGET_USER_ID` | iPhone のウィジェット | ウィジェットが 401 | ある |
| `RESEND_API_KEY`・`MAIL_FROM`・`SUPABASE_SERVICE_ROLE_KEY` | パスワード再設定のメール（8.） | 画面が「送れない」と出す | **無い**（#1729 K6 で本人が入れる） |
| `APP_ORIGIN` | 本番の URL（10.2） | 今の kakebo-omega.vercel.app | 無い（今は要らない） |

- Vercel が自分で入れるもの（入れなくてよい）: `VERCEL_ENV`・`NODE_ENV`
- 手元のスクリプトだけが使うもの（Vercel には入れない）: `OWNER_ID`・`DRILL_USER_ID`・`AGE_IDENTITY`・`SERVICE_ROLE_KEY`（バックアップ・復元テスト・MCP の試し）、`KAKEBO_URL`（見張り `scripts/monitor/check.sh` の URL）

### 10.4 A: 個人側のまま Pro に上げる（URL・環境変数はそのまま）
1. 本人: Vercel に個人側のアカウントでログイン → チーム「Ryusei Ueda's projects」→ Settings → Billing → Plan の **Upgrade** → カードを入れて Confirm and Upgrade（Pro の試用期間もある）
2. 確かめる（AI でよい。読むだけ）: `vercel api /v2/teams/ryusei-uedas-projects -Q ~/.vercel-personal` の `billing.plan` が `pro`
3. URL・環境変数・Supabase・見張りは変えなくてよい。次のデプロイも今までどおり（1.）

### 10.5 B: frural のチームへ移す（CompanyBrain と1つの請求にまとめる）
⚠ 先に決めること・気をつけること
- **個人側と frural チームは別の Vercel アカウント**（ログインが別）。「Transfer Project」は移す元のオーナーで、移す先のメンバーである必要がある。frural チームが Hobby のあいだはメンバーを足せない → **先に frural チームを Pro にする**か、別アカウント間の譲渡（Claim Deployments・譲渡の申請は24時間有効）を使う — [Transferring projects](https://vercel.com/docs/projects/transferring-projects)
- 移す先に支払い方法が要る
- **frural チームの Vercel はコミットの作者が ryuseiueda-crypto でないと Blocked になる**（dev/CLAUDE.md「デプロイ」）。app リポのコミットの作者は ryusei2790 なので、移すなら app リポの作者を crypto に固定して pre-push hook（`~/Mywork/.claude/githooks/vercel-crypto`）の対象に足すか、GitHub の連携を見直す。決めてから移す
- `*.vercel.app` の URL が変わるかは公式に書いていない。変わってもよいように `APP_ORIGIN`（10.2）と下の「URL が変わったとき」で済むようにしてある。独自ドメイン（例 `kakebo.frural.jp`）を付けると、この先どこへ移しても URL は変わらない

手順（本人。AI は手順と確かめだけ）
1. frural チームを Pro にする（10.4 と同じ画面を frural チームで）
2. 個人側の kakebo → Settings → General → **Transfer Project** → 移す先に frural を選ぶ → 出てくるドメイン・環境変数の一覧を見て Transfer（止まらずに移る。10秒〜10分）
   - 一緒に移る: デプロイ・環境変数（vercel.json の `env` 以外。このリポは使っていない）・ドメイン・Git の連携・cron・関数のリージョン
   - 移らない: 連携（Integrations）・ログ・使用量（0 から）。連携は移したあと入れ直す
3. 確かめる（AI。読むだけ）: `vercel env ls production --scope frural`（名前が 10.3 と同じか）、`vercel api /v9/projects/kakebo/domains?teamId=frural`（URL）
4. URL が変わったら下の「URL が変わったとき」
5. 小さな PR をマージして新しい置き場でデプロイ → main の Vercel の状態（1.）→ `/api/health` を1回
6. 手順書の `-Q ~/.vercel-personal`・`--global-config ~/.config/vercel-personal` を frural 側の書き方に直す PR

### 10.6 URL が変わったとき（B で URL が変わった・独自ドメインを付けた）
| どこ | 何をする | 誰 |
|---|---|---|
| Vercel の環境変数 `APP_ORIGIN`（Production） | 新しい URL を入れる: `printf 'https://<新しいホスト>' \| vercel env add APP_ORIGIN production`（個人側なら `-Q ~/.vercel-personal` を付ける）→ 小さな PR のマージで反映 | 本人（AI が1行を用意） |
| Supabase → Authentication → URL Configuration | Site URL を新しい URL に、Redirect URLs に新しい URL を足す（古い URL は1か月ほど残す）。AI との接続（OAuth）とログインの戻り先 | 本人 |
| Google Cloud の OAuth クライアント | Google ログインを `on` にしているなら、承認済みの JavaScript 生成元に新しい URL | 本人 |
| 見張り | `scripts/monitor/check.sh` の `KAKEBO_URL` の既定を直す PR（launchd は `bash scripts/monitor/setup.sh` で入れ直し） | AI |
| iPhone のウィジェット | `scripts/widget/kakebo-widget.js` の URL 2か所を直す PR → 本人が Scriptable に貼り直す | AI → 本人 |
| AI との接続を使っている人 | 新しい `<URL>/api/mcp` を登録し直してもらう（今は本人だけ） | 本人 |
| 手順書 | この docs/procedures.md の本番 URL | AI |
