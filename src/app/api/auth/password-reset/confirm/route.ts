/**
 * @file api/auth/password-reset/confirm/route.ts
 * @description 再設定のリンクの画面から、新しいパスワードを確定する（mywork#1680 選ぶ点4）。
 * ログインはさせない（Cookie を出さない）。画面はログイン画面へ戻して、新しいパスワードで入ってもらう。
 */

import { NextResponse, type NextRequest } from "next/server";
import { PasswordResetError, confirmPasswordReset } from "@/lib/auth/password-reset";

export const dynamic = "force-dynamic";

/** POST /api/auth/password-reset/confirm — { token, newPassword } */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { token?: unknown; newPassword?: unknown };
  try {
    await confirmPasswordReset({ token: body.token, newPassword: body.newPassword });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof PasswordResetError) {
      return NextResponse.json({ code: e.code, error: e.message }, { status: 400 });
    }
    console.error("[password-reset] 確定に失敗", e instanceof Error ? e.message : "unknown");
    return NextResponse.json(
      { code: "failed", error: "パスワードを変えられませんでした。少し時間をおいて、もう一度お試しください。" },
      { status: 500 },
    );
  }
}
