/**
 * @file tests/api/delete-account-billing-api.test.ts
 * @description テスト一覧 X7-S 退会のときの Stripe の解約（mywork#1835 A5）。ローカル Supabase と偽の Stripe（tests/helpers/fake-stripe.ts）で通す。
 *   本物の Stripe・鍵は使わない。
 *
 * 確かめること:
 *   - 申し込んだ人が退会すると、Stripe の契約がその場で解約され（DELETE /v1/subscriptions/{id}）、データとアカウントが消える
 *   - 解約が失敗したら 502 で、データ・アカウント・契約の表のどれも消えない。もう一度押せば解約して退会できる
 *   - 申し込んだことが無い人の退会では Stripe に何も聞かない
 *   - 退会のあとに届いた「解約された」の Webhook は、表に書けないので無視して 200（Stripe に再送させない）
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => import("../helpers/supabase-server-mock"));

import { NextRequest } from "next/server";
import { signInAs } from "../helpers/auth-state";
import { jsonRequest, readJson } from "../helpers/api";
import { FAKE_STRIPE_ENV, signedWebhook, startFakeStripe, type FakeStripe } from "../helpers/fake-stripe";
import { adminSql, closeAdminSql, createTestUser, type TestUser } from "../helpers/local-supabase";
import { prisma } from "@/lib/prisma";
import * as checkout from "@/app/api/v1/billing/checkout/route";
import * as webhook from "@/app/api/stripe/webhook/route";
import * as deleteAccountRoute from "@/app/api/v1/account/delete-account/route";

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
beforeEach(() => {
  fake.requests.length = 0;
  fake.failCancel = false;
});
afterEach(() => {
  signInAs(null);
});
afterAll(async () => {
  for (const k of [...Object.keys(FAKE_STRIPE_ENV), "STRIPE_API_BASE_URL"]) delete process.env[k];
  await fake.close();
  await adminSql("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [users.map((u) => u.id)]);
  await prisma.$disconnect();
  await closeAdminSql();
});

async function sendWebhook(event: object) {
  const { body, signature } = signedWebhook(event, FAKE_STRIPE_ENV.STRIPE_WEBHOOK_SECRET);
  return webhook.POST(new NextRequest("http://localhost:3000/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": signature }, body }));
}

/** 申し込み → 決済が終わった → Webhook で契約の表に行ができる、まで */
async function subscribe(u: TestUser) {
  signInAs({ id: u.id, email: u.email });
  expect((await checkout.POST(jsonRequest("POST", "/api/v1/billing/checkout", { plan: "intro" }))).status).toBe(200);
  const { event, sub } = fake.complete([...fake.sessions.keys()].pop()!);
  expect((await sendWebhook(event)).status).toBe(200);
  return sub;
}

const deleteAccount = (u: TestUser) => {
  signInAs({ id: u.id, email: u.email });
  return deleteAccountRoute.POST(jsonRequest("POST", "/api/v1/account/delete-account", { confirm: "退会" }));
};
const exists = async (u: TestUser) =>
  Number((await adminSql<{ n: string }>("SELECT count(*) AS n FROM auth.users WHERE id = $1", [u.id]))[0].n) === 1;
const contract = async (u: TestUser) =>
  (await adminSql<{ status: string }>("SELECT status FROM plan_contracts WHERE user_id = $1", [u.id]))[0] ?? null;
const cancelCalls = () => fake.requests.filter((r) => r.method === "DELETE" && r.path.startsWith("/v1/subscriptions/"));

describe("X7-S 退会のときの Stripe の解約", () => {
  it("申し込んだ人が退会すると、契約がその場で解約され、アカウントと契約の表の行が消える", async () => {
    const me = await newUser("x7s-paid");
    const sub = await subscribe(me);
    expect(await contract(me)).toEqual({ status: "active" });

    const res = await deleteAccount(me);
    expect(res.status).toBe(200);
    const json = await readJson(res);
    expect(json.data).toMatchObject({ account_deleted: true, plan_canceled: true });

    // Stripe に解約を頼み、偽の Stripe の契約は canceled
    expect(cancelCalls().map((r) => r.path)).toEqual([`/v1/subscriptions/${sub.id}`]);
    expect(fake.subs.get(sub.id)?.status).toBe("canceled");
    // アカウントと契約の表の行（auth.users からの CASCADE）が消えた
    expect(await exists(me)).toBe(false);
    expect(await contract(me)).toBeNull();

    // 退会のあとに届く「解約された」の通知は、書く相手がいないので無視して 200（Stripe に再送させない）
    const late = await sendWebhook({ id: "evt_late", object: "event", type: "customer.subscription.deleted", data: { object: { id: sub.id, object: "subscription" } } });
    expect(late.status).toBe(200);
    expect(await contract(me)).toBeNull();
  });

  it("解約が失敗したら 502 で、アカウントも契約も消えない。もう一度押せば解約して退会できる", async () => {
    const me = await newUser("x7s-fail");
    const sub = await subscribe(me);

    fake.failCancel = true; // npm の stripe の自動のやり直しも失敗する
    const res = await deleteAccount(me);
    expect(res.status).toBe(502);
    const json = await readJson(res);
    expect(json.error!.code).toBe("BILLING_CANCEL_FAILED");
    expect(json.error!.message).toContain("何も消えていません");
    expect(await exists(me)).toBe(true);
    expect(await contract(me)).toEqual({ status: "active" });
    expect(fake.subs.get(sub.id)?.status).toBe("active");

    // Stripe が直ったあとの2回目は通る
    fake.failCancel = false;
    const again = await deleteAccount(me);
    expect(again.status).toBe(200);
    expect(fake.subs.get(sub.id)?.status).toBe("canceled");
    expect(await exists(me)).toBe(false);
  });

  it("申し込んだことが無い人の退会では、Stripe に何も聞かない", async () => {
    const me = await newUser("x7s-free");
    const res = await deleteAccount(me);
    expect(res.status).toBe(200);
    expect((await readJson(res)).data.plan_canceled).toBe(false);
    expect(fake.requests).toEqual([]);
    expect(await exists(me)).toBe(false);
  });

  it("表に生きている契約があるのに Stripe の設定が無い環境では 503 で、何も消えない", async () => {
    const me = await newUser("x7s-nokey");
    await subscribe(me);
    const saved = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    try {
      const res = await deleteAccount(me);
      expect(res.status).toBe(503);
      expect((await readJson(res)).error!.code).toBe("BILLING_UNAVAILABLE");
      expect(await exists(me)).toBe(true);
      expect(cancelCalls()).toEqual([]);
    } finally {
      process.env.STRIPE_SECRET_KEY = saved;
    }
  });
});
