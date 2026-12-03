/**
 * @file lib/transactions/edit.ts
 * @description 取引を直す・消すときの、画面に依らない決まり（mywork#1680 ③ KUP1〜KUP3）。
 * - toFormValues / toUpdateBody: 直す画面（TransactionForm の中身入り）と PUT /api/v1/transactions/:id の間の変換
 * - pickAccountId: 口座の欄の値（選んだもの → 口座が1つだけならそれ → 空）。手入力とレシートの確認で揃える（KU09）
 * - DEFAULT_ACCOUNT: 口座が 0 の人が1タップで作る口座（KU01）
 * - UNDO_MS: 「×」を押してから実際に消すまでの、「元に戻す」を押せる時間（KU02）
 * - editNoteFor: 直す画面に出す一言（レシート・定期の取引は、直しても元の明細・設定は変わらない）
 */

import type { TransactionKind } from "@/lib/aggregate/definitions";
import type { Account, TransactionWithRelations } from "@/types/database";

/** 口座が 0 の人に出す「その場で作る」口座。種類は現金 */
export const DEFAULT_ACCOUNT = { name: "財布（現金）", type: "cash" } as const;

/** 「元に戻す」を押せる時間（ミリ秒）。過ぎたらサーバーで消す */
export const UNDO_MS = 6000;

export interface TransactionFormValues {
  type: "income" | "expense";
  kind: TransactionKind;
  amount: string;
  categoryId: string;
  accountId: string;
  note: string;
  date: string;
}

/** PUT の本文。未分類・メモなしは null で送る（空文字のメモが一覧で「空の行」にならないように） */
export interface TransactionUpdateBody {
  amount: number;
  type: "income" | "expense";
  kind: TransactionKind;
  category_id: string | null;
  account_id: string;
  transaction_date: string;
  note: string | null;
}

/** 取引1件 → 直す画面の初めの値 */
export function toFormValues(tx: TransactionWithRelations): TransactionFormValues {
  return {
    type: tx.type,
    kind: tx.kind ?? "normal",
    amount: String(Math.floor(Number(tx.amount))),
    categoryId: tx.category_id ?? tx.category?.id ?? "",
    accountId: tx.account_id ?? tx.account?.id ?? "",
    note: tx.note ?? "",
    date: String(tx.transaction_date).slice(0, 10),
  };
}

/** 直す画面の値 → PUT の本文 */
export function toUpdateBody(v: TransactionFormValues): TransactionUpdateBody {
  const note = v.note.trim();
  return {
    amount: Number(v.amount),
    type: v.kind === "refund" ? "income" : v.type,
    kind: v.kind,
    category_id: v.categoryId || null,
    account_id: v.accountId,
    transaction_date: v.date,
    note: note === "" ? null : note,
  };
}

/** 口座の欄の値。選んだもの → 口座が1つだけならそれ → 空（選んでもらう） */
export function pickAccountId(selected: string, accounts: Pick<Account, "id">[]): string {
  if (selected && accounts.some((a) => a.id === selected)) return selected;
  if (accounts.length === 1) return accounts[0].id;
  return "";
}

/** 金額と口座の確かめ。足りないものを日本語で返す（ブラウザの吹き出しに任せない。KU01） */
export function validateForm(v: Pick<TransactionFormValues, "amount" | "accountId">): string | null {
  const n = Number(v.amount);
  if (v.amount.trim() === "" || !Number.isFinite(n) || n < 1) return "金額を 1円以上で入れてください";
  if (!Number.isInteger(n)) return "金額は 1円単位で入れてください";
  if (!v.accountId) return "口座を選んでください";
  return null;
}

/** 一覧・明細・「消しました」の知らせに出す、取引の短い名前 */
export function transactionLabel(tx: Pick<TransactionWithRelations, "note" | "category">): string {
  return tx.note || tx.category?.name || "未分類";
}

/** 直す画面に出す一言（無ければ null） */
export function editNoteFor(source: TransactionWithRelations["source"]): string | null {
  if (source === "receipt") return "レシートの取引です。ここで直しても、レシートの明細（品名ごとの金額・カテゴリ）は変わりません";
  if (source === "auto") return "定期の取引です。直るのはこの回だけで、定期の設定は変わりません";
  if (source === "csv") return "CSV で取り込んだ取引です。同じ CSV をもう一度取り込んでも、直した中身は上書きされません";
  return null;
}
