/**
 * @file tests/e2e/home-month.spec.ts
 * @description ホームに今月の数字と案内（mywork#1680 ⑦ KUP5・KUP8・KUP9・KUP13）。スマホ幅 375px（playwright.config.ts）。
 * - HM1 ホーム: 記録0件は「まず1件」→ 1件入れると今月の支出（開くだけ・0手）→「目標 まだ決めていません → 決める」→
 *       決算の画面で欄が開いた状態 → 金額を入れて保存 → ホームに目標と残り。支出を押すとカレンダーで同じ数字。標準3つはそのまま
 * - HM2 カレンダー: 5桁以上の金額がマスに収まる（「7.4万」「+125万」）・読み上げ名は正確な額・上の合計は3列で1行
 * - HM3 先月の決算がまだ → ホームで知らせ → 押すと先月を選んだ決算の画面
 * - HM4 案内チャット: 下のタブは「案内」・返事の下に画面のボタン（アプリの外の URL は描かない）→ 質問して集計がすぐ答える
 * - HM5 拡張機能を「追加」した直後に「開く」
 * チャットの AI は呼ばない（/api/v1/chat を page.route で差し替え。サーバーの show_screen は単体テスト M7）。
 * 写真は E2E_SHOT_DIR を指定したときだけ撮る（PR の確認用）。
 */

import { expect, test, type Page } from "@playwright/test";
import { createAccount, createUser, login, todayJst } from "./helpers";

const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SHOT_DIR}/${name}.png`, fullPage: true });
};

/** 横にはみ出していないか（375px） */
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
}

async function categoryId(page: Page, name: string) {
  const cats = (await (await page.request.get("/api/v1/categories?type=expense")).json()).data as Array<{ id: string; name: string }>;
  return cats.find((c) => c.name === name)!.id;
}

async function addTx(page: Page, d: { accountId: string; amount: number; type?: "expense" | "income"; date?: string; categoryId?: string | null }) {
  const res = await page.request.post("/api/v1/transactions", {
    data: {
      account_id: d.accountId,
      amount: d.amount,
      type: d.type ?? "expense",
      transaction_date: d.date ?? todayJst(),
      source: "manual",
      category_id: d.categoryId ?? null,
    },
  });
  expect(res.status()).toBe(201);
}

/** "YYYY-MM" の前の月 */
function prevMonth(m: string) {
  const [y, mm] = m.split("-").map(Number);
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, "0")}`;
}

const monthNo = () => Number(todayJst().slice(5, 7));

test("HM1 ホームに今月の数字 → 目標を決める → 支出を押すとカレンダーで同じ数字", async ({ page }) => {
  await login(page, await createUser("hm1"));
  await page.goto("/start");

  // 記録0件: 数字の代わりに「まず1件」。標準3つ（手入力・レシート・今月の決算）は変わらず出る
  const card = page.getByTestId("home-month");
  await expect(card.getByTestId("home-month-empty")).toContainText("まず1件入れてみましょう");
  await expect(page.getByTestId("standard-features").getByRole("link")).toHaveText([/手入力/, /レシート/, /今月の決算/]);
  await expect(card.getByTestId("home-month-review")).toHaveText(/要確認 0件/);
  await expect(card.getByTestId("home-month-closing")).toHaveText(/決算まで \d+日|今日が決算日/);
  await noOverflow(page);
  await shot(page, "hm1-1-home-empty");

  // 1件入れる（食費 7,654円）＋カテゴリの無い1件（要確認に数える）
  const acc = await createAccount(page, "財布");
  await addTx(page, { accountId: acc, amount: 7654, categoryId: await categoryId(page, "食費") });
  await addTx(page, { accountId: acc, amount: 1000, categoryId: null });
  await page.goto("/start");
  await expect(card.getByTestId("home-month-expense")).toContainText(`${monthNo()}月の支出（今日まで）`);
  await expect(card.getByTestId("home-month-expense")).toContainText("¥8,654");
  await expect(card.getByTestId("home-month-review")).toHaveText(/要確認 1件/);
  await shot(page, "hm1-2-home-numbers");

  // 目標の入口（KUP8）: ホームの「決める」→ 決算の画面で欄が開いた状態
  await card.getByTestId("home-month-goal-setup").click();
  await page.waitForURL(/\/closing\?goal=1$/);
  const panel = page.getByTestId("closing-this-goal");
  await expect(panel.getByRole("heading", { name: "🎯 今月の目標を決める" })).toBeVisible();
  await noOverflow(page);
  await shot(page, "hm1-3-closing-goal-open");
  await panel.getByLabel("今月の目標（円）").fill("20000");
  await panel.getByRole("button", { name: "この額にする" }).click();
  await expect(panel.getByText(`${todayJst().slice(0, 4)}年${monthNo()}月の目標を ¥20,000 にしました`)).toBeVisible();
  await expect(page.getByTestId("closing-goal-progress")).toContainText("この月の目標 ¥20,000");

  // ホーム: 目標と残り。入口の行は消える
  await page.goto("/start");
  await expect(card).toContainText("目標 ¥20,000");
  await expect(card.getByTestId("home-month-left")).toHaveText("あと ¥11,346");
  await expect(card.getByTestId("home-month-goal-setup")).toHaveCount(0);
  await expect(card.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "43");
  await noOverflow(page);
  // 押す所は 44px 以上
  for (const id of ["home-month-review", "home-month-closing"]) {
    expect((await card.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await shot(page, "hm1-4-home-goal");

  // 支出を押すとカレンダー（拡張機能に無くても開ける）。上の支出はホームと同じ数字
  await card.getByTestId("home-month-expense").click();
  await page.waitForURL(/\/calendar$/);
  await expect(page.getByTestId("calendar-sum-expense")).toHaveText("¥8,654");
});

test("HM2 カレンダーの金額がマスに収まる・上の合計は3列", async ({ page }) => {
  await login(page, await createUser("hm2"));
  const acc = await createAccount(page, "財布");
  await addTx(page, { accountId: acc, amount: 74_340, categoryId: await categoryId(page, "食費") });
  await addTx(page, { accountId: acc, amount: 1_247_756, type: "income" });
  // 書きにくい長さの金額を、今日と別の日に（今日が 1日・2日なら別の日に回す）
  const m = todayJst().slice(0, 7);
  const today = Number(todayJst().slice(8, 10));
  const [d1, d2] = [1, 2, 3, 4].filter((d) => d !== today);
  await addTx(page, { accountId: acc, amount: 9_999, date: `${m}-0${d1}` });
  await addTx(page, { accountId: acc, amount: 8_888, type: "income", date: `${m}-0${d1}` });
  await addTx(page, { accountId: acc, amount: 9_940_000, date: `${m}-0${d2}` });
  await addTx(page, { accountId: acc, amount: 96_000, type: "income", date: `${m}-0${d2}` });
  await page.goto("/calendar");

  // 読み上げ名（と長押しの名前）は正確な額
  const todayCell = page.getByRole("button", { name: `${monthNo()}月${today}日、支出 ¥74,340、収入 ¥1,247,756` });
  await expect(todayCell).toBeVisible();
  await expect(todayCell.getByTestId("calendar-day-expense")).toHaveText("7.4万");
  await expect(todayCell.getByTestId("calendar-day-income")).toHaveText("+125万");
  await expect(page.getByRole("button", { name: `${monthNo()}月${d1}日、支出 ¥9,999、収入 ¥8,888` }).getByTestId("calendar-day-income")).toHaveText("+8,888");
  await expect(page.getByRole("button", { name: `${monthNo()}月${d2}日、支出 ¥9,940,000、収入 ¥96,000` }).getByTestId("calendar-day-expense")).toHaveText("994万");
  // どのマスの金額も切れていない（中身の幅 ≦ 見える幅）
  const amounts = page.locator('[data-testid="calendar-day-expense"], [data-testid="calendar-day-income"]');
  await expect(amounts).toHaveCount(6);
  for (const el of await amounts.all()) {
    const { sw, cw, t } = await el.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth, t: e.textContent }));
    expect(sw, `マスの金額が切れている: ${t}`).toBeLessThanOrEqual(cw);
  }

  // 上の合計: 3列が1行に並び、どれも切れていない
  const cells = ["income", "expense", "balance"].map((k) => page.getByTestId(`calendar-sum-${k}`));
  // 上の合計は定期の見込み込みの定義（mywork#1898。この test は定期が無いので実績と同じ）。数字の中身はウィジェットと同じ関数なので、ここでは形だけ見る
  await expect(cells[0]).toHaveText(/^¥[\d,]+$/);
  await expect(cells[1]).toHaveText(/^¥[\d,]+$/);
  const ys = await Promise.all(cells.map(async (c) => (await c.boundingBox())!.y));
  expect(new Set(ys.map(Math.round)).size).toBe(1);
  for (const c of cells) {
    const { sw, cw } = await c.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
    expect(sw).toBeLessThanOrEqual(cw);
  }
  await noOverflow(page);
  await shot(page, "hm2-calendar");
});

test("HM3 先月の決算がまだ → ホームで知らせ → 先月を選んだ決算の画面", async ({ page }) => {
  await login(page, await createUser("hm3"));
  const acc = await createAccount(page, "財布");
  const prev = prevMonth(todayJst().slice(0, 7));
  await addTx(page, { accountId: acc, amount: 3000, date: `${prev}-10`, categoryId: await categoryId(page, "食費") });
  await page.goto("/start");
  const link = page.getByTestId("home-month-closing");
  await expect(link).toHaveText(/先月の決算がまだ/);
  await shot(page, "hm3-home-prev-pending");
  await link.click();
  await page.waitForURL(new RegExp(`/closing\\?month=${prev}$`));
  await expect(page.getByTestId("closing-month")).toHaveValue(prev);
  // 今月ではないので「今月の目標」の欄は出さない（先月の決算の下で「今月の目標を決める」）
  await expect(page.getByTestId("closing-this-goal")).toHaveCount(0);
  await expect(page.getByTestId("closing-goal")).toContainText("この結果から今月の目標を決める");

  // 今月の決算の画面の「今月の目標」の欄でも、先月を選ばずに先月の支出から候補が出る（KUP8）
  await page.goto("/closing");
  await page.getByTestId("closing-this-goal-open").click();
  const panel = page.getByTestId("closing-this-goal");
  const [py, pm] = prev.split("-");
  await expect(panel).toContainText(`先月（${py}年${Number(pm)}月）の支出は ¥3,000`);
  await panel.getByRole("button", { name: /同じくらい/ }).click();
  await expect(panel.getByText(/の目標を ¥3,000 にしました/)).toBeVisible();
  await expect(page.getByTestId("closing-goal-progress")).toContainText("この月の目標 ¥3,000");
});

test("HM4 案内チャット: タブは「案内」・画面のボタン → 質問して集計がすぐ答える", async ({ page }) => {
  await login(page, await createUser("hm4"));
  const acc = await createAccount(page, "財布");
  await addTx(page, { accountId: acc, amount: 598, categoryId: await categoryId(page, "食費") });
  const prev = prevMonth(todayJst().slice(0, 7));
  await page.route("**/api/v1/chat", async (route) => {
    await route.fulfill({
      json: {
        data: {
          reply: "下のボタンで開けます。",
          changes: [],
          previous: null,
          links: [
            { href: `/closing?month=${prev}`, label: "🧾 先月の決算を開く" },
            { href: `/ask?q=${encodeURIComponent("今月の食費は？")}`, label: "🔎 「今月の食費は？」を集計する" },
            { href: "https://evil.example/", label: "外のリンク" },
            { href: "//evil.example/", label: "外のリンク2" },
          ],
        },
      },
    });
  });
  await page.goto("/start");
  const tab = page.getByTestId("tab-bar").getByRole("link", { name: "案内" });
  await expect(tab).toBeVisible();
  await tab.click();
  await page.waitForURL(/\/chat$/);
  await expect(page.getByRole("heading", { name: "💬 案内チャット" })).toBeVisible();
  await page.getByRole("button", { name: "今月の食費は？" }).click();

  const links = page.getByTestId("chat-links").last().getByRole("link");
  await expect(links).toHaveText([/先月の決算を開く/, /「今月の食費は？」を集計する/]);
  await noOverflow(page);
  await shot(page, "hm4-1-chat-links");
  await links.nth(1).click();
  await page.waitForURL(/\/ask\?q=/);
  // 開いたらすぐ答えが出る（押す手は 0）
  await expect(page.getByText("598円").first()).toBeVisible();
  await shot(page, "hm4-2-ask-answer");
});

test("HM5 拡張機能を「追加」した直後に「開く」", async ({ page }) => {
  await login(page, await createUser("hm5"));
  await page.goto("/extensions");
  const row = page.getByTestId("extensions-off").getByRole("listitem").filter({ hasText: "カレンダー" });
  await row.getByRole("button", { name: "追加" }).click();
  const added = page.getByTestId("extensions-added");
  await expect(added).toContainText("カレンダーをメニューに追加しました");
  await shot(page, "hm5-extensions-added");
  await added.getByRole("link", { name: "開く ›" }).click();
  await page.waitForURL(/\/calendar$/);
});
