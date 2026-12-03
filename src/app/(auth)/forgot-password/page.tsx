/**
 * @file app/(auth)/forgot-password/page.tsx
 * @description パスワードを忘れたとき: メールを入れて再設定のリンクを受け取る（mywork#1680 選ぶ点4、KU13）。
 *
 * 返事の出し分け（本人の決め: 嘘の「送りました」を出さない）:
 * - 200: 「登録されているアドレスなら送りました」（登録の有無は言わない）
 * - 503 mail_not_configured: メールの設定がまだ。送っていないことと、いまできることを出す
 * - それ以外: サーバーの文をそのまま（形が違う・回数の上限・送れなかった）
 */

"use client";

import { useState } from "react";
import Link from "next/link";

type Outcome = { kind: "sent" } | { kind: "unavailable" } | { kind: "error"; message: string };

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setOutcome(null);
    try {
      const res = await fetch("/api/auth/password-reset/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
      if (res.ok) setOutcome({ kind: "sent" });
      else if (data.code === "mail_not_configured") setOutcome({ kind: "unavailable" });
      else setOutcome({ kind: "error", message: data.error ?? "うまくいきませんでした。もう一度お試しください。" });
    } catch {
      setOutcome({ kind: "error", message: "つながりませんでした。通信の状態を確かめて、もう一度お試しください。" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center">
          <h1 className="text-3xl font-bold text-gray-900">カレンダー家計簿</h1>
          <p className="mt-2 text-sm text-gray-600">パスワードの再設定</p>
        </div>

        <div className="space-y-4 rounded-xl bg-white p-8 shadow-sm">
          {outcome?.kind === "sent" ? (
            <div role="status" className="space-y-2 rounded-lg bg-green-50 p-3 text-sm text-green-800">
              <p className="font-medium">登録されているアドレスなら、再設定のメールを送りました。</p>
              <p>メールのリンクを1時間以内に開いて、新しいパスワードを決めてください。届かないときは、迷惑メールのフォルダも見てください。</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <p className="text-sm text-gray-600">ログインに使っているメールアドレスに、再設定のリンクを送ります。</p>
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-gray-700">
                  メールアドレス
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-base focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  placeholder="example@email.com"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {loading ? "送っています..." : "再設定のメールを送る"}
              </button>
            </form>
          )}

          {outcome?.kind === "unavailable" && (
            <div role="alert" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-medium">いまはメールでの再設定を受け付けていません（メールは送っていません）。</p>
              <p>パスワードが分かる端末でログインしたままなら、そのまま使えます。メールで再設定できるようになるまで、もうしばらくお待ちください。</p>
            </div>
          )}

          {outcome?.kind === "error" && (
            <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
              {outcome.message}
            </div>
          )}

          <p className="text-center text-sm">
            <Link href="/login" className="inline-flex items-center py-2 text-blue-600 hover:underline">
              ログイン画面へ戻る
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
