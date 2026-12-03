-- =============================================================================
-- 20261203000000_seed_categories_housing_utilities.sql
--   最初のカテゴリに「住居」「光熱」を足す（mywork#1680 ⑨ KUP16・KU32）
-- なぜ:
--   - 共通の支出カテゴリ 9種に住居・光熱が無く、家賃や電気・ガスが「その他」に混ざっていた
--   - 本人 2026-12-03 12:52「そこを反映しちゃっていいよ」= 新しく登録する人だけでなく、今いる人の家計簿にも足す
-- やること（表・列・ポリシーは変えない）:
--   1. handle_new_user（auth.users に行が入ったときのトリガー）で、profiles に加えて
--      その人のカテゴリ（user_id＝本人・is_default＝false）として「住居」「光熱」を作る
--      → 共通の行（user_id NULL）にしないのは、人ごとに名前を変えたり消したりできるようにするため（共通の行は誰も変えられない）
--   2. 今いる人にも同じ2つを1回だけ足す。ただし、同じ意味のカテゴリ（支出）を自分で持っている人には足さない:
--        住居 … 住居・住居費・家賃 のどれかがある人には足さない
--        光熱 … 光熱・光熱費・水道光熱費・水道光熱 のどれかがある人には足さない
--      （2026-12-03 時点の本番: 利用者 1人。その人は「家賃」「光熱費」を持っているので、足す行は 0）
-- 色・アイコンは init の共通カテゴリと同じ書き方。
--
-- 戻し方（足した行のうち、まだ取引・定期で使っていないものだけ消す。使っている行は残す）:
--   CREATE OR REPLACE FUNCTION handle_new_user() … を 20260424000000_init.sql の定義に戻す（profiles の INSERT だけ）
--   DELETE FROM public.categories c
--    WHERE c.user_id IS NOT NULL AND c.is_default = FALSE AND c.type = 'expense'
--      AND c.name IN ('住居', '光熱') AND c.created_at = '<この migration を当てた時刻（下の 2. の now()）>'
--      AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.category_id = c.id)
--      AND NOT EXISTS (SELECT 1 FROM public.fixed_costs f WHERE f.category_id = c.id);
-- =============================================================================

-- 1. 新しく登録する人: profiles と最初のカテゴリ2つ
--    SECURITY DEFINER なので search_path を固定し、表は public. を付けて書く（他のスキーマの同名の表を拾わない）
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'avatar_url'
  );

  INSERT INTO public.categories (user_id, name, type, color, icon, is_default) VALUES
    (NEW.id, '住居', 'expense', '#B0855B', 'home', FALSE),
    (NEW.id, '光熱', 'expense', '#F4C542', 'zap',  FALSE);

  RETURN NEW;
END;
$$;

-- 2. 今いる人: 同じ意味のカテゴリが無い人にだけ1回足す
INSERT INTO public.categories (user_id, name, type, color, icon, is_default)
SELECT u.id, '住居', 'expense', '#B0855B', 'home', FALSE
  FROM auth.users u
 WHERE NOT EXISTS (
   SELECT 1 FROM public.categories c
    WHERE c.user_id = u.id AND c.type = 'expense' AND c.name IN ('住居', '住居費', '家賃')
 );

INSERT INTO public.categories (user_id, name, type, color, icon, is_default)
SELECT u.id, '光熱', 'expense', '#F4C542', 'zap', FALSE
  FROM auth.users u
 WHERE NOT EXISTS (
   SELECT 1 FROM public.categories c
    WHERE c.user_id = u.id AND c.type = 'expense' AND c.name IN ('光熱', '光熱費', '水道光熱費', '水道光熱')
 );
