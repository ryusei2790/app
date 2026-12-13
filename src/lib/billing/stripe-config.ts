/**
 * @file lib/billing/stripe-config.ts
 * @description Stripe の設定と、Stripe の契約 → 家計簿のプランの読み替え（mywork#1729 K9）。
 *   DB・ネットワークに触らない純粋な関数だけ（unit テストで全部の分かれ道を確かめる）。
 *
 * 料金の形（本人の決定 12/13 #1835・K10 ②）:
 *   - 最初の3か月は月300円 → 何もしなければ4か月目から月500円（60枚プラン）に自動で移る。カードは申し込みのとき
 *   - 月1,200円（150枚プラン）も選べる。途中で上げられる。解約はいつでも
 *
 * Stripe での表し方（K9 で公式を読んで選んだ。理由は docs/log.md 2026-12-13 K9）:
 *   - 商品と価格は「60枚プラン 月500円」「150枚プラン 月1,200円」の2つだけ（税込）
 *   - 「はじめの3か月」は 60枚プランの価格に **クーポン（200円引き・duration=repeating・3か月・60枚プランの商品だけに効く）**
 *     を付けて表す。Stripe が最初の3回の請求だけ 300円にし、4回目から何もしなくても 500円になる
 *   - サブスクリプションのスケジュールは使わない（Checkout が作れない・お支払いの管理でスケジュール中の契約は変えられない）
 *   - 家計簿のプランは「価格 ＋ はじめの3か月のクーポンがまだ効いているか」で決める（画面から来た値は信用しない）
 *
 * 環境変数（どれか1つでも欠けたら課金は無効＝画面に申し込みを出さず、Webhook は 503）:
 *   STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET
 *   STRIPE_STANDARD_PRICE_ID（60枚プラン 月500円）/ STRIPE_LARGE_PRICE_ID（150枚プラン 月1,200円）
 *   STRIPE_INTRO_COUPON_ID（はじめの3か月 200円引き×3か月）
 *   STRIPE_PORTAL_CONFIGURATION_ID（お支払いの管理の家計簿用の設定。口座の既定は CompanyBrain 用なので必須）
 *   STRIPE_API_BASE_URL はテスト用（偽の Stripe に向ける）。本番では設定しない
 */

import type Stripe from "stripe";
import { PLANS, type ContractStatus, type PlanId } from "./plans";

/** 家計簿の申し込みに付ける印。同じ Stripe の口座（frural）の CompanyBrain の契約と見分ける */
export const KAKEBO_APP = "kakebo";

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  standardPriceId: string;
  largePriceId: string;
  introCouponId: string;
  portalConfigurationId: string;
  apiBaseUrl: string | null;
}

type Env = Record<string, string | undefined>;
const val = (env: Env, k: string) => String(env[k] ?? "").trim();

/** 設定を読む。欠けていれば null（＝課金は無効） */
export function readStripeConfig(env: Env = process.env): StripeConfig | null {
  const c = {
    secretKey: val(env, "STRIPE_SECRET_KEY"),
    webhookSecret: val(env, "STRIPE_WEBHOOK_SECRET"),
    standardPriceId: val(env, "STRIPE_STANDARD_PRICE_ID"),
    largePriceId: val(env, "STRIPE_LARGE_PRICE_ID"),
    introCouponId: val(env, "STRIPE_INTRO_COUPON_ID"),
    portalConfigurationId: val(env, "STRIPE_PORTAL_CONFIGURATION_ID"),
  };
  if (Object.values(c).some((v) => !v)) return null;
  return { ...c, apiBaseUrl: val(env, "STRIPE_API_BASE_URL") || null };
}

export function isStripeEnabled(env: Env = process.env): boolean {
  return readStripeConfig(env) !== null;
}

// ─── 契約の状態 ─────────────────────────────────────────────

const KNOWN_STATUSES: ReadonlySet<string> = new Set<ContractStatus>([
  "active", "trialing", "past_due", "canceled", "unpaid", "incomplete", "incomplete_expired", "paused",
]);
/** 契約の表の CHECK と同じ言葉か（知らない状態を書いて DB に断られ、Stripe が再送し続けるのを防ぐ） */
export function isKnownStatus(s: unknown): s is ContractStatus {
  return typeof s === "string" && KNOWN_STATUSES.has(s);
}

/** 契約が生きている（もう一度申し込ませると二重に請求になる）状態。lib/billing/plans.ts の「使える状態」と同じ */
const LIVE: ReadonlySet<string> = new Set(["active", "trialing", "past_due"]);
export function isLiveStatus(s: string | null | undefined): boolean {
  return !!s && LIVE.has(s);
}

// ─── Stripe の契約 → 家計簿のプラン ────────────────────────────

/** 読み替えに要る所だけ（テストで作りやすいように Stripe の型の一部だけ） */
export interface SubscriptionLike {
  id: string;
  status: string;
  customer: string | { id: string } | null;
  metadata?: Record<string, string> | null;
  cancel_at_period_end?: boolean | null;
  cancel_at?: number | null;
  discounts?: Array<string | DiscountLike> | null;
  items?: { data?: Array<{ id: string; price?: string | { id: string } | null; current_period_end?: number | null; discounts?: Array<string | DiscountLike> | null }> } | null;
}
export interface DiscountLike {
  id?: string;
  end?: number | null;
  /** 今の API（2025 以降）はクーポンを source.coupon に持つ */
  source?: { coupon?: string | { id: string } | null } | null;
  /** 古い API の形（念のため両方を見る） */
  coupon?: string | { id: string } | null;
}

export const idOf = (v: string | { id: string } | null | undefined): string | null =>
  !v ? null : typeof v === "string" ? v : v.id;

/** 価格 ID → 60枚／150枚プラン。知らない価格は null（別のプランに勝手に移さない） */
export function basePlanForPrice(priceId: string | null, cfg: StripeConfig): "standard" | "large" | null {
  if (!priceId) return null;
  if (priceId === cfg.standardPriceId) return "standard";
  if (priceId === cfg.largePriceId) return "large";
  return null;
}

/**
 * はじめの3か月のクーポンが、いまも効いているか。
 * 割引の終わり（end）を過ぎていれば効いていない（Stripe が外すのを待たずに 60枚プランと見る）。
 * 割引が ID のまま（expand していない）なら中身が分からないので効いていないと見る → 呼ぶ側は expand して取る
 */
export function hasLiveIntroDiscount(sub: SubscriptionLike, cfg: StripeConfig, now: Date): boolean {
  const all = [...(sub.discounts ?? []), ...(sub.items?.data?.flatMap((i) => i.discounts ?? []) ?? [])];
  const nowSec = Math.floor(now.getTime() / 1000);
  return all.some((d) => {
    if (typeof d === "string") return false;
    const coupon = idOf(d.source?.coupon ?? d.coupon ?? null);
    if (coupon !== cfg.introCouponId) return false;
    return d.end == null || d.end > nowSec;
  });
}

/**
 * Stripe の契約から家計簿のプランを決める。
 *   150枚の価格 → large ／ 60枚の価格 ＋ はじめの3か月のクーポンが効いている → intro ／ 60枚の価格だけ → standard
 *   知らない価格 → null
 */
export function planForSubscription(sub: SubscriptionLike, cfg: StripeConfig, now: Date): PlanId | null {
  const base = basePlanForPrice(idOf(sub.items?.data?.[0]?.price ?? null), cfg);
  if (base === "standard" && hasLiveIntroDiscount(sub, cfg, now)) return "intro";
  return base;
}

/** 今の支払い期間の終わり（今の API では契約の品目の側にある） */
export function periodEndOf(sub: SubscriptionLike): Date | null {
  const end = sub.items?.data?.[0]?.current_period_end;
  return end ? new Date(end * 1000) : null;
}

// ─── 申し込み（Checkout） ─────────────────────────────────────

/** 申し込みで選べるもの。intro は「はじめの3か月 → 何もしなければ 60枚プラン」 */
export type CheckoutChoice = PlanId;

/** 画面と申し込み画面（Stripe）の両方に出す、料金と自動で移ることの説明（本人の決定 K10 ②「申し込み画面に明記」） */
export function checkoutNotice(choice: CheckoutChoice): string {
  const after = "毎月自動で更新されます。解約は家計簿の「設定 → プラン → お支払いの管理」からいつでもでき、支払い済みの期間の終わりまで使えます（日割り・返金はありません）。";
  if (choice === "intro") {
    return `最初の3か月は月${PLANS.intro.priceYen}円（税込・レシート月${PLANS.intro.receiptMonth}枚）。4か月目からは、何もしなければ自動で月${PLANS.standard.priceYen}円（税込・レシート月${PLANS.standard.receiptMonth}枚）の${PLANS.standard.label}に移ります。${after}`;
  }
  const p = PLANS[choice];
  return `月${p.priceYen.toLocaleString("ja-JP")}円（税込・レシート月${p.receiptMonth}枚）。${after}`;
}

/**
 * 決済画面（Checkout）を作る引数。カードは Stripe の画面だけが扱う（subscription の Checkout は既定でカードを必ず取る）。
 * user_id は本人のセッション（JWT）から入れ、Webhook はこれと価格だけを見る。
 */
export function checkoutParams(args: {
  choice: CheckoutChoice;
  userId: string;
  email: string | null;
  customerId: string | null;
  origin: string;
  cfg: StripeConfig;
}): Stripe.Checkout.SessionCreateParams {
  const { choice, userId, email, customerId, origin, cfg } = args;
  const price = choice === "large" ? cfg.largePriceId : cfg.standardPriceId;
  const metadata = { app: KAKEBO_APP, user_id: userId };
  return {
    mode: "subscription",
    line_items: [{ price, quantity: 1 }],
    ...(choice === "intro" ? { discounts: [{ coupon: cfg.introCouponId }] } : {}),
    ...(customerId ? { customer: customerId } : email ? { customer_email: email } : {}),
    client_reference_id: userId,
    locale: "ja",
    metadata,
    subscription_data: { metadata },
    custom_text: { submit: { message: checkoutNotice(choice) } },
    success_url: `${origin}/settings?billing=success#plan`,
    cancel_url: `${origin}/settings?billing=canceled#plan`,
  };
}

// ─── 途中で上げる ─────────────────────────────────────────────

const RANK: Record<PlanId, number> = { intro: 0, standard: 1, large: 2 };

/** いまのプランから上げられる先（下げるのは用意しない。本人の決定は「途中で上げられる」だけ） */
export function upgradeTargets(from: PlanId): PlanId[] {
  return (["standard", "large"] as PlanId[]).filter((p) => RANK[p] > RANK[from]);
}

/**
 * 上げるときの契約の変え方。
 *   - はじめの3か月 → 60枚: クーポンを外すだけ（価格は同じ）。Stripe は割引を外すだけでは日割りを作らないので、
 *     今の期間は払った 300円のまま 60枚まで使え、次の請求から 500円
 *   - → 150枚: 価格を 1,200円に替え、クーポンも外す。差額は日割りでその場で請求（always_invoice）。
 *     払えなければ契約を変えない（error_if_incomplete → 402）
 */
export function upgradeParams(args: { from: PlanId; to: PlanId; itemId: string; cfg: StripeConfig }): Stripe.SubscriptionUpdateParams {
  const { from, to, itemId, cfg } = args;
  if (!upgradeTargets(from).includes(to)) throw new Error(`上げられない組み合わせ: ${from} → ${to}`);
  if (to === "standard") return { discounts: "", proration_behavior: "none" };
  return {
    items: [{ id: itemId, price: cfg.largePriceId }],
    discounts: "",
    proration_behavior: "always_invoice",
    payment_behavior: "error_if_incomplete",
  };
}
