/**
 * @file lib/lp/signup-attribution.ts
 * @description 新規登録のとき、来た広告（UTM）と訪問者の番号を Supabase の user_metadata に入れる値を作る（mywork#1729 K11・#1835 (f)）。ブラウザ用。
 * 表を足さない方針: signUp の options.data に入れると auth.users.raw_user_meta_data に残り、本番 DB の変更が要らない。
 * 失敗しても登録を止めない（2秒で打ち切り、空のオブジェクトを返す）。
 */

import { hasUtm, isVisitorId, pickUtm } from "./utm";

/** 打ち切りまでの時間（ms）。登録ボタンを待たせすぎない */
export const ATTRIBUTION_TIMEOUT_MS = 2000;

/** /api/lp/attribution の返事から user_metadata に入れる値を作る（純粋な関数。テスト用に分けた） */
export function buildSignupMetadata(body: unknown): Record<string, unknown> {
  const data = (body as { data?: { utm?: unknown; visitorId?: unknown } } | null)?.data;
  const out: Record<string, unknown> = {};
  if (!data || typeof data !== "object") return out;
  const utm = pickUtm((data.utm ?? {}) as Record<string, unknown>);
  if (hasUtm(utm)) out.signup_utm = utm;
  if (isVisitorId(data.visitorId)) out.signup_vid = data.visitorId;
  return out;
}

export async function fetchSignupAttribution(): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ATTRIBUTION_TIMEOUT_MS);
  try {
    const res = await fetch("/api/lp/attribution", { cache: "no-store", signal: ctrl.signal });
    if (!res.ok) return {};
    return buildSignupMetadata(await res.json());
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}
