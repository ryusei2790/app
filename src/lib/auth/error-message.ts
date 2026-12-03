/**
 * @file lib/auth/error-message.ts
 * @description ログイン・新規登録のエラーを日本語の1文にする（mywork#1680 ⑨ KUP12、KU12）。
 * Supabase Auth は英語（例「Invalid login credentials」）で返すので、code と message から言い換える。
 * 分からないものも英語のまま出さず、「うまくいきませんでした」にする。
 * 入れる前の確かめ（空欄・短いパスワード・メールの形）も、ブラウザの英語の吹き出しではなくここの文で出す。
 */

/** 新規登録のパスワードの最短（Supabase の既定と同じ） */
export const SIGNUP_MIN_PASSWORD = 6;

type AuthLikeError = { code?: string | null; message?: string | null; name?: string | null; status?: number | null };

/** Supabase Auth のエラー → 日本語 */
export function authErrorMessage(err: AuthLikeError | null | undefined): string {
  const code = (err?.code ?? "").toLowerCase();
  const msg = (err?.message ?? "").toLowerCase();
  const name = err?.name ?? "";
  const has = (...words: string[]) => words.some((w) => code === w || msg.includes(w));

  if (has("invalid_credentials", "invalid login credentials")) {
    return "メールアドレスかパスワードが違います。";
  }
  if (has("email_not_confirmed", "email not confirmed")) {
    return "メールアドレスの確認がまだです。届いたメールのリンクを押してから、もう一度ログインしてください。";
  }
  if (has("signup_disabled", "signups not allowed") || /signup.*not allowed/.test(msg)) {
    // 本番は新規登録を止めている（本人専用。mywork#878）
    return "いまは新規登録を受け付けていません。トップページから公開のお知らせを受け取れます。";
  }
  if (has("user_already_exists", "email_exists", "user already registered")) {
    return "このメールアドレスはもう登録されています。ログインしてください。";
  }
  if (has("weak_password") || /password should be at least/.test(msg)) {
    return `パスワードは${SIGNUP_MIN_PASSWORD}文字以上にしてください。`;
  }
  if (has("email_address_invalid", "validation_failed") || /(invalid|unable to validate) email/.test(msg)) {
    return "メールアドレスの形が正しくありません。";
  }
  if (has("over_request_rate_limit", "over_email_send_rate_limit") || err?.status === 429 || /rate limit/.test(msg)) {
    return "続けて試した回数が多すぎます。しばらく待ってから、もう一度お試しください。";
  }
  if (name === "AuthRetryableFetchError" || /failed to fetch|network/.test(msg)) {
    return "つながりませんでした。通信の状態を確かめて、もう一度お試しください。";
  }
  return "うまくいきませんでした。時間をおいて、もう一度お試しください。";
}

/** ざっくりしたメールの形（@ の前後に文字があり、後ろに . がある） */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * 送る前の確かめ。問題があれば日本語の1文、無ければ null。
 * mode=signup のときだけパスワードの長さを見る（ログインは今のパスワードが短くても通す）。
 */
export function checkAuthInput(email: string, password: string, mode: "login" | "signup"): string | null {
  const e = email.trim();
  if (!e) return "メールアドレスを入れてください。";
  if (!EMAIL_SHAPE.test(e)) return "メールアドレスの形が正しくありません。";
  if (!password) return "パスワードを入れてください。";
  if (mode === "signup" && password.length < SIGNUP_MIN_PASSWORD) {
    return `パスワードは${SIGNUP_MIN_PASSWORD}文字以上にしてください。`;
  }
  return null;
}
