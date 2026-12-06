/**
 * @file lib/auth/password-reset.ts
 * @description パスワードを忘れたときの再設定（mywork#1680 選ぶ点4、KU13）。
 *   1. 受付: ログイン画面でメールを入れる → 再設定のリンクをメールで送る
 *   2. 確定: リンクの画面（/reset-password）で新しいパスワードを決める → 書き換える（ログインはさせない）
 *
 * なぜ Supabase の resetPasswordForEmail（Supabase がメールを送る）を使わないか:
 *   - 送るには Supabase 側の送信設定（SMTP）・リダイレクト URL・メールの文面を変える＝本番の認証の設定を変えることになる
 *   - 本番は「Require current password when updating」が ON（運用手順書 7.）。再設定の画面から
 *     updateUser({ password }) を呼ぶと今のパスワードを求められうる
 *   - ブラウザが作る PKCE のリンクは、頼んだのと同じブラウザでしか開けない（ホーム画面のアプリで頼んで
 *     メールのアプリから開くと失敗する）
 *   そこで Supabase には合言葉（hashed_token）だけを作らせ（admin.generateLink はメールを送らない）、
 *   メールは CompanyBrain（公式 LINE の新着 mywork#999）と同じ Resend・mail.frural.jp で送る。
 *   確定はサーバーで verifyOtp → admin.updateUserById。
 *
 * 要る環境変数（サーバーだけ。NEXT_PUBLIC_ を付けない）:
 *   RESEND_API_KEY・MAIL_FROM・SUPABASE_SERVICE_ROLE_KEY。どれかが無いあいだは受付が 503
 *   （code: mail_not_configured）を返し、画面は「送れない」と正直に出す（嘘の「送りました」を出さない）。
 *   ⚠ SUPABASE_SERVICE_ROLE_KEY は RLS を通らない鍵。この再設定の2か所（合言葉を作る・パスワードを書く）以外で使わない。
 *
 * 守り:
 *   - 登録が無いメールでも、在るときと同じ返事（誰が使っているかを探らせない）
 *   - 合言葉は1回だけ・期限つき（Supabase の Email OTP の期限。本番も既定の1時間）
 *   - リンクの origin は本番では固定（Host を偽ったリンクを送らせない）。固定の値は lib/app-origin.ts
 *     （環境変数 APP_ORIGIN、無ければ今の本番の URL。mywork#1729 K1）
 *   - 同じメール・同じ IP からの受付の回数に上限（インスタンスごとのメモリ）
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { productionOrigin } from "@/lib/app-origin";

export const RESET_PATH = "/reset-password";
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 72; // Supabase Auth（bcrypt）が扱える上限

const RESEND_BASE_URL = "https://api.resend.com";
const SEND_TIMEOUT_MS = 8_000;
const LIMITS = {
  perEmail: { max: 3, windowMs: 60 * 60 * 1000 },
  perIp: { max: 10, windowMs: 60 * 60 * 1000 },
};
/** 宛先として扱う形（空白・改行・ヘッダーに混ぜられる文字を含むものは弾く） */
const EMAIL_PATTERN = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

export type ResetConfig = {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  resendApiKey: string;
  mailFrom: string;
  resendBaseUrl: string;
};

export type RequestOutcome = "not_configured" | "invalid_email" | "rate_limited" | "accepted" | "failed";

export class PasswordResetError extends Error {
  constructor(
    message: string,
    readonly code: "weak_password" | "invalid_token",
  ) {
    super(message);
  }
}

/** 受付の回数。key → 受け付けた時刻の配列 */
const attempts = new Map<string, number[]>();

/** テスト用: 回数を消す */
export function resetPasswordResetState() {
  attempts.clear();
}

/** 環境変数から設定を読む。1つでも足りなければ null（＝送らない） */
export function readResetConfig(env: Record<string, string | undefined> = process.env): ResetConfig | null {
  const pick = (key: string) => String(env[key] ?? "").trim();
  const config = {
    supabaseUrl: pick("NEXT_PUBLIC_SUPABASE_URL"),
    anonKey: pick("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
    serviceRoleKey: pick("SUPABASE_SERVICE_ROLE_KEY"),
    resendApiKey: pick("RESEND_API_KEY"),
    mailFrom: pick("MAIL_FROM"),
    resendBaseUrl: (pick("RESEND_BASE_URL") || RESEND_BASE_URL).replace(/\/+$/, ""),
  };
  const required = [config.supabaseUrl, config.anonKey, config.serviceRoleKey, config.resendApiKey, config.mailFrom];
  return required.every(Boolean) ? config : null;
}

/**
 * リンクに使う origin。本番は固定（Host ヘッダから作らない）、プレビュー・ローカルはリクエストの origin。
 * 本番の値は環境変数 APP_ORIGIN（無ければ今の URL）。置き場を移して URL が変わってもコードを直さないため（#1729 K1）。
 */
export function resolveResetOrigin(requestOrigin: string, env: Record<string, string | undefined> = process.env): string {
  if (env.VERCEL_ENV === "production") return productionOrigin(env);
  return requestOrigin.replace(/\/+$/, "");
}

/** x-forwarded-for の先頭（Vercel では実際の相手） */
export function clientIp(headers: Headers): string {
  return (headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}

export function buildResetMail(resetUrl: string) {
  return {
    subject: "【カレンダー家計簿】パスワードの再設定",
    text: [
      "カレンダー家計簿のパスワードの再設定を受け付けました。",
      "下のリンクを開いて、新しいパスワードを決めてください。",
      "",
      resetUrl,
      "",
      "リンクは1時間以内に、1回だけ使えます。期限が切れたら、ログイン画面の「パスワードを忘れた方」からもう一度送ってください。",
      "心当たりが無い場合は、このメールは捨ててください。パスワードは変わりません。",
      "",
      "このメールはカレンダー家計簿から送っています。返信はできません。",
    ].join("\n"),
  };
}

/** 新しいパスワードの長さを確かめる（8〜72文字）。違えば PasswordResetError（weak_password） */
export function validateNewPassword(password: unknown): asserts password is string {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    throw new PasswordResetError(`新しいパスワードは${MIN_PASSWORD_LENGTH}文字以上にしてください。`, "weak_password");
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new PasswordResetError(`新しいパスワードは${MAX_PASSWORD_LENGTH}文字以内にしてください。`, "weak_password");
  }
}

type Deps = {
  config?: ResetConfig | null;
  fetchImpl?: typeof fetch;
  now?: number;
  adminClient?: Pick<SupabaseClient, "auth">;
  sessionClient?: Pick<SupabaseClient, "auth">;
};

/**
 * 受付。戻り値で画面の返事を決める（api/auth/password-reset/request）。
 *
 * 処理の流れ:
 *   1. 設定が無ければ not_configured（何もしない）
 *   2. メールの形を見る
 *   3. 回数を数える（登録の有無を見る前に。上限の返事で登録の有無が分からないように）
 *   4. generateLink（recovery）で合言葉を作る。登録が無ければ accepted（送らない）
 *   5. Resend で送る。送れなければ failed（登録が在ると分かっている人に「送りました」と言わない）
 */
export async function requestPasswordReset(
  input: { email: unknown; ip: string; origin: string },
  deps: Deps = {},
): Promise<RequestOutcome> {
  const config = deps.config !== undefined ? deps.config : readResetConfig();
  if (!config) return "not_configured";

  const email = String(input.email ?? "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return "invalid_email";

  const now = deps.now ?? Date.now();
  if (!takeAttempt(`ip:${input.ip}`, LIMITS.perIp, now) || !takeAttempt(`email:${email}`, LIMITS.perEmail, now)) {
    return "rate_limited";
  }

  const admin = deps.adminClient ?? createAdminClient(config);
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  const hashed = data?.properties?.hashed_token;
  if (error || !hashed) {
    // 登録が無いとき（404 user_not_found）は、在るときと同じ返事にする
    if (isUserNotFound(error)) return "accepted";
    console.error("[password-reset] 合言葉を作れませんでした", error?.status ?? "", error?.code ?? "");
    return "failed";
  }

  const resetUrl = `${input.origin}${RESET_PATH}?token=${encodeURIComponent(hashed)}`;
  const sent = await sendResetMail(email, resetUrl, config, deps.fetchImpl ?? fetch);
  return sent ? "accepted" : "failed";
}

/**
 * 確定。合言葉を確かめて新しいパスワードを書く。失敗は PasswordResetError（weak_password / invalid_token）。
 * 確かめるために出来たセッションは使わないので閉じる（ほかの端末のログイン・AI との接続はそのまま）。
 */
export async function confirmPasswordReset(input: { token: unknown; newPassword: unknown }, deps: Deps = {}) {
  validateNewPassword(input.newPassword);
  const token = String(input.token ?? "").trim();
  if (!token) throw invalidToken();
  const config = deps.config !== undefined ? deps.config : readResetConfig();
  // 設定が無いあいだはリンクも出していないので、届いた合言葉は無効として扱う
  if (!config) throw invalidToken();

  const session = deps.sessionClient ?? createSessionClient(config);
  const { data, error } = await session.auth.verifyOtp({ token_hash: token, type: "recovery" });
  const userId = data?.user?.id;
  if (error || !userId) throw invalidToken();
  await session.auth.signOut({ scope: "local" }).catch(() => undefined);

  const admin = deps.adminClient ?? createAdminClient(config);
  const { error: updateError } = await admin.auth.admin.updateUserById(userId, { password: input.newPassword });
  if (updateError) throw new Error(`パスワードの更新に失敗しました: ${updateError.code ?? updateError.status ?? ""}`);
}

async function sendResetMail(to: string, resetUrl: string, config: ResetConfig, fetchImpl: typeof fetch): Promise<boolean> {
  const { subject, text } = buildResetMail(resetUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${config.resendBaseUrl}/emails`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.resendApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: config.mailFrom, to: [to], subject, text }),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error("[password-reset] メールを送れませんでした HTTP", response.status);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[password-reset] メールを送れませんでした", e instanceof Error ? e.name : "unknown");
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** サーバー専用・セッションを持たないクライアント（毎回作る。ほかの処理にセッションを持ち込まない） */
function clientOptions() {
  return { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
}

function createAdminClient(config: ResetConfig) {
  return createClient(config.supabaseUrl, config.serviceRoleKey, clientOptions());
}

function createSessionClient(config: ResetConfig) {
  return createClient(config.supabaseUrl, config.anonKey, clientOptions());
}

function isUserNotFound(error: { status?: number; code?: string } | null): boolean {
  return Boolean(error && (error.code === "user_not_found" || error.status === 404));
}

function takeAttempt(key: string, { max, windowMs }: { max: number; windowMs: number }, now: number) {
  const recent = (attempts.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= max) {
    attempts.set(key, recent);
    return false;
  }
  recent.push(now);
  attempts.set(key, recent);
  return true;
}

function invalidToken() {
  return new PasswordResetError(
    "リンクの期限が切れたか、すでに使われています。ログイン画面の「パスワードを忘れた方」から、もう一度メールを送ってください。",
    "invalid_token",
  );
}
