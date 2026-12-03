/**
 * @file hooks/useAccounts.ts
 * @description 口座一覧を取得するカスタムフック。
 * createAccount は、口座が 0 の人が手入力・レシートの確認の口座の欄からその場で口座を作るため（mywork#1680 KUP1）。
 * 設定の口座管理へ移ると入れかけた金額が消えるので、画面を離れずに作って一覧に足す。
 */

"use client";

import { useState, useEffect, useCallback } from "react";
import type { Account, AccountType } from "@/types/database";
import { apiErrorMessage, errorMessage } from "@/lib/errors/api-error";

export function useAccounts() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/v1/accounts");
        if (!res.ok) throw new Error(await apiErrorMessage(res, "口座の取得に失敗しました"));
        const json = await res.json();
        setAccounts(json.data);
      } catch (e) {
        setError(errorMessage(e, "不明なエラー"));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  /**
   * 口座を1つ作って一覧の最後に足す。作った口座を返す（失敗は null と error）。
   * 既存の POST /api/v1/accounts をそのまま呼ぶだけ（DB・API の変更なし）。
   */
  const createAccount = useCallback(async (name: string, type: AccountType): Promise<Account | null> => {
    setError(null);
    try {
      const res = await fetch("/api/v1/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, type }),
      });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "口座を作れませんでした"));
      const account = (await res.json()).data as Account;
      setAccounts((prev) => [...prev, account]);
      return account;
    } catch (e) {
      setError(errorMessage(e, "口座を作れませんでした"));
      return null;
    }
  }, []);

  return { accounts, loading, error, createAccount };
}
