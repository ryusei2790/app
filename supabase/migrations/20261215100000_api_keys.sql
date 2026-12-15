-- =============================================================================
-- 20261215100000_api_keys.sql — 外向き API の鍵（mywork#1863 段2 PR-B、3-1）
-- 役割:
--   - api_keys: 利用者が設定画面で発行する API キー。自分のスクリプトやショートカットから
--     /api/v1 の「読む」API（6つの GET）を呼ぶための鍵
--   - 平文の鍵は保存しない。持つのは sha256 の16進（key_hash、UNIQUE）と、画面で見分ける先頭8文字（key_prefix）だけ。
--     鍵の照合は「ハッシュが一致する行を引く」だけ（lib/admin-db.ts の findActiveApiKeyByHash。RLS の外）
--   - scope は今は 'read' だけ（本人の決定 ⑤A「読むだけ」）。書くを出すときは CHECK を広げる migration を足す
--   - 利用者が自分の行を読む・作る・失効（revoked_at を入れる）ことだけを許す。名前・ハッシュは書き換えさせない。
--     削除のポリシーは作らない（失効は revoked_at。退会は auth.users の ON DELETE CASCADE で消える）
-- 本番への適用は本人（supabase db push）。表を足すだけなので、コードより先に当ててよい（既存の動きを狭めない）
-- =============================================================================

CREATE TABLE api_keys (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name         TEXT        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 50),
  -- sha256(平文) の16進。平文は保存しない
  key_hash     TEXT        NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  -- 画面で見分ける先頭8文字（鍵の印 kbk_ の後ろ）
  key_prefix   TEXT        NOT NULL CHECK (key_prefix ~ '^[A-Za-z0-9_-]{8}$'),
  -- ⑤A: 読むだけ。書くを出すときに広げる
  scope        TEXT        NOT NULL DEFAULT 'read' CHECK (scope IN ('read')),
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX api_keys_user_created_idx ON api_keys (user_id, created_at DESC);

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;

-- anon は何も触れない。authenticated も既定の権限（Supabase が新しい表に付ける ALL）をいったん外し、必要な分だけ渡す
-- （外さないと下の列単位の UPDATE が効かず、name・key_hash を書き換えられてしまう）
REVOKE ALL ON api_keys FROM anon, authenticated;

CREATE POLICY "api_keys_select_own" ON api_keys FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "api_keys_insert_own" ON api_keys FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "api_keys_update_own" ON api_keys FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

GRANT SELECT, INSERT ON api_keys TO authenticated;
-- 失効だけ。名前・ハッシュ・持ち主は書き換えさせない
GRANT UPDATE (revoked_at) ON api_keys TO authenticated;

-- AI 接続（MCP）の OAuth クライアントのトークンでは直接触れない（20261028100000_mcp.sql の決まり。R5 のテスト）
CREATE POLICY "no_oauth_client_direct_access" ON api_keys AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT auth.jwt() ->> 'client_id') IS NULL)
  WITH CHECK ((SELECT auth.jwt() ->> 'client_id') IS NULL);
