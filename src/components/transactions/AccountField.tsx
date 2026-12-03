/**
 * @file components/transactions/AccountField.tsx
 * @description 口座の欄（手入力・取引を直す画面・レシートの確認で共通。mywork#1680 KUP1・KU01）。
 * - 口座が 0 の人（登録したて）には、選ぶ欄の代わりに「財布（現金）を作って使う」を出す。
 *   設定の口座管理へ移ると入れかけた金額が消えるので、画面を離れずに作って、そのまま選んだ状態にする
 * - 口座が1つの人は、親が pickAccountId で自動で選んでおく（ここは選ばれた値を出すだけ）
 */

"use client";

import { useState } from "react";
import type { Account, AccountType } from "@/types/database";
import { DEFAULT_ACCOUNT } from "@/lib/transactions/edit";

interface AccountFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (accountId: string) => void;
  accounts: Account[];
  loading: boolean;
  createAccount: (name: string, type: AccountType) => Promise<Account | null>;
  /** 選ぶ欄の見た目（画面ごとに揃える） */
  selectClassName: string;
  labelClassName: string;
}

export function AccountField({
  id,
  label,
  value,
  onChange,
  accounts,
  loading,
  createAccount,
  selectClassName,
  labelClassName,
}: AccountFieldProps) {
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!loading && accounts.length === 0) {
    return (
      <div>
        <p className={labelClassName}>{label}</p>
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="no-account">
          <p>口座がまだありません。お金が出入りする所（財布など）を1つ作ると保存できます。</p>
          <button
            type="button"
            disabled={creating}
            onClick={async () => {
              setCreating(true);
              setFailed(false);
              const acc = await createAccount(DEFAULT_ACCOUNT.name, DEFAULT_ACCOUNT.type);
              setCreating(false);
              if (acc) onChange(acc.id);
              else setFailed(true);
            }}
            className="mt-2 min-h-11 w-full rounded-lg bg-amber-600 px-4 text-sm font-medium text-white disabled:opacity-50"
          >
            {creating ? "作っています…" : `「${DEFAULT_ACCOUNT.name}」を作って使う`}
          </button>
          {failed && <p className="mt-2 text-red-700">口座を作れませんでした。もう一度押してください。</p>}
          <p className="mt-2 text-xs text-amber-800">カード・銀行の口座は、あとで メニュー → 設定 → 口座 で足せます。</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <label htmlFor={id} className={labelClassName}>
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={selectClassName}>
        <option value="">{loading ? "読み込み中…" : "選択してください"}</option>
        {accounts.map((acc) => (
          <option key={acc.id} value={acc.id}>
            {acc.name}
          </option>
        ))}
      </select>
    </div>
  );
}
