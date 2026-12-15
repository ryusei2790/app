/**
 * @file tests/api/api-keys-api.test.ts
 * @description 外向き API の鍵（mywork#1863 段2 PR-B）の結合テスト。ローカル Supabase（RLS 有効）に本当に書く。
 *
 * 確かめること（鍵の発行・失効は画面専用＝Cookie、読む6つの GET は鍵）:
 *   AK1 150枚プランの人が発行 → 201・平文は kbk_・DB にはハッシュだけ（平文は DB のどの列にも無い）
 *   AK2 60枚プラン・はじめの3か月・契約なしは発行できない（403）
 *   AK3 一覧にハッシュ・平文が無い
 *   AK4 有効な鍵が10本あると11本目は 409
 *   AK5 他人の鍵の id で失効しても 404。自分のは失効し、もう一度でも 200
 *   AK6 鍵で月の取引の一覧 → 200・自分の取引だけ
 *   AK7 失効した鍵・でたらめ・OAuth 風の JWT → 401
 *   AK8 鍵で書く API（POST）→ 401
 *   AK9 契約が canceled になった人の鍵 → 403
 *   AK10 1分に60回を超えたら 429 と Retry-After
 *   AK11 呼ぶと last_used_at が入り、mcp_calls に api_key:<prefix>・道具名＝operationId で残る
 *   AK12 6つの GET が全部鍵で通る
 *   AK13 仕様で外に出していない古い口（/api/v1/dashboard/summary）は鍵では 401
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => import("../helpers/supabase-server-mock"));

import { NextRequest } from "next/server";
import { signInAs } from "../helpers/auth-state";
import { getRequest, jsonRequest, params, readJson } from "../helpers/api";
import { adminSql, closeAdminSql, createTestUser, seedAccount, seedTransaction, type TestUser } from "../helpers/local-supabase";
import { prisma } from "@/lib/prisma";
import { todayJst } from "@/lib/date/jst";
import * as keysRoute from "@/app/api/v1/api-keys/route";
import * as keyOne from "@/app/api/v1/api-keys/[id]/route";
import * as txList from "@/app/api/v1/transactions/route";
import * as txOne from "@/app/api/v1/transactions/[id]/route";
import * as categories from "@/app/api/v1/categories/route";
import * as accounts from "@/app/api/v1/accounts/route";
import * as summary from "@/app/api/v1/summary/route";
import * as dashboardSummary from "@/app/api/v1/dashboard/summary/route";
import * as fixedCosts from "@/app/api/v1/fixed-costs/route";

const users: TestUser[] = [];
async function newUser(label: string) {
  const u = await createTestUser(label);
  users.push(u);
  return u;
}

/** 契約を入れる（K9 の Webhook の代わり） */
async function contract(u: TestUser, plan: string, status = "active") {
  await adminSql(
    `INSERT INTO plan_contracts (user_id, plan, status) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, status = EXCLUDED.status, updated_at = now()`,
    [u.id, plan, status]
  );
}

const asUser = (u: TestUser) => signInAs({ id: u.id, email: u.email });

/** 画面から鍵を発行する（Cookie のログイン）。平文と id を返す */
async function issue(u: TestUser, name = "テストの鍵") {
  asUser(u);
  const res = await keysRoute.POST(jsonRequest("POST", "/api/v1/api-keys", { name }));
  signInAs(null);
  const body = await readJson(res);
  return { res, body, key: body.data?.key as string, id: body.data?.id as string };
}

/** 鍵を付けて呼ぶ（Cookie のログインは無し） */
function withKey(path: string, key: string, method = "GET", body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const thisMonth = () => {
  const [y, m] = todayJst().split("-");
  return { year: Number(y), month: Number(m) };
};

let A: TestUser; // 150枚プラン
let B: TestUser; // 150枚プラン（他人）
let accA: string;
let txA: string;
let keyA: string;

beforeAll(async () => {
  A = await newUser("ak-a");
  B = await newUser("ak-b");
  await contract(A, "large");
  await contract(B, "large");
  accA = await seedAccount(A.id, "Aの財布");
  const accB = await seedAccount(B.id, "Bの財布");
  txA = await seedTransaction(A.id, accA, { amount: 1111, date: todayJst() });
  await seedTransaction(B.id, accB, { amount: 2222, date: todayJst() });
  await adminSql("INSERT INTO fixed_costs (user_id, account_id, name, amount, billing_day) VALUES ($1, $2, 'Aの家賃', 80000, 27)", [A.id, accA]);
  const k = await issue(A, "A の鍵");
  keyA = k.key;
});

afterEach(() => {
  signInAs(null);
  delete process.env.OWNER_USER_IDS;
});

afterAll(async () => {
  const ids = users.map((u) => u.id);
  await adminSql("DELETE FROM plan_contracts WHERE user_id = ANY($1::uuid[])", [ids]);
  await prisma.$disconnect();
  await closeAdminSql();
});

describe("AK1〜AK5 鍵の発行・一覧・失効（画面専用）", () => {
  it("AK1 150枚プランの人が発行できる。DB にはハッシュだけで、平文はどの列にも無い", async () => {
    const { res, body, key } = await issue(A, "AK1 の鍵");
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(key).toMatch(/^kbk_[A-Za-z0-9_-]{43}$/);
    expect(body.data).toMatchObject({ name: "AK1 の鍵", scope: "read", last_used_at: null, revoked_at: null });
    expect(body.data.prefix).toBe(key.slice(4, 12));

    const rows = await adminSql<Record<string, unknown>>("SELECT * FROM api_keys WHERE id = $1", [body.data.id]);
    expect(rows).toHaveLength(1);
    // 平文は、どの列の値にも入っていない
    for (const v of Object.values(rows[0])) expect(String(v)).not.toContain(key);
    expect(rows[0].key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].user_id).toBe(A.id);
  });

  it("AK1 名前が空・長すぎるときは 422", async () => {
    asUser(A);
    for (const name of ["", "   ", "あ".repeat(51), 123]) {
      const res = await keysRoute.POST(jsonRequest("POST", "/api/v1/api-keys", { name }));
      expect(res.status, String(name)).toBe(422);
    }
  });

  it("AK2 60枚プラン・はじめの3か月・契約なしは発行できない（403）。鍵は1本もできない", async () => {
    for (const plan of ["standard", "intro", null]) {
      const u = await newUser("ak-no");
      if (plan) await contract(u, plan);
      const { res } = await issue(u);
      expect(res.status, String(plan)).toBe(403);
      const rows = await adminSql("SELECT 1 FROM api_keys WHERE user_id = $1", [u.id]);
      expect(rows).toHaveLength(0);
    }
  });

  it("AK2 本人（OWNER_USER_IDS）は契約が無くても発行できる", async () => {
    const o = await newUser("ak-owner");
    process.env.OWNER_USER_IDS = o.id;
    const { res } = await issue(o);
    expect(res.status).toBe(201);
  });

  it("AK2 未ログインは 401", async () => {
    expect((await keysRoute.POST(jsonRequest("POST", "/api/v1/api-keys", { name: "x" }))).status).toBe(401);
    expect((await keysRoute.GET()).status).toBe(401);
  });

  it("AK3 一覧にハッシュ・平文は無い。meta.api_allowed で使えるプランか分かる", async () => {
    asUser(A);
    const res = await keysRoute.GET();
    expect(res.status).toBe(200);
    const raw = JSON.stringify(await res.json());
    expect(raw).not.toContain(keyA);
    expect(raw).not.toContain("key_hash");
    expect(raw).not.toContain("keyHash");

    asUser(A);
    const body = await readJson(await keysRoute.GET());
    expect(body.data.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(body.data[0]).sort()).toEqual(["created_at", "id", "last_used_at", "name", "prefix", "revoked_at", "scope"]);
    expect((body as unknown as { meta: { api_allowed: boolean } }).meta.api_allowed).toBe(true);

    const n = await newUser("ak-none");
    asUser(n);
    const none = await readJson(await keysRoute.GET());
    expect((none as unknown as { meta: { api_allowed: boolean } }).meta.api_allowed).toBe(false);
    expect(none.data).toEqual([]);
  });

  it("AK3 他人の鍵は一覧に出ない", async () => {
    const kb = await issue(B, "B の鍵");
    asUser(A);
    const list = await readJson(await keysRoute.GET());
    expect(list.data.map((k: { id: string }) => k.id)).not.toContain(kb.id);
  });

  it("AK4 有効な鍵が10本あると11本目は 409。失効すれば作れる", async () => {
    const u = await newUser("ak-max");
    await contract(u, "large");
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      const r = await issue(u, `鍵${i}`);
      expect(r.res.status).toBe(201);
      ids.push(r.id);
    }
    const eleventh = await issue(u, "11本目");
    expect(eleventh.res.status).toBe(409);
    expect(eleventh.body.error?.code).toBe("CONFLICT");

    asUser(u);
    expect((await keyOne.DELETE(jsonRequest("DELETE", `/api/v1/api-keys/${ids[0]}`), params(ids[0]))).status).toBe(200);
    expect((await issue(u, "12本目")).res.status).toBe(201);
  });

  it("AK5 他人の鍵の id では失効できない（404）。自分のは失効し、もう一度でも 200", async () => {
    const mine = await issue(A, "失効する鍵");
    const theirs = await issue(B, "B の鍵（失効されない）");

    asUser(A);
    const other = await keyOne.DELETE(jsonRequest("DELETE", `/api/v1/api-keys/${theirs.id}`), params(theirs.id));
    expect(other.status).toBe(404);
    const stillActive = await adminSql<{ revoked_at: Date | null }>("SELECT revoked_at FROM api_keys WHERE id = $1", [theirs.id]);
    expect(stillActive[0].revoked_at).toBeNull();

    asUser(A);
    const res = await keyOne.DELETE(jsonRequest("DELETE", `/api/v1/api-keys/${mine.id}`), params(mine.id));
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body.data.revoked_at).not.toBeNull();

    asUser(A);
    expect((await keyOne.DELETE(jsonRequest("DELETE", `/api/v1/api-keys/${mine.id}`), params(mine.id))).status).toBe(200);
    asUser(A);
    expect((await keyOne.DELETE(jsonRequest("DELETE", "/api/v1/api-keys/not-a-uuid"), params("not-a-uuid"))).status).toBe(404);
    signInAs(null);
    expect((await keyOne.DELETE(jsonRequest("DELETE", `/api/v1/api-keys/${mine.id}`), params(mine.id))).status).toBe(401);
  });

  it("鍵では鍵を作れない・失効できない（画面専用。Cookie が無いので 401）", async () => {
    const res = await keysRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/api-keys", {
        method: "POST",
        headers: { authorization: `Bearer ${keyA}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "鍵から作る" }),
      })
    );
    expect(res.status).toBe(401);
  });
});

describe("AK6〜AK12 鍵で読む", () => {
  it("AK6 鍵で月の取引の一覧 → 200・自分の取引だけ（B の取引は出ない）", async () => {
    const { year, month } = thisMonth();
    const res = await txList.GET(withKey(`/api/v1/transactions?year=${year}&month=${month}`, keyA));
    expect(res.status).toBe(200);
    const body = await readJson(res);
    const amounts = body.data.map((t: { amount: number }) => t.amount);
    expect(amounts).toContain(1111);
    expect(amounts).not.toContain(2222);
    expect(body.data.every((t: { user_id: string }) => t.user_id === A.id)).toBe(true);
  });

  it("AK6 他人の取引の id を指定すると 404", async () => {
    const accB = await adminSql<{ id: string }>("SELECT id FROM accounts WHERE user_id = $1", [B.id]);
    const txB = await seedTransaction(B.id, accB[0].id, { amount: 3333, date: todayJst() });
    const res = await txOne.GET(withKey(`/api/v1/transactions/${txB}`, keyA), params(txB));
    expect(res.status).toBe(404);
  });

  it("AK7 失効した鍵・でたらめ・OAuth 風の JWT・形の違う見出しは 401", async () => {
    const revoked = await issue(A, "失効させる鍵");
    asUser(A);
    await keyOne.DELETE(jsonRequest("DELETE", `/api/v1/api-keys/${revoked.id}`), params(revoked.id));
    signInAs(null);

    const jwtLike = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: A.id, client_id: "x" })).toString("base64url")}.sig`;
    const { year, month } = thisMonth();
    const path = `/api/v1/transactions?year=${year}&month=${month}`;
    for (const key of [revoked.key, `kbk_${"x".repeat(43)}`, "kbk_short", jwtLike, ""]) {
      const res = await txList.GET(withKey(path, key));
      expect(res.status, key).toBe(401);
      expect((await readJson(res)).error?.code).toBe("UNAUTHORIZED");
    }
    const basic = new NextRequest(`http://localhost:3000${path}`, { headers: { authorization: `Basic ${keyA}` } });
    expect((await txList.GET(basic)).status).toBe(401);
  });

  it("AK8 鍵では書けない（POST・PUT・DELETE は Cookie だけ → 401）", async () => {
    const before = await adminSql<{ n: string }>("SELECT count(*) AS n FROM transactions WHERE user_id = $1", [A.id]);
    const body = { account_id: accA, amount: 100, type: "expense", transaction_date: todayJst() };
    expect((await txList.POST(withKey("/api/v1/transactions", keyA, "POST", body))).status).toBe(401);
    expect((await txOne.PUT(withKey(`/api/v1/transactions/${txA}`, keyA, "PUT", { amount: 1 }), params(txA))).status).toBe(401);
    expect((await txOne.DELETE(withKey(`/api/v1/transactions/${txA}`, keyA, "DELETE"), params(txA))).status).toBe(401);
    expect((await accounts.POST(withKey("/api/v1/accounts", keyA, "POST", { name: "x", type: "cash" }))).status).toBe(401);
    const after = await adminSql<{ n: string }>("SELECT count(*) AS n FROM transactions WHERE user_id = $1", [A.id]);
    expect(after[0].n).toBe(before[0].n);
  });

  it("AK9 契約が canceled になった人の鍵は 403（150枚プランの文言）。契約が戻れば通る", async () => {
    const u = await newUser("ak-cancel");
    await contract(u, "large");
    const k = await issue(u, "解約する人の鍵");
    const { year, month } = thisMonth();
    const path = `/api/v1/transactions?year=${year}&month=${month}`;
    expect((await txList.GET(withKey(path, k.key))).status).toBe(200);

    await contract(u, "large", "canceled");
    const res = await txList.GET(withKey(path, k.key));
    expect(res.status).toBe(403);
    const body = await readJson(res);
    expect(body.error?.code).toBe("FORBIDDEN");
    expect(body.error?.message).toContain("150枚プラン");

    await contract(u, "standard");
    expect((await txList.GET(withKey(path, k.key))).status).toBe(403);
    await contract(u, "large");
    expect((await txList.GET(withKey(path, k.key))).status).toBe(200);
  });

  it("AK10 1分に60回を超えると 429 と Retry-After。実行はしない", async () => {
    const u = await newUser("ak-rate");
    await contract(u, "large");
    const k = await issue(u, "連打する鍵");
    await adminSql("INSERT INTO mcp_calls (user_id, client_id, tool) SELECT $1, 'x', 'list_categories' FROM generate_series(1, 60)", [u.id]);
    const res = await categories.GET(withKey("/api/v1/categories", k.key));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect((await readJson(res)).error?.code).toBe("RATE_LIMITED");
    // 断った呼び出しは記録に積まない（60行のまま）
    const n = await adminSql<{ n: string }>("SELECT count(*) AS n FROM mcp_calls WHERE user_id = $1", [u.id]);
    expect(Number(n[0].n)).toBe(60);
  });

  it("AK11 呼ぶと last_used_at が入り、mcp_calls に api_key:<prefix> と道具名（operationId）が残る", async () => {
    const u = await newUser("ak-log");
    await contract(u, "large");
    const k = await issue(u, "記録を見る鍵");
    const before = await adminSql<{ last_used_at: Date | null; key_prefix: string }>("SELECT last_used_at, key_prefix FROM api_keys WHERE id = $1", [k.id]);
    expect(before[0].last_used_at).toBeNull();

    expect((await accounts.GET(withKey("/api/v1/accounts", k.key))).status).toBe(200);
    const after = await adminSql<{ last_used_at: Date | null }>("SELECT last_used_at FROM api_keys WHERE id = $1", [k.id]);
    expect(after[0].last_used_at).not.toBeNull();

    const calls = await adminSql<{ client_id: string; tool: string; is_write: boolean; ok: boolean }>(
      "SELECT client_id, tool, is_write, ok FROM mcp_calls WHERE user_id = $1",
      [u.id]
    );
    expect(calls).toEqual([{ client_id: `api_key:${before[0].key_prefix}`, tool: "listAccounts", is_write: false, ok: true }]);

    // 60秒以内にもう一度呼んでも last_used_at は書き換わらない（毎回書かない）
    expect((await accounts.GET(withKey("/api/v1/accounts", k.key))).status).toBe(200);
    const again = await adminSql<{ last_used_at: Date }>("SELECT last_used_at FROM api_keys WHERE id = $1", [k.id]);
    expect(again[0].last_used_at.getTime()).toBe(after[0].last_used_at!.getTime());
  });

  it("AK12 6つの GET が全部鍵で通る", async () => {
    const { year, month } = thisMonth();
    const ym = `${year}-${String(month).padStart(2, "0")}`;
    const calls: [string, () => Promise<Response>][] = [
      ["listTransactions", () => txList.GET(withKey(`/api/v1/transactions?year=${year}&month=${month}`, keyA))],
      ["getTransaction", () => txOne.GET(withKey(`/api/v1/transactions/${txA}`, keyA), params(txA))],
      ["listCategories", () => categories.GET(withKey("/api/v1/categories", keyA))],
      ["listAccounts", () => accounts.GET(withKey("/api/v1/accounts", keyA))],
      ["getMonthlySummary", () => summary.GET(withKey(`/api/v1/summary?month=${ym}`, keyA))],
      ["listFixedCosts", () => fixedCosts.GET(withKey("/api/v1/fixed-costs", keyA))],
    ];
    for (const [name, call] of calls) {
      const res = await call();
      expect(res.status, name).toBe(200);
    }
    const tools = await adminSql<{ tool: string }>("SELECT DISTINCT tool FROM mcp_calls WHERE user_id = $1 AND client_id LIKE 'api_key:%'", [A.id]);
    expect(tools.map((t) => t.tool)).toEqual(expect.arrayContaining(calls.map(([n]) => n)));
  });

  it("AK13 仕様で外に出していない古い口（/api/v1/dashboard/summary）は鍵では 401", async () => {
    const { year, month } = thisMonth();
    const res = await dashboardSummary.GET(withKey(`/api/v1/dashboard/summary?year=${year}&month=${month}`, keyA));
    expect(res.status).toBe(401);
  });

  it("Cookie のログイン（画面の使い方）は、プランも回数も見ずに今までどおり通る", async () => {
    const u = await newUser("ak-cookie");
    // 契約なし・mcp_calls が60行あっても画面は止まらない
    await adminSql("INSERT INTO mcp_calls (user_id, client_id, tool) SELECT $1, 'x', 'list_categories' FROM generate_series(1, 60)", [u.id]);
    asUser(u);
    expect((await accounts.GET(getRequest("/api/v1/accounts"))).status).toBe(200);
  });
});
