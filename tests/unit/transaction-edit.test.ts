/**
 * @file tests/unit/transaction-edit.test.ts
 * @description 取引を直す・消す・口座の欄の決まり（mywork#1680 ③ KUP1〜KUP3、lib/transactions/edit.ts）。
 * E1〜E3 直す画面との変換 / E4〜E5 口座の欄 / E6 足りない欄の文 / E7 名前と一言 / E8 待ち時間
 */

import { describe, expect, it } from "vitest";
import {
  DEFAULT_ACCOUNT,
  UNDO_MS,
  editNoteFor,
  pickAccountId,
  toFormValues,
  toUpdateBody,
  transactionLabel,
  validateForm,
} from "@/lib/transactions/edit";
import type { TransactionWithRelations } from "@/types/database";

const tx = (over: Partial<TransactionWithRelations> = {}): TransactionWithRelations => ({
  id: "t1",
  user_id: "u1",
  account_id: "a1",
  category_id: "c1",
  fixed_cost_id: null,
  amount: 1234,
  type: "expense",
  kind: "normal",
  transaction_date: "2026-12-03",
  note: "昼ごはん",
  source: "manual",
  csv_import_id: null,
  deleted_at: null,
  created_at: "",
  updated_at: "",
  category: { id: "c1", name: "食費", color: "#f00", icon: null },
  account: { id: "a1", name: "財布", type: "cash" },
  ...over,
});

describe("直す画面との変換", () => {
  it("E1 取引 → 中身入りの値（金額は円の整数の文字、日付は YYYY-MM-DD）", () => {
    expect(toFormValues(tx({ amount: 598.0, transaction_date: "2026-12-03T00:00:00.000Z" }))).toEqual({
      type: "expense",
      kind: "normal",
      amount: "598",
      categoryId: "c1",
      accountId: "a1",
      note: "昼ごはん",
      date: "2026-12-03",
    });
  });

  it("E2 未分類・メモなしは null で送る（空文字のメモで一覧が空の行にならない）", () => {
    const body = toUpdateBody({ ...toFormValues(tx({ category_id: null, category: null, note: null })), note: "  " });
    expect(body.category_id).toBeNull();
    expect(body.note).toBeNull();
    expect(body.amount).toBe(1234);
  });

  it("E3 返金は向きを収入に揃えて送る（API の 向き×種類 の確かめに落ちない）", () => {
    const body = toUpdateBody({ ...toFormValues(tx()), kind: "refund", type: "expense" });
    expect(body).toMatchObject({ kind: "refund", type: "income" });
  });
});

describe("口座の欄", () => {
  it("E4 口座が1つならそれを選ぶ・2つ以上なら空・選んだものが優先", () => {
    expect(pickAccountId("", [{ id: "a1" }])).toBe("a1");
    expect(pickAccountId("", [{ id: "a1" }, { id: "a2" }])).toBe("");
    expect(pickAccountId("a2", [{ id: "a1" }, { id: "a2" }])).toBe("a2");
    expect(pickAccountId("", [])).toBe("");
  });

  it("E5 一覧に無い口座（消された等）を選んだままにしない", () => {
    expect(pickAccountId("gone", [{ id: "a1" }])).toBe("a1");
    expect(pickAccountId("gone", [{ id: "a1" }, { id: "a2" }])).toBe("");
  });

  it("E5b その場で作る口座は現金の「財布（現金）」", () => {
    expect(DEFAULT_ACCOUNT).toEqual({ name: "財布（現金）", type: "cash" });
  });
});

describe("足りない欄", () => {
  it("E6 金額・口座の足りない所を日本語で返す", () => {
    expect(validateForm({ amount: "", accountId: "a1" })).toContain("金額");
    expect(validateForm({ amount: "0", accountId: "a1" })).toContain("金額");
    expect(validateForm({ amount: "12.5", accountId: "a1" })).toContain("1円単位");
    expect(validateForm({ amount: "500", accountId: "" })).toBe("口座を選んでください");
    expect(validateForm({ amount: "500", accountId: "a1" })).toBeNull();
  });
});

describe("名前と一言", () => {
  it("E7 名前はメモ → カテゴリ → 未分類。一言はレシート・定期・CSV だけ", () => {
    expect(transactionLabel(tx())).toBe("昼ごはん");
    expect(transactionLabel(tx({ note: "" }))).toBe("食費");
    expect(transactionLabel(tx({ note: null, category: null }))).toBe("未分類");
    expect(editNoteFor("receipt")).toContain("レシートの明細");
    expect(editNoteFor("auto")).toContain("この回だけ");
    expect(editNoteFor("csv")).toContain("CSV");
    expect(editNoteFor("manual")).toBeNull();
  });

  it("E8 「元に戻す」を押せる時間は 3〜10秒", () => {
    expect(UNDO_MS).toBeGreaterThanOrEqual(3000);
    expect(UNDO_MS).toBeLessThanOrEqual(10000);
  });
});
