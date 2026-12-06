/**
 * @file lib/supabase/env.ts
 * @description Supabase の URL・公開キーを環境変数から読む（無ければ null）。
 * Vercel の Preview には環境変数が無い（Production だけ。本番 DB を Preview に繋がない方針、2026-10-14）。
 * そこで createServerClient を呼ぶと例外になり、全ページが 500 になっていた（mywork#1729、2026-12-06）。
 * Proxy・getAuthUser はここで設定の有無を見て、無ければ「未ログイン」として扱う。
 * next/headers などに依存しないので Proxy からも読める。
 */

export function readSupabaseEnv(): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return { url, key };
}
