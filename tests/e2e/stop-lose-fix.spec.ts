/**
 * @file tests/e2e/stop-lose-fix.spec.ts
 * @description 家計簿の「止まる・消える・直せない」（mywork#1680 ③ KUP1〜KUP3）。スマホ幅 375px（playwright.config.ts）。
 * - K1 登録したて（口座 0）でも、手入力の画面を離れずに口座を作って最初の1件を保存できる（入れた金額は消えない）
 * - K1b 口座 0 でレシートの確認まで進んでも、その場で口座を作って保存できる
 * - K2 収支一覧の「×」: 44px・名前つき → 行が消えて「元に戻す」→ 戻すとサーバーにも残っている／戻さなければ数秒で消える
 * - K3 収支一覧の行を押すと中身入りの「取引を直す」→ 金額を直す → 一覧と月の合計に入る。中の「消す」も元に戻せる
 * - K4 カレンダーの日の明細でも、行を押して直す・「×」から元に戻す
 * 写真は E2E_SHOT_DIR を指定したときだけ撮る（PR の確認用）。
 */

import sharp from "sharp";
import { expect, test, type Page } from "@playwright/test";
import { createAccount, createUser, login, todayJst } from "./helpers";

const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SHOT_DIR}/${name}.png`, fullPage: true });
};

/** ログイン中の Cookie で取引を1件作る（今日・支出） */
async function addTx(page: Page, accountId: string, amount: number, note: string, categoryId?: string) {
  const res = await page.request.post("/api/v1/transactions", {
    data: { account_id: accountId, amount, type: "expense", transaction_date: todayJst(), note, source: "manual", category_id: categoryId },
  });
  expect(res.status()).toBe(201);
  return (await res.json()).data.id as string;
}

/** 今月の取引（サーバーの中身）を読む */
async function listTx(page: Page) {
  const [y, m] = todayJst().split("-").map(Number);
  const res = await page.request.get(`/api/v1/transactions?year=${y}&month=${m}`);
  expect(res.ok()).toBe(true);
  return (await res.json()).data as Array<{ id: string; amount: number; note: string | null; account: { name: string } }>;
}

test("K1 口座 0 の人が手入力の画面のまま口座を作って最初の1件を保存できる", async ({ page }) => {
  const user = await createUser("k1");
  await login(page, user);
  await page.goto("/entry");

  // 金額を先に入れる → 口座の欄は「作って使う」
  await page.getByLabel("金額（円）").fill("598");
  await expect(page.getByTestId("no-account")).toBeVisible();
  await shot(page, "k1-1-no-account");

  // 口座が無いまま保存 → ブラウザの吹き出しではなく日本語の文
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("口座を選んでください")).toBeVisible();

  // 1タップで作る → 選ばれた状態・金額は残っている
  await page.getByRole("button", { name: "「財布（現金）」を作って使う" }).click();
  await expect(page.getByLabel("口座 *")).toHaveValue(/.+/);
  await expect(page.getByLabel("口座 *").locator("option:checked")).toHaveText("財布（現金）");
  await expect(page.getByLabel("金額（円）")).toHaveValue("598");
  await shot(page, "k1-2-account-created");

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("保存しました。")).toBeVisible();

  const txs = await listTx(page);
  expect(txs).toHaveLength(1);
  expect(Number(txs[0].amount)).toBe(598);
  expect(txs[0].account.name).toBe("財布（現金）");

  // 「続けて入力」: 口座が1つなので最初から選ばれている
  await page.getByRole("button", { name: "続けて入力" }).click();
  await expect(page.getByLabel("口座 *").locator("option:checked")).toHaveText("財布（現金）");
});

test("K1b 口座 0 でもレシートの確認の画面で口座を作って保存できる", async ({ page }) => {
  const user = await createUser("k1b");
  await login(page, user);
  await page.goto("/receipts/new");
  await page.getByLabel("上の内容に同意します").check();
  await page.getByRole("button", { name: "同意して始める" }).click();
  // 読み取りはモック。写真は小さな白い JPEG
  const jpeg = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#fff" } }).jpeg().toBuffer();
  await page.getByLabel("レシートの写真").setInputFiles({ name: "receipt.jpg", mimeType: "image/jpeg", buffer: jpeg });
  await expect(page.getByLabel("店名")).toHaveValue(/.+/);
  await page.locator("#rc-date").fill(todayJst());
  await expect(page.getByTestId("no-account")).toBeVisible();
  await page.getByRole("button", { name: "「財布（現金）」を作って使う" }).click();
  await expect(page.locator("#rc-account option:checked")).toHaveText("財布（現金）");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("保存しました")).toBeVisible();
  expect((await listTx(page)).length).toBeGreaterThan(0);
});

test("K2 収支一覧の「×」は押しやすく、押しても数秒は元に戻せる", async ({ page }) => {
  const user = await createUser("k2");
  await login(page, user);
  const acc = await createAccount(page);
  await addTx(page, acc, 1234, "昼ごはん");
  await addTx(page, acc, 500, "コーヒー");
  await page.goto("/transactions");
  await expect(page.getByTestId("tx-row")).toHaveCount(2);

  // 押す所は 44px 以上・読み上げの名前つき
  const del = page.getByRole("button", { name: "削除: 昼ごはん" });
  const box = await del.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);

  // 押す → 行は消えて「元に戻す」 → 戻す → 行が戻り、サーバーにも残っている
  await del.click();
  await expect(page.getByTestId("tx-row")).toHaveCount(1);
  await expect(page.getByTestId("undo-toast")).toContainText("「昼ごはん −¥1,234」を消しました");
  await shot(page, "k2-1-undo-toast");
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(page.getByTestId("tx-row")).toHaveCount(2);
  await page.waitForTimeout(7000);
  expect((await listTx(page)).map((t) => t.note).sort()).toEqual(["コーヒー", "昼ごはん"]);

  // 戻さなければ数秒で消える（合計からも抜ける）
  await page.getByRole("button", { name: "削除: コーヒー" }).click();
  await expect(page.getByTestId("undo-toast")).toBeVisible();
  await expect(page.getByTestId("undo-toast")).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(async () => (await listTx(page)).map((t) => t.note)).toEqual(["昼ごはん"]);
  await expect(page.getByText("支出 -¥1,234")).toBeVisible();

  // 「元に戻す」の間に画面を離れたら、待たずに消える（「消した」のに残る、を作らない）
  // （閉じる時の送信が届かなくても、次に開いたページで控えから送り切る＝PendingDeleteFlusher）
  await page.getByRole("button", { name: "削除: 昼ごはん" }).click();
  await page.goto("/start");
  await expect.poll(async () => (await listTx(page)).length).toBe(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("kakebo.pendingDeletes"))).toBeNull();
});

test("K3 収支一覧の行を押すと中身入りで直せる・中から消しても元に戻せる", async ({ page }) => {
  const user = await createUser("k3");
  await login(page, user);
  const acc = await createAccount(page);
  await createAccount(page, "カード");
  const cats = (await (await page.request.get("/api/v1/categories?type=expense")).json()).data as Array<{ id: string; name: string }>;
  const food = cats.find((c) => c.name === "食費")!;
  await addTx(page, acc, 1234, "昼ごはん", food.id);
  await page.goto("/transactions");

  // 行を押す（名前ではなく金額の所を押しても開く）
  await page.getByTestId("tx-row").getByText("-¥1,234").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("取引を直す")).toBeVisible();
  await expect(dialog.getByLabel("金額（円）")).toHaveValue("1234");
  await expect(dialog.getByLabel("メモ")).toHaveValue("昼ごはん");
  await expect(dialog.getByLabel("口座 *").locator("option:checked")).toHaveText("財布");
  await expect(dialog.getByLabel("カテゴリ").locator("option:checked")).toHaveText("食費");
  await shot(page, "k3-1-edit");

  await dialog.getByLabel("金額（円）").fill("1243");
  await dialog.getByLabel("口座 *").selectOption({ label: "カード" });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("支出 -¥1,243")).toBeVisible();
  const [t] = await listTx(page);
  expect(Number(t.amount)).toBe(1243);
  expect(t.account.name).toBe("カード");
  expect((t as unknown as { category: { name: string } }).category.name).toBe("食費"); // 直しても未分類にならない

  // 中の「この取引を消す」→ 閉じて「元に戻す」→ 戻す
  await page.getByRole("button", { name: "直す: 昼ごはん" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "この取引を消す" }).click();
  await expect(page.getByTestId("tx-row")).toHaveCount(0);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(page.getByTestId("tx-row")).toHaveCount(1);
});

test("K4 カレンダーの日の明細でも、行を押して直せて「×」から元に戻せる", async ({ page }) => {
  const user = await createUser("k4");
  await login(page, user);
  const acc = await createAccount(page);
  await addTx(page, acc, 800, "パン");
  await page.goto("/calendar");
  await page.locator('button[aria-current="date"]').click();

  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "直す: パン" }).click();
  await expect(dialog.getByLabel("金額（円）")).toHaveValue("800");
  await dialog.getByLabel("金額（円）").fill("880");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "直す: パン" })).toContainText("¥880");

  await dialog.getByRole("button", { name: "削除: パン" }).click();
  await expect(dialog.getByTestId("day-tx-row")).toHaveCount(0);
  await expect(dialog.getByTestId("undo-toast")).toBeVisible();
  await shot(page, "k4-1-day-undo");
  await dialog.getByRole("button", { name: "元に戻す" }).click();
  await expect(dialog.getByTestId("day-tx-row")).toHaveCount(1);

  // 横にはみ出さない
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(Number((await listTx(page))[0].amount)).toBe(880);
});
