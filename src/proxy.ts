/**
 * @file proxy.ts
 * @description Next.js 16 の Proxy（旧: middleware）。
 * 全リクエストで Supabase セッションを更新し、
 * 未認証ユーザーを /login にリダイレクトする。
 * App Router の Server Component でセッションが取れるよう
 * Cookie を確実に更新することが主な役割。
 *
 * Next.js 16 から middleware.ts → proxy.ts に名称変更。
 * エクスポート関数名も `middleware` → `proxy` に変更。
 */

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/safe-next";
import { readSupabaseEnv } from "@/lib/supabase/env";
import { getSessionUser } from "@/lib/supabase/session-user";

/**
 * ログインが要る画面か（未ログインなら /login へ回す）。
 * Supabase の設定が無いときの分岐でも同じ判定を使うため関数に切り出した。
 */
function isProtectedPath(pathname: string): boolean {
  return (
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/calendar") ||
    pathname.startsWith("/transactions") ||
    pathname.startsWith("/import") ||
    pathname.startsWith("/fixed-costs") ||
    pathname.startsWith("/settings") ||
    pathname.startsWith("/receipts") ||
    pathname.startsWith("/review") ||
    pathname.startsWith("/budget") ||
    ["/start", "/entry", "/closing", "/extensions", "/chat"].some((p) => pathname.startsWith(p))
  );
  // /about/definitions（数字の定義）はログイン前でも読める（mywork#425 第1弾）
}

export async function proxy(request: NextRequest) {
  // Supabase の URL・キーが無い環境（Vercel の Preview。環境変数は Production だけ）では、
  // createServerClient が例外を投げ、Proxy は全パスで動くので規約・ログイン画面まで全部 500 になっていた
  // （mywork#1729、2026-12-06 に実行時ログ「Your project's URL and Key are required to create a Supabase client!」で確認）。
  // 設定が無いときは「未ログイン」として扱う: ログインが要る画面は /login へ、公開ページはそのまま返す。
  // 本番 DB を Preview に繋がない方針（2026-10-14）はそのまま。
  const supabaseEnv = readSupabaseEnv();
  if (!supabaseEnv) {
    if (isProtectedPath(request.nextUrl.pathname)) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      return NextResponse.redirect(url);
    }
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    supabaseEnv.url,
    supabaseEnv.key,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          // リクエスト側の Cookie を更新
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          // レスポンス側の Cookie も更新（これをしないとセッションが消える）
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // セッションを取得（これにより Cookie が更新される）
  const user = await getSessionUser(supabase);

  // 未認証ユーザーが保護ルートにアクセスした場合はログインへ
  const isProtectedRoute = isProtectedPath(request.nextUrl.pathname);

  if (!user && isProtectedRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  // 認証済みユーザーが /login や /signup にアクセスした場合はカレンダーへ
  const isAuthRoute =
    request.nextUrl.pathname === "/login" ||
    request.nextUrl.pathname === "/signup";

  // ?next= があればそこへ（AI 接続の同意画面から来たとき。中のパスだけ: lib/safe-next.ts）
  if (user && isAuthRoute) {
    return NextResponse.redirect(new URL(safeNextPath(request.nextUrl.searchParams.get("next")), request.url));
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * 以下を除く全パスに適用:
     * - _next/static（静的ファイル）
     * - _next/image（画像最適化）
     * - favicon.ico
     * - sw.js・manifest.webmanifest（PWA。ログイン前でも取れる必要がある）
     * - api/mcp・.well-known（AI エージェントの窓口。Cookie ではなく Bearer トークンで守る: mywork#882）
     */
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.webmanifest|api/mcp|\\.well-known|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
