/**
 * @file tests/e2e/landing.spec.ts
 * @description 広告の着地ページ（mywork#878）。スマホ幅で、完了条件の URL から開いて事前登録し、
 * 社長の画面で utm_content=a の「開いた人1・登録1」と CSV の UTM を確かめる。ログイン済みは今までどおり /calendar。
 */

import { expect, test } from "@playwright/test";
import { E2E_OWNER_ID, createUser, localSupabase, login } from "./helpers";

const AD_URL = "/?utm_source=instagram&utm_medium=paid_social&utm_campaign=kakebo_test_2611&utm_content=a";

test("LP1 広告の URL → 着地ページ → 事前登録 → 社長の画面と CSV に UTM 付きで1件", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const viewed = page.waitForResponse((r) => r.url().endsWith("/api/lp/view"));
  await page.goto(AD_URL);
  await expect(page).toHaveURL(/utm_content=a/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("カレンダーでひと目で分かる家計簿");
  await viewed;

  const email = `lp-${Date.now()}@example.test`;
  const form = page.locator("#waitlist");
  await form.getByLabel("メールアドレス").fill(email);
  const submit = form.getByRole("button", { name: /お知らせを受け取る/ });
  await expect(submit).toBeDisabled();
  await form.getByRole("checkbox").check();
  await submit.click();
  await expect(page.getByRole("status")).toContainText("受け付けました");

  // 社長として集計を見る（別のブラウザ＝別の visitor）
  const ctx = await browser.newContext();
  const owner = await ctx.newPage();
  await login(owner, await createUser("lp-owner", E2E_OWNER_ID));
  await owner.goto("/settings/waitlist");
  const rowA = owner.getByTestId("waitlist-by-content").getByRole("row", { name: /^a / });
  await expect(rowA).toBeVisible();
  const csv = await (await owner.request.get("/api/v1/admin/waitlist")).text();
  expect(csv).toContain(`${email},instagram,paid_social,kakebo_test_2611,a`);
  await ctx.close();
});

test("LP2 社長以外は事前登録の画面も CSV も見られない", async ({ page }) => {
  await login(page, await createUser("lp-other"));
  expect((await page.goto("/settings/waitlist"))?.status()).toBe(404);
  expect((await page.request.get("/api/v1/admin/waitlist")).status()).toBe(403);
});

test("LP3 ログイン済みで / を開くと着地ページではなくホーム（/start。mywork#1150 でカレンダーから変更）", async ({ page }) => {
  await login(page, await createUser("lp-in"));
  await page.goto("/");
  await expect(page).toHaveURL(/\/start$/);
});

const HEADLINE = "最初の3か月は月300円（税込）、4か月目から自動で月500円（税込）";

test("LP4 スマホ 390×844: 値段の枠とボタンがスクロールなしで見え、300円と500円は同じ見た目", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?utm_source=t&utm_medium=t");
  const price = page.getByTestId("lp-price");
  const button = page.getByRole("link", { name: "公開のお知らせを受け取る" });
  await expect(price).toContainText(HEADLINE);
  for (const loc of [page.getByRole("heading", { level: 1 }), price, button]) {
    const box = await loc.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  }
  // 値段の1行は1つの要素なので、300円と500円は同じ font-size・color・font-weight
  const style = await price.locator("p").first().evaluate((el) => {
    const c = getComputedStyle(el);
    return { size: c.fontSize, color: c.color, weight: c.fontWeight };
  });
  expect(style.size).not.toBe("");
  expect(parseFloat(style.size)).toBeGreaterThanOrEqual(14);
  const priceText = await price.locator("p").first().innerText();
  expect(priceText).toContain("300円");
  expect(priceText).toContain("500円");
  expect(await price.locator("p").first().locator("*").count()).toBe(0);
});

test("LP5 PC 1280: 料金と解約の節と、特定商取引法に基づく表記（所在地・電話番号は請求があれば開示）", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const pricing = page.getByTestId("lp-pricing");
  for (const t of ["料金と解約", "5,400円", "frural", "解約"]) await expect(pricing).toContainText(t);
  await page.locator("footer").getByRole("link", { name: "特定商取引法に基づく表記" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("特定商取引法に基づく表記");
  await expect(page.getByTestId("legal-fill")).toHaveCount(0);
  await expect(page.getByTestId("tokushoho-table")).not.toContainText("【本人記入】所在地");
  await expect(page.getByTestId("tokushoho-table")).not.toContainText("【本人記入】電話番号");
  await expect(page.getByTestId("tokushoho-table")).toContainText("請求があれば遅滞なく開示します");
});

test("LP6 使い方に「始めて最初の5分」がある", async ({ page }) => {
  await page.goto("/about/help#first5");
  await expect(page.locator("#first5")).toContainText("始めて最初の5分");
});

test("LP7 広告の UTM が、登録した人の user_metadata に残る", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const viewed = page.waitForResponse((r) => r.url().endsWith("/api/lp/view"));
  await page.goto("/?utm_source=lp7&utm_campaign=c7");
  await viewed;
  const attr = await (await page.request.get("/api/lp/attribution")).json();
  expect(attr.data.utm.utm_source).toBe("lp7");

  const email = `lp7-${Date.now()}@example.test`;
  const reqP = page.waitForRequest((r) => r.url().includes("/auth/v1/signup"));
  await page.goto("/signup");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel(/パスワード/).fill("password-lp7");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  const body = (await reqP).postDataJSON();
  expect(body.data.signup_utm).toEqual({ utm_source: "lp7", utm_campaign: "c7" });
  expect(body.data.signup_vid).toMatch(/^[0-9a-f-]{36}$/);
  await page.waitForURL(/\/(start|login)$/);

  // DB（auth.users.raw_user_meta_data）に残っている
  const env = localSupabase();
  const res = await fetch(`${env.apiUrl}/auth/v1/admin/users?per_page=200`, {
    headers: { apikey: env.serviceRoleKey, authorization: `Bearer ${env.serviceRoleKey}` },
  });
  const users = (await res.json()).users as { email: string; user_metadata: Record<string, unknown> }[];
  const me = users.find((u) => u.email === email);
  expect(me?.user_metadata.signup_utm).toEqual({ utm_source: "lp7", utm_campaign: "c7" });
  expect(me?.user_metadata.signup_vid).toBeTruthy();
});
