/**
 * @file tests/e2e/receipt-duplicate.spec.ts
 * @description レシートの重複確認（mywork#1846）。スマホ幅 375px（playwright.config.ts）、レシートの AI はモック（RECEIPT_PARSER=mock）。
 * - D1 1枚: 同じレシートを2回読んで保存 → 確認が出る（入れない → 取引は増えない／それでも入れる → 増える）。最初の保存では確認が出ない（D2）
 * - D3 まとめて: 保存済みと同じ1枚＋互いに同じ2枚 → 確認に2件 → 外して保存（1件だけ保存・外した行に印）
 * - D4 まとめて: 同じ形で「全部保存」→ 全部入る
 * 写真は E2E_SHOT_DIR を指定したときだけ撮る（PR の確認用）。
 */

import sharp from "sharp";
import { expect, test, type Page } from "@playwright/test";
import { createAccount, createUser, login, todayJst } from "./helpers";
import { toDraft } from "../../src/lib/receipt/schema";

const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SHOT_DIR}/${name}.png`, fullPage: true });
};

async function listTx(page: Page) {
  const [y, m] = todayJst().split("-").map(Number);
  const res = await page.request.get(`/api/v1/transactions?year=${y}&month=${m}`);
  expect(res.ok()).toBe(true);
  return (await res.json()).data as Array<{ amount: number; note: string | null }>;
}

/** 作り物のレシート（店名と合計だけ変える。日付は今日） */
function receipt(merchant: string, total: number) {
  return {
    is_receipt: true,
    currency: "JPY",
    language: "ja",
    merchant,
    purchased_at: todayJst(),
    subtotal: total,
    total,
    tax_mode: "inclusive",
    tax_lines: [],
    items: [{ name: "品物", quantity: 1, unit_price: null, amount: total, tax_rate: 8, category: "食費" }],
  };
}

const photo = (i = 0) =>
  sharp({ create: { width: 600, height: 800, channels: 3, background: { r: 255, g: 255 - i * 20, b: 230 } } }).jpeg().toBuffer();

/** 読み取りの API を、呼び出しの順に作り物のレシートへ差し替える（あとから足したものが優先される） */
async function routeParse(page: Page, plan: ReturnType<typeof receipt>[]) {
  let n = 0;
  await page.route("**/api/v1/receipts/parse", async (route) => {
    const step = plan[n++] ?? plan[plan.length - 1];
    const res = await route.fetch();
    const json = await res.json();
    json.data.draft = toDraft(JSON.stringify(step), todayJst());
    await route.fulfill({ response: res, json });
  });
}

async function start(page: Page, name: string) {
  const user = await createUser(name);
  await login(page, user);
  await createAccount(page, "財布");
  await page.goto("/receipts/new");
  await page.getByLabel("上の内容に同意します").check();
  await page.getByRole("button", { name: "同意して始める" }).click();
}

/** 1枚の流れで、同じモックのレシート（八百屋 青山 ¥300）を読む */
async function readOne(page: Page) {
  await page.getByLabel("レシートの写真", { exact: true }).setInputFiles({ name: "receipt.jpg", mimeType: "image/jpeg", buffer: await photo() });
  await expect(page.getByLabel("店名")).toHaveValue("八百屋 青山");
}

const heading = (page: Page) => page.getByRole("heading", { name: "同じレシートがもう入っているかもしれません" });

test("D1・D2 1枚: 初めては確認なし → 同じものを読むと確認 → 入れない → それでも入れる", async ({ page }) => {
  await start(page, "d1");
  await routeParse(page, [receipt("八百屋 青山", 300)]);

  // D2 初めてのレシートでは確認が出ない
  await readOne(page);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("八百屋 青山 ¥300 を保存しました")).toBeVisible();
  await expect(page.getByRole("heading", { name: /同じレシート/ })).toHaveCount(0);
  expect(await listTx(page)).toHaveLength(1);

  // 同じものをもう一度読んで保存 → 確認
  await page.getByRole("button", { name: "続けて読む" }).click();
  await readOne(page);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(heading(page)).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveAttribute("aria-modal", "true");
  await expect(page.getByTestId("dup-candidate")).toHaveCount(1);
  await expect(page.getByTestId("dup-candidate")).toContainText("八百屋 青山 ¥300（レシート・");
  await expect(page.getByTestId("dup-candidate")).toContainText("店名も同じ");
  await expect(page.getByTestId("dup-candidate")).toContainText("明細も同じ");
  await expect(page.getByRole("button", { name: "入れない" })).toBeFocused();
  await shot(page, "dup-1-confirm");
  if (process.env.E2E_SHOT_DIR) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot(page, "dup-1-confirm-1440");
    await page.setViewportSize({ width: 375, height: 812 });
  }

  // 入れない → 取引は増えない・保存しませんでした
  await page.getByRole("button", { name: "入れない" }).click();
  await expect(heading(page)).toHaveCount(0);
  await expect(page.getByTestId("dup-declined")).toContainText("保存しませんでした。同じものは収支一覧で確かめられます");
  await expect(page.getByRole("link", { name: "収支一覧へ" })).toBeVisible();
  expect(await listTx(page)).toHaveLength(1);
  await shot(page, "dup-2-declined");

  // もう一度保存 → また確認 → それでも入れる → 保存される
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(heading(page)).toBeVisible();
  await page.getByRole("button", { name: "それでも入れる" }).click();
  await expect(page.getByText("八百屋 青山 ¥300 を保存しました")).toBeVisible();
  expect(await listTx(page)).toHaveLength(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("D1b Esc は「入れない」", async ({ page }) => {
  await start(page, "d1b");
  await routeParse(page, [receipt("八百屋 青山", 300)]);
  await readOne(page);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("八百屋 青山 ¥300 を保存しました")).toBeVisible();
  await page.getByRole("button", { name: "続けて読む" }).click();
  await readOne(page);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(heading(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(heading(page)).toHaveCount(0);
  await expect(page.getByTestId("dup-declined")).toBeVisible();
  expect(await listTx(page)).toHaveLength(1);
});

/** まとめて: 先に1枚（八百屋 青山 ¥300）を保存 → 3枚選ぶ（1枚は保存済みと同じ・2枚は互いに同じ日付×合計） */
async function batchSetup(page: Page, name: string) {
  await start(page, name);
  await routeParse(page, [receipt("八百屋 青山", 300)]);
  await readOne(page);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("八百屋 青山 ¥300 を保存しました")).toBeVisible();
  await page.getByRole("button", { name: "続けて読む" }).click();
  await routeParse(page, [receipt("八百屋 青山", 300), receipt("パン屋", 450), receipt("パン屋 表参道", 450)]);
  await page.getByLabel("レシート写真をまとめて選ぶ").setInputFiles([
    { name: "a.jpg", mimeType: "image/jpeg", buffer: await photo(0) },
    { name: "b.jpg", mimeType: "image/jpeg", buffer: await photo(1) },
    { name: "c.jpg", mimeType: "image/jpeg", buffer: await photo(2) },
  ]);
  await expect(page.getByTestId("batch-ready")).toContainText("3枚を読みました");
  await page.getByRole("button", { name: "まとめて保存（3件）" }).click();
  await expect(page.getByRole("heading", { name: "同じものがもう入っているかもしれません（2件）" })).toBeVisible();
}

test("D3 まとめて: 確認に2件 → 重なりそうな行を外して保存（1件）", async ({ page }) => {
  await batchSetup(page, "d3");
  await expect(page.getByTestId("dup-hit")).toHaveCount(2);
  await expect(page.getByTestId("dup-confirm")).toContainText("もう入っているもの: ");
  await expect(page.getByTestId("dup-confirm")).toContainText("この一覧の");
  await expect(page.getByRole("button", { name: "全部保存（3件）" })).toBeVisible();
  await expect(page.getByRole("button", { name: "やめる" })).toBeVisible();
  await shot(page, "dup-3-batch-confirm");

  await page.getByRole("button", { name: "重なりそうな 2件を外して保存（1件）" }).click();
  await expect(page.getByTestId("batch-saved")).toContainText("1件 ¥450 を保存しました");
  await expect(page.getByTestId("batch-dup-mark")).toHaveCount(2);
  await expect(page.getByTestId("batch-dup-mark").first()).toContainText("⚠️ 同じものがあるかも: ");
  await expect(page.getByTestId("batch-dup-mark").first()).toContainText("（外しました）");
  await shot(page, "dup-4-batch-excluded");
  expect((await listTx(page)).map((t) => Number(t.amount)).sort()).toEqual([300, 450]);
});

test("D4 まとめて: 全部保存 → 全部入る", async ({ page }) => {
  await batchSetup(page, "d4");
  await page.getByRole("button", { name: "全部保存（3件）" }).click();
  await expect(page.getByTestId("batch-saved")).toContainText("3件 ¥1,200 を保存しました");
  expect((await listTx(page)).map((t) => Number(t.amount)).sort()).toEqual([300, 300, 450, 450]);
});

test("D5 まとめて: やめる → 何も保存せず、当たった行に印が残る", async ({ page }) => {
  await batchSetup(page, "d5");
  await page.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByRole("heading", { name: /同じものがもう入って/ })).toHaveCount(0);
  await expect(page.getByTestId("batch-dup-mark")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "まとめて保存（3件）" })).toBeVisible();
  expect(await listTx(page)).toHaveLength(1);
});
