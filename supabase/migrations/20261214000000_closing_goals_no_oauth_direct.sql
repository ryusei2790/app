-- =============================================================================
-- 20261214000000_closing_goals_no_oauth_direct.sql — 決算・目標の表3つに OAuth 直のアクセスを止める印（mywork#1733）
-- 役割:
--   20261028100000_mcp.sql は「RLS が有効な public の表すべて」に RESTRICTIVE の no_oauth_client_direct_access を
--   付けたが、それより後に足した次の3つの表には付いていなかった（テスト R5「付け忘れの検出」が落ちていた）。
--     - closing_settings（20261106 決算日の設定）
--     - closing_reports（20261106 決算のまとめ）
--     - monthly_goals（20261107 月の目標）
--   そのままだと、AI 接続（MCP）の OAuth のトークン（client_id 付きの authenticated の JWT）と公開の anon キーで
--   PostgREST を直接叩き、その人の決算の設定・まとめ・月の目標を /api/mcp の道具を通さずに読み書きできる
--   （他人の行は今の RLS で守られている。広がるのは「本人の行を道具の外から」の範囲）。
--   ほかの表と同じ印を付けて、AI ができることを /api/mcp の道具だけにそろえる。
-- 影響: アプリの経路（lib/db.ts の withUserDb）は claims に client_id を入れないので、画面・/api/mcp の道具は変わらない。
-- 本番への適用は本人の1行（supabase db push）。何度当てても同じ結果になるよう、先に同じ名前の印を消してから付ける。
-- =============================================================================

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['closing_settings', 'closing_reports', 'monthly_goals'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "no_oauth_client_direct_access" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "no_oauth_client_direct_access" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING ((SELECT auth.jwt() ->> ''client_id'') IS NULL) '
      'WITH CHECK ((SELECT auth.jwt() ->> ''client_id'') IS NULL)',
      t
    );
  END LOOP;
END
$$;
