-- =============================================================================
-- 20261202000000_closing_reports_delete.sql — 全削除で決算のまとめも消せるようにする（mywork#1240 / K20）
-- 役割:
--   - closing_reports に「本人の行だけ DELETE」のポリシーを1本足す。表・列・既存のポリシーは変えない
--   - 20261106000000_closing_reports.sql は SELECT / INSERT / UPDATE のポリシーだけで、DELETE が無かった。
--     アプリの DB 接続は authenticated ＋ RLS（lib/db.ts の withUserDb）なので、全削除の deleteMany が 0 件で黙って終わり、
--     「全部削除」を押しても決算のまとめが残っていた
--   - 条件は既存の SELECT / UPDATE と同じ本人判定（user_id = auth.uid()）。他人の行は消せない
-- 戻し方: DROP POLICY "closing_reports_delete_own" ON closing_reports;
-- =============================================================================

CREATE POLICY "closing_reports_delete_own" ON closing_reports FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));
