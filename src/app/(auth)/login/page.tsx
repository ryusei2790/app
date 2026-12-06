/**
 * @file app/(auth)/login/page.tsx
 * @description ログインページ。
 * メール＋パスワード認証。Google OAuth は NEXT_PUBLIC_GOOGLE_LOGIN=on のときだけボタンを出す
 * （本番の Supabase で Google が無効で、押すと英語のエラーになっていた。mywork#1680 ⑨ KP4・K15）。
 * エラーは日本語（lib/auth/error-message.ts。KUP12・KU12）。
 * 認証成功後は ?next=（このサイトの中のパスだけ。lib/safe-next.ts）か /calendar へ進む。
 * ?next= は AI 接続の同意画面（/oauth/consent）から戻ってくるため（mywork#882）。
 */

"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useRouter, useSearchParams } from "next/navigation";
import { safeNextPath } from "@/lib/safe-next";
import { authErrorMessage, checkAuthInput } from "@/lib/auth/error-message";

/** Google でログインのボタンを出すか（ビルド時に決まる。既定は出さない） */
const GOOGLE_LOGIN_ENABLED = process.env.NEXT_PUBLIC_GOOGLE_LOGIN === "on";

export default function LoginPage() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Supabase のクライアントは押したときに作る（描画時に作ると、公開キーの無い環境で事前レンダリングが落ちる）

  /** ログイン後の戻り先。useSearchParams を使うと Suspense が要るので、押したときに URL から読む */
  function nextPath() {
    return safeNextPath(new URLSearchParams(window.location.search).get("next"));
  }

  /** メール＋パスワードでログイン */
  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    // 空欄・メールの形はブラウザの英語の吹き出しではなく、日本語でフォームの上に出す
    const invalid = checkAuthInput(email, password, "login");
    if (invalid) {
      setError(invalid);
      return;
    }
    setLoading(true);

    const { error } = await createClient().auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setError(authErrorMessage(error));
      setLoading(false);
      return;
    }

    router.push(nextPath());
    router.refresh();
  }

  /** Google OAuth でログイン */
  async function handleGoogleLogin() {
    setError(null);
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath())}`,
      },
    });
    if (error) setError(authErrorMessage(error));
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center">
          <h1 className="text-3xl font-bold text-gray-900">カレンダー家計簿</h1>
          <p className="mt-2 text-sm text-gray-600">アカウントにログイン</p>
        </div>

        <form
          onSubmit={handleEmailLogin}
          noValidate
          className="mt-8 space-y-4 rounded-xl bg-white p-8 shadow-sm"
        >
          <Suspense fallback={null}>
            <ResetDoneNotice />
            <AccountDeletedNotice />
          </Suspense>

          {error && (
            <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="email"
              className="block text-sm font-medium text-gray-700"
            >
              メールアドレス
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              placeholder="example@email.com"
            />
          </div>

          <div>
            <label
              htmlFor="password"
              className="block text-sm font-medium text-gray-700"
            >
              パスワード
            </label>
            <input
              id="password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              placeholder="••••••••"
            />
            {/* 忘れたときの入口（mywork#1680 選ぶ点4、KU13） */}
            <div className="text-right">
              <Link href="/forgot-password" className="inline-flex items-center py-2 text-sm text-blue-600 hover:underline">
                パスワードを忘れた方
              </Link>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? "ログイン中..." : "ログイン"}
          </button>

          {GOOGLE_LOGIN_ENABLED && (
            <>
              <div className="relative my-4">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-gray-200" />
                </div>
                <div className="relative flex justify-center text-xs text-gray-500">
                  <span className="bg-white px-2">または</span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleGoogleLogin}
                className="w-full rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Google でログイン
              </button>
            </>
          )}

          <p className="text-center text-sm text-gray-600">
            アカウントをお持ちでない方は{" "}
            <Link
              href="/signup"
              // AI 接続の途中（?next= 付き）なら、登録画面にも戻り先を引き継ぐ
              onClick={(e) => {
                if (!window.location.search) return;
                e.preventDefault();
                router.push(`/signup?next=${encodeURIComponent(nextPath())}`);
              }}
              className="text-blue-600 underline underline-offset-2"
            >
              新規登録
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}

/**
 * 再設定を終えて戻ってきたとき（/login?reset=done）の案内。
 * useSearchParams は Suspense の中で使う決まりなので、この小さな部品だけを包む（ページ全体は包まない）。
 */
function ResetDoneNotice() {
  if (useSearchParams().get("reset") !== "done") return null;
  return (
    <div role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">
      パスワードを変えました。新しいパスワードでログインしてください。
    </div>
  );
}

/**
 * 退会を終えて移ってきたとき（/login?deleted=done）の案内（mywork#1729 K4）。
 * ResetDoneNotice と同じく、この小さな部品だけを Suspense で包む。
 */
function AccountDeletedNotice() {
  if (useSearchParams().get("deleted") !== "done") return null;
  return (
    <div role="status" data-testid="account-deleted-notice" className="rounded-lg bg-gray-100 p-3 text-sm text-gray-800">
      退会しました。アカウントとデータを消しました。ご利用ありがとうございました。
    </div>
  );
}
