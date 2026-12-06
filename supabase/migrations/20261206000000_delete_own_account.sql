-- =============================================================
-- 20261206000000_delete_own_account.sql
-- 退会（アカウントごと消す。mywork#1729 K4）のための DB の関数。
--
-- 何をするか:
--   app_private.delete_own_account() は、いまログインしている本人（auth.uid()）の auth.users の行を消す。
--   アプリの表はどれも auth.users(id) を ON DELETE CASCADE で参照しているので、同じ1回の DELETE で
--   profiles・取引・口座・レシート・読み取り回数の記録・要望・決算・MCP の記録などもまとめて消える。
--   ログインの記録（auth.identities・auth.sessions など）も auth 側の CASCADE で消える。
--
-- なぜ service_role の admin API（auth.admin.deleteUser）ではなく DB の関数か:
--   - 本番にはまだ SUPABASE_SERVICE_ROLE_KEY が無い（K6 で入れる）。DB の関数なら鍵が無くても動く
--   - アプリのトランザクション（withUserDb）の中で呼べるので、「データだけ消えてログインが残る」
--     「ログインだけ消えてデータが残る」が起きない（途中で失敗すれば全部巻き戻る）
--   - 引数を取らず auth.uid() だけを見るので、アプリのコードが間違えても他人は消せない
--
-- 守り:
--   - SECURITY DEFINER（作った postgres の権限で auth.users を消す）。search_path は空にし、名前は全部スキーマ付き
--   - 置き場は app_private（PostgREST の API に出していないスキーマ。config.toml の [api] schemas に入れない）。
--     ブラウザ（anon キー＋ログイン）から /rpc で直接呼ばれて、確認語や本人（社長）の止めを飛ばされないようにする
--   - 実行できるのは authenticated だけ（アプリは withUserDb で authenticated に下げてから呼ぶ）。PUBLIC・anon からは外す
--   - auth.uid() が無い（ログインしていない）ときは何も消さずに止まる
-- =============================================================

CREATE SCHEMA IF NOT EXISTS app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC;
GRANT USAGE ON SCHEMA app_private TO authenticated;

CREATE OR REPLACE FUNCTION app_private.delete_own_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'delete_own_account: not signed in' USING ERRCODE = '42501';
  END IF;

  DELETE FROM auth.users WHERE id = uid;

  IF NOT FOUND THEN
    -- もう消えている（2回押した等）。呼んだ側で「もう退会済み」と分かるように P0002（no_data_found）で返す
    RAISE EXCEPTION 'delete_own_account: user not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION app_private.delete_own_account() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.delete_own_account() FROM anon;
GRANT EXECUTE ON FUNCTION app_private.delete_own_account() TO authenticated;

COMMENT ON FUNCTION app_private.delete_own_account() IS
  '退会（mywork#1729 K4）。auth.uid() の本人の auth.users を消す（アプリの表は ON DELETE CASCADE で一緒に消える）。アプリの withUserDb の中からだけ呼ぶ';
