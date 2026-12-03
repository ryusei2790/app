/**
 * @file components/transactions/TransactionForm.tsx
 * @description 収支の入力フォーム（手入力・カレンダーの日・収支一覧の追加、と取引を直す画面で共通）。
 * 金額・種別・種類（通常／返金／振替／借入・返済）・カテゴリ・口座・メモ。
 * mywork#1680 ③:
 *   - KUP1: 口座が 0 ならその場で「財布（現金）」を作れる（AccountField）。口座が1つなら自動で選ぶ。
 *           足りない欄はブラウザの吹き出しではなく、日本語でフォームの上に出す
 *   - KUP3: initial と onUpdate を渡すと「直す」画面になる（中身入りで開き、PUT で保存。onDelete で「消す」も中に置く）
 * mywork#1680 ⑤ KUP6:
 *   - 金額をいちばん上に（数字のキーボード・大きめの文字）。入力欄の文字は全部 16px
 *   - initial だけ（onUpdate なし）を渡すと、新しく足す画面を中身入りで開く（手入力の「続けて入力」で前の口座・カテゴリを残す）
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
  /** 開いたら金額の欄にカーソルを置く（手入力の「続けて入力」。KUP6） */
  focusAmount?: boolean;
  /**
   * 「キャンセル」「保存」の行を、送れる枠（ダイアログ）の下に貼り付ける。
   * カレンダーの日から足すとき、欄が画面の下まで続いて保存ボタンが見えなかった（mywork#1680 ⑨ KU11）ため。
   */
  stickyActions?: boolean;
}

// 入力欄の文字は 16px（text-base）。16px 未満だと iPhone の Safari が欄を押したときに画面を拡大する（UX 調査 KU21）
const INPUT =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-base focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";
const LABEL = "block text-sm font-medium text-gray-700 mb-1";

export function TransactionForm({
  defaultDate,
  onSubmit,
  onCancel,
  initial,
  onUpdate,
  onDelete,
  editNote,
  focusAmount = false,
  stickyActions = false,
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
    // スマホ幅は欄の間を 12px に（mywork#1680 ⑧ で欄が 44px になった分。開いたときに保存ボタンが見えている高さを保つ）
    <form onSubmit={handleSubmit} noValidate className="space-y-3 sm:space-y-4">
      {error && (
        <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </div>
      )}
      {editing && editNote && <p className="rounded-lg bg-gray-50 p-3 text-xs text-gray-600">{editNote}</p>}

      {/* 金額（いちばん打つ欄なので、いちばん上。数字のキーボード。KUP6・KU24・KU22） */}
      <div>
        <label htmlFor="tx-amount" className={LABEL}>
          金額（円）
        </label>
        <input
          id="tx-amount"
          type="number"
          inputMode="numeric"
          pattern="[0-9]*"
          min="1"
          step="1"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="1500"
          // 続けて入力するときは金額の欄から打てるように（押した直後に描くので、スマホでもキーボードが出る）
          autoFocus={focusAmount}
          className={INPUT.replace("text-base", "text-lg font-semibold")}
        />
      </div>

      {/* 収入 / 支出 切替 */}
      <div className="flex rounded-lg border border-gray-200 overflow-hidden">
        <button
          type="button"
          onClick={() => setType("expense")}
          disabled={kind === "refund"}
          className={`flex-1 py-2 text-sm font-medium transition-colors disabled:opacity-40 ${
            type === "expense"
              ? "bg-red-600 text-white"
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
          className={INPUT}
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
          className={INPUT}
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
          className={INPUT}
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
          className={INPUT}
        />
      </div>

      {/* ボタン（stickyActions のときは、送れる枠の下に白地で貼り付ける） */}
      <div
        className={`flex gap-2 pt-2 ${stickyActions ? "sticky bottom-0 z-10 -mx-1 bg-white px-1 pb-2 shadow-[0_-6px_8px_-6px_rgba(0,0,0,0.15)]" : ""}`}
        data-testid="tx-form-actions"
      >
        <button
          type="button"
          onClick={onCancel}
          className="min-h-11 flex-1 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          キャンセル
        </button>
        <button
          type="submit"
          disabled={loading}
          className="min-h-11 flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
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
