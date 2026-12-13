/**
 * @file api/stripe/webhook/route.ts
 * @description Stripe の Webhook（mywork#1729 K9）。契約の表（plan_contracts）を書く入口。
 *   - 署名は生の本文で確かめる（JSON に直す前の text）。署名が違えば 400 で何もしない
 *   - 設定が無い環境では 503（Stripe は再送するが、設定を入れるまで何も書かない）
 *   - 中身は lib/billing/stripe-sync.ts（家計簿の契約だけ扱う・毎回 Stripe から取り直す）
 *   - 書けなかったら 500 → Stripe が再送する
 * ログインは要らない（Stripe から来る）。proxy.ts の保護の対象（/settings 等）にも入っていない。
 */

import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { readStripeConfig } from "@/lib/billing/stripe-config";
import { fetchSubscription, getStripe } from "@/lib/billing/stripe-client";
import { handleStripeEvent } from "@/lib/billing/stripe-sync";
import { dbContractStore } from "@/lib/billing/billing-service";

/** POST /api/stripe/webhook */
export async function POST(request: Request) {
  const cfg = readStripeConfig();
  if (!cfg) return NextResponse.json({ error: "not configured" }, { status: 503 });
  const stripe = getStripe(cfg);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(await request.text(), request.headers.get("stripe-signature") ?? "", cfg.webhookSecret);
  } catch {
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }
  try {
    await handleStripeEvent(event as unknown as Parameters<typeof handleStripeEvent>[0], {
      fetchSubscription: (id) => fetchSubscription(stripe, id),
      store: dbContractStore,
      cfg,
    });
  } catch (e) {
    console.error("[stripe] Webhook の処理に失敗", event.type, e instanceof Error ? e.message : "unknown");
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
