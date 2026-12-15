/**
 * @file tests/e2e/api-keys.spec.ts
 * @description 外向き API の鍵（mywork#1863 段2 PR-B）の画面の流れ（スマホ幅 375px、ローカルの Supabase だけ・データは作り物）。
 *   W-AK1 150枚プランの人が 設定 →「AI との接続」で名前を入れて発行 → 平文が見える → 閉じると消える → 一覧に kbk_…
 *         → その鍵で本当に読める → 「失効」の2段 → 失効した鍵は 401
 *   W-AK2 契約なしの人は「150枚プランで使えます」（フォームは出ない）→「プランを見る」でプランのタブへ
 *   W-AK3 /docs/api がログイン無しで開き、外に出す6つの操作だけが出る（画面専用の操作は出ない）。表が横にはみ出さない
 * スクショは docs/screenshots/1863/（PR に載せる）。
 */

import { expect, test, type Page } from "@playwright/test";
import { createAccount, createUser, grantPlan, login } from "./helpers";

const SHOTS = "docs/screenshots/1863";

/** 横にはみ出して横スクロールが出ていないか（375px 幅） */
async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("W-AK1 150枚プランの人が鍵を発行 → 平文は1回だけ → 一覧 → その鍵で読める → 失効", async ({ page, request }) => {
  const user = await createUser("wak1");
  await grantPlan(user.id, "large");
  await login(page, user);
  await createAccount(page, "鍵の確認の財布");

  // 1) 設定 → AI との接続 → 名前を入れて発行
  await page.goto("/settings#ai");
  await expect(page.getByRole("heading", { name: "API キー（自作の道具から読む）" })).toBeVisible();
  await expect(page.getByText("家計簿のデータを、自分のスクリプトやショートカットから読み取れます（読むだけ）")).toBeVisible();
  await page.getByLabel("API キーの名前").fill("ショートカット用");
  await page.getByRole("button", { name: "発行", exact: true }).click();

  // 2) 平文が見える（この画面だけ）
  const issued = page.getByLabel("発行した API キー");
  await expect(issued).toBeVisible();
  const key = await issued.inputValue();
  expect(key).toMatch(/^kbk_[A-Za-z0-9_-]{43}$/);
  await expect(page.getByText("この画面を閉じると二度と表示されません。いまコピーしてください。")).toBeVisible();
  // 画面の中のスクロール枠に収まるので、発行した枠を見える位置へ動かして撮る
  await issued.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/api-key-issued-375.png` });
  await expectNoHorizontalScroll(page);

  // 3) 閉じると消える。画面を読み込み直しても平文はどこにも残らない
  await page.getByRole("button", { name: "コピーしたので閉じる" }).click();
  await expect(page.getByLabel("発行した API キー")).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("発行した API キー")).toHaveCount(0);
  const leaked = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.body.innerText);
  expect(leaked).not.toContain(key);

  // 4) 一覧に名前と kbk_…（先頭の印）が出る。最後に使った日は「まだ」
  const row = page.getByRole("listitem").filter({ hasText: "ショートカット用" });
  await expect(row).toContainText(`kbk_${key.slice(4, 12)}…`);
  await expect(row).toContainText("最後に使った日: まだ");
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/api-key-list-375.png` });

  // 5) その鍵で本当に読める（ログインの Cookie を持たない別の接続 request で、鍵だけで。口座の一覧に今作った財布が出る）
  const ok = await request.get("/api/v1/accounts", { headers: { authorization: `Bearer ${key}` } });
  expect(ok.status()).toBe(200);
  expect(JSON.stringify(await ok.json())).toContain("鍵の確認の財布");
  // 鍵では書けない
  const write = await request.post("/api/v1/accounts", { headers: { authorization: `Bearer ${key}` }, data: { name: "書けない", type: "cash" } });
  expect(write.status()).toBe(401);

  // 6) 失効は2段（押すと「本当に失効する」に変わり、もう一度で失効）
  await page.reload();
  await expect(row).toContainText("最後に使った日:");
  await expect(row).not.toContainText("最後に使った日: まだ");
  await row.getByRole("button", { name: "失効", exact: true }).click();
  await expect(row.getByRole("button", { name: "本当に失効する" })).toBeVisible();
  await row.getByRole("button", { name: "本当に失効する" }).click();
  await expect(row.getByText("失効", { exact: true })).toBeVisible();
  await expect(row.getByRole("button")).toHaveCount(0);

  // 7) 失効した鍵は使えない
  const revoked = await request.get("/api/v1/accounts", { headers: { authorization: `Bearer ${key}` } });
  expect(revoked.status()).toBe(401);
});

test("W-AK2 契約なしの人は「150枚プランで使えます」。フォームは出ず、プランのタブへ案内する", async ({ page }) => {
  const user = await createUser("wak2");
  await login(page, user);

  await page.goto("/settings#ai");
  await expect(page.getByRole("heading", { name: "API キー（自作の道具から読む）" })).toBeVisible();
  await expect(page.getByText("API キーは150枚プランで使えます。")).toBeVisible();
  await expect(page.getByLabel("API キーの名前")).toHaveCount(0);
  await page.getByText("API キーは150枚プランで使えます。").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/api-key-no-plan-375.png` });

  await page.getByRole("button", { name: "プランを見る" }).click();
  await expect(page.getByTestId("plan-name")).toHaveText("契約なし");
});

test("W-AK3 /docs/api はログイン無しで開き、外に出す6つの操作だけが出る", async ({ page }) => {
  // ログインしていない新しいブラウザの状態
  const res = await page.goto("/docs/api");
  expect(res?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe("/docs/api");
  await expect(page.getByRole("heading", { level: 1, name: "家計簿 API の説明" })).toBeVisible();
  await expect(page.getByText("150枚プラン").first()).toBeVisible();

  // 6つの操作（見出しの id は operationId）
  const ids = ["listTransactions", "getTransaction", "listCategories", "listAccounts", "getMonthlySummary", "listFixedCosts"];
  for (const id of ids) await expect(page.locator(`section#${id}`)).toHaveCount(1);
  await expect(page.locator("main section[id]")).toHaveCount(6);
  await expect(page.getByText("GET /api/v1/transactions", { exact: false }).first()).toBeVisible();

  // 画面専用・社長専用は出ない
  const text = await page.locator("main").innerText();
  for (const hidden of ["POST", "PUT", "DELETE", "/api/v1/budget", "/api/v1/admin", "/api/v1/billing", "/api/v1/api-keys", "/api/stripe"]) {
    expect(text, hidden).not.toContain(hidden);
  }
  // curl の例は本番の URL・鍵は kbk_…（伏せ字）
  await expect(page.locator("pre").first()).toContainText('curl -H "Authorization: Bearer kbk_…"');

  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SHOTS}/api-docs-375.png`, fullPage: true });

  // 仕様書のダウンロード
  const spec = await page.request.get("/docs/api/openapi.json");
  expect(spec.status()).toBe(200);
  const json = await spec.json();
  expect(Object.keys(json.paths)).toHaveLength(6);
});
