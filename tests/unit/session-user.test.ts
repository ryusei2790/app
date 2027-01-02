/**
 * @file tests/unit/session-user.test.ts
 * @description 画面のログインの確かめ（lib/supabase/session-user.ts）の単体テスト（SU1〜SU4）。
 */

import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSessionUser } from "@/lib/supabase/session-user";

const ID = "11111111-1111-4111-8111-111111111111";
const jwt = (payload: object) => `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

function client(userId: string | null, accessToken: string | null) {
  return {
    auth: {
      getUser: async () =>
        userId ? { data: { user: { id: userId, email: "a@example.test" } }, error: null } : { data: { user: null }, error: { message: "x" } },
      getSession: async () => ({ data: { session: accessToken ? { access_token: accessToken } : null }, error: null }),
    },
  } as unknown as Pick<SupabaseClient, "auth">;
}

describe("getSessionUser: 画面のログインの確かめ", () => {
  it("SU1 画面のログインのセッションは利用者を返す", async () => {
    const user = await getSessionUser(client(ID, jwt({ sub: ID, role: "authenticated" })));
    expect(user?.id).toBe(ID);
    expect(user?.email).toBe("a@example.test");
  });

  it("SU2 Supabase が認めなければ null", async () => {
    await expect(getSessionUser(client(null, jwt({ sub: ID })))).resolves.toBeNull();
  });

  it("SU3 セッションが無い・読めない・利用者が合わないときは null", async () => {
    await expect(getSessionUser(client(ID, null))).resolves.toBeNull();
    await expect(getSessionUser(client(ID, "a.b"))).resolves.toBeNull();
    await expect(getSessionUser(client(ID, jwt({ sub: "other" })))).resolves.toBeNull();
  });

  it("SU4 画面のログインのセッション以外は null", async () => {
    await expect(getSessionUser(client(ID, jwt({ sub: ID, client_id: "c" })))).resolves.toBeNull();
  });
});
