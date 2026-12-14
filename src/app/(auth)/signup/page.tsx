/**
 * @file app/(auth)/signup/page.tsx
 * @description サインアップ（新規登録）ページ。
 * 登録後は確認メールを送信し、メール確認後にログイン可能になる。
 * ?next=（AI 接続の同意画面から来たとき。mywork#882）があれば、確認後・登録後にそこへ戻す（中のパスだけ: lib/safe-next.ts）。
 * エラーと入れる前の確かめは日本語（lib/auth/error-message.ts。mywork#1680 ⑨ KUP12・KU12）。
 * 規約とプライバシーポリシーへの同意のチェック（mywork#1729 K7）: チェックしないと Supabase に送らない。
 * 一文（「押すと同意したことになります」）でなくチェックにしたのは、レシートの画像を海外（Anthropic 米国）の AI に送るため、
 * 同意を本人の操作として残せる形にするため（推しと理由は kakebo_next/docs/log.md の 2026-12-06 K7）。
 */

"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/safe-next";
import { authErrorMessage, checkAuthInput, SIGNUP_MIN_PASSWORD } from "@/lib/auth/error-message";

/** 同意のチェックが無いまま押したときの文（E2E の OS2 と同じ文） */
const SIGNUP_CONSENT_REQUIRED = "利用規約とプライバシーポリシーへの同意にチェックを入れてください。";

export default function SignupPage() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  /** 登録後の戻り先。押したときに URL から読む（useSearchParams だと Suspense が要る） */
  function nextPath() {
    return safeNextPath(new URLSearchParams(window.location.search).get("next"));
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    // 空欄・短いパスワード・メールの形は、ブラウザの英語の吹き出しではなく日本語でフォームの上に出す
    const invalid = checkAuthInput(email, password, "signup");
    if (invalid) {
      setError(invalid);
      return;
    }
    // 同意はボタンを押せなくするのではなく、押したときに日本語で知らせる（なぜ押せないのか分からなくならないように）。
    // 入力の誤りを先に出し、全部そろってから同意を確かめる
    if (!agree) {
      setError(SIGNUP_CONSENT_REQUIRED);
      return;
    }
    setLoading(true);

    // Supabase のクライアントは押したときに作る（描画時に作ると、公開キーの無い環境で事前レンダリングが落ちる）
    const { data, error } = await createClient().auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath())}`,
      },
    });

    if (error) {
      // 英語のまま出さない（本番は新規登録を止めている＝mywork#878 の文もここで出る）
      setError(authErrorMessage(error));
      setLoading(false);
      return;
    }

    // メール確認を切っている環境（ローカル等）では、その場でログイン済みになるのでそのまま開く
    if (data.session) {
      router.push(nextPath());
      router.refresh();
      return;
    }

    setSuccess(true);
    setLoading(false);
  }

  if (success) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
        <div className="w-full max-w-md rounded-xl bg-white p-8 text-center shadow-sm">
          <div className="text-4xl">📧</div>
          <h2 className="mt-4 text-xl font-bold text-gray-900">
            確認メールを送信しました
          </h2>
          <p className="mt-2 text-sm text-gray-600">
            {email} に確認メールを送信しました。
            メール内のリンクをクリックしてアカウントを有効化してください。
          </p>
          <Link
            href="/login"
            className="mt-6 inline-block text-sm text-blue-600 hover:underline"
          >
            ログインページへ
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center">
          <h1 className="text-3xl font-bold text-gray-900">カレンダー家計簿</h1>
          <p className="mt-2 text-sm text-gray-600">新規アカウント登録</p>
        </div>

        <form
          onSubmit={handleSignup}
          noValidate
          className="mt-8 space-y-4 rounded-xl bg-white p-8 shadow-sm"
        >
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
              パスワード（{SIGNUP_MIN_PASSWORD}文字以上）
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={SIGNUP_MIN_PASSWORD}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              placeholder="••••••••"
            />
          </div>

          {/* ラベルごと押せる大きさ（44px 以上。tap-text.spec の T2）。リンクは別タブにせず、そのまま読みに行ける */}
          <label className="flex min-h-11 items-start gap-2 py-1 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={agree}
              onChange={(e) => setAgree(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0"
            />
            <span>
              <Link href="/about/terms" className="text-blue-600 underline underline-offset-2">利用規約</Link>と
              <Link href="/about/privacy" className="text-blue-600 underline underline-offset-2">プライバシーポリシー</Link>
              に同意して登録する
            </span>
          </label>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? "登録中..." : "アカウントを作成"}
          </button>

          <p className="text-center text-sm text-gray-600">
            すでにアカウントをお持ちの方は{" "}
            <Link href="/login" className="text-blue-600 underline underline-offset-2">
              ログイン
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}
