/**
 * @file tests/db/api-keys-rls.test.ts
 * @description API キー表（migration 20261215100000_api_keys.sql、mywork#1863）の DB の守りを、攻撃者の視点で確かめる。
 *   AR1 他人の api_keys は見えない・他人の名前では作れない
 *   AR2 本人でも key_hash・name などは書き換えられない（revoked_at だけ）。削除もできない
 *   AR3 anon（未ログイン）は何も見えない・触れない
 *   AR4 OAuth（AI 接続）のトークンでは、自分の鍵でも読めない
 */

import { afterAll, beforeAll, describe, expect, it, inject } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { adminSql, anonClient, closeAdminSql, createTestUser, type TestUser } from "../helpers/local-supabase";
import { obtainOAuthToken } from "../helpers/oauth";
import { generateApiKey } from "@/lib/api-key/key";

let A: TestUser;
let B: TestUser;
let keyA: string;
let keyB: string;
const hashA = generateApiKey().hash;
const hashB = generateApiKey().hash;

beforeAll(async () => {
  A = await createTestUser("rls-key-a");
  B = await createTestUser("rls-key-b");
  const a = await adminSql<{ id: string }>(
    "INSERT INTO api_keys (user_id, name, key_hash, key_prefix) VALUES ($1, 'A の鍵', $2, 'AAAAAAAA') RETURNING id",
    [A.id, hashA]
  );
  const b = await adminSql<{ id: string }>(
    "INSERT INTO api_keys (user_id, name, key_hash, key_prefix) VALUES ($1, 'B の鍵', $2, 'BBBBBBBB') RETURNING id",
    [B.id, hashB]
  );
  keyA = a[0].id;
  keyB = b[0].id;
});

afterAll(async () => {
  await closeAdminSql();
});

describe("api_keys の RLS", () => {
  it("AR1 他人の鍵は見えない。他人の名前では作れない", async () => {
    const { data } = await A.client.from("api_keys").select("id");
    expect(data?.map((r) => r.id)).toEqual([keyA]);

    const ins = await A.client.from("api_keys").insert({ user_id: B.id, name: "なりすまし", key_hash: generateApiKey().hash, key_prefix: "CCCCCCCC" });
    expect(ins.error?.code).toBe("42501");
  });

  it("AR2 key_hash・name・user_id は書き換えられない。失効（revoked_at）だけできる。削除もできない", async () => {
    const hash = await A.client.from("api_keys").update({ key_hash: generateApiKey().hash }).eq("id", keyA);
    expect(hash.error?.code).toBe("42501");
    const name = await A.client.from("api_keys").update({ name: "書き換え" }).eq("id", keyA);
    expect(name.error?.code).toBe("42501");
    const owner = await A.client.from("api_keys").update({ user_id: B.id }).eq("id", keyA);
    expect(owner.error?.code).toBe("42501");

    // 他人の鍵の失効は1行も変えない
    await A.client.from("api_keys").update({ revoked_at: new Date().toISOString() }).eq("id", keyB);
    // 削除も1行も消えない（DELETE の権限もポリシーも無い）
    const del = await A.client.from("api_keys").delete().eq("id", keyA);
    expect(del.error?.code).toBe("42501");

    const rows = await adminSql<{ id: string; name: string; key_hash: string; revoked_at: Date | null }>(
      "SELECT id, name, key_hash, revoked_at FROM api_keys WHERE id = ANY($1::uuid[])",
      [[keyA, keyB]]
    );
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId[keyA]).toMatchObject({ name: "A の鍵", key_hash: hashA, revoked_at: null });
    expect(byId[keyB].revoked_at).toBeNull();

    const ok = await A.client.from("api_keys").update({ revoked_at: new Date().toISOString() }).eq("id", keyA);
    expect(ok.error).toBeNull();
    const after = await adminSql<{ revoked_at: Date | null }>("SELECT revoked_at FROM api_keys WHERE id = $1", [keyA]);
    expect(after[0].revoked_at).not.toBeNull();
  });

  it("AR3 anon は何も見えない・触れない", async () => {
    const anon = anonClient();
    const sel = await anon.from("api_keys").select("id");
    // 権限が無いので 42501 か、見える行が 0
    expect(sel.data ?? []).toEqual([]);
    const ins = await anon.from("api_keys").insert({ user_id: A.id, name: "x", key_hash: generateApiKey().hash, key_prefix: "DDDDDDDD" });
    expect(ins.error).not.toBeNull();
  });

  it("AR4 AI 接続（OAuth）のトークンでは自分の鍵も読めない", async () => {
    const env = inject("supabase");
    const t = await obtainOAuthToken(env.apiUrl, A.client);
    const ai = createClient(env.apiUrl, env.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${t.access_token}` } },
    });
    const { data } = await ai.from("api_keys").select("*");
    expect(data ?? []).toEqual([]);
  });
});
