/**
 * @file tests/helpers/supabase-server-mock.ts
 * @description @/lib/supabase/server の代わり。auth.getUser()・getSession() が auth-state の値を返す。
 * 使い方（テストファイルの先頭）:
 *   vi.mock("@/lib/supabase/server", () => import("../helpers/supabase-server-mock"));
 */

import { currentUser } from "./auth-state";

export async function createClient() {
  return {
    auth: {
      async getUser() {
        const u = currentUser();
        return u
          ? { data: { user: { id: u.id, email: u.email } }, error: null }
          : { data: { user: null }, error: { message: "not signed in" } };
      },
      async getSession() {
        const u = currentUser();
        if (!u) return { data: { session: null }, error: null };
        const payload = Buffer.from(JSON.stringify({ sub: u.id, role: "authenticated" })).toString("base64url");
        return { data: { session: { access_token: `e30.${payload}.test` } }, error: null };
      },
      /** 退会のあとに cookie を消す呼び出し（K4）。テストでは何もしない */
      async signOut() {
        return { error: null };
      },
    },
  };
}
