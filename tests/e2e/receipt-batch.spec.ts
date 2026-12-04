/**
 * @file tests/e2e/receipt-batch.spec.ts
 * @description 写真からまとめて取り込む（mywork#1703。選択 1 B・2 B・3 A・4 B・5 A）。スマホ幅 375px（playwright.config.ts）。
 * - M1 3枚選ぶ → 全部読む（1枚は失敗）→ 一覧 → 1枚を開いて直す → 1枚の✓を外す → 失敗した1枚をもう一度読む
 *      → まとめて保存（3件）→ まとめ。保存した中身と、外した1枚が保存されていないこと
 * - M2 残り回数より多く選ぶ（一般の利用者は1日5枚）→ 先頭5枚だけ読み、外した枚数を知らせる
 * - M3 読めなかった写真: 手入力する（写真を見ながら）→ 一覧に入る／捨てる → 消える。店名の無い行は保存できない
 * - 「📷 撮る（1枚）」は今のまま（受け付けは1枚・カメラ指定あり）、まとめての入力欄は複数可・カメラ指定なし
 * レシートの AI はモック（RECEIPT_PARSER=mock）。失敗は page.route で 503 を返して作る（サーバーには届かない＝回数は減らない）。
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
  return (await res.json()).data as Array<{ amount: number; note: string | null; account: { name: string }; category: { name: string } | null }>;
}

/** 作り物のレシート（店名と合計だけ変える） */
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

/** 色の違う写真（同じ写真に見えないように） */
const photos = (n: number) =>
  Promise.all(
    Array.from({ length: n }, async (_, i) => ({
      name: `receipt-${i + 1}.jpg`,
      mimeType: "image/jpeg",
      buffer: await sharp({ create: { width: 600, height: 800, channels: 3, background: { r: 255, g: 255 - i * 20, b: 230 } } })
        .jpeg()
        .toBuffer(),
    }))
  );

/**
 * 読み取りの API を差し替える。plan[n] が n 回目の呼び出し:
 *   - オブジェクト → サーバーで読んだ（回数を使う）うえで、下書きをその中身に差し替える
 *   - "fail" → サーバーに送らず 503（読めなかった・回数は減らない）
 */
async function routeParse(page: Page, plan: Array<ReturnType<typeof receipt> | "fail">) {
  let n = 0;
  await page.route("**/api/v1/receipts/parse", async (route) => {
    const step = plan[n++] ?? plan[plan.length - 1];
    if (step === "fail") {
      await route.fulfill({
        status: 503,
        json: { error: { code: "AI_UNAVAILABLE", message: "レシートを読み取れませんでした（回数は減っていません）。時間をおいて試すか、手入力なら今すぐ登録できます。" } },
      });
      return;
    }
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

const rows = (page: Page) => page.getByTestId("batch-row");

test("M0 ボタンは2つ: 撮る（1枚・カメラ）と写真からまとめて（複数・カメラ指定なし）", async ({ page }) => {
  await start(page, "m0");
  const one = page.getByLabel("レシートの写真", { exact: true });
  const many = page.getByLabel("レシート写真をまとめて選ぶ");
  await expect(one).toHaveAttribute("capture", "environment");
  await expect(one).not.toHaveAttribute("multiple", /.*/);
  await expect(many).toHaveAttribute("multiple", /.*/);
  await expect(many).not.toHaveAttribute("capture", /.*/);
  await expect(page.getByText("写真からまとめて選ぶ")).toBeVisible();
  await shot(page, "m0-capture");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("M1 3枚 → 全部読む（1枚失敗）→ 一覧で直す・外す・読み直す → まとめて保存", async ({ page }) => {
  await start(page, "m1");
  await routeParse(page, [receipt("八百屋 青山", 300), receipt("パン屋 表参道", 450), "fail", receipt("本屋 渋谷", 1200)]);
  await page.getByLabel("レシート写真をまとめて選ぶ").setInputFiles(await photos(3));

  // 先に全部読む: 読み終わるまで保存は押せない（進み具合が出る）
  await expect(page.getByTestId("batch-ready")).toContainText("2枚を読みました");
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByText("読めなかった写真（1枚）")).toBeVisible();
  await expect(page.getByTestId("batch-failed")).toContainText("レシートを読み取れませんでした（回数は減っていません）");
  await expect(page.getByText("読んだ枚数は回数に数えます（保存しなかった分も）")).toBeVisible();
  await expect(page.getByRole("button", { name: "まとめて保存（2件）" })).toBeEnabled();
  await shot(page, "m1-1-list");

  // 1枚を開いて直す（店名と合計）→「この内容にする」で一覧に戻る
  await page.getByRole("button", { name: "八百屋 青山 を開いて直す" }).click();
  await expect(page.getByAltText("撮ったレシートの写真")).toBeVisible();
  await expect(page.getByRole("button", { name: "一覧に戻る" })).toBeVisible();
  await page.getByLabel("店名").fill("八百屋 青山店");
  await page.getByLabel("合計（円）").fill("320");
  await page.getByLabel("1行目の金額").fill("320");
  await shot(page, "m1-2-edit");
  await page.getByRole("button", { name: "この内容にする" }).click();
  await expect(rows(page).filter({ hasText: "八百屋 青山店" })).toContainText("¥320");

  // パン屋は保存しない（✓を外す）
  await page.getByLabel("パン屋 表参道 を保存する").uncheck();
  await expect(page.getByRole("button", { name: "まとめて保存（1件）" })).toBeVisible();

  // 読めなかった1枚をもう一度読む → 一覧に入る
  await page.getByRole("button", { name: "もう一度読む" }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole("region", { name: "読めなかった写真" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "まとめて保存（2件）" })).toBeEnabled();

  await page.getByRole("button", { name: "まとめて保存（2件）" }).click();
  await expect(page.getByTestId("batch-saved")).toContainText("2件 ¥1,520 を保存しました");
  await expect(page.getByTestId("saved-month-total")).toHaveText(`${Number(todayJst().slice(5, 7))}月の支出 ¥1,520`);
  await expect(rows(page).filter({ hasText: "保存しました" })).toHaveCount(2);
  await shot(page, "m1-3-saved");

  const txs = await listTx(page);
  expect(txs.map((t) => [t.note, Number(t.amount), t.account.name, t.category?.name]).sort()).toEqual([
    ["八百屋 青山店", 320, "財布", "食費"],
    ["本屋 渋谷", 1200, "財布", "食費"],
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("M2 残り回数（1日5枚）より多く選ぶ → 先頭5枚だけ読み、外した枚数を知らせる", async ({ page }) => {
  await start(page, "m2");
  await expect(page.getByTestId("receipt-remaining")).toHaveText("今日あと 5 枚 ／ 今月あと 30 枚");
  await page.getByLabel("レシート写真をまとめて選ぶ").setInputFiles(await photos(7));
  await expect(page.getByTestId("batch-cap")).toHaveText("今日はあと5枚まで読めます。選んだ7枚のうち先頭の5枚を読み、2枚を外しました。");
  await expect(page.getByTestId("batch-ready")).toContainText("5枚を読みました");
  await expect(rows(page)).toHaveCount(5);
  await shot(page, "m2-cap");
});

test("M3 読めなかった写真: 手入力する → 一覧に入る／捨てる → 消える。店名の無い行は保存できない", async ({ page }) => {
  await start(page, "m3");
  await routeParse(page, ["fail", "fail", { ...receipt("", 500), merchant: null } as unknown as ReturnType<typeof receipt>]);
  await page.getByLabel("レシート写真をまとめて選ぶ").setInputFiles(await photos(3));
  await expect(page.getByText("読めなかった写真（2枚）")).toBeVisible();
  await expect(rows(page)).toHaveCount(1);

  // 店名が読めなかった行は「要確認」で✓を付けられない → 保存ボタンは出ない
  await expect(rows(page).first()).toContainText("要確認: 店名を入れてください");
  await expect(rows(page).first().getByRole("checkbox")).toBeDisabled();
  await expect(page.getByRole("button", { name: /まとめて保存/ })).toHaveCount(0);
  await shot(page, "m3-1-failed");

  // 1枚目: 手入力（写真を見ながら）
  await page.getByRole("button", { name: "手入力する" }).first().click();
  await expect(page.getByAltText("撮ったレシートの写真")).toBeVisible();
  await page.getByLabel("店名").fill("八百屋");
  await page.locator("#rc-date").fill(todayJst());
  await page.getByLabel("合計（円）").fill("380");
  await page.getByRole("button", { name: "この内容にする" }).click();
  await expect(rows(page).filter({ hasText: "八百屋" })).toContainText("¥380");

  // 2枚目: 捨てる
  await page.getByRole("button", { name: "捨てる" }).click();
  await expect(page.getByRole("region", { name: "読めなかった写真" })).toHaveCount(0);

  await page.getByRole("button", { name: "まとめて保存（1件）" }).click();
  await expect(page.getByTestId("batch-saved")).toContainText("1件 ¥380 を保存しました");
  expect((await listTx(page)).map((t) => [t.note, Number(t.amount)])).toEqual([["八百屋", 380]]);
});
