/**
 * @file lib/supabase/session-user.ts
 * @description 画面のログインを確かめる唯一の入口。Proxy・画面・API・同意画面はここを通す。
 * supabase.auth.getUser() を各所で直接呼ばない（/api/mcp のトークンは lib/mcp/token.ts が別に確かめる）。
 */

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { decodeJwtPayload } from "./jwt";

/**
 * 画面のログインのセッションなら利用者を、そうでなければ null（未ログイン扱い）を返す。
 * @param supabase リクエストの Cookie を読むサーバー用クライアント
 */
export async function getSessionUser(supabase: Pick<SupabaseClient, "auth">): Promise<User | null> {
  // 1. 署名・期限・セッションが生きているかは Supabase が確かめる（期限が近ければここで更新される）
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;

  // 2. いま確かめたトークンの種類を見る（手元の Cookie を読むだけで、問い合わせは増えない）
  const { data: current } = await supabase.auth.getSession();
  const payload = current.session ? decodeJwtPayload(current.session.access_token) : null;
  if (!payload || payload.sub !== data.user.id || payload.client_id !== undefined) return null;

  return data.user;
}
