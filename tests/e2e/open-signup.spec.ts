/**
 * @file tests/e2e/open-signup.spec.ts
 * @description 新規登録を開く（mywork#1729 K7）。スマホ幅（375px）で:
 *   OS1 入口ページのボタンが「事前登録（公開のお知らせ）」ではなく「新規登録」になり、押すと /signup に行く
 *   OS2 新規登録の画面に「利用規約」「プライバシーポリシー」へのリンク付きの同意のチェックがあり、
 *       チェックしないと登録されず日本語で知らせる。チェックすれば登録できる（ローカルはメール確認を切っているのでそのままホーム）
 * 本番の Supabase は disable_signup=true のままなので、本番でこの画面から登録できるのは本人が開いてから（procedures.md）。
 */

import { expect, test, type Page } from "@playwright/test";
import { createUser, login } from "./helpers";

/** 入口ページの閲覧数の書き込みを止める（E2E の閲覧を数えない） */
async function blockLpView(page: Page) {
  await page.route("**/api/lp/view", (route) => route.fulfill({ status: 204, body: "" }));
}

/** フォームのエラー（Next のルート告知 #__next-route-announcer__ も role=alert なので、それを除く） */
const formAlert = (page: Page) => page.locator("form [role=alert]");

test("OS1 入口ページのボタンは「新規登録」→ /signup。事前登録の欄は出さない", async ({ page }) => {
  await blockLpView(page);
  await page.goto("/");

  // いちばん上の大きいボタン（開いたときに見える所）
  const hero = page.getByTestId("lp-signup-hero");
  await expect(hero).toHaveText(/新規登録/);
  expect((await hero.boundingBox())!.y).toBeLessThan(812);

  // 事前登録（公開のお知らせ）の言葉とフォームはもう出さない
  await expect(page.locator("#waitlist")).toHaveCount(0);
  await expect(page.getByText(/公開のお知らせ|準備中/)).toHaveCount(0);

  // 下のボタンも新規登録
  await expect(page.getByTestId("lp-signup-bottom")).toHaveText(/新規登録/);

  await hero.click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByText("新規アカウント登録")).toBeVisible();
});

test("OS2 新規登録は規約とプライバシーポリシーへの同意のチェックが要る", async ({ page }) => {
  await page.goto("/signup");

  const consent = page.getByRole("checkbox", { name: /利用規約.*プライバシーポリシー.*同意/ });
  await expect(consent).not.toBeChecked();
  await expect(page.getByRole("link", { name: "利用規約" })).toHaveAttribute("href", "/about/terms");
  await expect(page.getByRole("link", { name: "プライバシーポリシー" })).toHaveAttribute("href", "/about/privacy");

  const email = `os2-${Date.now()}@example.test`;
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel(/パスワード/).fill("password-os2");

  // チェックなし → 日本語で知らせて、登録しない（画面はそのまま）
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(formAlert(page)).toHaveText("利用規約とプライバシーポリシーへの同意にチェックを入れてください。");
  await expect(page).toHaveURL(/\/signup$/);

  // チェックあり → 登録できる（ローカルはメール確認を切っているのでそのままホーム）
  await consent.check();
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await page.waitForURL(/\/start$/);
});

test("OS3 ログイン済みで /signup を開くと登録の画面は出さない（今までどおり）", async ({ page }) => {
  await login(page, await createUser("os3"));
  await page.goto("/signup");
  await expect(page).not.toHaveURL(/\/signup/);
});
