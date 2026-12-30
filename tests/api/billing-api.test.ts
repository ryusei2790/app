/**
 * @file tests/api/billing-api.test.ts
 * @description Stripe 課金（mywork#1729 K9）の通しを、ローカル Supabase と偽の Stripe（tests/helpers/fake-stripe.ts）で確かめる。
 *   資料 2026-12-05 の K9 の通し: 申し込み → 月10枚 → 途中で上げる → 月60／150枚 → 3か月後に月500円 → 解約 → 戻る。
 *   本物の Stripe・鍵・Stripe CLI は使わない（本物のテストモードでの通しは PR に書いた手順で本人の許可のあと）。
 *
 * 全体の件数を使わない（上限の数字だけを見る）ので、ほかの上限のテストと日付は重ならない。
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => import("../helpers/supabase-server-mock"));

import { NextRequest } from "next/server";
import { signInAs } from "../helpers/auth-state";
import { getRequest, jsonRequest, readJson } from "../helpers/api";
import { FAKE_STRIPE_ENV, signedWebhook, startFakeStripe, type FakeStripe } from "../helpers/fake-stripe";
import { adminSql, closeAdminSql, createTestUser, type TestUser } from "../helpers/local-supabase";
import { prisma } from "@/lib/prisma";
import { getReceiptUsage } from "@/lib/quota";
import * as billing from "@/app/api/v1/billing/route";
import * as checkout from "@/app/api/v1/billing/checkout/route";
import * as portal from "@/app/api/v1/billing/portal/route";
import * as upgradeRoute from "@/app/api/v1/billing/upgrade/route";
import * as webhook from "@/app/api/stripe/webhook/route";

let fake: FakeStripe;
const users: TestUser[] = [];
async function newUser(label: string) {
  const u = await createTestUser(label);
  users.push(u);
  return u;
}

beforeAll(async () => {
  fake = await startFakeStripe();
  Object.assign(process.env, FAKE_STRIPE_ENV, { STRIPE_API_BASE_URL: fake.url });
});
afterEach(() => {
  signInAs(null);
  delete process.env.OWNER_USER_IDS;
});
afterAll(async () => {
  for (const k of [...Object.keys(FAKE_STRIPE_ENV), "STRIPE_API_BASE_URL"]) delete process.env[k];
  await fake.close();
  await adminSql("DELETE FROM plan_contracts WHERE user_id = ANY($1::uuid[])", [users.map((u) => u.id)]);
  await prisma.$disconnect();
  await closeAdminSql();
});

/** 署名つきで Webhook を送る */
async function sendWebhook(event: object, secret = FAKE_STRIPE_ENV.STRIPE_WEBHOOK_SECRET) {
  const { body, signature } = signedWebhook(event, secret);
  return webhook.POST(new NextRequest("http://localhost:3000/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": signature }, body }));
}
const subUpdated = (id: string, type = "customer.subscription.updated") => ({ id: `evt_${Math.random()}`, object: "event", type, data: { object: { id, object: "subscription" } } });

async function view(u: TestUser) {
  signInAs({ id: u.id, email: u.email });
  return (await readJson(await billing.GET(getRequest("/api/v1/billing")))).data;
}
async function monthLimit(u: TestUser) {
  return (await getReceiptUsage({ id: u.id, email: u.email })).month.limit;
}
async function contractRow(u: TestUser) {
  return (await adminSql<{ plan: string; status: string; cancel_at_period_end: boolean }>(
    "SELECT plan, status, cancel_at_period_end FROM plan_contracts WHERE user_id = $1", [u.id]))[0] ?? null;
}

/** 申し込み → 決済が終わった → Webhook、までを通す */
async function subscribe(u: TestUser, plan: string) {
  signInAs({ id: u.id, email: u.email });
  const res = await checkout.POST(jsonRequest("POST", "/api/v1/billing/checkout", { plan }));
  expect(res.status).toBe(200);
  const sessionId = [...fake.sessions.keys()].pop()!;
  const { event, sub } = fake.complete(sessionId);
  expect((await sendWebhook(event)).status).toBe(200);
  return sub;
}

describe("S1 申し込み（はじめの3か月）→ 月10枚", () => {
  it("初めての人には「はじめの3か月」と「150枚プラン」を出し、料金の説明に自動で月500円に移ることを書く", async () => {
    const u = await newUser("s1a");
    const v = await view(u);
    expect(v.enabled).toBe(true);
    expect(v.kind).toBe("none");
    expect(v.choices.map((c: { id: string }) => c.id)).toEqual(["intro", "large"]);
    expect(v.choices[0].notice).toMatch(/最初の3か月は月10枚まで、4か月目からは月60枚まで/);
    expect(v.upgrades).toEqual([]);
    expect(v.canManage).toBe(false);
  });

  it("申し込むと Stripe に 60枚の価格＋クーポン・家計簿の印・本人のメールを渡し、決済のあと Webhook で月10枚になる", async () => {
    const u = await newUser("s1b");
    const sub = await subscribe(u, "intro");
    const req = fake.requests.filter((r) => r.path === "/v1/checkout/sessions").pop()!;
    expect(req.body["line_items[0][price]"]).toBe(FAKE_STRIPE_ENV.STRIPE_STANDARD_PRICE_ID);
    expect(req.body["discounts[0][coupon]"]).toBe(FAKE_STRIPE_ENV.STRIPE_INTRO_COUPON_ID);
    expect(req.body["subscription_data[metadata][app]"]).toBe("kakebo");
    expect(req.body["subscription_data[metadata][user_id]"]).toBe(u.id);
    expect(req.body.customer_email).toBe(u.email);
    expect(req.body["custom_text[submit][message]"]).toMatch(/4か月目から自動で月500円（税込）/);
    expect(req.body["custom_text[after_submit][message]"]).toContain("5,400円");
    expect(await contractRow(u)).toMatchObject({ plan: "intro", status: "active" });
    expect(await monthLimit(u)).toBe(10);
    const v = await view(u);
    expect(v.plan.id).toBe("intro");
    expect(v.choices).toEqual([]);
    expect(v.upgrades.map((p: { id: string }) => p.id)).toEqual(["standard", "large"]);
    expect(v.canManage).toBe(true);
    // 生きている契約があるうちは、もう一度申し込ませない（二重の請求を防ぐ）
    const again = await checkout.POST(jsonRequest("POST", "/api/v1/billing/checkout", { plan: "large" }));
    expect(again.status).toBe(409);
    expect(sub.discounts).toHaveLength(1);
  });
});

describe("S2 途中で上げる", () => {
  it("はじめの3か月 → 60枚（クーポンを外すだけ）→ 150枚（価格を替え、差額はその場で請求）", async () => {
    const u = await newUser("s2a");
    const sub = await subscribe(u, "intro");
    signInAs({ id: u.id, email: u.email });

    const r1 = await upgradeRoute.POST(jsonRequest("POST", "/api/v1/billing/upgrade", { plan: "standard" }));
    expect(r1.status).toBe(200);
    expect((await readJson(r1)).data.plan.id).toBe("standard");
    const u1 = fake.requests.filter((r) => r.path === `/v1/subscriptions/${sub.id}` && r.method === "POST").pop()!;
    expect(u1.body.discounts).toBe("");
    expect(u1.body.proration_behavior).toBe("none");
    expect(u1.body["items[0][price]"]).toBeUndefined();
    expect(await monthLimit(u)).toBe(60); // Webhook を待たずに上がる

    const r2 = await upgradeRoute.POST(jsonRequest("POST", "/api/v1/billing/upgrade", { plan: "large" }));
    expect(r2.status).toBe(200);
    const u2 = fake.requests.filter((r) => r.path === `/v1/subscriptions/${sub.id}` && r.method === "POST").pop()!;
    expect(u2.body["items[0][price]"]).toBe(FAKE_STRIPE_ENV.STRIPE_LARGE_PRICE_ID);
    expect(u2.body["items[0][id]"]).toBe(sub.items.data[0].id);
    expect(u2.body.proration_behavior).toBe("always_invoice");
    expect(u2.body.payment_behavior).toBe("error_if_incomplete");
    expect(await monthLimit(u)).toBe(150);
    expect((await view(u)).upgrades).toEqual([]);

    // 下げ・同じプランへの「上げ」は断る
    const r3 = await upgradeRoute.POST(jsonRequest("POST", "/api/v1/billing/upgrade", { plan: "standard" }));
    expect(r3.status).toBe(409);
  });

  it("差額をカードで払えなければ 402 で、プランは変えない", async () => {
    const u = await newUser("s2b");
    await subscribe(u, "intro");
    signInAs({ id: u.id, email: u.email });
    fake.failNextPayment = true;
    const r = await upgradeRoute.POST(jsonRequest("POST", "/api/v1/billing/upgrade", { plan: "large" }));
    expect(r.status).toBe(402);
    expect((await readJson(r)).error?.code).toBe("PAYMENT_FAILED");
    expect((await contractRow(u))?.plan).toBe("intro");
    expect(await monthLimit(u)).toBe(10);
  });

  it("契約の無い人・知らないプラン名は断る", async () => {
    const u = await newUser("s2c");
    signInAs({ id: u.id, email: u.email });
    expect((await upgradeRoute.POST(jsonRequest("POST", "/api/v1/billing/upgrade", { plan: "large" }))).status).toBe(409);
    expect((await upgradeRoute.POST(jsonRequest("POST", "/api/v1/billing/upgrade", { plan: "free" }))).status).toBe(400);
    expect((await checkout.POST(jsonRequest("POST", "/api/v1/billing/checkout", { plan: "free" }))).status).toBe(400);
  });
});

describe("S3 3か月後に月500円（60枚プラン）へ", () => {
  it("クーポンが終わったあとの更新の通知で 60枚プランになる（何もしなくても）", async () => {
    const u = await newUser("s3a");
    const sub = await subscribe(u, "intro");
    // 本物では3回目の請求のあと Stripe がクーポンを外し、次の更新で契約の期間が進む
    sub.discounts[0].end = Math.floor(Date.now() / 1000) - 60;
    sub.items.data[0].current_period_end += 30 * 86400;
    expect((await sendWebhook(subUpdated(sub.id))).status).toBe(200);
    expect((await contractRow(u))?.plan).toBe("standard");
    expect(await monthLimit(u)).toBe(60);
    // クーポンが外れた通知（customer.discount.deleted）でも同じ所に落ちる
    sub.discounts = [];
    expect((await sendWebhook({ id: "evt_d", object: "event", type: "customer.discount.deleted", data: { object: { id: "di_x", subscription: sub.id } } })).status).toBe(200);
    expect((await contractRow(u))?.plan).toBe("standard");
  });
});

describe("S4 解約 → 戻る", () => {
  it("お支払いの管理は家計簿用の設定で開き、解約の予約 → 期間の終わりで契約なし → もう一度申し込むと 60枚／150枚から（はじめの3か月は1回だけ）", async () => {
    const u = await newUser("s4a");
    const sub = await subscribe(u, "intro");
    signInAs({ id: u.id, email: u.email });

    const p = await portal.POST(jsonRequest("POST", "/api/v1/billing/portal"));
    expect(p.status).toBe(200);
    expect((await readJson(p)).data.url).toBe("http://localhost:3000/settings#plan");
    const preq = fake.requests.filter((r) => r.path === "/v1/billing_portal/sessions").pop()!;
    expect(preq.body.configuration).toBe(FAKE_STRIPE_ENV.STRIPE_PORTAL_CONFIGURATION_ID);
    expect(preq.body.customer).toBe(sub.customer);

    // ポータルで解約（期間の終わりに止まる）
    sub.cancel_at_period_end = true;
    await sendWebhook(subUpdated(sub.id));
    expect(await contractRow(u)).toMatchObject({ plan: "intro", status: "active", cancel_at_period_end: true });
    expect((await view(u)).cancelAtPeriodEnd).toBe(true);

    // 期間の終わり
    sub.status = "canceled";
    await sendWebhook(subUpdated(sub.id, "customer.subscription.deleted"));
    expect((await contractRow(u))?.status).toBe("canceled");
    const v = await view(u);
    expect(v.kind).toBe("none");
    expect(v.choices.map((c: { id: string }) => c.id)).toEqual(["standard", "large"]);
    expect(v.canManage).toBe(true);

    signInAs({ id: u.id, email: u.email });
    expect((await checkout.POST(jsonRequest("POST", "/api/v1/billing/checkout", { plan: "intro" }))).status).toBe(409);
    // 戻る: 同じ Stripe の客で 60枚プランを申し込む（クーポンなし）
    const sub2 = await subscribe(u, "standard");
    const req = fake.requests.filter((r) => r.path === "/v1/checkout/sessions").pop()!;
    expect(req.body.customer).toBe(sub.customer);
    expect(req.body["discounts[0][coupon]"]).toBeUndefined();
    expect(await contractRow(u)).toMatchObject({ plan: "standard", status: "active", cancel_at_period_end: false });
    expect(sub2.id).not.toBe(sub.id);
    // 前の契約の遅れた通知では、新しい契約を消さない
    await sendWebhook(subUpdated(sub.id, "customer.subscription.deleted"));
    expect(await contractRow(u)).toMatchObject({ plan: "standard", status: "active" });
  });
});

describe("S5 守り", () => {
  it("署名が違う Webhook は 400 で何も書かない", async () => {
    const u = await newUser("s5a");
    const sub = await subscribe(u, "intro");
    sub.items.data[0].price = { id: FAKE_STRIPE_ENV.STRIPE_LARGE_PRICE_ID };
    expect((await sendWebhook(subUpdated(sub.id), "whsec_wrong")).status).toBe(400);
    expect((await contractRow(u))?.plan).toBe("intro");
  });

  it("CompanyBrain の契約（同じ口座・tenant_id だけ）の通知は 200 を返して何も書かない", async () => {
    const u = await newUser("s5b");
    fake.subs.set("sub_cb", {
      id: "sub_cb", object: "subscription", status: "active", customer: "cus_cb", metadata: { tenant_id: "t1", user_id: u.id },
      cancel_at_period_end: false, cancel_at: null, discounts: [], items: { object: "list", data: [{ id: "si_cb", price: { id: "price_cb_growth" }, current_period_end: 0 }] },
    });
    expect((await sendWebhook(subUpdated("sub_cb"))).status).toBe(200);
    expect(await contractRow(u)).toBeNull();
  });

  it("本人（上限なし）は申し込ませない", async () => {
    const u = await newUser("s5c");
    process.env.OWNER_USER_IDS = u.id;
    signInAs({ id: u.id, email: u.email });
    expect((await checkout.POST(jsonRequest("POST", "/api/v1/billing/checkout", { plan: "intro" }))).status).toBe(409);
    expect((await view(u)).kind).toBe("owner");
  });

  it("Stripe の設定が無い環境: 画面は申し込みを出さず、API は 503", async () => {
    const u = await newUser("s5d");
    const saved = process.env.STRIPE_INTRO_COUPON_ID;
    delete process.env.STRIPE_INTRO_COUPON_ID;
    try {
      const v = await view(u);
      expect(v.enabled).toBe(false);
      expect(v.choices).toEqual([]);
      expect((await checkout.POST(jsonRequest("POST", "/api/v1/billing/checkout", { plan: "intro" }))).status).toBe(503);
      expect((await sendWebhook(subUpdated("sub_x"))).status).toBe(503);
    } finally {
      process.env.STRIPE_INTRO_COUPON_ID = saved;
    }
  });

  it("ログインしていなければ 401", async () => {
    signInAs(null);
    expect((await billing.GET(getRequest("/api/v1/billing"))).status).toBe(401);
    expect((await checkout.POST(jsonRequest("POST", "/api/v1/billing/checkout", { plan: "intro" }))).status).toBe(401);
  });
});
