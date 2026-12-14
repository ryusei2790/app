/**
 * @file lib/billing/cancel-on-delete.ts
 * @description 退会（mywork#1729 K4・A5）の前に、その人の家計簿の Stripe の契約を解約する。
 *   退会の route（api/v1/account/delete-account）が、データとアカウントを消す「前」に呼ぶ。
 *   **解約できなかったら消さない**（お金だけ取り続け、本人はもうログインして解約できない状態を作らないため）。
 *
 * 解約のしかた（Stripe 公式 API: DELETE /v1/subscriptions/{id}。2026-12-14 に docs.stripe.com で確かめた）:
 *   - その場で解約する（期間の終わりを待たない）。アカウントが無くなるので、残りの期間は使えない
 *   - 日割りの返金はしない（prorate・invoice_now は既定の false のまま。規約 第4条・第10条と同じ）
 *
 * どの契約を解約するか:
 *   1. 契約の表（plan_contracts）の stripe_subscription_id
 *   2. 同じ客（stripe_customer_id）の、まだ終わっていない契約のうち metadata が「家計簿・この人」のもの
 *      （Webhook が遅れて表がまだ古い、を拾う。CompanyBrain の契約は同じ口座でも metadata.app で外す）
 *   どちらも、もう終わっている（canceled・incomplete_expired）契約は触らない。Stripe に無い（404）なら解約済みと見る
 *
 * 止める場合（どれも何も消さない）:
 *   - 契約の表を読めない
 *   - 表に生きている契約があるのに、Stripe の設定（鍵）が無い → 解約を確かめられない
 *   - Stripe への問い合わせ・解約が1つでも失敗した（途中まで解約できた分はそのまま。もう一度押せば残りを解約する）
 */

import type Stripe from "stripe";
import { readBillingContract } from "@/lib/admin-db";
import { KAKEBO_APP, readStripeConfig, type StripeConfig } from "./stripe-config";
import { getStripe } from "./stripe-client";

/** 終わっている契約（解約しなくてよい） */
const ENDED: ReadonlySet<string> = new Set(["canceled", "incomplete_expired"]);
export const isEndedStatus = (s: string | null | undefined) => !!s && ENDED.has(s);

/** 退会の解約で Stripe に残す理由（ダッシュボードで「なぜ解約されたか」が分かるように） */
export const DELETION_CANCEL_COMMENT = "家計簿の退会（アカウントの削除）にあわせて解約";

export type CancelForDeletionResult =
  | { ok: true; canceled: string[] }
  | { ok: false; status: 500 | 502 | 503; code: "INTERNAL_ERROR" | "BILLING_UNAVAILABLE" | "BILLING_CANCEL_FAILED"; message: string };

/** 必要な所だけ（unit テストで偽物を渡せるように） */
export interface CancelDeps {
  readContract: (userId: string) => Promise<{ status: string; stripeCustomerId: string | null; stripeSubscriptionId: string | null } | null>;
  cfg: StripeConfig | null;
  stripe?: Pick<Stripe, "subscriptions">;
}

type SubLite = { id: string; status: string; metadata?: Record<string, string> | null };

/** Stripe の「無い」（404・resource_missing）か */
function isMissing(e: unknown): boolean {
  const o = e as { statusCode?: number; code?: string } | null;
  return o?.statusCode === 404 || o?.code === "resource_missing";
}

const NOTHING_DELETED = "（何も消えていません）";

/**
 * 退会の前に、この人の家計簿の Stripe の契約を全部その場で解約する。
 * ok: true なら消してよい（canceled は今回解約した契約の ID。何も無ければ空）。ok: false なら消さない。
 */
export async function cancelPlanForAccountDeletion(userId: string, deps?: Partial<CancelDeps>): Promise<CancelForDeletionResult> {
  const readContract = deps?.readContract ?? readBillingContract;
  const cfg = deps && "cfg" in deps ? (deps.cfg ?? null) : readStripeConfig();

  // 1. 契約の表。読めなければ止める（契約があるかどうか分からないまま消さない）
  let row;
  try {
    row = await readContract(userId);
  } catch (e) {
    console.error("[delete-account] 契約の表を読めない", e);
    return { ok: false, status: 500, code: "INTERNAL_ERROR", message: `プランの契約を確かめられなかったので、退会していません${NOTHING_DELETED}` };
  }
  // 一度も申し込んでいない人は、解約するものが無い
  if (!row || (!row.stripeSubscriptionId && !row.stripeCustomerId)) return { ok: true, canceled: [] };

  // 2. 鍵が無い環境。表の契約が終わっているなら消してよい。生きているかもしれないなら止める
  if (!cfg) {
    if (isEndedStatus(row.status)) return { ok: true, canceled: [] };
    return {
      ok: false,
      status: 503,
      code: "BILLING_UNAVAILABLE",
      message: `いまはプランの解約ができないので、退会していません${NOTHING_DELETED}。時間をおいてもう一度試すか、問い合わせてください`,
    };
  }

  const stripe = deps?.stripe ?? getStripe(cfg);
  const failed = (e: unknown): CancelForDeletionResult => {
    console.error("[delete-account] Stripe の解約に失敗", e);
    return {
      ok: false,
      status: 502,
      code: "BILLING_CANCEL_FAILED",
      message: `プランの解約ができなかったので、退会していません${NOTHING_DELETED}。時間をおいてもう一度試すか、「プラン」→「お支払いの管理」から解約してから退会してください`,
    };
  };

  // 3. 解約する契約を集める
  const targets = new Map<string, SubLite>();
  const isMine = (s: SubLite) => s.metadata?.app === KAKEBO_APP && s.metadata?.user_id === userId;
  try {
    if (row.stripeCustomerId) {
      // 既定は「解約済みでない契約」だけ。1人の客に家計簿の契約が100を超えることは無い
      const list = await stripe.subscriptions.list({ customer: row.stripeCustomerId, limit: 100 });
      for (const s of list.data as unknown as SubLite[]) {
        if (isMine(s) && !isEndedStatus(s.status)) targets.set(s.id, s);
      }
    }
    if (row.stripeSubscriptionId && !targets.has(row.stripeSubscriptionId)) {
      try {
        const s = (await stripe.subscriptions.retrieve(row.stripeSubscriptionId)) as unknown as SubLite;
        // 表に書いてある契約は家計簿の Webhook が書いたもの。metadata が欠けていても、この人のものとして扱う
        if (!isEndedStatus(s.status)) targets.set(s.id, s);
      } catch (e) {
        if (!isMissing(e)) throw e; // Stripe に無い＝もう無い契約
      }
    }
  } catch (e) {
    return failed(e);
  }

  // 4. その場で解約（日割りの返金なし）。1つでも失敗したら消さない
  const canceled: string[] = [];
  for (const id of targets.keys()) {
    try {
      await stripe.subscriptions.cancel(id, { cancellation_details: { comment: DELETION_CANCEL_COMMENT } });
      canceled.push(id);
    } catch (e) {
      if (isMissing(e)) continue; // 間に解約・削除された
      return failed(e);
    }
  }
  return { ok: true, canceled };
}
