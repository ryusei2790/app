/**
 * @file tests/e2e/password-reset.spec.ts
 * @description パスワードを忘れたとき（mywork#1680 選ぶ点4、KU13）。スマホ幅 375px（playwright.config の既定）。
 *
 * E2E のアプリにはメールの設定（RESEND_API_KEY・MAIL_FROM・SUPABASE_SERVICE_ROLE_KEY）を渡さない＝今の本番と同じ。
 * なので「送れない」案内が出ること・「送りました」が出ないこと・ログインが壊れていないことを見る。
 * メールが届いてからの流れは tests/api/password-reset-api.test.ts（本物のローカル Supabase）。
 */

import { expect, test } from "@playwright/test";
import { createUser, login } from "./helpers";

test("ログイン画面の入口 → メールを入れる → 送れない案内（送りましたとは言わない）→ 戻ってログインできる", async ({ page }) => {
  const u = await createUser("pwreset");
  await page.goto("/login");
  const link = page.getByRole("link", { name: "パスワードを忘れた方" });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/forgot-password$/);

  await page.getByLabel("メールアドレス").fill(u.email);
  await page.getByRole("button", { name: "再設定のメールを送る" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "いまは" });
  await expect(alert).toContainText("いまはメールでの再設定を受け付けていません（メールは送っていません）");
  await expect(page.getByText(/再設定のメールを送りました/)).toHaveCount(0);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await page.getByRole("link", { name: "ログイン画面へ戻る" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page, u);
  await expect(page).toHaveURL(/\/start/);
});

test("合言葉の無いリンクは「リンクが正しくありません」", async ({ page }) => {
  await page.goto("/reset-password");
  await expect(page.getByText("リンクが正しくありません")).toBeVisible();
  await expect(page.getByRole("link", { name: "メールを送り直す" })).toHaveAttribute("href", "/forgot-password");
});

test("リンクの画面: 2つの欄が違えば止め、使えない合言葉は案内。合言葉はアドレス欄から消える", async ({ page }) => {
  await page.goto("/reset-password?token=expired-or-used");
  await expect(page.getByLabel("新しいパスワード（8文字以上）")).toBeVisible();
  await expect(page).toHaveURL(/\/reset-password$/);

  await page.getByLabel("新しいパスワード（8文字以上）").fill("new-pass-1234");
  await page.getByLabel("もう一度（確認）").fill("new-pass-9999");
  await page.getByRole("button", { name: "パスワードを変える" }).click();
  await expect(page.getByText("2つの欄のパスワードが違います")).toBeVisible();

  await page.getByLabel("もう一度（確認）").fill("new-pass-1234");
  await page.getByRole("button", { name: "パスワードを変える" }).click();
  await expect(page.getByText("リンクの期限が切れたか、すでに使われています")).toBeVisible();
});

test("再設定のあと戻ってきたログイン画面には「パスワードを変えました」", async ({ page }) => {
  await page.goto("/login?reset=done");
  await expect(page.getByText("パスワードを変えました。新しいパスワードでログインしてください。")).toBeVisible();
});
