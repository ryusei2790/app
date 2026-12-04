/**
 * @file tests/unit/receipt-batch.test.ts
 * @description 写真からまとめて取り込む流れの状態と判定（mywork#1703。選択 1 B・2 B・3 A・4 B・5 A）。
 * - B1 10枚・残り回数で切る（今日／今月の少ない方、本人は10枚だけ、usage が無いときは10枚）と知らせる文
 * - B2 次に読む写真（同時に2枚まで・並び順）
 * - B3 読み取りの結果を行に入れる（読めた → 一覧、対象外 → 読めなかった写真へ。読み直しは出さない）
 * - B4 保存できるかの判定と送る中身（足りない欄の名前・口座は行 → 一覧・明細の金額）
 * - B5 一覧の要約（警告の数は直したら減る）
 * - B6 数（進み具合・一覧の行・保存した件数と合計・読めなかった枚数）
 */

import { describe, expect, it } from "vitest";
import {
  BATCH_MAX,
  activeWarnings,
  applyParsed,
  capBatch,
  checkEntry,
  countBatch,
  createEntries,
  emptyDraft,
  nextToRead,
  summarizeEntry,
  updateEntry,
  valuesFromDraft,
  type BatchEntry,
} from "@/lib/receipt/batch";
import { updateItem } from "@/lib/receipt/edit-items";
import type { ReceiptDraft } from "@/lib/receipt/schema";

const usage = (day: number, month: number, unlimited = false) => ({
  day: { remaining: day, limit: 5 },
  month: { remaining: month, limit: 30 },
  available: day > 0 && month > 0,
  unlimited,
});

const draft = (patch: Partial<ReceiptDraft> = {}): ReceiptDraft => ({
  ...emptyDraft(),
  status: "ok",
  merchant: "ファミリーマート 青山店",
  date: "2026-12-03",
  total: 598,
  items: [
    { name: "おにぎり", quantity: 1, unitPrice: 160, amount: 160, printedAmount: 160, taxRate: 8, category: "食費", unitMismatch: false },
    { name: "からあげクン", quantity: 1, unitPrice: 238, amount: 238, printedAmount: 238, taxRate: 8, category: "食費", unitMismatch: true },
    { name: "お茶", quantity: 1, unitPrice: 200, amount: 200, printedAmount: 200, taxRate: 8, category: "食費", unitMismatch: false },
  ],
  warnings: [{ code: "item_unit_mismatch", message: "単価と数量が合わない行があります" }],
  ...patch,
});

const blob = () => new Blob(["x"], { type: "image/jpeg" });
const noCategory = () => null;

describe("B1 10枚・残り回数で切る", () => {
  it("収まれば切らない", () => {
    expect(capBatch(3, usage(5, 30))).toEqual({ take: 3, dropped: 0, message: null });
  });
  it("今日の残りで切る（今日の方が少ない）", () => {
    const r = capBatch(5, usage(3, 30));
    expect(r).toMatchObject({ take: 3, dropped: 2 });
    expect(r.message).toBe("今日はあと3枚まで読めます。選んだ5枚のうち先頭の3枚を読み、2枚を外しました。");
  });
  it("今月の残りで切る（今月の方が少ない）", () => {
    expect(capBatch(4, usage(5, 2)).message).toMatch(/^今月はあと2枚まで/);
  });
  it("10枚を超えたら10枚まで（残り回数の方が多いとき）", () => {
    const r = capBatch(12, usage(30, 30));
    expect(r).toMatchObject({ take: BATCH_MAX, dropped: 2 });
    expect(r.message).toMatch(/^一度に読めるのは10枚までです。選んだ12枚/);
  });
  it("本人（上限なし）は10枚だけで切る", () => {
    expect(capBatch(8, usage(0, 0, true))).toEqual({ take: 8, dropped: 0, message: null });
    expect(capBatch(15, usage(0, 0, true)).take).toBe(10);
  });
  it("usage を読めていないときは10枚だけで切る（超えた分はサーバーが止め、読めなかった写真に回る）", () => {
    expect(capBatch(7, null).take).toBe(7);
    expect(capBatch(11, null).take).toBe(10);
  });
  it("残りが0なら全部外す", () => {
    expect(capBatch(2, usage(0, 10))).toMatchObject({ take: 0, dropped: 2 });
  });
});

describe("B2 次に読む写真", () => {
  it("同時に2枚まで・並び順", () => {
    let es = createEntries([blob(), blob(), blob(), blob()]);
    expect(nextToRead(es)).toEqual([0, 1]);
    es = updateEntry(es, 0, { status: "reading" });
    expect(nextToRead(es)).toEqual([1]);
    es = updateEntry(es, 1, { status: "reading" });
    expect(nextToRead(es)).toEqual([]);
    es = updateEntry(es, 0, { status: "read" });
    expect(nextToRead(es)).toEqual([2]);
  });
  it("もう一度読む（queued に戻した）写真も拾う", () => {
    let es = createEntries([blob(), blob()]);
    es = updateEntry(es, 0, { status: "failed" });
    es = updateEntry(es, 1, { status: "read" });
    expect(nextToRead(es)).toEqual([]);
    es = updateEntry(es, 0, { status: "queued" });
    expect(nextToRead(es)).toEqual([0]);
  });
});

describe("B3 読み取りの結果を行に入れる", () => {
  it("読めた → 一覧に並び、✓が付き、元の写真は手放す", () => {
    const [e] = createEntries([blob()]);
    const small = blob();
    const r = applyParsed(e, draft(), "mock", small);
    expect(r).toMatchObject({ status: "read", include: true, file: null, image: small, model: "mock", unsupported: false });
    expect(r.values).toMatchObject({ merchant: "ファミリーマート 青山店", date: "2026-12-03", total: "598", accountId: "" });
  });
  it("対象外（外貨など）→ 読めなかった写真へ。理由を出し、読み直しは出さない", () => {
    const [e] = createEntries([blob()]);
    const r = applyParsed(e, draft({ status: "unsupported", warnings: [{ code: "foreign_currency", message: "外貨のレシートは対象外です" }] }), "mock", blob());
    expect(r).toMatchObject({ status: "failed", unsupported: true, error: "外貨のレシートは対象外です" });
  });
});

describe("B4 保存できるかの判定と送る中身", () => {
  const values = valuesFromDraft(draft());
  it("そろっていれば POST /api/v1/receipts と同じ形（口座は一覧の口座）", () => {
    const r = checkEntry(values, "mock", "acc-list", () => "cat-food");
    expect(r).toEqual({
      ok: true,
      body: {
        account_id: "acc-list",
        category_id: null,
        transaction_date: "2026-12-03",
        total: 598,
        merchant: "ファミリーマート 青山店",
        items: [
          { name: "おにぎり", quantity: 1, amount: 160, category_id: "cat-food" },
          { name: "からあげクン", quantity: 1, amount: 238, category_id: "cat-food" },
          { name: "お茶", quantity: 1, amount: 200, category_id: "cat-food" },
        ],
        model: "mock",
      },
    });
  });
  it("行で口座を選び直していればそちら", () => {
    const r = checkEntry({ ...values, accountId: "acc-row" }, "mock", "acc-list", noCategory);
    expect(r.ok && r.body.account_id).toBe("acc-row");
  });
  it("足りない欄を名前で返す", () => {
    expect(checkEntry({ ...values, merchant: " ", date: "" }, "mock", "acc", noCategory)).toEqual({ ok: false, message: "店名・日付を入れてください" });
    expect(checkEntry(values, "mock", "", noCategory)).toEqual({ ok: false, message: "口座を入れてください" });
  });
  it("合計が1円未満・整数でない、明細の金額が空なら止める", () => {
    expect(checkEntry({ ...values, total: "0" }, null, "acc", noCategory).ok).toBe(false);
    expect(checkEntry({ ...values, total: "12.5" }, null, "acc", noCategory).ok).toBe(false);
    const items = updateItem(values.items, values.items[1].key, { amount: "" });
    expect(checkEntry({ ...values, items }, null, "acc", noCategory)).toEqual({ ok: false, message: "明細の 2 行目の金額を、整数の円で入れてください" });
  });
  it("手入力（空の下書き）は、店名・日付・合計を入れれば明細なしで保存できる", () => {
    const manual = { ...valuesFromDraft(emptyDraft()), merchant: "八百屋", date: "2026-12-01", total: "300" };
    const r = checkEntry(manual, null, "acc", noCategory);
    expect(r.ok && r.body).toMatchObject({ merchant: "八百屋", total: 300, items: [], model: null });
  });
});

describe("B5 一覧の要約", () => {
  it("店名・日付・合計・明細の行数・警告の数", () => {
    const e = applyParsed(createEntries([blob()])[0], draft(), "mock", blob());
    expect(summarizeEntry(e)).toEqual({ merchant: "ファミリーマート 青山店", date: "2026-12-03", total: 598, itemCount: 3, warningCount: 1 });
  });
  it("単価の読み違いの行を直すと警告が消える（確認画面と同じ決まり）", () => {
    const e = applyParsed(createEntries([blob()])[0], draft(), "mock", blob());
    const items = updateItem(e.values!.items, 1, { amount: "238" });
    expect(activeWarnings(e.draft!, items, "598")).toEqual([]);
    expect(summarizeEntry({ ...e, values: { ...e.values!, items } })?.warningCount).toBe(0);
  });
  it("まだ読んでいない行は null", () => {
    expect(summarizeEntry(createEntries([blob()])[0])).toBeNull();
  });
});

describe("B6 数", () => {
  it("進み具合・一覧・保存した件数と合計・読めなかった枚数", () => {
    let es: BatchEntry[] = createEntries([blob(), blob(), blob(), blob()]);
    es = es.map((e, i) => (i < 2 ? applyParsed(e, draft({ total: 100 * (i + 1) }), "mock", blob()) : e));
    es = updateEntry(es, 2, { status: "failed", error: "読み取りに失敗しました" });
    es = updateEntry(es, 3, { status: "reading" });
    expect(countBatch(es)).toEqual({ all: 4, done: 3, reading: true, listed: 2, saved: 0, savedTotal: 0, failed: 1 });
    es = updateEntry(es, 0, { status: "saved" });
    es = updateEntry(es, 3, { status: "read" });
    expect(countBatch(es)).toMatchObject({ reading: false, saved: 1, savedTotal: 100 });
  });
});
