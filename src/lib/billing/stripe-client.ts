/**
 * @file lib/billing/stripe-client.ts
 * @description Stripe の接続口（mywork#1729 K9）。鍵はサーバーの環境変数だけで持ち、画面には出さない。
 *   STRIPE_API_BASE_URL（テスト用）があれば偽の Stripe に向ける（CompanyBrain の getStripe と同じ作り）。
 *   契約を取り直すときは割引を expand する（はじめの3か月のクーポンが効いているかを見るため）。
 */

import Stripe from "stripe";
import type { StripeConfig, SubscriptionLike } from "./stripe-config";

export function getStripe(cfg: StripeConfig): Stripe {
  if (!cfg.apiBaseUrl) return new Stripe(cfg.secretKey);
  const url = new URL(cfg.apiBaseUrl);
  return new Stripe(cfg.secretKey, {
    host: url.hostname,
    port: Number(url.port) || (url.protocol === "https:" ? 443 : 80),
    protocol: url.protocol.replace(":", "") as "http" | "https",
  });
}

/** 契約を、割引の中身つきで取り直す */
export async function fetchSubscription(stripe: Stripe, id: string): Promise<SubscriptionLike> {
  return (await stripe.subscriptions.retrieve(id, { expand: ["discounts", "items.data.discounts"] })) as unknown as SubscriptionLike;
}
