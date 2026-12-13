/**
 * @file lib/billing/stripe-sync.ts
 * @description Stripe の契約を、家計簿の契約の表（plan_contracts）に写す（mywork#1729 K9）。
 *   Webhook（api/stripe/webhook）と、途中で上げた直後（api/v1/billing/upgrade）の両方がここを通る。
 *   DB と Stripe は引数で受けるので、unit テストで偽物を渡して全部の分かれ道を確かめられる。
 *
 * CompanyBrain（tenant-rag-learning-app の src/stripeBilling.js）と同じ決まり:
 *   - プランを変えるのは Webhook（と、Stripe が返した契約）だけ。画面の「成功」表示は信用しない
 *   - イベントの中身は使わず、毎回 Stripe から最新の契約を取り直す（Webhook は順不同・再送ありなので）
 *   - どのプランかは価格（とクーポン）だけで決める。知らない価格は書かない
 *   - 解約済みの古い契約の遅れた通知で、いま生きている別の契約を上書きしない
 *   - 失敗は例外のまま投げ、500 を返して Stripe に再送させる
 * 家計簿だけの決まり:
 *   - 同じ口座（frural）に CompanyBrain の契約も来るので、metadata.app = kakebo の契約だけ扱う
 */

import type { PlanId } from "./plans";
import {
  KAKEBO_APP,
  idOf,
  isKnownStatus,
  isLiveStatus,
  periodEndOf,
  planForSubscription,
  type StripeConfig,
  type SubscriptionLike,
} from "./stripe-config";

/** 契約の表に書く1行 */
export interface ContractWrite {
  userId: string;
  plan: PlanId;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
}

/** 契約の表の読み書き（本番は lib/admin-db.ts、テストは偽物） */
export interface ContractStore {
  getContract(userId: string): Promise<{ plan: string; status: string; stripeSubscriptionId: string | null } | null>;
  userExists(userId: string): Promise<boolean>;
  upsertContract(row: ContractWrite): Promise<void>;
}

export type SyncResult = { written: ContractWrite } | { ignored: string };

/**
 * 1つの契約を契約の表に写す。
 * 1. 家計簿の契約か（metadata.app・user_id）
 * 2. 状態が表の言葉か
 * 3. プランを価格とクーポンから決める（生きている契約で知らない価格なら書かない）
 * 4. 古い契約の遅れた通知で、生きている別の契約を消さない
 * 5. 退会した人の契約なら書かない（表は auth.users に紐づくので書けない）
 */
export async function syncSubscription(
  sub: SubscriptionLike,
  deps: { store: ContractStore; cfg: StripeConfig; now: Date }
): Promise<SyncResult> {
  const { store, cfg, now } = deps;
  // 1.
  const userId = sub.metadata?.user_id;
  if (sub.metadata?.app !== KAKEBO_APP || !userId) return { ignored: "家計簿の契約ではない" };
  const customerId = idOf(sub.customer);
  if (!customerId) return { ignored: "客の ID が無い" };
  // 2.
  if (!isKnownStatus(sub.status)) {
    console.error("[stripe] 知らない状態の契約を無視", sub.id, sub.status);
    return { ignored: "知らない状態" };
  }
  const current = await store.getContract(userId);
  // 3.
  let plan = planForSubscription(sub, cfg, now);
  if (!plan) {
    if (isLiveStatus(sub.status)) {
      console.error("[stripe] 知らない価格の契約を無視", sub.id);
      return { ignored: "知らない価格" };
    }
    // 終わった契約は価格がどうであれ「使えない」ので、表のプラン名はそのまま残す
    const kept = current?.plan;
    if (kept !== "intro" && kept !== "standard" && kept !== "large") return { ignored: "知らない価格（終わった契約）" };
    plan = kept;
  }
  // 4.
  if (current?.stripeSubscriptionId && current.stripeSubscriptionId !== sub.id && isLiveStatus(current.status) && !isLiveStatus(sub.status)) {
    return { ignored: "古い契約の通知" };
  }
  // 5.
  if (!current && !(await store.userExists(userId))) {
    console.error("[stripe] 退会した人の契約を無視", sub.id);
    return { ignored: "利用者がいない" };
  }
  const row: ContractWrite = {
    userId,
    plan,
    status: sub.status,
    currentPeriodEnd: periodEndOf(sub),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end || sub.cancel_at),
    stripeCustomerId: customerId,
    stripeSubscriptionId: sub.id,
  };
  await store.upsertContract(row);
  return { written: row };
}

/** Webhook のイベントの読みに要る所だけ */
export interface EventLike {
  type: string;
  data: { object: { id?: string; subscription?: string | { id: string } | null; metadata?: Record<string, string> | null } };
}

/**
 * どのイベントで契約を取り直すか。
 * - checkout.session.completed: 申し込みが終わった（ここで初めて契約の表に行ができる）
 * - customer.subscription.*: 状態・プラン・期間・解約の予約が変わった（毎月の更新でも来る。
 *   はじめの3か月が終わった次の更新でもここで 60枚プランに変わる）
 * - customer.discount.deleted: クーポンが外れた（はじめの3か月が終わったとき。来れば更新を待たずに直る）
 */
export function subscriptionIdOf(event: EventLike): string | null {
  const o = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
      // 家計簿の申し込み以外（CompanyBrain・単発の支払い）は取りに行かない
      return o.metadata?.app === KAKEBO_APP ? idOf(o.subscription ?? null) : null;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      return o.id ?? null;
    case "customer.discount.deleted":
      return idOf(o.subscription ?? null);
    default:
      return null;
  }
}

/** Webhook の本体。取り直しと書き込みの失敗は投げる（route が 500 → Stripe が再送） */
export async function handleStripeEvent(
  event: EventLike,
  deps: { fetchSubscription: (id: string) => Promise<SubscriptionLike>; store: ContractStore; cfg: StripeConfig; now?: Date }
): Promise<SyncResult> {
  const id = subscriptionIdOf(event);
  if (!id) return { ignored: "扱わないイベント" };
  const sub = await deps.fetchSubscription(id);
  return syncSubscription(sub, { store: deps.store, cfg: deps.cfg, now: deps.now ?? new Date() });
}
