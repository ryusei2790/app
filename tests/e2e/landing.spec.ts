/**
 * @file tests/e2e/landing.spec.ts
 * @description 広告の着地ページ（mywork#878）。スマホ幅で、完了条件の URL から開いて新規登録の画面へ進めること、
 * 事前登録の表（mywork#878 の受付分。入口ページのフォームは mywork#1729 K7 で新規登録のボタンに替えた）が
 * 社長の画面で utm_content=a の「開いた人1・登録1」と CSV の UTM 付きで見えることを確かめる。ログイン済みは今までどおり /start。
 */

import { expect, test } from "@playwright/test";
import { E2E_OWNER_ID, createUser, login } from "./helpers";

const AD_URL = "/?utm_source=instagram&utm_medium=paid_social&utm_campaign=kakebo_test_2611&utm_content=a";

test("LP1 広告の URL → 着地ページ → 新規登録の画面。事前登録の表は社長の画面と CSV に UTM 付きで出る", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const viewed = page.waitForResponse((r) => r.url().endsWith("/api/lp/view"));
  await page.goto(AD_URL);
  await expect(page).toHaveURL(/utm_content=a/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("カレンダーでひと目で分かる家計簿");
  await viewed;

  // 入口ページのフォームは無くなったが、事前登録の API（受付済みの人の表・社長の画面）はそのまま残す。
  // 同じブラウザ（cookie の visitor・UTM）から API で1件入れて、集計に UTM が付くことを確かめる
  const email = `lp-${Date.now()}@example.test`;
  const res = await page.request.post("/api/waitlist", { data: { email, agree: true } });
  expect(res.ok()).toBeTruthy();

  await page.getByTestId("lp-signup-hero").click();
  await expect(page).toHaveURL(/\/signup$/);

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
