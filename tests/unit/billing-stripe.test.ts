/**
 * @file tests/unit/billing-stripe.test.ts
 * @description Stripe 課金（mywork#1729 K9）の純粋な部分。DB も Stripe も使わない。
 *   - 設定がそろわなければ無効
 *   - Stripe の契約 → プラン（はじめの3か月＝60枚の価格＋クーポンが効いている間／60枚／150枚／知らない価格）
 *   - 申し込みの引数（クーポン・metadata・説明の文・戻り先）
 *   - 上げ方（クーポンを外す・価格を替える・下げは不可）
 *   - Webhook の分かれ道（家計簿の契約だけ・古い通知・退会した人・知らない価格／状態・3か月後に 60枚へ）
 */

import { describe, expect, it, vi } from "vitest";
import {
  checkoutNotice,
  checkoutParams,
  hasLiveIntroDiscount,
  planForSubscription,
  readStripeConfig,
  upgradeParams,
  upgradeTargets,
  type StripeConfig,
  type SubscriptionLike,
} from "@/lib/billing/stripe-config";
import { handleStripeEvent, subscriptionIdOf, syncSubscription, type ContractStore, type ContractWrite } from "@/lib/billing/stripe-sync";

const ENV = {
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  STRIPE_STANDARD_PRICE_ID: "price_std",
  STRIPE_LARGE_PRICE_ID: "price_large",
  STRIPE_INTRO_COUPON_ID: "coupon_intro",
  STRIPE_PORTAL_CONFIGURATION_ID: "bpc_kakebo",
};
const cfg = readStripeConfig(ENV) as StripeConfig;
const NOW = new Date("2027-01-15T00:00:00Z");
const sec = (d: Date) => Math.floor(d.getTime() / 1000);
const DAY = 86400;

function sub(over: Partial<SubscriptionLike> & { price?: string; introEnd?: number | null } = {}): SubscriptionLike {
  const { price = "price_std", introEnd, ...rest } = over;
  return {
    id: "sub_1",
    status: "active",
    customer: "cus_1",
    metadata: { app: "kakebo", user_id: "u1" },
    cancel_at_period_end: false,
    discounts: introEnd === undefined ? [] : [{ id: "di_1", end: introEnd, source: { coupon: "coupon_intro" } }],
    items: { data: [{ id: "si_1", price: { id: price }, current_period_end: sec(NOW) + 20 * DAY }] },
    ...rest,
  };
}

describe("B1 設定", () => {
  it("6つの値がそろえば有効、1つでも欠ければ無効（申し込みを出さない）", () => {
    expect(cfg).not.toBeNull();
    expect(cfg.apiBaseUrl).toBeNull();
    for (const k of Object.keys(ENV)) expect(readStripeConfig({ ...ENV, [k]: "" })).toBeNull();
    expect(readStripeConfig({ ...ENV, STRIPE_API_BASE_URL: "http://127.0.0.1:1" })?.apiBaseUrl).toBe("http://127.0.0.1:1");
  });
});

describe("B2 Stripe の契約 → プラン", () => {
  it("60枚の価格＋はじめの3か月のクーポンが効いている間は intro", () => {
    expect(planForSubscription(sub({ introEnd: sec(NOW) + 60 * DAY }), cfg, NOW)).toBe("intro");
  });
  it("クーポンの終わりを過ぎたら（Stripe がまだ外していなくても）60枚プラン＝4か月目から月500円", () => {
    expect(planForSubscription(sub({ introEnd: sec(NOW) - 1 }), cfg, NOW)).toBe("standard");
    expect(planForSubscription(sub(), cfg, NOW)).toBe("standard");
  });
  it("150枚の価格は（クーポンが残っていても）large", () => {
    expect(planForSubscription(sub({ price: "price_large", introEnd: sec(NOW) + DAY }), cfg, NOW)).toBe("large");
  });
  it("知らない価格は null（別のプランに勝手に移さない）", () => {
    expect(planForSubscription(sub({ price: "price_cb_growth" }), cfg, NOW)).toBeNull();
  });
  it("別のクーポン・中身の無い割引（ID だけ）は、はじめの3か月と見ない", () => {
    expect(hasLiveIntroDiscount(sub({ discounts: [{ end: null, source: { coupon: "coupon_other" } }] }), cfg, NOW)).toBe(false);
    expect(hasLiveIntroDiscount(sub({ discounts: ["di_1"] }), cfg, NOW)).toBe(false);
  });
  it("古い API の形（discount.coupon）と、品目に付いた割引も読む", () => {
    expect(hasLiveIntroDiscount(sub({ discounts: [{ end: sec(NOW) + DAY, coupon: { id: "coupon_intro" } }] }), cfg, NOW)).toBe(true);
    const s = sub();
    s.items!.data![0].discounts = [{ end: sec(NOW) + DAY, source: { coupon: "coupon_intro" } }];
    expect(planForSubscription(s, cfg, NOW)).toBe("intro");
  });
});

describe("B3 申し込みの引数", () => {
  const base = { userId: "u1", email: "a@example.com", customerId: null, origin: "https://kakebo.example", cfg };
  it("はじめの3か月: 60枚の価格にクーポン、家計簿の印、戻り先は設定のプラン", () => {
    const p = checkoutParams({ ...base, choice: "intro" });
    expect(p.mode).toBe("subscription");
    expect(p.line_items).toEqual([{ price: "price_std", quantity: 1 }]);
    expect(p.discounts).toEqual([{ coupon: "coupon_intro" }]);
    expect(p.metadata).toEqual({ app: "kakebo", user_id: "u1" });
    expect(p.subscription_data?.metadata).toEqual({ app: "kakebo", user_id: "u1" });
    expect(p.customer_email).toBe("a@example.com");
    expect(p.client_reference_id).toBe("u1");
    expect(p.success_url).toBe("https://kakebo.example/settings?billing=success#plan");
    expect(p.cancel_url).toBe("https://kakebo.example/settings?billing=canceled#plan");
  });
  it("申し込み画面（Stripe）のボタンの上下に、自動で移ること・移る日・解約・1年の目安が入る", () => {
    const now = new Date("2026-12-13T03:00:00Z");
    const ct = checkoutParams({ ...base, choice: "intro", now }).custom_text;
    const msg = (ct?.submit as { message: string }).message;
    expect(msg).toMatch(/最初の3か月は月300円/);
    expect(msg).toContain("4か月目から自動で月500円（税込）");
    expect(msg).toContain("2027年3月13日");
    expect(msg).toContain("日割りの返金はありません");
    expect(msg).not.toContain("いつでも");
    expect(msg.length).toBeLessThanOrEqual(1200);
    expect((ct?.after_submit as { message: string }).message).toContain("5,400円");
    expect((ct?.after_submit as { message: string }).message).toContain("目安");
  });
  it("150枚プラン: クーポンなし・1,200円の価格。前に申し込んだ人は同じ Stripe の客を使う", () => {
    const p = checkoutParams({ ...base, choice: "large", customerId: "cus_9" });
    expect(p.line_items).toEqual([{ price: "price_large", quantity: 1 }]);
    expect(p.discounts).toBeUndefined();
    expect(p.customer).toBe("cus_9");
    expect(p.customer_email).toBeUndefined();
    expect(checkoutNotice("large")).toBe("月1,200円（税込）。レシートの写真の読み取りは月150枚まで。解約するまで毎月自動で更新されます。");
    expect(checkoutNotice("standard")).toBe("月500円（税込）。レシートの写真の読み取りは月60枚まで。解約するまで毎月自動で更新されます。");
    expect(checkoutNotice("intro")).toMatch(/最初の3か月は月10枚まで、4か月目からは月60枚まで/);
  });
  it("60枚プラン（2回目の申し込み）: クーポンなし", () => {
    expect(checkoutParams({ ...base, choice: "standard" }).discounts).toBeUndefined();
  });
});

describe("B4 途中で上げる", () => {
  it("上げ先は上だけ（下げは用意しない）", () => {
    expect(upgradeTargets("intro")).toEqual(["standard", "large"]);
    expect(upgradeTargets("standard")).toEqual(["large"]);
    expect(upgradeTargets("large")).toEqual([]);
    expect(() => upgradeParams({ from: "large", to: "standard", itemId: "si_1", cfg })).toThrow();
  });
  it("はじめの3か月 → 60枚: クーポンを外すだけ（価格は同じ・日割りなし）", () => {
    expect(upgradeParams({ from: "intro", to: "standard", itemId: "si_1", cfg })).toEqual({ discounts: "", proration_behavior: "none" });
  });
  it("→ 150枚: 価格を替えてクーポンも外し、差額はその場で請求・払えなければ変えない", () => {
    expect(upgradeParams({ from: "intro", to: "large", itemId: "si_1", cfg })).toEqual({
      items: [{ id: "si_1", price: "price_large" }],
      discounts: "",
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
  });
});

/** 偽の契約の表 */
function fakeStore(init: Record<string, { plan: string; status: string; stripeSubscriptionId: string | null }> = {}, users = ["u1"]) {
  const rows = { ...init };
  const writes: ContractWrite[] = [];
  const store: ContractStore = {
    getContract: async (id) => rows[id] ?? null,
    userExists: async (id) => users.includes(id),
    upsertContract: async (r) => {
      writes.push(r);
      rows[r.userId] = { plan: r.plan, status: r.status, stripeSubscriptionId: r.stripeSubscriptionId };
    },
  };
  return { store, rows, writes };
}

describe("B5 Webhook → 契約の表", () => {
  it("申し込み直後: はじめの3か月で書く（期間の終わり・客・契約の ID も）", async () => {
    const { store, writes } = fakeStore();
    const r = await syncSubscription(sub({ introEnd: sec(NOW) + 80 * DAY }), { store, cfg, now: NOW });
    expect("written" in r).toBe(true);
    expect(writes[0]).toMatchObject({ userId: "u1", plan: "intro", status: "active", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1", cancelAtPeriodEnd: false });
    expect(writes[0].currentPeriodEnd?.getTime()).toBe((sec(NOW) + 20 * DAY) * 1000);
  });
  it("3か月後の更新の通知で 60枚プランに変わる", async () => {
    const { store, writes } = fakeStore({ u1: { plan: "intro", status: "active", stripeSubscriptionId: "sub_1" } });
    await syncSubscription(sub({ introEnd: sec(NOW) - DAY }), { store, cfg, now: NOW });
    expect(writes[0].plan).toBe("standard");
  });
  it("解約の予約（cancel_at_period_end・cancel_at）を書く。解約が終われば canceled（プラン名は残す）", async () => {
    const { store, writes } = fakeStore({ u1: { plan: "standard", status: "active", stripeSubscriptionId: "sub_1" } });
    await syncSubscription(sub({ cancel_at_period_end: true }), { store, cfg, now: NOW });
    await syncSubscription(sub({ cancel_at: sec(NOW) + DAY }), { store, cfg, now: NOW });
    await syncSubscription(sub({ status: "canceled", price: "price_unknown" }), { store, cfg, now: NOW });
    expect(writes.map((w) => [w.cancelAtPeriodEnd, w.status, w.plan])).toEqual([
      [true, "active", "standard"],
      [true, "active", "standard"],
      [false, "canceled", "standard"],
    ]);
  });
  it("CompanyBrain の契約（app が無い・tenant_id だけ）は書かない", async () => {
    const { store, writes } = fakeStore();
    expect(await syncSubscription(sub({ metadata: { tenant_id: "t1" } }), { store, cfg, now: NOW })).toEqual({ ignored: "家計簿の契約ではない" });
    expect(writes).toEqual([]);
  });
  it("生きている契約で知らない価格・知らない状態は書かない（DB に断られて再送し続けない）", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { store, writes } = fakeStore();
    expect(await syncSubscription(sub({ price: "price_x" }), { store, cfg, now: NOW })).toEqual({ ignored: "知らない価格" });
    expect(await syncSubscription(sub({ status: "weird" }), { store, cfg, now: NOW })).toEqual({ ignored: "知らない状態" });
    expect(writes).toEqual([]);
    err.mockRestore();
  });
  it("解約済みの古い契約の遅れた通知で、いま生きている別の契約を上書きしない", async () => {
    const { store, writes } = fakeStore({ u1: { plan: "large", status: "active", stripeSubscriptionId: "sub_new" } });
    expect(await syncSubscription(sub({ id: "sub_old", status: "canceled" }), { store, cfg, now: NOW })).toEqual({ ignored: "古い契約の通知" });
    expect(writes).toEqual([]);
  });
  it("退会した人（auth.users に無い）の契約は書かない", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { store, writes } = fakeStore({}, []);
    expect(await syncSubscription(sub(), { store, cfg, now: NOW })).toEqual({ ignored: "利用者がいない" });
    expect(writes).toEqual([]);
    err.mockRestore();
  });
});

describe("B6 どのイベントで取り直すか", () => {
  const ev = (type: string, object: Record<string, unknown>) => ({ type, data: { object } });
  it("申し込み完了は家計簿の印があるときだけ・契約の変化・クーポンが外れたとき", () => {
    expect(subscriptionIdOf(ev("checkout.session.completed", { metadata: { app: "kakebo" }, subscription: "sub_1" }))).toBe("sub_1");
    expect(subscriptionIdOf(ev("checkout.session.completed", { metadata: { tenant_id: "t" }, subscription: "sub_1" }))).toBeNull();
    for (const t of ["created", "updated", "deleted", "paused", "resumed"]) {
      expect(subscriptionIdOf(ev(`customer.subscription.${t}`, { id: "sub_2" }))).toBe("sub_2");
    }
    expect(subscriptionIdOf(ev("customer.discount.deleted", { subscription: "sub_3" }))).toBe("sub_3");
    expect(subscriptionIdOf(ev("invoice.paid", { id: "in_1" }))).toBeNull();
  });
  it("イベントの中身ではなく Stripe から取り直した契約で書く", async () => {
    const { store, writes } = fakeStore();
    const fetchSubscription = vi.fn(async () => sub({ price: "price_large" }));
    await handleStripeEvent(ev("customer.subscription.updated", { id: "sub_1", items: "古い中身" }), { fetchSubscription, store, cfg, now: NOW });
    expect(fetchSubscription).toHaveBeenCalledWith("sub_1");
    expect(writes[0].plan).toBe("large");
  });
  it("取り直しの失敗は投げる（route が 500 → Stripe が再送）", async () => {
    const { store } = fakeStore();
    await expect(
      handleStripeEvent(ev("customer.subscription.updated", { id: "sub_1" }), { fetchSubscription: async () => { throw new Error("down"); }, store, cfg })
    ).rejects.toThrow("down");
  });
});
