/**
 * @file hooks/useTransactions.ts
 * @description 収支データの取得・作成・更新・削除を行うカスタムフック。
 * /api/v1/transactions エンドポイントと通信し、状態管理を担う。
 * - updateTransaction: 一覧・日の明細の行を押して開く「直す」画面から呼ぶ（mywork#1680 KUP3。PUT は前からある）
 * - deleteTransaction: keepalive 付き。「元に戻す」の時間が過ぎる前に画面を閉じても、送った削除が途中で切れないように（KUP2）
 */

"use client";

import { useState, useEffect, useCallback } from "react";
import type { TransactionWithRelations } from "@/types/database";
import type { CreateTransactionRequest } from "@/types/api";
import type { TransactionUpdateBody } from "@/lib/transactions/edit";
import { apiErrorMessage, errorMessage } from "@/lib/errors/api-error";

interface UseTransactionsOptions {
  year: number;
  month: number;
  accountId?: string;
  categoryId?: string;
}

interface UseTransactionsReturn {
  transactions: TransactionWithRelations[];
  loading: boolean;
  error: string | null;
  refetch: () => void;
  createTransaction: (data: CreateTransactionRequest) => Promise<boolean>;
  updateTransaction: (id: string, data: TransactionUpdateBody) => Promise<boolean>;
  deleteTransaction: (id: string) => Promise<boolean>;
}

export function useTransactions({
  year,
  month,
  accountId,
  categoryId,
}: UseTransactionsOptions): UseTransactionsReturn {
  const [transactions, setTransactions] = useState<TransactionWithRelations[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        year: String(year),
        month: String(month),
        ...(accountId ? { account_id: accountId } : {}),
        ...(categoryId ? { category_id: categoryId } : {}),
      });

      const res = await fetch(`/api/v1/transactions?${params}`);
      if (!res.ok) throw new Error(await apiErrorMessage(res, "収支の取得に失敗しました"));

      const json = await res.json();
      setTransactions(json.data);
    } catch (e) {
      setError(errorMessage(e, "収支の取得に失敗しました"));
    } finally {
      setLoading(false);
    }
  }, [year, month, accountId, categoryId]);

  // 読み込みは次のマイクロタスクで始める（effect の中で同期的に setState しない: react-hooks/set-state-in-effect）
  useEffect(() => {
    void Promise.resolve().then(fetchTransactions);
  }, [fetchTransactions]);

  /** 収支を新規作成する */
  const createTransaction = async (
    data: CreateTransactionRequest
  ): Promise<boolean> => {
    try {
      const res = await fetch("/api/v1/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        throw new Error(await apiErrorMessage(res, "作成に失敗しました"));
      }
      await fetchTransactions(); // 一覧を再取得
      return true;
    } catch (e) {
      setError(errorMessage(e, "保存に失敗しました"));
      return false;
    }
  };

  /** 収支を直す（中身を丸ごと送る。送らなかった欄は変わらない） */
  const updateTransaction = async (id: string, data: TransactionUpdateBody): Promise<boolean> => {
    try {
      const res = await fetch(`/api/v1/transactions/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "直せませんでした"));
      await fetchTransactions();
      return true;
    } catch (e) {
      setError(errorMessage(e, "直せませんでした"));
      return false;
    }
  };

  /** 収支を削除する */
  const deleteTransaction = async (id: string): Promise<boolean> => {
    try {
      // keepalive: 画面を閉じる・別のアプリへ移るときに送る削除（useUndoableDelete の flush）が切れないように
      const res = await fetch(`/api/v1/transactions/${id}`, {
        method: "DELETE",
        keepalive: true,
      });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "削除に失敗しました"));
      await fetchTransactions();
      return true;
    } catch (e) {
      setError(errorMessage(e, "削除に失敗しました"));
      return false;
    }
  };

  return {
    transactions,
    loading,
    error,
    refetch: fetchTransactions,
    createTransaction,
    updateTransaction,
    deleteTransaction,
  };
}
