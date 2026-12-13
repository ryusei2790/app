/**
 * @file api/v1/billing/upgrade/route.ts
 * @description 途中でプランを上げる（mywork#1729 K9）。はじめの3か月 → 60枚／150枚、60枚 → 150枚。
 *   POST /api/v1/billing/upgrade  body: { plan: "standard" | "large" }
 *   上げ方（クーポンを外す・価格を替える・差額の請求）は lib/billing/stripe-config.ts の upgradeParams。
 *   Stripe が返した契約をその場で契約の表に写すので、すぐにその枚数まで読める。
 */

import { error, ok, readJsonBody, requireAuth } from "@/lib/api-helpers";
import { upgrade } from "@/lib/billing/billing-service";

/** POST /api/v1/billing/upgrade */
export async function POST(request: Request) {
  const { user, response } = await requireAuth();
  if (response) return response;
  const { body, response: bad } = await readJsonBody(request);
  if (bad) return bad;
  const r = await upgrade(user, body.plan);
  return r.ok ? ok({ plan: r.data }) : error(r.code, r.message, r.status);
}
