/**
 * @file tests/e2e/entry-small.spec.ts
 * @description mywork#1680 ⑨ 入口と小さな直し（家計簿の分）。スマホ幅 375×812 で通す。
 *   ES-E1 入口のいちばん上に「ログイン」・ログインのエラーが日本語・Google のボタンが無い（KUP12・KP4）
 *   ES-E2 カテゴリを指定せずに新規登録した人にも「住居」「光熱」がある（KUP16）
 *   ES-E3 カレンダーの日から足すとき、保存ボタンが画面の中にある（KU11）。日の明細にカテゴリ名（KU31）
 *   ES-E4 定期の追加は 4つの欄と保存が1画面に収まる（KUP15）
 *   ES-E5 設定で口座・カテゴリの名前を変えられる・「JPY」が出ない（KUP14）
 * 入口を開くと /api/lp/view に記録が飛ぶので、このテストでは止める（ローカルでも数を増やさない）。
 */

import { expect, test, type Page } from "@playwright/test";
import { createAccount, createUser, login } from "./helpers";

test.use({ viewport: { width: 375, height: 812 } });

/** 入口の閲覧の記録を止める（本番の数を汚さない手順と同じ） */
async function blockLpView(page: Page) {
  await page.route("**/api/lp/view", (route) => route.fulfill({ status: 204, body: "" }));
}

/** 要素の下端が画面（812px）の中か */
async function bottomInViewport(page: Page, selector: ReturnType<Page["getByRole"]>) {
  const box = await selector.boundingBox();
  expect(box).not.toBeNull();
  return box!.y + box!.height <= (page.viewportSize()?.height ?? 812);
}

/** フォームのエラー（Next のルート告知 #__next-route-announcer__ も role=alert なので、それを除く） */
const formAlert = (page: Page) => page.locator("form [role=alert]");

test("ES-E1 入口の上に「ログイン」→ ログインのエラーは日本語・Google のボタンは出さない", async ({ page }) => {
  await blockLpView(page);
  await page.goto("/");
  const top = page.getByTestId("lp-login-top");
  await expect(top).toBeVisible();
  const box = await top.boundingBox();
  expect(box!.y).toBeLessThan(100); // 開いたときに見える所（前はいちばん下 1461px）
  await top.click();
  await expect(page).toHaveURL(/\/login$/);

  await expect(page.getByRole("button", { name: "Google でログイン" })).toHaveCount(0);

  // 空のまま押す → ブラウザの吹き出しではなく日本語
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(formAlert(page)).toHaveText("メールアドレスを入れてください。");

  // 間違ったパスワード → 英語「Invalid login credentials」ではなく日本語
  const user = await createUser("es1");
  await page.getByLabel("メールアドレス").fill(user.email);
  await page.getByLabel("パスワード").fill("wrong-password");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(formAlert(page)).toHaveText("メールアドレスかパスワードが違います。");

  // 新規登録の短いパスワードも日本語
  await page.goto("/signup");
  await page.getByLabel("メールアドレス").fill(`es1-new-${Date.now()}@example.test`);
  await page.getByLabel(/パスワード/).fill("123");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(formAlert(page)).toHaveText("パスワードは6文字以上にしてください。");
});

test("ES-E2 新しく登録した人のカテゴリに「住居」「光熱」がある", async ({ page }) => {
  await login(page, await createUser("es2"));
  const cats = (await (await page.request.get("/api/v1/categories?type=expense")).json()).data as Array<{ name: string; is_default: boolean }>;
  const own = cats.filter((c) => !c.is_default).map((c) => c.name);
  expect(own).toEqual(["住居", "光熱"]);
});

test("ES-E3 カレンダーの日から足すとき、保存ボタンが画面の中・明細にカテゴリ名", async ({ page }) => {
  await login(page, await createUser("es3"));
  await createAccount(page);
  await page.goto("/calendar");
  await page.locator('button[aria-current="date"]').click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "+ 収支を追加" }).click();
  await expect(dialog.getByText("収支を追加", { exact: true })).toBeVisible();
  const save = dialog.getByRole("button", { name: "保存", exact: true });
  await expect(save).toBeInViewport();
  expect(await bottomInViewport(page, save)).toBe(true);

  await dialog.getByLabel("金額（円）").fill("8000");
  await dialog.getByLabel("カテゴリ").selectOption({ label: "光熱" });
  await dialog.getByLabel("口座 *").selectOption({ label: "財布" });
  await dialog.getByLabel("メモ").fill("電気代");
  await save.click();
  // 保存したら明細に戻り、メモの行にもカテゴリ名
  await expect(dialog.getByTestId("day-tx-row")).toHaveCount(1);
  await expect(dialog.getByTestId("day-tx-category")).toHaveText("光熱 · ");
  // 閉じるボタンの読み上げは日本語
  await expect(dialog.getByRole("button", { name: "閉じる" })).toBeVisible();
});

test("ES-E4 定期の追加は名前・金額・口座・支払日と保存が1画面に収まる", async ({ page }) => {
  await login(page, await createUser("es4"));
  await createAccount(page);
  await page.goto("/fixed-costs");
  await page.getByRole("button", { name: "+ 追加" }).click();
  const save = page.getByRole("button", { name: "保存", exact: true });
  await expect(save).toBeInViewport();
  // くわしくは畳んである
  await expect(page.getByLabel("周期")).toBeHidden();

  await page.getByLabel("名前 *").fill("家賃");
  await page.getByLabel("金額（円）*").fill("65000");
  await page.getByLabel("口座 *").selectOption({ label: "財布" });
  await page.getByLabel(/支払日/).selectOption("27");
  await expect(save).toBeInViewport();
  await save.click();
  await expect(page.getByTestId("fixed-cost-item").filter({ hasText: "家賃" })).toContainText("毎月27日");
});

test("ES-E5 設定で口座とカテゴリの名前を変える・「JPY」を出さない", async ({ page }) => {
  await login(page, await createUser("es5"));
  await createAccount(page);
  await page.goto("/settings");
  const acc = page.getByTestId("account-row").filter({ hasText: "財布" });
  await expect(acc).not.toContainText("JPY");
  await acc.getByRole("button", { name: "名前を変える: 財布" }).click();
  // 名前を変えている間、行は入力欄になる（行の文字に「財布」が無くなる）ので、欄の名前で探す
  const accInput = page.getByLabel("財布 の新しい名前");
  await accInput.fill("お財布");
  await page.getByTestId("account-row").filter({ has: accInput }).getByRole("button", { name: "保存" }).click();
  await expect(page.getByTestId("account-row").filter({ hasText: "お財布" })).toHaveCount(1);

  await page.getByRole("button", { name: "カテゴリ管理" }).click();
  const cat = page.getByTestId("category-row").filter({ hasText: "光熱" });
  await cat.getByRole("button", { name: "名前を変える: 光熱" }).click();
  const catInput = page.getByLabel("光熱 の新しい名前");
  await catInput.fill("水道光熱");
  await page.getByTestId("category-row").filter({ has: catInput }).getByRole("button", { name: "保存" }).click();
  await expect(page.getByTestId("category-row").filter({ hasText: "水道光熱" })).toHaveCount(1);
  // デフォルトのカテゴリには「名前を変える」が無い
  await expect(page.getByTestId("category-row").filter({ hasText: "食費" }).getByRole("button", { name: /名前を変える/ })).toHaveCount(0);
});
