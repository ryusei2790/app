/**
 * @file lib/billing/billing-service.ts
 * @description 設定の「プラン」の中身（mywork#1729 K9）。route は認証だけをして、ここを呼ぶ。
 *   - billingView : いまのプラン・選べる申し込み・上げられる先（画面用。Stripe の ID は返さない）
 *   - startCheckout: 申し込み（Stripe の決済画面の URL）
 *   - openPortal   : お支払いの管理（カードの変更・解約・請求書。Stripe の画面の URL）
 *   - upgrade      : 途中で上げる（はじめの3か月 → 60枚／150枚、60枚 → 150枚）
 *
 * 守ること:
 *   - user は JWT 由来の id・email だけを受ける。どのプランになるかは Stripe の契約で決める（画面の値は「どれを選んだか」だけ）
 *   - 本人（OWNER_USER_IDS）は上限なしなので申し込ませない
 *   - 生きている契約があれば新しく申し込ませない（二重の請求を防ぐ）
 *   - はじめの3か月は最初の申し込みだけ（契約の表に行がある人＝一度申し込んだ人は 60枚／150枚から）
 */

import Stripe from "stripe";
import { isOwner } from "@/lib/features";
import { authUserExists, readBillingContract, upsertPlanContractFromStripe } from "@/lib/admin-db";
import { getEntitlement } from "./entitlement";
import { PLANS, isPlanId, type PlanId } from "./plans";
import { checkoutNotice, checkoutParams, isLiveStatus, planForSubscription, readStripeConfig, upgradeParams, upgradeTargets, type StripeConfig } from "./stripe-config";
import { fetchSubscription, getStripe } from "./stripe-client";
import { syncSubscription, type ContractStore } from "./stripe-sync";

type User = { id: string; email?: string };

/** route がそのまま返す形（成功は data、失敗は status と code と日本語の文） */
export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: "BILLING_UNAVAILABLE" | "CONFLICT" | "VALIDATION_ERROR" | "PAYMENT_FAILED" | "INTERNAL_ERROR"; message: string };

const fail = (status: number, code: Extract<ServiceResult<never>, { ok: false }>["code"], message: string) =>
  ({ ok: false, status, code, message }) as const;

/** 契約の表の読み書き（本番の DB） */
export const dbContractStore: ContractStore = {
  async getContract(userId) {
    const r = await readBillingContract(userId);
    return r ? { plan: r.plan, status: r.status, stripeSubscriptionId: r.stripeSubscriptionId } : null;
  },
  userExists: authUserExists,
  upsertContract: upsertPlanContractFromStripe,
};

// ─── 画面用 ─────────────────────────────────────────────────

export interface BillingView {
  /** 課金が使える環境か（Stripe の設定がそろっているか） */
  enabled: boolean;
  kind: "owner" | "plan" | "none";
  plan: { id: PlanId; label: string; priceYen: number; receiptMonth: number } | null;
  /** Stripe の契約の状態（契約の表の行が無ければ null） */
  status: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  /** お支払いの管理を開けるか（一度でも申し込んだ人） */
  canManage: boolean;
  /** 新しく申し込めるもの（契約が生きていない人だけ）と、それぞれの料金の説明 */
  choices: { id: PlanId; label: string; notice: string }[];
  /** 途中で上げられる先 */
  upgrades: { id: PlanId; label: string; priceYen: number; receiptMonth: number }[];
}

const planInfo = (id: PlanId) => ({ id, label: PLANS[id].label, priceYen: PLANS[id].priceYen, receiptMonth: PLANS[id].receiptMonth });

/**
 * いまのプランと、できること。
 * 申し込みの選択肢: 初めての人は「はじめの3か月」と「150枚プラン」、一度申し込んだ人は「60枚プラン」と「150枚プラン」
 */
export async function billingView(user: User, opts: { now?: Date } = {}): Promise<BillingView> {
  const enabled = readStripeConfig() !== null;
  const ent = await getEntitlement(user, opts);
  if (ent.kind === "owner") {
    return { enabled, kind: "owner", plan: null, status: null, cancelAtPeriodEnd: false, currentPeriodEnd: null, canManage: false, choices: [], upgrades: [] };
  }
  const row = await readBillingContract(user.id).catch(() => null);
  const live = !!row && isLiveStatus(row.status) && ent.kind === "plan";
  const choiceIds: PlanId[] = !enabled || live ? [] : row ? ["standard", "large"] : ["intro", "large"];
  const upgradeIds: PlanId[] = enabled && live && ent.plan && row?.stripeSubscriptionId && row.status !== "past_due" ? upgradeTargets(ent.plan.id) : [];
  return {
    enabled,
    kind: ent.kind,
    plan: ent.plan ? planInfo(ent.plan.id) : null,
    status: row?.status ?? null,
    cancelAtPeriodEnd: row?.cancelAtPeriodEnd ?? false,
    currentPeriodEnd: row?.currentPeriodEnd?.toISOString() ?? null,
    canManage: enabled && !!row?.stripeCustomerId,
    choices: choiceIds.map((id) => ({ id, label: PLANS[id].label, notice: checkoutNotice(id) })),
    upgrades: upgradeIds.map(planInfo),
  };
}

// ─── 申し込み ───────────────────────────────────────────────

export async function startCheckout(user: User, choice: unknown, origin: string): Promise<ServiceResult<{ url: string }>> {
  const cfg = readStripeConfig();
  if (!cfg) return fail(503, "BILLING_UNAVAILABLE", "いまプランの申し込みはできません");
  if (!isPlanId(choice)) return fail(400, "VALIDATION_ERROR", "申し込めるプランではありません");
  if (isOwner(user)) return fail(409, "CONFLICT", "このアカウントは上限がありません");
  const row = await readBillingContract(user.id);
  // 支払いが遅れている間も契約は生きている。もう一度申し込ませると二重に請求になる
  if (row && isLiveStatus(row.status)) return fail(409, "CONFLICT", "すでに契約があります。「お支払いの管理」から確認してください");
  if (choice === "intro" && row) return fail(409, "CONFLICT", "はじめの3か月は最初の申し込みだけです。60枚プランか150枚プランを選んでください");
  const session = await getStripe(cfg).checkout.sessions.create(
    checkoutParams({ choice, userId: user.id, email: user.email ?? null, customerId: row?.stripeCustomerId ?? null, origin, cfg })
  );
  if (!session.url) return fail(500, "INTERNAL_ERROR", "申し込みの画面を開けませんでした");
  return { ok: true, data: { url: session.url } };
}

// ─── お支払いの管理 ──────────────────────────────────────────

/**
 * Stripe のお支払いの管理（カスタマーポータル）。家計簿用の設定（STRIPE_PORTAL_CONFIGURATION_ID）を必ず渡す
 * （口座の既定の設定は CompanyBrain の規約の URL になっているため）
 */
export async function openPortal(user: User, origin: string): Promise<ServiceResult<{ url: string }>> {
  const cfg = readStripeConfig();
  if (!cfg) return fail(503, "BILLING_UNAVAILABLE", "いまお支払いの管理は開けません");
  const row = await readBillingContract(user.id);
  if (!row?.stripeCustomerId) return fail(409, "CONFLICT", "まだ申し込みがありません");
  const session = await getStripe(cfg).billingPortal.sessions.create({
    customer: row.stripeCustomerId,
    configuration: cfg.portalConfigurationId,
    return_url: `${origin}/settings#plan`,
  });
  return { ok: true, data: { url: session.url } };
}

// ─── 途中で上げる ─────────────────────────────────────────────

/** Stripe のカードの失敗（402・card_error）か */
function isPaymentError(e: unknown): boolean {
  if (e instanceof Stripe.errors.StripeCardError) return true;
  const o = e as { statusCode?: number; type?: string } | null;
  return o?.statusCode === 402 || o?.type === "StripeCardError" || o?.type === "card_error";
}

/**
 * 上げる。
 * 1. 契約の表から本人の契約を引く（生きていなければ 409）
 * 2. Stripe から最新の契約を取り直し、いまのプランを Stripe の側で決める（表の値は Webhook が遅れていると古い）
 * 3. 上げ先を確かめ、契約を変える（変え方は stripe-config の upgradeParams）
 * 4. Stripe が返した契約をそのまま表に写す（Webhook を待たずに画面の上限が変わるように。Webhook も同じ値を書く）
 */
export async function upgrade(user: User, target: unknown, opts: { now?: Date; store?: ContractStore } = {}): Promise<ServiceResult<BillingView["plan"]>> {
  const cfg: StripeConfig | null = readStripeConfig();
  if (!cfg) return fail(503, "BILLING_UNAVAILABLE", "いまプランの変更はできません");
  if (!isPlanId(target)) return fail(400, "VALIDATION_ERROR", "上げられるプランではありません");
  const now = opts.now ?? new Date();
  // 1.
  const row = await readBillingContract(user.id);
  if (!row?.stripeSubscriptionId || !isLiveStatus(row.status)) return fail(409, "CONFLICT", "いま契約中のプランがありません");
  if (row.status === "past_due") return fail(409, "CONFLICT", "お支払いが確認できていません。「お支払いの管理」からカードを確かめてください");
  // 2.
  const stripe = getStripe(cfg);
  const sub = await fetchSubscription(stripe, row.stripeSubscriptionId);
  const from = planForSubscription(sub, cfg, now);
  const itemId = sub.items?.data?.[0]?.id;
  if (!from || !itemId || !isLiveStatus(sub.status)) return fail(409, "CONFLICT", "いまのプランを確かめられませんでした");
  // 3.
  if (!upgradeTargets(from).includes(target)) return fail(409, "CONFLICT", `${PLANS[from].label}から${PLANS[target].label}には上げられません`);
  let updated;
  try {
    updated = await stripe.subscriptions.update(sub.id, {
      ...upgradeParams({ from, to: target, itemId, cfg }),
      expand: ["discounts", "items.data.discounts"],
    });
  } catch (e) {
    if (isPaymentError(e)) {
      return fail(402, "PAYMENT_FAILED", "カードで差額を払えなかったので、プランは変えていません。「お支払いの管理」からカードを確かめてください");
    }
    throw e;
  }
  // 4.
  const r = await syncSubscription(updated as unknown as Parameters<typeof syncSubscription>[0], { store: opts.store ?? dbContractStore, cfg, now });
  if (!("written" in r)) return fail(500, "INTERNAL_ERROR", "プランは変わりましたが、画面への反映が遅れています。少し待って開き直してください");
  return { ok: true, data: planInfo(r.written.plan) };
}
