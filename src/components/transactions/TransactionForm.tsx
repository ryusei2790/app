/**
 * @file components/transactions/TransactionForm.tsx
 * @description 収支の入力フォーム（手入力・カレンダーの日・収支一覧の追加、と取引を直す画面で共通）。
 * 金額・種別・種類（通常／返金／振替／借入・返済）・カテゴリ・口座・メモ。
 * mywork#1680 ③:
 *   - KUP1: 口座が 0 ならその場で「財布（現金）」を作れる（AccountField）。口座が1つなら自動で選ぶ。
 *           足りない欄はブラウザの吹き出しではなく、日本語でフォームの上に出す
 *   - KUP3: initial と onUpdate を渡すと「直す」画面になる（中身入りで開き、PUT で保存。onDelete で「消す」も中に置く）
 */

"use client";

import { useState } from "react";
import { useAccounts } from "@/hooks/useAccounts";
import { useCategories } from "@/hooks/useCategories";
import { KIND_HELP, KIND_LABELS, TRANSACTION_KINDS, type TransactionKind } from "@/lib/aggregate/definitions";
import {
  pickAccountId,
  toUpdateBody,
  validateForm,
  type TransactionFormValues,
  type TransactionUpdateBody,
} from "@/lib/transactions/edit";
import { AccountField } from "./AccountField";
import type { CreateTransactionRequest } from "@/types/api";

interface TransactionFormProps {
  /** フォームのデフォルト日付（カレンダーでクリックした日） */
  defaultDate: string;
  /** 新しく足すとき */
  onSubmit?: (data: CreateTransactionRequest) => Promise<boolean>;
  onCancel: () => void;
  /** 直すとき: 今の中身（toFormValues）と保存先 */
  initial?: TransactionFormValues;
  onUpdate?: (body: TransactionUpdateBody) => Promise<boolean>;
  /** 直すとき: 「この取引を消す」（押すと親が閉じて「元に戻す」付きで消す） */
  onDelete?: () => void;
  /** 直す画面の上に出す一言（レシート・定期の取引など。editNoteFor） */
  editNote?: string | null;
}

const INPUT =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";
const LABEL = "block text-sm font-medium text-gray-700 mb-1";

export function TransactionForm({
  defaultDate,
  onSubmit,
  onCancel,
  initial,
  onUpdate,
  onDelete,
  editNote,
}: TransactionFormProps) {
  const editing = Boolean(initial && onUpdate);
  const { accounts, loading: accountsLoading, createAccount } = useAccounts();
  const [type, setType] = useState<"income" | "expense">(initial?.type ?? "expense");
  // 種類（mywork#425）。返金は「戻ってきたお金」なので向きは収入に固定し、カテゴリーは元の支出のものを選ぶ
  const [kind, setKind] = useState<TransactionKind>(initial?.kind ?? "normal");
  const { categories } = useCategories(kind === "refund" ? "expense" : type);

  function changeKind(next: TransactionKind) {
    setKind(next);
    if (next === "refund") setType("income");
  }

  const [amount, setAmount] = useState(initial?.amount ?? "");
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [accountId, setAccountId] = useState(initial?.accountId ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [date, setDate] = useState(initial?.date ?? defaultDate);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 口座が1つだけなら最初から選んでおく（レシートの確認と揃える。KU09）
  const account = pickAccountId(accountId, accounts);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const values: TransactionFormValues = { type, kind, amount, categoryId, accountId: account, note, date };
    const problem = validateForm(values);
    if (problem) {
      setError(problem);
      return;
    }

    setLoading(true);
    const success =
      editing && onUpdate
        ? await onUpdate(toUpdateBody(values))
        : await (onSubmit?.({
            amount: Number(amount),
            type,
            kind,
            category_id: categoryId || undefined,
            account_id: account,
            transaction_date: date,
            note: note || undefined,
            source: "manual",
          }) ?? Promise.resolve(false));

    setLoading(false);
    if (!success) setError(editing ? "直せませんでした。もう一度押してください" : "保存に失敗しました");
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {error && (
        <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </div>
      )}
      {editing && editNote && <p className="rounded-lg bg-gray-50 p-3 text-xs text-gray-600">{editNote}</p>}

      {/* 収入 / 支出 切替 */}
      <div className="flex rounded-lg border border-gray-200 overflow-hidden">
        <button
          type="button"
          onClick={() => setType("expense")}
          disabled={kind === "refund"}
          className={`flex-1 py-2 text-sm font-medium transition-colors disabled:opacity-40 ${
            type === "expense"
              ? "bg-red-500 text-white"
              : "bg-white text-gray-600 hover:bg-gray-50"
          }`}
        >
          支出
        </button>
        <button
          type="button"
          onClick={() => setType("income")}
          className={`flex-1 py-2 text-sm font-medium transition-colors ${
            type === "income"
              ? "bg-green-500 text-white"
              : "bg-white text-gray-600 hover:bg-gray-50"
          }`}
        >
          収入
        </button>
      </div>

      {/* 種類（通常／返金／振替／借入・返済）。集計の定義は lib/aggregate/definitions.ts */}
      <div>
        <label htmlFor="tx-kind" className="block text-sm font-medium text-gray-700 mb-1">
          種類
        </label>
        <select
          id="tx-kind"
          value={kind}
          onChange={(e) => changeKind(e.target.value as TransactionKind)}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        >
          {TRANSACTION_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-gray-500">{KIND_HELP[kind]}</p>
      </div>

      {/* 日付 */}
      <div>
        <label htmlFor="tx-date" className="block text-sm font-medium text-gray-700 mb-1">
          日付
        </label>
        <input
          id="tx-date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          required
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
      </div>

      {/* 金額 */}
      <div>
        <label htmlFor="tx-amount" className="block text-sm font-medium text-gray-700 mb-1">
          金額（円）
        </label>
        <input
          id="tx-amount"
          type="number"
          inputMode="numeric"
          min="1"
          step="1"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="1500"
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
      </div>

      {/* カテゴリ */}
      <div>
        <label htmlFor="tx-category" className="block text-sm font-medium text-gray-700 mb-1">
          カテゴリ
        </label>
        <select
          id="tx-category"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        >
          <option value="">未分類</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>
      </div>

      {/* 口座（0 ならその場で作る。KUP1） */}
      <AccountField
        id="tx-account"
        label="口座 *"
        value={account}
        onChange={setAccountId}
        accounts={accounts}
        loading={accountsLoading}
        createAccount={createAccount}
        selectClassName={INPUT}
        labelClassName={LABEL}
      />

      {/* メモ */}
      <div>
        <label htmlFor="tx-note" className="block text-sm font-medium text-gray-700 mb-1">
          メモ
        </label>
        <input
          id="tx-note"
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="コンビニ、電車など"
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
      </div>

      {/* ボタン */}
      <div className="flex gap-2 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          キャンセル
        </button>
        <button
          type="submit"
          disabled={loading}
          className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? "保存中..." : "保存"}
        </button>
      </div>

      {/* 直す画面の中の「消す」（押すと閉じて「元に戻す」付きで消える。KUP2・KUP3） */}
      {editing && onDelete && (
        <button
          type="button"
          onClick={onDelete}
          className="min-h-11 w-full rounded-lg border border-red-200 px-4 text-sm font-medium text-red-600 hover:bg-red-50"
        >
          この取引を消す
        </button>
      )}
    </form>
  );
}
