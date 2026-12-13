/**
 * @file api/v1/billing/portal/route.ts
 * @description お支払いの管理（mywork#1729 K9）。Stripe のカスタマーポータルの URL を返す（カードの変更・解約・請求書）。
 *   POST /api/v1/billing/portal
 */

import { error, ok, requireAuth } from "@/lib/api-helpers";
import { openPortal } from "@/lib/billing/billing-service";

/** POST /api/v1/billing/portal */
export async function POST(request: Request) {
  const { user, response } = await requireAuth();
  if (response) return response;
  const r = await openPortal(user, new URL(request.url).origin);
  return r.ok ? ok(r.data) : error(r.code, r.message, r.status);
}
