/**
 * @file tests/e2e/tap-text.spec.ts
 * @description 押す所と文字の底上げ（mywork#1680 ⑧ KUP11・KUP10）。スマホ幅（375px）で:
 *   T1 入力欄の文字が 16px 以上（iPhone の Safari は 16px 未満の欄を押すと画面を拡大する。UX 調査 KU21）
 *   T2 押す所（ボタン・リンク・選ぶ欄・入力欄）の高さと幅が 44px 以上（文の中のリンクは除く。UX 調査 KU23）
 *   T3 拡張機能を 12個にしてメニューを開いても、下のタブとログアウトが画面の中にあり、メニューの中だけが送れる（UX 調査 KU18）
 * 数え方は UX 調査のスクリプト（uxlib の auditTargets）と同じ: 見えている押す所だけ・入れ子は外側だけ・チェックはラベルと合わせた大きさ。
 */

import { expect, test, type Page } from "@playwright/test";
import { createAccount, createUser, login } from "./helpers";

const ALL_EXTENSIONS = ["home", "transactions", "dashboard", "ask", "review", "import", "fixed-costs", "subscriptions", "help", "changes", "definitions", "requests"];

/** 見えている入力欄のうち、文字が 16px 未満のもの */
async function smallInputs(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("input, textarea, select"))) {
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (["hidden", "checkbox", "radio", "file", "range", "color", "submit", "button"].includes(type)) continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 2 || r.height < 2 || cs.visibility === "hidden" || cs.display === "none") continue;
      const px = parseFloat(cs.fontSize);
      if (px < 16) out.push(`${el.tagName.toLowerCase()}[${el.getAttribute("aria-label") || el.getAttribute("name") || el.id}] ${px}px`);
    }
    return out;
  });
}

/** 見えている押す所のうち、44px 未満のもの（文の中のリンクは除く） */
async function smallTargets(page: Page) {
  return page.evaluate(() => {
    const SEL = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=switch]';
    const vw = window.innerWidth;
    const visible = (el: Element) => {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.right < 0 || r.left > Math.max(vw, document.documentElement.scrollWidth)) return false;
      for (let p: Element | null = el; p; p = p.parentElement) if (p.getAttribute("aria-hidden") === "true" || p.hasAttribute("inert")) return false;
      return true;
    };
    const all = Array.from(document.querySelectorAll(SEL)).filter(visible);
    const set = new Set(all);
    const out: string[] = [];
    let total = 0;
    for (const el of all) {
      let nested = false;
      for (let p = el.parentElement; p; p = p.parentElement) if (set.has(p)) { nested = true; break; }
      if (nested) continue;
      let r = el.getBoundingClientRect();
      const type = el.getAttribute("type") || "";
      if (el.tagName === "INPUT" && (type === "checkbox" || type === "radio")) {
        const lab = el.closest("label") || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
        if (lab && visible(lab)) {
          const l = lab.getBoundingClientRect();
          r = new DOMRect(Math.min(r.left, l.left), Math.min(r.top, l.top), Math.max(r.right, l.right) - Math.min(r.left, l.left), Math.max(r.bottom, l.bottom) - Math.min(r.top, l.top));
        }
      }
      if (el.tagName === "A" && getComputedStyle(el).display.startsWith("inline")) {
        const parent = el.parentElement;
        if (parent && Array.from(parent.childNodes).some((n) => n !== el && n.nodeType === 3 && (n.textContent || "").trim().length > 0)) continue;
      }
      total++;
      // 小数の丸めで 43.99 になる所は 44 とみなす
      if (r.width < 43.5 || r.height < 43.5) out.push(`${el.tagName.toLowerCase()}「${((el as HTMLElement).innerText || el.getAttribute("aria-label") || "").trim().slice(0, 20)}」${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return { total, small: out };
  });
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle").catch(() => {});
}

test("T1・T2 スマホ幅で入力欄は 16px 以上・押す所は 44px 以上", async ({ page }) => {
  // ログインなしの画面
  for (const path of ["/login", "/signup", "/forgot-password"]) {
    await open(page, path);
    expect(await smallInputs(page), path).toEqual([]);
    expect((await smallTargets(page)).small, path).toEqual([]);
  }

  const user = await createUser("taptext");
  await login(page, user);
  await createAccount(page);
  const put = await page.request.put("/api/v1/menu", { data: { layout: ALL_EXTENSIONS.map((featureId) => ({ featureId, icon: null, label: null })) } });
  expect(put.ok()).toBeTruthy();

  const screens = ["/start", "/entry", "/receipts/new", "/closing", "/chat", "/settings", "/calendar", "/transactions", "/dashboard", "/ask", "/review", "/import", "/fixed-costs", "/subscriptions", "/requests"];
  for (const path of screens) {
    await open(page, path);
    expect(await smallInputs(page), path).toEqual([]);
    expect((await smallTargets(page)).small, path).toEqual([]);
  }

  // 定期の追加の欄（UX 調査で 11 欄が全部 14px だった所）
  await open(page, "/fixed-costs");
  await page.getByRole("button", { name: /追加/ }).first().click();
  await expect(page.locator("main input").first()).toBeVisible();
  expect(await smallInputs(page), "定期の追加の欄").toEqual([]);
});

test("T3 拡張機能が 12個でもメニューが画面に収まり、下のタブとログアウトに届く", async ({ page }) => {
  const user = await createUser("menufit");
  await login(page, user);
  const put = await page.request.put("/api/v1/menu", { data: { layout: ALL_EXTENSIONS.map((featureId) => ({ featureId, icon: null, label: null })) } });
  expect(put.ok()).toBeTruthy();
  await open(page, "/start");

  const vh = page.viewportSize()!.height;
  const header = await page.locator("header").first().boundingBox();
  // 上のバーの高さは今までと同じくらい（押す所が 44px になっても、余白を詰めて 60px 以内）
  expect(header!.height).toBeLessThanOrEqual(60);

  await page.getByRole("button", { name: "メニュー" }).click();
  const menu = page.getByTestId("mobile-menu");
  await expect(menu).toBeVisible();

  // 下のタブは画面の中
  const tabs = await page.getByTestId("tab-bar").boundingBox();
  expect(tabs!.y + tabs!.height).toBeLessThanOrEqual(vh + 1);
  // ログアウトは送らなくても見えている
  const logout = page.getByRole("button", { name: "ログアウト" });
  const lb = await logout.boundingBox();
  expect(lb!.y).toBeGreaterThanOrEqual(0);
  expect(lb!.y + lb!.height).toBeLessThanOrEqual(tabs!.y + 1);

  // メニューの中だけが送れる（12個は 375x812 に収まらない）。いちばん下の拡張機能まで送って押せる
  const scroller = page.getByTestId("mobile-menu-scroll");
  const sizes = await scroller.evaluate((el) => ({ scrollH: el.scrollHeight, clientH: el.clientHeight }));
  expect(sizes.scrollH).toBeGreaterThan(sizes.clientH);
  const last = page.getByTestId("my-menu").getByRole("link").last();
  await last.scrollIntoViewIfNeeded();
  const lastBox = await last.boundingBox();
  expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(lb!.y + 1);
  const add = scroller.getByTestId("add-extension");
  await add.scrollIntoViewIfNeeded();
  await expect(add).toBeInViewport();

  // ログアウトが効く
  await logout.click();
  await page.waitForURL("**/login");
});
