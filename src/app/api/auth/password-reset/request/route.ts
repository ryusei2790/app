/**
 * @file api/auth/password-reset/request/route.ts
 * @description パスワードを忘れたときの受付（mywork#1680 選ぶ点4）。ログイン前に呼ぶのでログインは要らない。
 * 中身は lib/auth/password-reset.ts。ここは返事の形（ステータスと文）を決めるだけ。
 * メールの設定が無いあいだは 503（code: mail_not_configured）。登録が無いメールでも、在るときと同じ 200。
 */

import { NextResponse, type NextRequest } from "next/server";
import { clientIp, requestPasswordReset, resolveResetOrigin } from "@/lib/auth/password-reset";

export const dynamic = "force-dynamic";

const REPLIES = {
  not_configured: [503, { code: "mail_not_configured", error: "いまはメールでの再設定を受け付けていません。" }],
  invalid_email: [400, { code: "invalid_email", error: "メールアドレスの形で入力してください。" }],
  rate_limited: [429, { code: "rate_limited", error: "受付が続いています。1時間ほど待ってからもう一度お試しください。" }],
  failed: [502, { code: "send_failed", error: "メールを送れませんでした。少し時間をおいて、もう一度お試しください。" }],
  accepted: [200, { ok: true }],
} as const;

/** POST /api/auth/password-reset/request — { email } */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { email?: unknown };
  const outcome = await requestPasswordReset({
    email: body.email,
    ip: clientIp(request.headers),
    origin: resolveResetOrigin(request.nextUrl.origin),
  });
  const [status, payload] = REPLIES[outcome];
  return NextResponse.json(payload, { status });
}
