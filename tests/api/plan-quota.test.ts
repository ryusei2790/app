/**
 * @file tests/api/plan-quota.test.ts
 * @description プランごとのレシートの上限（mywork#1729 K8）をローカル Supabase で確かめる。
 * はじめの3か月 月10枚／60枚プラン 月60枚／150枚プラン 月150枚、どれも1日の上限なし・全体の上限から外す。
 * 契約なし・解約した人は K10 までは今の無料の上限（1日5・月30）のまま。契約の表は本人が読めるだけ（書けない）。
 *
 * 全体の件数は全員で共有なので、quota.test.ts（2030〜2031年）と重ならない 2032年以降を使う。
 */

import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => import("../helpers/supabase-server-mock"));

import { signInAs } from "../helpers/auth-state";
import { getRequest, readJson } from "../helpers/api";
import { adminSql, anonClient, closeAdminSql, createTestUser, type TestUser } from "../helpers/local-supabase";
import { prisma } from "@/lib/prisma";
import { readPlanContractRow } from "@/lib/admin-db";
import { getEntitlement } from "@/lib/billing/entitlement";
import { finishReceiptParse, getReceiptUsage, reserveReceiptParse } from "@/lib/quota";
import * as usage from "@/app/api/v1/usage/route";

const users: TestUser[] = [];
async function newUser(label: string) {
  const u = await createTestUser(label);
  users.push(u);
  return u;
}

afterEach(() => {
  signInAs(null);
  delete process.env.OWNER_USER_IDS;
});

afterAll(async () => {
  const ids = [users.map((u) => u.id)];
  await adminSql("DELETE FROM receipt_parse_logs WHERE user_id = ANY($1::uuid[])", ids);
  await adminSql("DELETE FROM plan_contracts WHERE user_id = ANY($1::uuid[])", ids);
  await prisma.$disconnect();
  await closeAdminSql();
});

/** JST の "YYYY-MM-DD HH:mm" → Date */
const jst = (s: string) => new Date(`${s.replace(" ", "T")}:00+09:00`);

/** 契約を入れる（K9 の Webhook の代わり） */
async function contract(u: TestUser, plan: string, status = "active", periodEnd: string | null = null) {
  await adminSql(
    `INSERT INTO plan_contracts (user_id, plan, status, current_period_end) VALUES ($1, $2, $3, $4::timestamptz)
     ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, status = EXCLUDED.status,
       current_period_end = EXCLUDED.current_period_end, updated_at = now()`,
    [u.id, plan, status, periodEnd]
  );
}

/** その月に n 枚読んだことにする（予約を通さず記録だけ入れる） */
async function seedReads(u: TestUser, n: number, at: string, countsGlobal = true) {
  await adminSql(
    `INSERT INTO receipt_parse_logs (user_id, status, counts_global, created_at)
     SELECT $1, 'succeeded', $3, $2::timestamptz FROM generate_series(1, $4::int)`,
    [u.id, at, countsGlobal, n]
  );
}

async function readOne(u: TestUser, now: Date) {
  const r = await reserveReceiptParse({ id: u.id, email: u.email }, { now });
  if (r.ok) await finishReceiptParse(r.logId, u.id, "succeeded");
  return r;
}

describe("P1 はじめの3か月は月10枚。1日の上限なし", () => {
  it("同じ日に10枚まで読め、11枚目はプランの名前と「上げればその枚数」の文で断る", async () => {
    const u = await newUser("p1");
    await contract(u, "intro");
    for (let i = 0; i < 10; i++) expect((await readOne(u, jst(`2032-01-10 10:${String(i).padStart(2, "0")}`))).ok).toBe(true);
    const r = await readOne(u, jst("2032-01-10 11:00"));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("user_month");
      expect(r.message).toMatch(/はじめの3か月の上限（10枚）/);
      expect(r.message).toMatch(/プランに上げると、今月からその枚数まで読めます/);
    }
  });

  it("翌月1日（JST）に戻る", async () => {
    const u = await newUser("p1b");
    await contract(u, "intro");
    await seedReads(u, 10, "2032-02-10 10:00+09");
    expect((await readOne(u, jst("2032-02-29 23:59"))).ok).toBe(false);
    expect((await readOne(u, jst("2032-03-01 00:00"))).ok).toBe(true);
  });
});

describe("P2 60枚プラン・150枚プラン", () => {
  it("60枚プラン: 60枚まで、61枚目で止まる", async () => {
    const u = await newUser("p2a");
    await contract(u, "standard");
    await seedReads(u, 59, "2032-04-03 10:00+09", false);
    expect((await readOne(u, jst("2032-04-20 12:00"))).ok).toBe(true);
    const r = await readOne(u, jst("2032-04-20 12:01"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/60枚プランの上限（60枚）/);
  });

  it("150枚プラン: 149枚読んだあとも読める", async () => {
    const u = await newUser("p2b");
    await contract(u, "large");
    await seedReads(u, 149, "2032-05-03 10:00+09", false);
    expect((await readOne(u, jst("2032-05-20 12:00"))).ok).toBe(true);
    expect((await readOne(u, jst("2032-05-20 12:01"))).ok).toBe(false);
  });
});

describe("P3 途中で上げれば、その月からその枚数", () => {
  it("はじめの3か月で10枚読み切った月に60枚プランへ → 11枚目から読める", async () => {
    const u = await newUser("p3");
    await contract(u, "intro");
    await seedReads(u, 10, "2032-06-05 10:00+09", false);
    expect((await readOne(u, jst("2032-06-10 12:00"))).ok).toBe(false);
    await contract(u, "standard");
    expect((await readOne(u, jst("2032-06-10 12:01"))).ok).toBe(true);
  });
});

describe("P4 契約が生きていない人は今の無料の上限のまま（K10 で止める）", () => {
  it.each(["canceled", "unpaid", "incomplete"])("状態 %s: 1日5枚まで", async (status) => {
    const u = await newUser(`p4-${status}`);
    await contract(u, "standard", status);
    for (let i = 0; i < 5; i++) expect((await readOne(u, jst(`2032-07-10 1${i}:00`))).ok).toBe(true);
    const r = await readOne(u, jst("2032-07-10 20:00"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("user_day");
  });

  it("期間の終わりから3日を過ぎても active のまま（Webhook が来ない）なら契約なし", async () => {
    const u = await newUser("p4-stale");
    await contract(u, "large", "active", "2032-08-01 00:00+09");
    expect((await getEntitlement({ id: u.id }, { now: jst("2032-08-03 23:00") })).kind).toBe("plan");
    expect((await getEntitlement({ id: u.id }, { now: jst("2032-08-04 00:01") })).kind).toBe("none");
  });
});

describe("P5 払っている人はアプリ全体の上限に数えない・止められない", () => {
  it("全体が3,000枚でも、プランの人は読める。読んだ分は全体に数えない", async () => {
    const filler = await newUser("p5-filler");
    await seedReads(filler, 3000, "2032-09-05 10:00+09");
    const paid = await newUser("p5-paid");
    await contract(paid, "standard");
    expect((await readOne(paid, jst("2032-09-20 12:00"))).ok).toBe(true);
    const row = await adminSql<{ counts_global: boolean }>(
      "SELECT counts_global FROM receipt_parse_logs WHERE user_id = $1",
      [paid.id]
    );
    expect(row.map((r) => r.counts_global)).toEqual([false]);
    const free = await newUser("p5-free");
    const r = await readOne(free, jst("2032-09-20 12:00"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("global_month");
  });
});

describe("P6 GET /api/v1/usage にプランと月の残りが出る", () => {
  it("はじめの3か月: 月10枚・1日の上限なし・プランの名前", async () => {
    const u = await newUser("p6");
    await contract(u, "intro");
    signInAs({ id: u.id, email: u.email });
    await readOne(u, new Date());
    const res = await usage.GET(getRequest("/api/v1/usage"));
    expect(res.status).toBe(200);
    const { data } = await readJson(res);
    expect(data.month).toMatchObject({ used: 1, limit: 10, remaining: 9 });
    expect(data.day.remaining).toBe(9);
    expect(data).toMatchObject({ available: true, unlimited: false, noDailyLimit: true, plan: { id: "intro", label: "はじめの3か月" } });
  });

  it("契約なし: 前と同じ形（1日5・月30・plan は null）", async () => {
    const u = await newUser("p6b");
    const data = await getReceiptUsage({ id: u.id });
    expect(data).toMatchObject({ day: { limit: 5 }, month: { limit: 30 }, noDailyLimit: false, plan: null });
  });

  it("本人は契約の表を見ずに上限なし", async () => {
    const u = await newUser("p6c");
    await contract(u, "intro");
    process.env.OWNER_USER_IDS = u.id;
    const e = await getEntitlement({ id: u.id });
    expect(e.kind).toBe("owner");
    expect((await getReceiptUsage({ id: u.id })).unlimited).toBe(true);
  });
});

describe("P7 契約の表の守り（RLS）", () => {
  it("本人は自分の行を読める。他人の行は見えない", async () => {
    const a = await newUser("p7a");
    const b = await newUser("p7b");
    await contract(a, "standard");
    const own = await a.client.from("plan_contracts").select("plan,status").eq("user_id", a.id);
    expect(own.error).toBeNull();
    expect(own.data).toEqual([{ plan: "standard", status: "active" }]);
    const other = await b.client.from("plan_contracts").select("*").eq("user_id", a.id);
    expect(other.data).toEqual([]);
  });

  it("本人でも書けない（プランを自分で上げられない）", async () => {
    const u = await newUser("p7c");
    await contract(u, "intro");
    const ins = await u.client.from("plan_contracts").insert({ user_id: u.id, plan: "large", status: "active" });
    expect(ins.error).not.toBeNull();
    await u.client.from("plan_contracts").update({ plan: "large" }).eq("user_id", u.id);
    await u.client.from("plan_contracts").delete().eq("user_id", u.id);
    const row = await adminSql<{ plan: string }>("SELECT plan FROM plan_contracts WHERE user_id = $1", [u.id]);
    expect(row).toEqual([{ plan: "intro" }]);
  });

  it("未ログイン（anon）は読めない", async () => {
    const { error } = await anonClient().from("plan_contracts").select("*").limit(1);
    expect(error).not.toBeNull();
  });

  it("知らないプラン名・状態は DB が入れさせない", async () => {
    const u = await newUser("p7d");
    await expect(contract(u, "gold")).rejects.toThrow();
    await expect(contract(u, "standard", "lifetime")).rejects.toThrow();
  });

  it("退会（auth.users の削除）で一緒に消える", async () => {
    const u = await newUser("p7e");
    await contract(u, "standard");
    await adminSql("DELETE FROM auth.users WHERE id = $1", [u.id]);
    expect(await adminSql("SELECT 1 FROM plan_contracts WHERE user_id = $1", [u.id])).toEqual([]);
  });
});

describe("P8 表がまだ無い本番（migration の前）でも止まらない", () => {
  it("表が無ければ契約なしとして今の無料の上限で読める", async () => {
    const u = await newUser("p8");
    await adminSql("ALTER TABLE plan_contracts RENAME TO plan_contracts_k8_hidden");
    try {
      expect(await readPlanContractRow(u.id)).toBeNull();
      const r = await readOne(u, jst("2032-11-10 10:00"));
      expect(r.ok).toBe(true);
    } finally {
      await adminSql("ALTER TABLE plan_contracts_k8_hidden RENAME TO plan_contracts");
    }
  });
});
