/**
 * @file components/calendar/DayTransactionList.tsx
 * @description 日付クリック時に表示するモーダルの中身。
 * その日のトランザクション一覧と新規追加フォームを表示する。
 * mywork#1680 ③:
 *   - KUP3: 行を押すと、その場で「取引を直す」（中身入りのフォーム。中に「この取引を消す」）
 *   - KUP2: 「×」は 44px・読み上げの名前つき。押すと行を隠して「消しました。元に戻す」を明細の上に出し、数秒後にサーバーで消す。
 *           モーダルを閉じたら待たずに消す（useUndoableDelete のアンマウント）
 */

"use client";

import { useState } from "react";
import { TransactionForm } from "@/components/transactions/TransactionForm";
import { UndoToast } from "@/components/transactions/UndoToast";
import { useUndoableDelete } from "@/hooks/useUndoableDelete";
import { editNoteFor, toFormValues, transactionLabel, type TransactionUpdateBody } from "@/lib/transactions/edit";
import type { TransactionWithRelations } from "@/types/database";
import type { CreateTransactionRequest } from "@/types/api";

interface DayTransactionListProps {
  date: string; // "YYYY-MM-DD"
  transactions: TransactionWithRelations[];
  onAdd: (data: CreateTransactionRequest) => Promise<boolean>;
  onUpdate: (id: string, data: TransactionUpdateBody) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}

/** 金額フォーマット */
function formatAmount(amount: number): string {
  return `¥${Math.floor(amount).toLocaleString("ja-JP")}`;
}

/** 取り込み元のバッジ（手入力は出さない） */
function SourceTag({ source }: { source: TransactionWithRelations["source"] }) {
  const map: Partial<Record<TransactionWithRelations["source"], [string, string]>> = {
    csv: ["CSV", "bg-blue-100 text-blue-600"],
    auto: ["定期", "bg-purple-100 text-purple-600"],
    receipt: ["レシート", "bg-amber-100 text-amber-700"],
    // 利用者の AI エージェントが /api/mcp で記録したもの（mywork#882）
    api: ["AI", "bg-violet-100 text-violet-700"],
  };
  const tag = map[source];
  if (!tag) return null;
  return <span className={`ml-1 rounded px-1 py-0.5 ${tag[1]}`}>{tag[0]}</span>;
}

export function DayTransactionList({
  date,
  transactions: allTransactions,
  onAdd,
  onUpdate,
  onDelete,
}: DayTransactionListProps) {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<TransactionWithRelations | null>(null);
  const undoable = useUndoableDelete<TransactionWithRelations>(onDelete);
  const transactions = allTransactions.filter((t) => !undoable.hiddenIds.has(t.id));

  const totalExpense = transactions
    .filter((t) => t.type === "expense")
    .reduce((sum, t) => sum + Number(t.amount), 0);
  const totalIncome = transactions
    .filter((t) => t.type === "income")
    .reduce((sum, t) => sum + Number(t.amount), 0);

  async function handleAdd(data: CreateTransactionRequest) {
    const ok = await onAdd(data);
    if (ok) setShowForm(false);
    return ok;
  }

  // 直している間は、明細の代わりに直すフォームだけを出す（モーダルの中で縦に長くならないように）
  if (editing) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-bold text-gray-900">取引を直す</p>
        <TransactionForm
          key={editing.id}
          defaultDate={date}
          initial={toFormValues(editing)}
          editNote={editNoteFor(editing.source)}
          onUpdate={async (body) => {
            const ok = await onUpdate(editing.id, body);
            if (ok) setEditing(null);
            return ok;
          }}
          onDelete={() => {
            undoable.request(editing);
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 日付サマリー */}
      <div className="flex items-center justify-between rounded-lg bg-gray-50 px-4 py-3">
        <div className="text-sm text-gray-500">
          {date.replace(/-/g, "/")}
        </div>
        <div className="flex gap-4 text-sm font-medium">
          {totalExpense > 0 && (
            <span className="text-red-500">支出 {formatAmount(totalExpense)}</span>
          )}
          {totalIncome > 0 && (
            <span className="text-green-600">収入 +{formatAmount(totalIncome)}</span>
          )}
        </div>
      </div>

      {undoable.pending && (
        <UndoToast
          inline
          label={`${transactionLabel(undoable.pending)} ${undoable.pending.type === "expense" ? "−" : "+"}${formatAmount(Number(undoable.pending.amount))}`}
          onUndo={undoable.undo}
        />
      )}
      {undoable.error && (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
          {undoable.error}
        </p>
      )}

      {/* トランザクション一覧 */}
      {transactions.length > 0 ? (
        <ul className="divide-y divide-gray-100">
          {transactions.map((tx) => (
            <li key={tx.id} className="flex items-center justify-between gap-1 py-1" data-testid="day-tx-row">
              {/* 行を押すと直す（KUP3） */}
              <button
                type="button"
                onClick={() => setEditing(tx)}
                aria-label={`直す: ${transactionLabel(tx)}`}
                className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg py-2 text-left hover:bg-gray-50"
              >
                <span className="flex min-w-0 items-center gap-3">
                  {/* カテゴリカラードット */}
                  <span
                    className="h-3 w-3 rounded-full shrink-0"
                    style={{
                      backgroundColor: tx.category?.color ?? "#D3D3D3",
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-gray-900">
                      {transactionLabel(tx)}
                    </span>
                    <span className="block text-xs text-gray-500">
                      {tx.account?.name}
                      <SourceTag source={tx.source} />
                    </span>
                  </span>
                </span>
                <span
                  className={`shrink-0 text-sm font-medium ${
                    tx.type === "expense" ? "text-red-500" : "text-green-600"
                  }`}
                >
                  {tx.type === "expense" ? "-" : "+"}
                  {formatAmount(Number(tx.amount))}
                </span>
              </button>
              <button
                type="button"
                onClick={() => undoable.request(tx)}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-xl leading-none text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600"
                aria-label={`削除: ${transactionLabel(tx)}`}
                title="削除"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-gray-400">
          この日の収支はありません
        </p>
      )}

      {/* 追加フォーム or 追加ボタン */}
      {showForm ? (
        <TransactionForm
          defaultDate={date}
          onSubmit={handleAdd}
          onCancel={() => setShowForm(false)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="w-full rounded-lg border-2 border-dashed border-gray-200 py-3 text-sm text-gray-400 hover:border-blue-300 hover:text-blue-500 transition-colors"
        >
          + 収支を追加
        </button>
      )}
    </div>
  );
}
