/**
 * @file api/v1/billing/route.ts
 * @description 設定の「プラン」に出す、いまのプランとできること（mywork#1729 K9）。
 *   GET /api/v1/billing → BillingView（lib/billing/billing-service.ts）。Stripe の ID・鍵は返さない。
 */

import { ok, requireAuth } from "@/lib/api-helpers";
import { billingView } from "@/lib/billing/billing-service";

/** GET /api/v1/billing */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler の形をそろえるため受け取る
export async function GET(_request: Request) {
  const { user, response } = await requireAuth();
  if (response) return response;
  return ok(await billingView(user));
}
