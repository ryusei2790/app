/**
 * @file components/settings/DeleteAccountSection.tsx
 * @description 設定「データと書き出し」の一番下、「全削除」の下に置く「退会（アカウントごと消す）」（mywork#1729 K4、X7）。
 *
 *   ① バックアップ（完全形式）を保存（保存できるまで次へ進めない。全削除と同じ）
 *   ② 確認のため「退会」と入力（全削除の「削除」とは別の語にして、取り違えて押さないようにする）
 *   ③ 退会する → POST /api/v1/account/delete-account → この端末のログインも消して /login?deleted=done へ
 *
 * 有料のプランは、退会と同時に API の側で Stripe を解約する（mywork#1835 A5）。ここではそのことを説明するだけ。
 * 本人（管理者、OWNER_USER_IDS）には説明だけを出してボタンを出さない（API でも 403 で止めている）。
 * 保存の処理は DataPanel の saveFullBackup を受け取って使う（前回のバックアップの日付の記録を1か所にするため）。
 */

"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { errorMessage } from "@/lib/errors/api-error";

/** 退会の確認語（lib/account/delete-account.ts の DELETE_ACCOUNT_CONFIRM_WORD と同じ。サーバーの部品を画面に持ち込まないよう写す） */
const WITHDRAW_WORD = "退会";

export function DeleteAccountSection({
  canDeleteAccount,
  saveFullBackup,
}: {
  /** false なら本人（管理者）。説明だけ出す */
  canDeleteAccount: boolean;
  /** 完全形式を保存して、保存できたらファイル名を返す（できなければ null） */
  saveFullBackup: () => Promise<string | null>;
}) {
  const [backupFile, setBackupFile] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [confirmWord, setConfirmWord] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  // ①の保存が済んだら②の欄へ移る（全削除と同じ動き）
  useEffect(() => {
    if (backupFile) confirmRef.current?.focus();
  }, [backupFile]);

  async function backupFirst() {
    setBackingUp(true);
    setMsg(null);
    const filename = await saveFullBackup();
    if (filename) setBackupFile(filename);
    else setMsg("バックアップを保存できなかったので、退会には進めません");
    setBackingUp(false);
  }

  async function withdraw() {
    if (!backupFile || confirmWord !== WITHDRAW_WORD) return;
    setWithdrawing(true);
    setMsg(null);
    try {
      const res = await fetch("/api/v1/account/delete-account", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: confirmWord }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message ?? "退会に失敗しました（何も消えていません）");
      // サーバー側のユーザーはもう無いので、この端末に残ったログインだけを消す（global だとサーバーに問い合わせて失敗する）
      await createClient().auth.signOut({ scope: "local" }).catch(() => undefined);
      // 画面の状態ごと捨てるため、router ではなく読み込み直しで移る
      window.location.assign("/login?deleted=done");
    } catch (e) {
      setMsg(errorMessage(e, "退会に失敗しました（何も消えていません）"));
      setWithdrawing(false);
    }
  }

  const canWithdraw = backupFile !== null && confirmWord === WITHDRAW_WORD && !withdrawing;

  return (
    <section data-testid="delete-account" className="rounded-xl border border-red-300 bg-white p-4 space-y-3">
      <h3 className="text-sm font-semibold text-red-700">退会（アカウントごと消す）</h3>
      {!canDeleteAccount ? (
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
          このアカウントは管理者なので、画面からは退会できません。
        </p>
      ) : (
        <>
          <p className="text-xs text-gray-600">
            上の「全削除」で消えるもの<strong>に加えて</strong>、ログインのアカウント（メールアドレス）・決算日の設定・要望・レシートの読み取り回数の記録も消します。
            <strong>元に戻せません。</strong>同じメールアドレスでログインできなくなります。消す前に必ずバックアップを保存します。
          </p>
          <p data-testid="delete-account-plan-note" className="text-xs text-gray-600">
            有料のプランを契約しているときは、退会と同時にその場で解約し、次からのお支払いも止まります（支払い済みの期間の残りの返金はありません）。
            解約できなかったときは退会せず、何も消しません。
          </p>
          <ol className="space-y-3 text-sm">
            <li>
              <p className="mb-1 text-xs font-medium text-gray-700">① バックアップ（完全形式）を保存</p>
              {backupFile ? (
                <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">保存しました: {backupFile}</p>
              ) : (
                <button
                  type="button"
                  onClick={backupFirst}
                  disabled={backingUp}
                  className="w-full rounded-lg border border-gray-300 py-2.5 text-sm font-medium text-gray-800 disabled:opacity-50"
                >
                  {backingUp ? "保存中…" : "バックアップを保存して退会へ進む"}
                </button>
              )}
            </li>
            <li>
              <label className="block text-xs font-medium text-gray-700">
                ② 確認のため「{WITHDRAW_WORD}」と入力
                <input
                  type="text"
                  ref={confirmRef}
                  value={confirmWord}
                  onChange={(e) => setConfirmWord(e.target.value)}
                  disabled={!backupFile}
                  autoComplete="off"
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100"
                />
              </label>
            </li>
            <li>
              <button
                type="button"
                onClick={withdraw}
                disabled={!canWithdraw}
                className="w-full rounded-lg bg-red-700 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {withdrawing ? "退会しています…" : "退会する"}
              </button>
            </li>
          </ol>
        </>
      )}
      {msg && <p data-testid="delete-account-result" role="status" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{msg}</p>}
    </section>
  );
}
