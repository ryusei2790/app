/**
 * @file components/entry/ManualEntry.tsx
 * @description 手入力の画面（mywork#1150 標準機能①）。保存は既存の POST /api/v1/transactions。
 *
 * mywork#1680 ⑤ KUP6「手入力を速く」:
 *   - 保存したら、フォームはそのまま次の1件を入れられる形に戻す（金額だけ空・前の種別・種類・日付・カテゴリ・口座は残す・
 *     金額の欄にカーソル）。続けてもう1件が「金額 → 保存」の 2手（今までは「続けて入力」→ 金額・カテゴリ・口座 → 保存の 5手）
 *   - フォームの上に「¥598 を食費で保存しました（支出）。12月の支出 ¥76,544」と「取り消す」。打ち間違いにその場で気づける（KU10）
 *   - 「取り消す」は保存した1件を消し（DELETE）、消した中身をフォームに戻す（直してから保存し直せる）
 *   - 口座は前回保存に使ったものを最初から選んでおく（この端末の localStorage。KU09）
 */

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { TransactionForm } from "@/components/transactions/TransactionForm";
import { todayJst } from "@/lib/date/jst";
import type { TransactionFormValues } from "@/lib/transactions/edit";
import { fetchMonthSummary, monthTotalMessage, readLastAccountId, savedMessage, writeLastAccountId } from "@/lib/transactions/saved-note";
import { apiErrorMessage, errorMessage } from "@/lib/errors/api-error";
import type { CreateTransactionRequest } from "@/types/api";

/** 直前に保存した1件（取り消し用に ID と、フォームに戻すための中身を持つ） */
interface LastSaved {
  id: string;
  values: TransactionFormValues;
  message: string;
  total: string | null;
}

export function ManualEntry() {
  const router = useRouter();
  const today = todayJst();
  // 次に開くフォームの中身。最初は空（口座だけ前回のもの）。保存のたびに「金額とメモだけ空」にして作り直す
  const [nextValues, setNextValues] = useState<TransactionFormValues>(() => ({
    type: "expense",
    kind: "normal",
    amount: "",
    categoryId: "",
    accountId: readLastAccountId(),
    note: "",
    date: today,
  }));
  const [formKey, setFormKey] = useState(0);
  const [last, setLast] = useState<LastSaved | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);

  /**
   * 保存する。useTransactions を使わず直接 POST するのは、作った取引の ID（取り消し用）と
   * カテゴリ名（保存の一言用）が要るため。手入力の画面は一覧を持たないので読み直しも要らない。
   */
  async function save(data: CreateTransactionRequest): Promise<boolean> {
    try {
      const res = await fetch("/api/v1/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "保存に失敗しました"));
      const tx = (await res.json()).data as { id: string; category: { name: string } | null };
      writeLastAccountId(data.account_id);

      const values: TransactionFormValues = {
        type: data.type,
        kind: data.kind ?? "normal",
        amount: String(data.amount),
        categoryId: data.category_id ?? "",
        accountId: data.account_id,
        note: data.note ?? "",
        date: data.transaction_date,
      };
      const p = { amount: data.amount, categoryName: tx.category?.name ?? null, type: data.type, kind: data.kind, date: data.transaction_date };
      setLast({ id: tx.id, values, message: savedMessage(p), total: null });
      setNotice(null);
      // 次の1件: 金額とメモだけ空にして、残りはそのまま
      setNextValues({ ...values, amount: "", note: "" });
      setFormKey((k) => k + 1);

      // 月の合計は保存の後に読む（読めなくても保存は済んでいるので、合計が出ないだけ）
      const total = monthTotalMessage(p, await fetchMonthSummary(data.transaction_date));
      setLast((cur) => (cur && cur.id === tx.id ? { ...cur, total } : cur));
      return true;
    } catch {
      // 失敗の知らせはフォームの上に出る（TransactionForm）。入れた中身はフォームに残る
      return false;
    }
  }

  /** 直前の1件を消して、その中身をフォームに戻す */
  async function undo() {
    if (!last) return;
    setUndoing(true);
    try {
      const res = await fetch(`/api/v1/transactions/${last.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "取り消せませんでした"));
      setNextValues(last.values);
      setFormKey((k) => k + 1);
      setLast(null);
      setNotice("取り消しました。直して、もう一度保存してください。");
    } catch (e) {
      setNotice(errorMessage(e, "取り消せませんでした"));
    } finally {
      setUndoing(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-4 p-4 sm:p-6">
      <h2 className="text-xl font-bold text-gray-900">✍️ 手入力</h2>

      {last && (
        <div className="space-y-2 rounded-xl bg-green-50 p-4 text-sm text-green-800" role="status" aria-label="保存した内容">
          <p className="font-medium">{last.message}</p>
          {last.total && <p data-testid="saved-month-total">{last.total}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={undo}
              disabled={undoing}
              className="min-h-11 flex-1 rounded-lg border border-green-300 bg-white px-3 disabled:opacity-50"
            >
              {undoing ? "取り消し中…" : "取り消す"}
            </button>
            <Link href="/transactions" className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-green-600 px-3 font-medium text-white">
              収支一覧で見る
            </Link>
          </div>
        </div>
      )}
      {notice && (
        <p className="rounded-lg bg-gray-100 p-3 text-sm text-gray-700" role="status">
          {notice}
        </p>
      )}

      <div className="rounded-xl bg-white p-4 shadow-sm">
        {last && <p className="mb-3 text-sm font-medium text-gray-700">続けて入力</p>}
        <TransactionForm
          key={formKey}
          defaultDate={today}
          initial={nextValues}
          focusAmount={formKey > 0}
          onSubmit={save}
          onCancel={() => router.push("/start")}
        />
      </div>
    </div>
  );
}
