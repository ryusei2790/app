/**
 * @file lib/supabase/jwt.ts
 * @description JWT の本体を読む小さな部品。Proxy からも読めるよう、DB や next/headers に依存しない。
 */

/** JWT の本体（署名は見ない）。base64url を読めなければ null */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(json);
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  } catch {
    return null;
  }
}
