-- =============================================================================
-- 20261213000000_plan_contracts.sql — プランの契約（mywork#1729 K8）
-- 役割:
--   - plan_contracts: 1人1行。いまどのプランを契約しているか（intro＝はじめの3か月 月300円・月10枚／
--     standard＝月500円・月60枚／large＝月1,200円・月150枚）と、その状態（Stripe の契約の状態と同じ言葉）
--   - 行が無い人＝契約なし。社長（OWNER_USER_IDS）は行を持たず、アプリの側で上限なしにする
--   - 書くのはサーバーの管理者接続だけ（K9 の Stripe の Webhook）。利用者は自分の行を読めるだけ。
--     利用者がプランや状態を書き換えられると上限を自分で緩められるので、insert・update・delete は渡さない
--   - 退会は auth.users の ON DELETE CASCADE で消える（K4）。全削除（帳簿だけ消す）では消さない
--   - カードの番号などは持たない（Stripe の中だけ）。持つのは Stripe の客・契約の ID と期間の終わりだけ
-- 本番への適用は本人（supabase db push）。適用前でもアプリは止まらない（表が無いときは「契約なし」として
-- 今の上限のまま動く。lib/admin-db.ts の readPlanContractRow）
-- =============================================================================

CREATE TABLE plan_contracts (
  user_id                UUID        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan                   TEXT        NOT NULL CHECK (plan IN ('intro', 'standard', 'large')),
  -- Stripe の契約の状態（subscription.status）をそのまま入れる
  status                 TEXT        NOT NULL CHECK (status IN (
                           'active', 'trialing', 'past_due', 'canceled', 'unpaid',
                           'incomplete', 'incomplete_expired', 'paused')),
  -- 最初に申し込んだ日時（K10 で「はじめの3か月」を数える元の1つ。プランを変えても動かさない）
  started_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- 今の支払い期間の終わり（Stripe の current_period_end）。Webhook が届かなかったときの守りに使う
  current_period_end     TIMESTAMPTZ,
  -- 解約の予約（期間の終わりまでは使える）
  cancel_at_period_end   BOOLEAN     NOT NULL DEFAULT FALSE,
  stripe_customer_id     TEXT        UNIQUE,
  stripe_subscription_id TEXT        UNIQUE,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE plan_contracts ENABLE ROW LEVEL SECURITY;

-- 利用者は自分の行を読めるだけ（画面に今のプランを出す用）。書き込みはサーバーだけ
REVOKE ALL ON plan_contracts FROM anon, authenticated;
GRANT SELECT ON plan_contracts TO authenticated;
CREATE POLICY "plan_contracts_select_own" ON plan_contracts FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- AI 接続（MCP）の OAuth クライアントのトークンでは直接触れない（20261028100000_mcp.sql の決まり。R5 のテスト）
CREATE POLICY "no_oauth_client_direct_access" ON plan_contracts AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT auth.jwt() ->> 'client_id') IS NULL)
  WITH CHECK ((SELECT auth.jwt() ->> 'client_id') IS NULL);
