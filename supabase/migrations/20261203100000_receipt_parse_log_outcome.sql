-- =============================================================================
-- 20261203100000_receipt_parse_log_outcome.sql
--   レシート読み取りの記録に「警告の有無」と「失敗の種類」を足す（mywork#1680 ⑩ KP3）
-- なぜ:
--   - 読み取り1回ごとの記録 receipt_parse_logs は 10/08 からあり、成功・失敗（status）と秒数（created_at → finished_at）は
--     もう残っている（2026-12-03 本番: 50回・成功 49・失敗 1）。新しい表は作らず、この表に列を足す
--   - 足りないのは「読めたが確認が要る（警告つき）だったか」と「失敗が時間切れか提供元のエラーか」。
--     これが無いと「うまくいってない」を数字にできず、直す前後を比べられない（KF3）
-- 残すのは種類だけ（P5。レシートの中身・写真・店名・金額は入れない）:
--   draft_status   … 下書きの状態 ok（警告なし）／needs_review（警告あり）／unsupported（レシートではない等）。成功のときだけ
--   warning_codes  … 警告の種類のコード（missing_total・items_total_mismatch など、lib/receipt/schema.ts の WarningCode）。文面は入れない
--   failure_reason … 失敗・取り消しの種類 provider_error／timeout／cancelled
-- 表の権限・ポリシーは変えない（利用者は自分の行を読めるだけ、書くのはサーバーだけ）。
-- アプリはこの migration が無くても今までどおり動く（列が無ければ種類の記録だけ飛ばす。lib/admin-db.ts）。
--
-- 戻し方:
--   ALTER TABLE public.receipt_parse_logs
--     DROP COLUMN IF EXISTS draft_status, DROP COLUMN IF EXISTS warning_codes, DROP COLUMN IF EXISTS failure_reason;
-- =============================================================================

ALTER TABLE public.receipt_parse_logs
  ADD COLUMN IF NOT EXISTS draft_status   TEXT
    CHECK (draft_status IN ('ok', 'needs_review', 'unsupported')),
  ADD COLUMN IF NOT EXISTS warning_codes  TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS failure_reason TEXT
    CHECK (failure_reason IN ('provider_error', 'timeout', 'cancelled'));

COMMENT ON COLUMN public.receipt_parse_logs.draft_status IS '読めたときの下書きの状態（ok=警告なし / needs_review=警告あり / unsupported）。mywork#1680 KP3';
COMMENT ON COLUMN public.receipt_parse_logs.warning_codes IS '警告の種類のコードだけ（文面・レシートの中身は入れない）。mywork#1680 KP3';
COMMENT ON COLUMN public.receipt_parse_logs.failure_reason IS '失敗・取り消しの種類（provider_error / timeout / cancelled）。mywork#1680 KP3';
