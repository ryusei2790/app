# 家計簿 MCP サーバーの仕様書（kakebo）

- 2026-12-15 dev-13（mywork#1863 段1）が書き起こし、同日の段2（PR-B）で本人の決定に合わせて直した（読むだけ・上のプランだけ・outputSchema あり・Origin の確認）
- 書き方の決まり: [`../2026-12-15_API・MCP仕様書の書き方.md`](../2026-12-15_API・MCP仕様書の書き方.md)。**道具の文言・入力の正は `src/lib/mcp/server.ts`**。この md はその写しで、ずれたらこちらを直す
- 状態: 本番で動いている（app#27、2026-10-29 公開）。12/15 の本人の決定: ⑤A **読むだけ**（書く道具2つを外した）・⑥B **150枚プラン（large）と本人だけ**（`src/lib/billing/plans.ts` の `API_PLAN_IDS`）

## 1. 概要
| 項目 | 中身 |
|---|---|
| サーバー名 | `kakebo`（title「カレンダー家計簿」、version 1.0.0） |
| 窓口 | `POST https://kakebo-omega.vercel.app/api/mcp` |
| 通り道 | Streamable HTTP・**状態なし**（`sessionIdGenerator: undefined`・JSON 応答。リクエストごとにサーバーを作って捨てる）。GET・DELETE は使わない |
| MCP の版 | 公式 TypeScript SDK（package.json で 1.32.1）任せ。SDK が話せる最新は **2025-11-25**。最新仕様 2026-07-28 には SDK の対応待ち（7節） |
| 出すもの | tools **5つ（読むだけ）**。resources・prompts は出していない |
| 説明文（instructions） | 利用者本人の家計簿（日本円）。金額は円の整数、日付は日本時間 YYYY-MM-DD、月は YYYY-MM。読むだけ。記録・編集・削除は家計簿の画面で行うよう利用者に案内 |
| CORS | `Access-Control-Allow-Origin: *`（Cookie を使わず Authorization だけなので） |

## 2. 認可（MCP 仕様 basic/authorization に沿う）
| 段 | 中身 |
|---|---|
| トークン無しで来たら | `401` ＋ `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/api/mcp"` |
| Protected Resource Metadata（RFC 9728） | `resource`＝`<origin>/api/mcp`、`authorization_servers`＝`https://<ref>.supabase.co/auth/v1`、`bearer_methods_supported`＝`["header"]` |
| 認可サーバー | Supabase Auth の OAuth 2.1 サーバー（**ベータ**）。discovery は `https://<ref>.supabase.co/.well-known/oauth-authorization-server/auth/v1`（2026-12-15 に本番の値を読んで確認: authorize・token・`registration_endpoint` あり、PKCE は S256／plain、`client_id_metadata_document_supported` は無し） |
| クライアント登録 | 動的登録（DCR, RFC 7591）。※MCP 2026-07-28 では DCR は「非推奨・互換のため残す」、推奨は Client ID Metadata Documents。Supabase が CIMD を出すまでは DCR のまま |
| 同意画面 | `/oauth/consent`（家計簿のログイン → 「この AI に家計簿の利用を許可しますか」。できること＝読むだけ） |
| トークンの確かめ方 | 手元で形・期限・iss・client_id を見て足切り → 毎回 Supabase の `auth.getUser(token)`（「接続を解除」が即効く）。client_id の無いトークン（画面のセッション）は断る |
| DB | トークンの利用者 ID で `withUserDb` → RLS。OAuth のトークンで PostgREST を直接触らせない RESTRICTIVE ポリシー `no_oauth_client_direct_access` を各表に（3表の付け忘れ＝mywork#1733 は app#76 で直す。`api_keys` には最初から付いている） |
| スコープ | 使っていない（`scopes: {}`）。道具は読むだけなので区別も要らない |
| プラン | 道具の実行の前に `getEntitlement` の `api` を確かめる。150枚プランでも本人でもなければ、実行せず `isError: true` と「API と AI 接続は150枚プランで使えます…」を返す（記録もしない）。契約なしでも使えた12/06 の決まりは ⑥B で置き換わった |
| Origin | `Origin` 見出しがあれば許可リスト（自分・本番・claude.ai・chatgpt.com・`MCP_ALLOWED_ORIGINS`・ループバック）と照らし、外れたら 403（PR-A で足す。MCP 仕様の MUST）。付いていなければ通す |

## 3. 上限
| 上限 | 値 | 場所 |
|---|---|---|
| 呼び出し | 1人 1分 60回（**AI 接続と API キーの合算**。API キーの呼び出しも `mcp_calls` に `api_key:<鍵の先頭8文字>` で数える） | `src/lib/mcp/rate-limit.ts` `MCP_LIMITS.perMinute` |
| 書き込み | （道具が読むだけになったので、いまは使わない。`MCP_LIMITS.writesPerDay` は残してある） | `MCP_LIMITS.writesPerDay` |
| 記録 | 表 `mcp_calls`（道具名・どの AI か（または `api_key:…`）・書き込みか（いまは常に false）・成否だけ。中身は残さない） | `recordMcpCall` |

上限に当たると道具は実行せず `isError: true` と理由の文を返す（HTTP は 200、JSON-RPC の結果の中で知らせる）。

## 4. 道具（tools）
結果は共通で `content`＝[人が読む1文, JSON の文字列]、`structuredContent`＝同じ JSON（**`outputSchema` に合う形**。SDK が検証する）。失敗は `isError: true` と理由の文。
**全部読むだけ**: `readOnlyHint=true, destructiveHint=false, idempotentHint=true, openWorldHint=false`。

| 名前 | title | 入力（JSON Schema の要点） | 出力（`outputSchema` の要点） |
|---|---|---|---|
| `monthly_summary` | 月の集計 | `month` YYYY-MM（省略=今月） | `month`・`period`{start,end,status}・`income`{total,count}・`expense`{total,purchases,refunds,…}・`balance`・`fixed_vs_variable`・`by_category[]`・`transfers`・`loans`・`scheduled`・`upcoming_fixed[]`・`needs_review` |
| `category_summary` | カテゴリ別の月ごとの推移 | `from`・`to` YYYY-MM（最大12か月。from 省略=to の5か月前、to 省略=今月） | `months[]`・`totals[]`{month,income,expense,balance}・`categories[]`{name,amounts[],total} |
| `list_fixed_costs` | 定期の収入・支出の一覧 | なし | `items[]`{name,type,amount,currency,cycle,billing_day,billing_month,next_date,monthly_equivalent,category,is_active,is_subscription,end_date}・`monthly_total`{expense_jpy,income_jpy,usd_items} |
| `list_categories` | カテゴリ一覧 | なし | `expense[]`・`income[]`（カテゴリ名） |
| `list_recent` | 取引の一覧 | `month` YYYY-MM（任意）／`limit` 1〜200（既定20） | `items[]`{id,date,amount,type,kind,category,account,note,source}・`returned`・`total` |

- 出力の形の正は `src/lib/mcp/output-schemas.ts`。`tools.ts` の返す `data` と同じに保つ（ずれたら `tests/api/mcp-api.test.ts` の「全部の道具を呼ぶ」が落ちる）
- 外した道具（12/15 ⑤A）: `add_expense`（支出を記録）・`undo_last_added`（直前の取り消し）。`tools.ts` に関数は残してあり、`server.ts` の登録を戻せば復活する（`feat: MCP を読むだけ…` の commit を revert）
- 数字の定義は画面と同じ（`src/lib/aggregate`。支出＝購入−返金、振替・借入・返済は除く、今月は今日まで）
- 以前に AI が書いた取引は `source='api'`（画面で「AI 接続」の印が付く）

## 5. つなぎ方（利用者向け）
- Claude: 設定 → コネクタ → カスタムコネクタを追加 → `https://kakebo-omega.vercel.app/api/mcp` → ログイン・許可
- ChatGPT: 設定 → アプリとコネクタ → 開発者モード → 作成 → URL・認証「OAuth」
- Claude Code: `app` リポの `scripts/mcp/connect.ts`（設定 JSON を作る。トークン1時間）。手順は mywork の `dev/kakebo_next/docs/2026-10-28_MCPで月次決算をする手順.md`

## 6. 試し方
- 単体・DB テスト: `tests/` の mcp 関係（`tests/db/mcp-rls.test.ts` の R5 は #1733 の3表＝app#76 の範囲で落ちる）
- 手で: MCP Inspector（`npx @modelcontextprotocol/inspector`）に URL を入れて OAuth を通す。本人の家計データではなく `scripts/mcp/demo.ts` のダミー利用者で

## 7. 最新仕様（2026-07-28）との差・段2で考えること
| 差 | 今 | 2026-07-28 |
|---|---|---|
| 握手・セッション | SDK 任せ（2025-11-25 の `initialize`。状態なしで動かしている） | `initialize` とセッションが無くなり毎回 `_meta` に版 |
| HTTP の見出し | `MCP-Protocol-Version` | ＋`Mcp-Method`・`Mcp-Name`（tools/call など） |
| Origin の確認 | PR-A で足す（CORS は `*` のまま） | 2025 年の版から「Origin を確かめる」は MUST（DNS リバインディング対策）。2026-07-28 は不正なら 403 と明記 |
| クライアント登録 | DCR | CIMD 推奨、DCR は非推奨 |
- 握手・見出し・登録は SDK と Supabase の対応が先。段2では「SDK の新版が出たら上げる」を plan に置く。**Origin の確認は今の版でも決まりなので段2の PR-A で足す**（ブラウザ以外のクライアントは Origin を付けないので、付いているときだけ許可リストと照らす）
