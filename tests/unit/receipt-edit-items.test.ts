/**
 * @file tests/unit/receipt-edit-items.test.ts
 * @description レシートの確認画面で明細を直す・保存の一言（mywork#1680 ⑤ KP1・KUP6・KUP7）。
 * - E1 下書きから明細の行を作る（AI のカテゴリは選び直すまで案のまま）
 * - E2 金額の欄の文字 → 整数の円（空・小数・数字以外は null。値引きの負の数は通す）
 * - E3 明細の合計と合計の差（途中の空欄は 0 として見る）
 * - E4 行を足す・直す・消す（金額を直したら読み違いの印が外れる）
 * - E5 保存する明細に直す（金額が無い行は何行目かを返す・品名なしは「（品名なし）」）
 * - E6 差の説明（一致・足りない・多い、差を受け持つカテゴリ）
 * - E7 保存の一言と、月の合計の選び方（振替・借入は出さない）
 */

import { describe, expect, it } from "vitest";
import {
  addItem,
  diffMessage,
  itemsDiff,
  itemsFromDraft,
  itemsSum,
  parseItemAmount,
  removeItem,
  resolveCategory,
  toSaveItems,
  updateItem,
} from "@/lib/receipt/edit-items";
import { monthTotalMessage, savedMessage } from "@/lib/transactions/saved-note";
import type { ReceiptDraft } from "@/lib/receipt/schema";

const draftItems = [
  { name: "おにぎり 鮭", quantity: 1, unitPrice: 160, amount: 160, printedAmount: 160, taxRate: 8, category: "food", unitMismatch: false },
  { name: "お茶 500ml", quantity: 2, unitPrice: 150, amount: 330, printedAmount: 330, taxRate: 8, category: "food", unitMismatch: true },
] as unknown as ReceiptDraft["items"];

const match = (c: string | null) => (c === "food" ? "cat-food" : null);

describe("E1 下書きから明細の行", () => {
  it("品名・金額・数量・読み違いの印を写し、カテゴリは AI の案を当てはめる", () => {
    const items = itemsFromDraft({ items: draftItems });
    expect(items.map((i) => [i.key, i.name, i.amount, i.quantity, i.flagged])).toEqual([
      [0, "おにぎり 鮭", "160", 1, false],
      [1, "お茶 500ml", "330", 2, true],
    ]);
    expect(resolveCategory(items[0], match)).toBe("cat-food");
    // 選び直したら（未分類も含めて）その値
    expect(resolveCategory({ ...items[0], categoryId: null }, match)).toBeNull();
    expect(resolveCategory({ ...items[0], categoryId: "cat-daily" }, match)).toBe("cat-daily");
  });
});

describe("E2 金額の欄", () => {
  it.each([
    ["598", 598],
    [" 598 ", 598],
    ["-50", -50],
    ["0", 0],
    ["", null],
    ["12.5", null],
    ["abc", null],
    ["1e3", null],
  ])("%j → %j", (text, want) => {
    expect(parseItemAmount(text)).toBe(want);
  });
});

describe("E3 明細の合計と差", () => {
  it("差 = 合計 − 明細の合計。空欄は 0 として見る・合計が数字でなければ null", () => {
    const items = [{ amount: "160" }, { amount: "330" }, { amount: "" }];
    expect(itemsSum(items)).toBe(490);
    expect(itemsDiff(items, "598")).toBe(108);
    expect(itemsDiff(items, "490")).toBe(0);
    expect(itemsDiff(items, "")).toBeNull();
    expect(itemsDiff([], "598")).toBeNull();
  });
});

describe("E4 行を足す・直す・消す", () => {
  it("足した行は空・key は重ならない。金額を直すと ⚠️ が外れ、品名だけでは外れない", () => {
    let items = itemsFromDraft({ items: draftItems });
    items = removeItem(items, 0);
    items = addItem(items);
    expect(items.map((i) => i.key)).toEqual([1, 2]);
    expect(items[1]).toMatchObject({ name: "", amount: "", categoryId: null, flagged: false });

    const renamed = updateItem(items, 1, { name: "緑茶 500ml" });
    expect(renamed[0]).toMatchObject({ name: "緑茶 500ml", flagged: true });
    const fixed = updateItem(renamed, 1, { amount: "300" });
    expect(fixed[0]).toMatchObject({ amount: "300", flagged: false });
  });
});

describe("E5 保存する明細", () => {
  it("整数の円に直し、カテゴリは画面の値（AI の案を含む）", () => {
    const items = updateItem(addItem(itemsFromDraft({ items: draftItems })), 2, { name: "  ", amount: "-30" });
    const r = toSaveItems(items, (it) => resolveCategory(it, match));
    expect(r).toEqual({
      ok: true,
      items: [
        { name: "おにぎり 鮭", quantity: 1, amount: 160, category_id: "cat-food" },
        { name: "お茶 500ml", quantity: 2, amount: 330, category_id: "cat-food" },
        { name: "（品名なし）", quantity: null, amount: -30, category_id: null },
      ],
    });
  });

  it("金額が空・小数の行があれば何行目かを返して止める", () => {
    const items = addItem(itemsFromDraft({ items: draftItems }));
    expect(toSaveItems(items, () => null)).toEqual({ ok: false, message: "明細の 3 行目の金額を、整数の円で入れてください" });
  });
});

describe("E6 差の説明", () => {
  it("一致・足りない・多い。分かれるときは差を受け持つカテゴリ名を出す", () => {
    expect(diffMessage(0, "食費")).toBe("明細の合計と合計が一致しています");
    expect(diffMessage(108, "食費")).toBe("明細が ¥108 足りません（読み違い・値引きの行を確かめてください）。このまま保存すると、差は「食費」で合わせます");
    expect(diffMessage(-1200, null)).toBe("明細が ¥1,200 多すぎます（読み違い・値引きの行を確かめてください）。このまま保存すると、合計の金額で登録します");
  });
});

describe("E7 保存の一言・月の合計", () => {
  const summary = { expense: { total: 76544 }, income: { total: 250000 } };

  it("金額・カテゴリ・向き", () => {
    expect(savedMessage({ amount: 598, categoryName: "食費", type: "expense" })).toBe("¥598 を食費で保存しました（支出）");
    expect(savedMessage({ amount: 250000, categoryName: null, type: "income" })).toBe("¥250,000 を未分類で保存しました（収入）");
    expect(savedMessage({ amount: 500, categoryName: "食費", type: "income", kind: "refund" })).toBe("¥500 を食費で保存しました（返金）");
  });

  it("支出・返金は支出の合計、収入は収入の合計、振替・借入は出さない。月は保存した日付の月", () => {
    expect(monthTotalMessage({ type: "expense", date: "2026-12-03" }, summary)).toBe("12月の支出 ¥76,544");
    expect(monthTotalMessage({ type: "income", kind: "refund", date: "2026-11-30" }, summary)).toBe("11月の支出 ¥76,544");
    expect(monthTotalMessage({ type: "income", date: "2026-12-25" }, summary)).toBe("12月の収入 ¥250,000");
    expect(monthTotalMessage({ type: "expense", kind: "transfer", date: "2026-12-03" }, summary)).toBeNull();
    expect(monthTotalMessage({ type: "expense", kind: "loan", date: "2026-12-03" }, summary)).toBeNull();
    expect(monthTotalMessage({ type: "expense", date: "2026-12-03" }, null)).toBeNull();
  });
});
