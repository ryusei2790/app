/**
 * @file tests/e2e/billing.spec.ts
 * @description W-K9（mywork#1729 K9）。スマホ幅（375px）で、設定の「プラン」を通す。Stripe は偽物（playwright.config.ts）。
 *   契約なし → 料金の説明（最初の3か月は月300円・4か月目から自動で月500円・いつでも解約）→ 確認の段 → 申し込む
 *   → （偽の Stripe で決済が終わり Webhook が届く）→ はじめの3か月 → 60枚プランに上げる → お支払いの管理を開く
 * 撮ったスクショは docs/pr/1729-d/（PR に載せる）。
 */

import { expect, test } from "@playwright/test";
import { createUser, login } from "./helpers";
import { FAKE_STRIPE_ENV, signedWebhook } from "../helpers/fake-stripe";

const FAKE_STRIPE = "http://127.0.0.1:3199";
const SHOTS = "docs/pr/1729-d";

test("W-K9 申し込み → はじめの3か月 → 60枚プランに上げる → お支払いの管理", async ({ page }) => {
  const user = await createUser("wk9");
  await login(page, user);

  // 1) 契約なし。申し込みの選択肢と料金の説明
  await page.goto("/settings#plan");
  await expect(page.getByTestId("plan-name")).toHaveText("契約なし");
  await expect(page.getByTestId("notice-intro")).toContainText("最初の3か月は月10枚まで、4か月目からは月60枚まで");
  await expect(page.getByTestId("notice-intro")).toContainText("解約するまで毎月自動で更新されます");
  await expect(page.getByTestId("notice-large")).toContainText("月1,200円");
  await page.screenshot({ path: `${SHOTS}/1_plan_none.png`, fullPage: true });

  // 2) 確認の段（決済の画面へ行く前に、移る日・解約・1年の目安が出る）
  const confirmBtn = page.getByRole("button", { name: "はじめの3か月の申し込み内容を確かめる" });
  await confirmBtn.click();
  const panel = page.getByTestId("confirm-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("confirm-switch")).toContainText(/\d{4}年\d{1,2}月\d{1,2}日のお支払いから、何もしなければ自動で月500円（税込）/);
  await expect(panel.getByTestId("confirm-year")).toContainText("5,400円（税込）");
  await expect(panel.getByTestId("confirm-year")).toContainText("目安");
  await expect(panel.getByTestId("confirm-cancel")).toContainText("お支払いの管理");
  await page.screenshot({ path: `${SHOTS}/2_confirm_intro.png`, fullPage: true });
  // アプリは中の枠でスクロールするので fullPage でも下が切れる。確認の段の下半分（解約・1年の目安・ボタン）をもう1枚
  await page.getByRole("button", { name: "選び直す" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/2_confirm_intro_bottom.png` });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: `${SHOTS}/2_confirm_intro_1280.png`, fullPage: true });
  await page.setViewportSize({ width: 375, height: 800 });
  // 選び直すと一覧に戻る → もう一度確かめる
  await page.getByRole("button", { name: "選び直す" }).click();
  await expect(panel).toHaveCount(0);
  await confirmBtn.click();
  await expect(page.getByTestId("confirm-panel")).toBeVisible();
  await page.getByRole("button", { name: "カードを登録して申し込む（決済の画面へ）" }).click();
  await page.waitForURL(/\/settings\?billing=success#plan$/);
  await expect(page.getByRole("status")).toContainText("お申し込みを受け付けました");

  // 2.5) Stripe に渡した決済画面の文（ボタンの上下）。偽の Stripe は form のキーを "custom_text[submit][message]" の形で記録する
  const checkoutReq = ((await (await page.request.get(`${FAKE_STRIPE}/__test/requests`)).json()) as { path: string; body: Record<string, string> }[])
    .filter((r) => r.path === "/v1/checkout/sessions").pop()!;
  expect(checkoutReq.body["custom_text[submit][message]"]).toContain("4か月目から自動で月500円（税込）");
  expect(checkoutReq.body["custom_text[submit][message]"]).toMatch(/\d{4}年\d{1,2}月\d{1,2}日/);
  expect(checkoutReq.body["custom_text[after_submit][message]"]).toContain("5,400円");

  // 3) 決済が終わった通知（Webhook）を、本物と同じ署名で送る
  const done = await (await page.request.post(`${FAKE_STRIPE}/__test/complete`, { form: {} })).json();
  const { body, signature } = signedWebhook(done.event, FAKE_STRIPE_ENV.STRIPE_WEBHOOK_SECRET);
  const res = await page.request.post("/api/stripe/webhook", { data: body, headers: { "stripe-signature": signature, "content-type": "application/json" } });
  expect(res.status()).toBe(200);

  await page.reload();
  await expect(page.getByTestId("plan-name")).toHaveText("はじめの3か月（月300円）");
  await expect(page.getByText("レシートの読み取りは月10枚まで。")).toBeVisible();
  await expect(page.getByText("自動で月500円（レシート月60枚）の60枚プランに移ります")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/3_plan_intro.png`, fullPage: true });

  // 4) 60枚プランに上げる → その場で月60枚
  await page.getByRole("button", { name: /60枚プラン（月500円・レシート月60枚）に上げる/ }).click();
  await expect(page.getByRole("status")).toContainText("60枚プランに上げました");
  await expect(page.getByTestId("plan-name")).toHaveText("60枚プラン（月500円）");
  const usage = await (await page.request.get("/api/v1/usage")).json();
  expect(usage.data.month.limit).toBe(60);
  await page.screenshot({ path: `${SHOTS}/4_plan_standard.png`, fullPage: true });

  // 5) お支払いの管理（偽の Stripe は戻り先へ返す）。家計簿用の設定を渡している
  await page.getByRole("button", { name: /お支払いの管理/ }).click();
  await page.waitForURL(/\/settings#plan$/);
  const reqs = (await (await page.request.get(`${FAKE_STRIPE}/__test/requests`)).json()) as { path: string; body: Record<string, string> }[];
  expect(reqs.filter((r) => r.path === "/v1/billing_portal/sessions").pop()?.body.configuration).toBe(FAKE_STRIPE_ENV.STRIPE_PORTAL_CONFIGURATION_ID);
});
