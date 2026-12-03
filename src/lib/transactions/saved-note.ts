/**
 * @file lib/transactions/saved-note.ts
 * @description 保存した直後に出す一言と、前回の口座の控え（mywork#1680 ⑤ KUP6・KUP7）。
 *
 * - 保存の後は「保存しました」だけだと、何をいくらで入れたか・今月がいくらになったかが分からず、
 *   打ち間違いに気づけない（UX 調査 KU10）。そこで「¥598 を食費で保存しました。12月の支出 ¥76,544」と出す
 * - 月の合計は GET /api/v1/summary の数字をそのまま使う（画面で足し算をしない: 集計の定義は lib/aggregate）
 * - 前回の口座はこの端末の localStorage にだけ置く（口座の ID だけ。金額やメモは置かない）
 */

import type { TransactionKind } from "@/lib/aggregate/definitions";

const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;

/** 「¥598 を食費で保存しました」。カテゴリが無ければ「未分類で」 */
export function savedMessage(p: { amount: number; categoryName: string | null; type: "income" | "expense"; kind?: TransactionKind }): string {
  const what = p.kind === "refund" ? "返金" : p.type === "income" ? "収入" : "支出";
  return `${yen(p.amount)} を${p.categoryName ?? "未分類"}で保存しました（${what}）`;
}

/** 集計 API の中から、出す月の合計を選ぶ。振替・借入・返済は支出にも収入にも入らないので出さない */
export function monthTotalMessage(
  p: { type: "income" | "expense"; kind?: TransactionKind; date: string },
  summary: { expense: { total: number }; income: { total: number } } | null
): string | null {
  if (!summary) return null;
  const kind = p.kind ?? "normal";
  if (kind === "transfer" || kind === "loan") return null;
  const month = Number(p.date.slice(5, 7));
  // 返金は支出から引かれる（lib/aggregate/monthly.ts）ので、支出の合計を見せる
  if (kind === "refund" || p.type === "expense") return `${month}月の支出 ${yen(summary.expense.total)}`;
  return `${month}月の収入 ${yen(summary.income.total)}`;
}

/** 月の集計を読む（読めなければ null。保存そのものは済んでいるので、合計が出ないだけにする） */
export async function fetchMonthSummary(date: string): Promise<{ expense: { total: number }; income: { total: number } } | null> {
  try {
    const res = await fetch(`/api/v1/summary?month=${date.slice(0, 7)}`);
    if (!res.ok) return null;
    const json = await res.json();
    return json.data ?? null;
  } catch {
    return null;
  }
}

const LAST_ACCOUNT_KEY = "kakebo.lastAccountId";

/** 前回保存に使った口座の ID（無い・読めない環境では ""）。選ぶかどうかは pickAccountId が口座の一覧と照らして決める */
export function readLastAccountId(): string {
  try {
    return typeof window === "undefined" ? "" : (localStorage.getItem(LAST_ACCOUNT_KEY) ?? "");
  } catch {
    return "";
  }
}

export function writeLastAccountId(id: string): void {
  try {
    if (id) localStorage.setItem(LAST_ACCOUNT_KEY, id);
  } catch {
    // プライベートブラウズなどで保存できなくても、保存そのものは済んでいるので黙って続ける
  }
}
