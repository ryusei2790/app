/**
 * @file api/v1/billing/checkout/route.ts
 * @description プランの申し込み（mywork#1729 K9）。Stripe の決済画面の URL を返す。カードは Stripe の画面だけが扱う。
 *   POST /api/v1/billing/checkout  body: { plan: "intro" | "standard" | "large" }
 *   どのプランになったかは、決済のあとに Webhook（api/stripe/webhook）が Stripe の契約から決めて書く。
 */

import { error, ok, readJsonBody, requireAuth } from "@/lib/api-helpers";
import { startCheckout } from "@/lib/billing/billing-service";

/** POST /api/v1/billing/checkout */
export async function POST(request: Request) {
  const { user, response } = await requireAuth();
  if (response) return response;
  const { body, response: bad } = await readJsonBody(request);
  if (bad) return bad;
  // 戻り先は、いま開いている家計簿の URL（本番・プレビュー・手元のどれでも、その場所に戻る）
  const r = await startCheckout(user, body.plan, new URL(request.url).origin);
  return r.ok ? ok(r.data) : error(r.code, r.message, r.status);
}
