/**
 * @file app/(auth)/reset-password/page.tsx
 * @description 再設定のリンク（/reset-password?token=…）から開く画面: 新しいパスワードを決める（mywork#1680 選ぶ点4）。
 *
 * なぜ確定のあとログインさせずにログイン画面へ戻すか:
 *   新しいパスワードを一度打ってもらうと、ブラウザのパスワード保存にも新しい値が入るため。
 * 合言葉は読んだらすぐアドレス欄から消す（画面の共有・履歴に残さない）。
 */

"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

export default function ResetPasswordPage() {
  // useSearchParams は Suspense の中で使う決まり
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  );
}

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // 最初に読んだ値を持ち続ける（アドレス欄から消すと searchParams も空になるため）。"" = リンクに合言葉が無い
  const [token] = useState(() => searchParams.get("token") ?? "");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (token) window.history.replaceState(null, "", window.location.pathname);
  }, [token]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirmation) {
      setError("2つの欄のパスワードが違います。同じものを入れてください。");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/password-reset/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, newPassword: password }),
      });
      if (res.ok) {
        router.push("/login?reset=done");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "パスワードを変えられませんでした。");
    } catch {
      setError("つながりませんでした。通信の状態を確かめて、もう一度お試しください。");
    }
    setLoading(false);
  }

  const inputClass =
    "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-base focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center">
          <h1 className="text-3xl font-bold text-gray-900">カレンダー家計簿</h1>
          <p className="mt-2 text-sm text-gray-600">新しいパスワード</p>
        </div>

        <div className="space-y-4 rounded-xl bg-white p-8 shadow-sm">
          {token === "" ? (
            <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
              リンクが正しくありません。メールのリンクをもう一度開くか、「パスワードを忘れた方」からメールを送り直してください。
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="newPassword" className="block text-sm font-medium text-gray-700">
                  新しいパスワード（8文字以上）
                </label>
                <input
                  id="newPassword"
                  type="password"
                  required
                  minLength={8}
                  maxLength={72}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="newPasswordConfirm" className="block text-sm font-medium text-gray-700">
                  もう一度（確認）
                </label>
                <input
                  id="newPasswordConfirm"
                  type="password"
                  required
                  minLength={8}
                  maxLength={72}
                  autoComplete="new-password"
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  className={inputClass}
                />
              </div>
              {error && (
                <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {loading ? "変えています..." : "パスワードを変える"}
              </button>
            </form>
          )}
          <div className="flex flex-col items-center text-sm">
            <Link href="/forgot-password" className="inline-flex items-center py-2 text-blue-600 hover:underline">
              メールを送り直す
            </Link>
            <Link href="/login" className="inline-flex items-center py-2 text-blue-600 hover:underline">
              ログイン画面へ戻る
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
