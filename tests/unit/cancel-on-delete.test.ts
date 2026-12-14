/**
 * @file tests/unit/cancel-on-delete.test.ts
 * @description 退会の前の Stripe の解約（mywork#1835 A5、テスト一覧 X7-S）の分かれ道を、DB・ネットワークなしで確かめる。
 *   契約の表と Stripe は偽物を渡す。確かめること:
 *   - 申し込んだことが無い人は Stripe に触らずに ok
 *   - 表の契約と、同じ客の「家計簿・この人」の生きている契約を全部その場で解約する（CompanyBrain・他人・終わった契約は触らない）
 *   - Stripe に無い（404）契約は解約済みと見て ok
 *   - 表を読めない・鍵が無いのに生きている契約がある・Stripe が失敗した → ok: false（＝消さない）
 */

import { describe, expect, it } from "vitest";
import { cancelPlanForAccountDeletion, DELETION_CANCEL_COMMENT, type CancelDeps } from "@/lib/billing/cancel-on-delete";
import type { StripeConfig } from "@/lib/billing/stripe-config";

const CFG: StripeConfig = {
  secretKey: "sk_test_x",
  webhookSecret: "whsec_x",
  standardPriceId: "price_std",
  largePriceId: "price_large",
  introCouponId: "coupon_intro",
  portalConfigurationId: "bpc_x",
  apiBaseUrl: null,
};
const ME = "00000000-0000-0000-0000-00000000000a";
const OTHER = "00000000-0000-0000-0000-00000000000b";

type Sub = { id: string; status: string; customer: string; metadata: Record<string, string> };
const kakebo = (id: string, status = "active", user = ME, customer = "cus_1"): Sub => ({ id, status, customer, metadata: { app: "kakebo", user_id: user } });

/** 偽の Stripe。呼ばれた解約を残す。fail で決めた所だけ失敗させる */
function fakeStripe(subs: Sub[], fail: { list?: boolean; retrieve?: boolean; cancel?: string } = {}) {
  const canceled: { id: string; params: unknown }[] = [];
  const err = (statusCode: number, code?: string) => Object.assign(new Error(`fake ${statusCode}`), { statusCode, code });
  const stripe = {
    subscriptions: {
      async list(p: { customer: string }) {
        if (fail.list) throw err(500);
        return { data: subs.filter((s) => s.customer === p.customer && s.status !== "canceled") };
      },
      async retrieve(id: string) {
        if (fail.retrieve) throw err(500);
        const s = subs.find((x) => x.id === id);
        if (!s) throw err(404, "resource_missing");
        return s;
      },
      async cancel(id: string, params: unknown) {
        if (fail.cancel === id) throw err(500);
        const s = subs.find((x) => x.id === id);
        if (!s) throw err(404, "resource_missing");
        s.status = "canceled";
        canceled.push({ id, params });
        return s;
      },
    },
  } as unknown as CancelDeps["stripe"];
  return { stripe, canceled };
}
const row = (r: Partial<{ status: string; stripeCustomerId: string | null; stripeSubscriptionId: string | null }>) => async () => ({
  status: "active",
  stripeCustomerId: "cus_1",
  stripeSubscriptionId: "sub_1",
  ...r,
});

describe("X7-S 退会の前の解約: 解約するものが無い", () => {
  it("契約の表に行が無い人は、Stripe に触らずに ok", async () => {
    const f = fakeStripe([], { list: true, retrieve: true });
    const r = await cancelPlanForAccountDeletion(ME, { readContract: async () => null, cfg: CFG, stripe: f.stripe });
    expect(r).toEqual({ ok: true, canceled: [] });
  });

  it("鍵が無い環境（課金が無効）でも、行が無い人は退会できる", async () => {
    const r = await cancelPlanForAccountDeletion(ME, { readContract: async () => null, cfg: null });
    expect(r).toEqual({ ok: true, canceled: [] });
  });

  it("表の契約がもう終わっていて、鍵が無い環境なら ok（解約するものが無い）", async () => {
    const r = await cancelPlanForAccountDeletion(ME, { readContract: row({ status: "canceled" }), cfg: null });
    expect(r).toEqual({ ok: true, canceled: [] });
  });

  it("表の契約が Stripe にもう無い（404）なら解約済みと見て ok", async () => {
    const f = fakeStripe([]);
    const r = await cancelPlanForAccountDeletion(ME, { readContract: row({}), cfg: CFG, stripe: f.stripe });
    expect(r).toEqual({ ok: true, canceled: [] });
  });

  it("Stripe の側で解約済みなら、もう一度は解約しない", async () => {
    const f = fakeStripe([kakebo("sub_1", "canceled")]);
    const r = await cancelPlanForAccountDeletion(ME, { readContract: row({}), cfg: CFG, stripe: f.stripe });
    expect(r).toEqual({ ok: true, canceled: [] });
    expect(f.canceled).toEqual([]);
  });
});

describe("X7-S 退会の前の解約: 解約する", () => {
  it("表の契約をその場で解約する（理由を残す・返金の指定はしない）", async () => {
    const f = fakeStripe([kakebo("sub_1")]);
    const r = await cancelPlanForAccountDeletion(ME, { readContract: row({}), cfg: CFG, stripe: f.stripe });
    expect(r).toEqual({ ok: true, canceled: ["sub_1"] });
    expect(f.canceled).toEqual([{ id: "sub_1", params: { cancellation_details: { comment: DELETION_CANCEL_COMMENT } } }]);
  });

  it("支払いが遅れている・未完了の契約も解約する（請求が続かないように）", async () => {
    for (const status of ["past_due", "unpaid", "incomplete", "paused", "trialing"]) {
      const f = fakeStripe([kakebo("sub_1", status)]);
      const r = await cancelPlanForAccountDeletion(ME, { readContract: row({ status }), cfg: CFG, stripe: f.stripe });
      expect(r, status).toEqual({ ok: true, canceled: ["sub_1"] });
    }
  });

  it("表がまだ古くても（Webhook の遅れ）、同じ客の家計簿のこの人の生きている契約は全部解約する", async () => {
    const f = fakeStripe([
      kakebo("sub_old", "canceled"),
      kakebo("sub_new"),
      // CompanyBrain の契約（同じ口座・同じ客でも触らない）
      { id: "sub_cb", status: "active", customer: "cus_1", metadata: { app: "companybrain" } },
      // 他人の印の付いた契約（触らない）
      kakebo("sub_other", "active", OTHER),
      // 別の客の契約（触らない）
      kakebo("sub_x", "active", ME, "cus_2"),
    ]);
    const r = await cancelPlanForAccountDeletion(ME, { readContract: row({ stripeSubscriptionId: "sub_old", status: "canceled" }), cfg: CFG, stripe: f.stripe });
    expect(r).toEqual({ ok: true, canceled: ["sub_new"] });
  });

  it("客の ID が無くても、表の契約 ID があればそれを解約する", async () => {
    const f = fakeStripe([kakebo("sub_1")]);
    const r = await cancelPlanForAccountDeletion(ME, { readContract: row({ stripeCustomerId: null }), cfg: CFG, stripe: f.stripe });
    expect(r).toEqual({ ok: true, canceled: ["sub_1"] });
  });
});

describe("X7-S 退会の前の解約: 止める（消さない）", () => {
  it("契約の表を読めなければ 500 で止める", async () => {
    const r = await cancelPlanForAccountDeletion(ME, {
      readContract: async () => {
        throw new Error("db down");
      },
      cfg: CFG,
    });
    expect(r).toMatchObject({ ok: false, status: 500, code: "INTERNAL_ERROR" });
  });

  it("表に生きている契約があるのに鍵が無い環境なら 503 で止める", async () => {
    for (const status of ["active", "past_due", "incomplete"]) {
      const r = await cancelPlanForAccountDeletion(ME, { readContract: row({ status }), cfg: null });
      expect(r, status).toMatchObject({ ok: false, status: 503, code: "BILLING_UNAVAILABLE" });
    }
  });

  it("Stripe の一覧が失敗したら 502 で止める（解約もしない）", async () => {
    const f = fakeStripe([kakebo("sub_1")], { list: true });
    const r = await cancelPlanForAccountDeletion(ME, { readContract: row({}), cfg: CFG, stripe: f.stripe });
    expect(r).toMatchObject({ ok: false, status: 502, code: "BILLING_CANCEL_FAILED" });
    expect(f.canceled).toEqual([]);
  });

  it("表の契約の取り出しが 404 以外で失敗したら 502 で止める", async () => {
    const f = fakeStripe([kakebo("sub_1", "active", ME, "cus_other")], { retrieve: true });
    const r = await cancelPlanForAccountDeletion(ME, { readContract: row({}), cfg: CFG, stripe: f.stripe });
    expect(r).toMatchObject({ ok: false, status: 502, code: "BILLING_CANCEL_FAILED" });
  });

  it("解約が失敗したら 502 で止める（メッセージは「何も消えていません」）", async () => {
    const f = fakeStripe([kakebo("sub_1")], { cancel: "sub_1" });
    const r = await cancelPlanForAccountDeletion(ME, { readContract: row({}), cfg: CFG, stripe: f.stripe });
    expect(r).toMatchObject({ ok: false, status: 502, code: "BILLING_CANCEL_FAILED" });
    if (!r.ok) expect(r.message).toContain("何も消えていません");
  });
});
