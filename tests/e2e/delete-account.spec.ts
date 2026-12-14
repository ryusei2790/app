/**
 * @file tests/e2e/delete-account.spec.ts
 * @description テスト一覧 W11 退会（アカウントごと消す。mywork#1729 K4）。スマホ幅（375px）で
 *   設定 → データと書き出し → 退会は完全形式を落とすまで押せない → 確認語「退会」だけで押せる → 消えてログイン画面へ
 *   → 同じメールとパスワードではもうログインできない、と、本人（管理者）には退会のボタンが出ないことを通す。
 * W11-S（mywork#1835 A5）: 申し込んだ人が退会すると、偽の Stripe（playwright.config.ts）に解約が届き、契約が canceled になる。
 * データは作り物だけ（ローカルの Supabase）。
 */

import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { createAccount, createUser, E2E_OWNER_ID, localSupabase, login } from "./helpers";
import { FAKE_STRIPE_ENV, signedWebhook } from "../helpers/fake-stripe";

const FAKE_STRIPE = "http://127.0.0.1:3199";

/** ローカルの DB（localSupabase が 127.0.0.1 以外を拒む）で、そのメールのユーザーと取引が残っているかを数える */
async function remaining(email: string) {
  const pool = new Pool({ connectionString: localSupabase().dbUrl, max: 1 });
  try {
    const rows = (
      await pool.query(
        `SELECT (SELECT count(*) FROM auth.users WHERE email = $1) AS users,
                (SELECT count(*) FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.name = $2) AS txs`,
        [email, `W11 ${email}`]
      )
    ).rows as { users: string; txs: string }[];
    return { users: Number(rows[0].users), txs: Number(rows[0].txs) };
  } finally {
    await pool.end();
  }
}

async function openDataTab(page: Page) {
  await page.goto("/settings");
  await page.getByRole("button", { name: "データと書き出し" }).click();
}

test("W11 退会: バックアップ → 確認語「退会」→ ログイン画面へ。データもアカウントも消え、もうログインできない", async ({ page }) => {
  const user = await createUser("w11");
  await login(page, user);
  const account = await createAccount(page, `W11 ${user.email}`);
  const tx = await page.request.post("/api/v1/transactions", {
    data: { account_id: account, amount: 1200, type: "expense", transaction_date: "2026-09-03", note: "W11 のランチ" },
  });
  expect(tx.status()).toBe(201);
  expect(await remaining(user.email)).toEqual({ users: 1, txs: 1 });

  await openDataTab(page);
  const section = page.getByTestId("delete-account");
  await section.scrollIntoViewIfNeeded();
  const shots = process.env.E2E_SHOT_DIR;
  if (shots) await section.screenshot({ path: `${shots}/w11-1-section.png` });

  // 1. 完全形式を落とすまで、確認語の欄も退会のボタンも押せない
  const confirmInput = section.getByLabel("確認のため「退会」と入力");
  const withdrawButton = section.getByRole("button", { name: "退会する" });
  await expect(confirmInput).toBeDisabled();
  await expect(withdrawButton).toBeDisabled();

  const [backupDl] = await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "バックアップを保存して退会へ進む" }).click(),
  ]);
  expect(backupDl.suggestedFilename()).toMatch(/^kakebo-full_\d{4}-\d{2}-\d{2}\.json$/);

  // 2. 全削除の確認語「削除」や打ち間違いでは押せない。「退会」だけで押せる
  await expect(confirmInput).toBeEnabled();
  await confirmInput.fill("削除");
  await expect(withdrawButton).toBeDisabled();
  await confirmInput.fill("たいかい");
  await expect(withdrawButton).toBeDisabled();
  await confirmInput.fill("退会");
  await expect(withdrawButton).toBeEnabled();
  if (shots) await section.screenshot({ path: `${shots}/w11-2-ready.png` });

  // 3. 退会 → ログイン画面に案内が出る
  await withdrawButton.click();
  await page.waitForURL(/\/login\?deleted=done$/);
  await expect(page.getByTestId("account-deleted-notice")).toContainText("退会しました");
  if (shots) await page.screenshot({ path: `${shots}/w11-3-login-notice.png` });
  expect(await remaining(user.email)).toEqual({ users: 0, txs: 0 });

  // 4. 同じメールとパスワードでは、もうログインできない（画面にエラーが出て、ログイン画面のまま）
  await page.getByLabel("メールアドレス").fill(user.email);
  await page.getByLabel("パスワード").fill(user.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);

  // 5. 退会したあとの画面は、ログインが要る（設定に戻れない）
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login/);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("W11 本人（管理者）には退会のボタンが出ない", async ({ page }) => {
  const owner = await createUser("w11-owner", E2E_OWNER_ID);
  await login(page, owner);
  await openDataTab(page);
  const section = page.getByTestId("delete-account");
  await section.scrollIntoViewIfNeeded();
  await expect(section).toContainText("管理者なので、画面からは退会できません");
  await expect(section.getByRole("button", { name: "退会する" })).toHaveCount(0);
  if (process.env.E2E_SHOT_DIR) await section.screenshot({ path: `${process.env.E2E_SHOT_DIR}/w11-4-owner.png` });
  // API でも止まる
  const res = await page.request.post("/api/v1/account/delete-account", { data: { confirm: "退会" } });
  expect(res.status()).toBe(403);
});

test("W11-S 申し込んだ人の退会: 解約の説明が出て、退会すると Stripe の契約がその場で解約される", async ({ page }) => {
  const user = await createUser("w11s");
  await login(page, user);

  // 申し込み → 偽の Stripe で決済が終わる → Webhook（billing.spec.ts と同じ通し方）
  const co = await page.request.post("/api/v1/billing/checkout", { data: { plan: "intro" } });
  expect(co.status()).toBe(200);
  const done = await (await page.request.post(`${FAKE_STRIPE}/__test/complete`, { form: {} })).json();
  const { body, signature } = signedWebhook(done.event, FAKE_STRIPE_ENV.STRIPE_WEBHOOK_SECRET);
  const wh = await page.request.post("/api/stripe/webhook", { data: body, headers: { "stripe-signature": signature, "content-type": "application/json" } });
  expect(wh.status()).toBe(200);
  const subId: string = done.sub.id;

  await openDataTab(page);
  const section = page.getByTestId("delete-account");
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByTestId("delete-account-plan-note")).toContainText("退会と同時にその場で解約");
  if (process.env.E2E_SHOT_DIR) await section.screenshot({ path: `${process.env.E2E_SHOT_DIR}/w11s-1-plan-note.png` });

  await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "バックアップを保存して退会へ進む" }).click(),
  ]);
  await section.getByLabel("確認のため「退会」と入力").fill("退会");
  await section.getByRole("button", { name: "退会する" }).click();
  await page.waitForURL(/\/login\?deleted=done$/);
  expect((await remaining(user.email)).users).toBe(0);

  // 偽の Stripe に、この契約の解約（DELETE）が届いている
  const reqs = (await (await page.request.get(`${FAKE_STRIPE}/__test/requests`)).json()) as { method: string; path: string }[];
  expect(reqs.some((r) => r.method === "DELETE" && r.path === `/v1/subscriptions/${subId}`)).toBe(true);
});
