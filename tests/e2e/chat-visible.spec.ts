/**
 * @file tests/e2e/chat-visible.spec.ts
 * @description チャットの返事が見える（mywork#1680 ④ KUP4）。スマホ幅 375px（playwright.config.ts）。
 * - C1 5問続けて聞いても、毎回いちばん新しい返事が送らずに全部見える（前は 2問目から 0）。入力欄はタブの上に残る
 * - C2 1画面に収まらない長い返事は、頭（読み始め）が見える
 * AI は呼ばない（/api/v1/chat を page.route で差し替え）。写真は E2E_SHOT_DIR を指定したときだけ撮る（PR の確認用）。
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import { createUser, login } from "./helpers";

const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SHOT_DIR}/${name}.png` });
};

/** 返事の差し替え。n 問目の返事は lines(n) 行 */
async function mockChat(page: Page, lines: (n: number) => number) {
  let n = 0;
  await page.route("**/api/v1/chat", async (route) => {
    n += 1;
    const reply = Array.from({ length: lines(n) }, (_, i) => `${n}問目の返事の ${i + 1} 行目です。`).join("\n");
    await route.fulfill({ json: { data: { reply, changes: [], previous: null } } });
  });
}

/** 要素のうち、画面の中（下のタブより上）に見えている高さの割合 */
async function visibleRatio(page: Page, el: Locator) {
  const box = await el.boundingBox();
  const tab = await page.getByTestId("tab-bar").boundingBox();
  const vh = page.viewportSize()!.height;
  const log = await page.getByTestId("chat-log").boundingBox();
  const top = Math.max(0, log!.y);
  const bottom = Math.min(vh, tab ? tab.y : vh, log!.y + log!.height);
  const seen = Math.min(box!.y + box!.height, bottom) - Math.max(box!.y, top);
  return Math.max(0, seen) / box!.height;
}

async function ask(page: Page, text: string) {
  await page.getByLabel("メッセージ").fill(text);
  await page.getByRole("button", { name: "送る" }).click();
}

test("C1 5問続けて聞いても、いちばん新しい返事が毎回見える", async ({ page }) => {
  await login(page, await createUser("chat1"));
  await mockChat(page, () => 6);
  await page.goto("/chat");

  for (let i = 1; i <= 5; i++) {
    await ask(page, `${i}問目の質問`);
    const last = page.getByTestId("chat-reply").last();
    await expect(last).toContainText(`${i}問目の返事`);
    // smooth で送り終わるまで待つ
    await expect.poll(() => visibleRatio(page, last)).toBeGreaterThanOrEqual(0.99);
    await shot(page, `c1-${i}`);
  }

  // 入力欄はタブの上にあり、会話が伸びても画面の外へ出ない
  const input = await page.getByLabel("メッセージ").boundingBox();
  const tab = await page.getByTestId("tab-bar").boundingBox();
  expect(input!.y + input!.height).toBeLessThanOrEqual(tab!.y);
  expect(input!.y).toBeGreaterThan(0);
});

test("C2 1画面に収まらない長い返事は、読み始めが見える", async ({ page }) => {
  await login(page, await createUser("chat2"));
  await mockChat(page, (n) => (n === 1 ? 3 : 60));
  await page.goto("/chat");

  await ask(page, "短い質問");
  await expect(page.getByTestId("chat-reply").last()).toContainText("1問目の返事");
  await ask(page, "長い答えになる質問");
  const last = page.getByTestId("chat-reply").last();
  await expect(last).toContainText("2問目の返事の 60 行目");

  // 返事の上端が会話の欄の中に見えている（末尾に合わせて読み始めが隠れていない）
  await expect
    .poll(async () => {
      const b = await last.boundingBox();
      const log = await page.getByTestId("chat-log").boundingBox();
      return b!.y >= log!.y - 1 && b!.y <= log!.y + 40;
    })
    .toBe(true);
  await expect(page.getByText("2問目の返事の 1 行目です。")).toBeInViewport();
  await shot(page, "c2-long");
});
