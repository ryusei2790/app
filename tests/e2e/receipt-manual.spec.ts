/**
 * @file tests/e2e/receipt-manual.spec.ts
 * @description レシートと手入力を速く確かに（mywork#1680 ⑤ KP1・KUP7・KUP6）。スマホ幅 375px（playwright.config.ts）。
 * - R1 手入力: 金額がいちばん上。保存すると「¥598 を食費で保存しました・12月の支出」→ そのまま次の1件が 金額＋保存 の2手
 *      （口座・カテゴリは残る）。「取り消す」で消えて中身がフォームに戻る。開き直すと前回の口座が選ばれている
 * - R2 レシートの確認: 写真が出て押すと大きくなる・前回の口座・品名と金額を直す・行を消す・足す・差の表示 → 保存した明細が直した中身
 * - R3 長いレシート（25行）: 開いたときから保存ボタンが見える（下に固定）・入力欄は 16px・金額の空いた行は保存前に止める
 * レシートの AI はモック（RECEIPT_PARSER=mock）。写真は E2E_SHOT_DIR を指定したときだけ撮る（PR の確認用）。
 */

import sharp from "sharp";
import { expect, test, type Page } from "@playwright/test";
import { createAccount, createUser, login, todayJst } from "./helpers";
import { toDraft } from "../../src/lib/receipt/schema";

const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SHOT_DIR}/${name}.png`, fullPage: true });
};

/** 今月の取引（サーバーの中身）を読む */
async function listTx(page: Page) {
  const [y, m] = todayJst().split("-").map(Number);
  const res = await page.request.get(`/api/v1/transactions?year=${y}&month=${m}`);
  expect(res.ok()).toBe(true);
  return (await res.json()).data as Array<{ id: string; amount: number; account: { name: string }; category: { name: string } | null }>;
}

const month = () => Number(todayJst().slice(5, 7));

test("R1 手入力: 保存の一言と月の合計 → 続けての1件は 金額＋保存 → 取り消す → 前回の口座", async ({ page }) => {
  const user = await createUser("r1");
  await login(page, user);
  await createAccount(page, "財布");
  await createAccount(page, "カード");
  await page.goto("/entry");

  // 金額がフォームのいちばん上の入力欄
  await expect(page.locator("form input, form select").first()).toHaveId("tx-amount");
  await page.getByLabel("金額（円）").fill("598");
  await page.getByLabel("カテゴリ").selectOption({ label: "食費" });
  await page.getByLabel("口座 *").selectOption({ label: "カード" });
  await page.getByRole("button", { name: "保存", exact: true }).click();

  await expect(page.getByText("¥598 を食費で保存しました（支出）")).toBeVisible();
  await expect(page.getByTestId("saved-month-total")).toHaveText(`${month()}月の支出 ¥598`);
  // 次の1件の形: 金額は空でカーソルがある・カテゴリと口座は残る
  await expect(page.getByLabel("金額（円）")).toHaveValue("");
  await expect(page.getByLabel("金額（円）")).toBeFocused();
  await expect(page.getByLabel("カテゴリ").locator("option:checked")).toHaveText("食費");
  await expect(page.getByLabel("口座 *").locator("option:checked")).toHaveText("カード");
  await shot(page, "r1-1-saved-next");

  // 続けて1件: 金額を入れて保存の 2手
  await page.getByLabel("金額（円）").fill("120");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("¥120 を食費で保存しました（支出）")).toBeVisible();
  await expect(page.getByTestId("saved-month-total")).toHaveText(`${month()}月の支出 ¥718`);
  expect((await listTx(page)).map((t) => Number(t.amount)).sort((a, b) => a - b)).toEqual([120, 598]);

  // 打ち間違いに気づいた → 取り消す → サーバーから消え、中身がフォームに戻る
  await page.getByRole("button", { name: "取り消す" }).click();
  await expect(page.getByText("取り消しました。")).toBeVisible();
  await expect(page.getByLabel("金額（円）")).toHaveValue("120");
  await expect(page.getByLabel("口座 *").locator("option:checked")).toHaveText("カード");
  await expect.poll(async () => (await listTx(page)).map((t) => Number(t.amount))).toEqual([598]);
  await shot(page, "r1-2-undone");

  // 開き直すと前回の口座（カード）が選ばれている（口座が2つでも毎回選ばなくてよい）
  await page.goto("/entry");
  await expect(page.getByLabel("口座 *").locator("option:checked")).toHaveText("カード");
});

async function openReceipt(page: Page, name: string, aiResult?: unknown) {
  const user = await createUser(name);
  await login(page, user);
  await createAccount(page, "財布");
  const card = await createAccount(page, "カード");
  if (aiResult) {
    await page.route("**/api/v1/receipts/parse", async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      json.data.draft = toDraft(JSON.stringify(aiResult), todayJst());
      await route.fulfill({ response: res, json });
    });
  }
  await page.goto("/receipts/new");
  // 前回の口座（この端末の控え）= カード
  await page.evaluate((id) => localStorage.setItem("kakebo.lastAccountId", id), card);
  await page.getByLabel("上の内容に同意します").check();
  await page.getByRole("button", { name: "同意して始める" }).click();
  const photo = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#fff" } }).jpeg().toBuffer();
  await page.getByLabel("レシートの写真").setInputFiles({ name: "receipt.jpg", mimeType: "image/jpeg", buffer: photo });
  await expect(page.getByLabel("店名")).toHaveValue(/.+/);
}

test("R2 レシートの確認: 写真・前回の口座・明細の品名と金額を直す・行を消す/足す・差 → 直した中身で保存", async ({ page }) => {
  await openReceipt(page, "r2");
  await page.locator("#rc-date").fill(todayJst());

  // 写真が出て、押すと大きくなる
  const photo = page.getByAltText("撮ったレシートの写真");
  await expect(photo).toBeVisible();
  const small = (await photo.boundingBox())!.height;
  await page.getByRole("button", { name: "撮った写真を大きく見る" }).click();
  await expect(page.getByRole("button", { name: "写真を小さくする" })).toHaveAttribute("aria-expanded", "true");
  expect((await photo.boundingBox())!.height).toBeGreaterThan(small * 2);
  await page.getByRole("button", { name: "写真を小さくする" }).click();

  // 前回の口座
  await expect(page.locator("#rc-account option:checked")).toHaveText("カード");
  // 読み取りどおりなら一致
  await expect(page.getByLabel("明細と合計の差")).toContainText("明細の合計と合計が一致しています");
  await shot(page, "r2-1-review");

  // からあげクンを読み違えた想定: 金額 238 → 208 にすると差 ¥30 が出る（下の固定の欄にも）
  await page.getByLabel("2行目の金額").fill("208");
  await expect(page.getByLabel("明細と合計の差")).toContainText("明細が ¥30 足りません");
  await expect(page.getByTestId("sticky-diff")).toHaveText("明細と合計の差 ¥30（明細が足りない）");
  await page.getByLabel("2行目の金額").fill("238");
  await expect(page.getByTestId("sticky-diff")).toHaveCount(0);

  // 品名を直す・3行目（お茶）を消して、正しい品を足して日用品に
  await page.getByLabel("1行目の品名").fill("おにぎり 紅鮭");
  await page.getByRole("button", { name: "3行目（お茶 500ml）を消す" }).click();
  await expect(page.getByLabel("明細と合計の差")).toContainText("明細が ¥200 足りません");
  await page.getByRole("button", { name: "＋ 行を足す" }).click();
  await page.getByLabel("3行目の品名").fill("ティッシュ");
  await page.getByLabel("3行目の金額").fill("200");
  await page.getByLabel("ティッシュ のカテゴリ").selectOption({ label: "日用品" });
  await expect(page.getByLabel("明細と合計の差")).toContainText("一致しています");
  await expect(page.getByLabel("保存される取引")).toHaveText(/食費 ¥398 \/ 日用品 ¥200 の 2 件/);
  await shot(page, "r2-2-edited");

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("ファミリーマート 青山店 ¥598 を保存しました（食費 ¥398・日用品 ¥200）")).toBeVisible();
  await expect(page.getByTestId("saved-month-total")).toHaveText(`${month()}月の支出 ¥598`);
  await shot(page, "r2-3-saved");

  const txs = await listTx(page);
  expect(txs.map((t) => [Number(t.amount), t.category?.name, t.account.name]).sort()).toEqual([
    [200, "日用品", "カード"],
    [398, "食費", "カード"],
  ]);
  // 保存された明細（バックアップの完全形式で読む）は直した中身
  const backup = await (await page.request.get("/api/v1/export?format=full-json")).json();
  const items = backup.data.receipts[0].items as Array<{ name: string; amount: number }>;
  expect(items.map((i) => [i.name, i.amount])).toEqual([
    ["おにぎり 紅鮭", 160],
    ["からあげクン", 238],
    ["ティッシュ", 200],
  ]);
});

/** 25行の長いレシート（作り物） */
function longReceipt() {
  const items = Array.from({ length: 25 }, (_, i) => ({
    name: `品物 ${i + 1}`,
    quantity: 1,
    amount: 100,
    unit_price: null,
    tax_rate: 8,
    tax_included: false,
    category: "食費",
  }));
  return {
    is_receipt: true,
    currency: "JPY",
    language: "ja",
    merchant: "スーパー 長い店",
    purchased_at: todayJst(),
    subtotal: 2500,
    total: 2500,
    tax_mode: "inclusive",
    tax_lines: [],
    items,
  };
}

test("R3 長いレシート: 開いたときから保存が見える・入力欄 16px・金額の空いた行は保存前に止める", async ({ page }) => {
  await openReceipt(page, "r3", longReceipt());
  await expect(page.getByLabel("25行目の品名")).toHaveValue("品物 25");
  await expect(page.getByRole("button", { name: "保存", exact: true })).toBeInViewport();
  await shot(page, "r3-1-long-top");

  // 入力欄の文字（明細・合計・店名）は 16px 以上
  for (const sel of ["#rc-merchant", "#rc-total", "#rc-account"]) {
    expect(await page.locator(sel).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  }
  for (const label of ["1行目の品名", "1行目の金額", "品物 1 のカテゴリ"]) {
    expect(await page.getByLabel(label, { exact: true }).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  }

  // 行を足して金額を空のまま保存 → 何行目かを日本語で出して止める（送らない）
  await page.getByRole("button", { name: "＋ 行を足す" }).click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "明細の 26 行目の金額を、整数の円で入れてください" })).toBeVisible();
  expect(await listTx(page)).toHaveLength(0);

  // 横にはみ出さない
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
