/**
 * @file lib/api-key/auth.ts
 * @description 外向きにした「読む」API（6つの GET）の認証（mywork#1863 段2 PR-B）。
 *
 * 2通りの入口を1つにまとめる:
 *   - Authorization: Bearer kbk_…（API キー）… 利用者が自分のスクリプトから使う。プラン（API_PLAN_IDS）と回数上限を見る
 *   - Authorization が無い（Cookie のログイン）… 画面の使い方。今までどおり、プラン・回数は見ない
 * 書く API（POST・PUT・DELETE）はここを通さず requireAuth()（Cookie だけ）のまま。鍵では書けない（⑤A 読むだけ）。
 * OAuth のトークン（MCP 用）はここでは受けない（形が鍵ではないので 401）。
 */

import { error, requireAuth } from "@/lib/api-helpers";
import { withUserDb } from "@/lib/db";
import { findActiveApiKeyByHash, touchApiKeyLastUsed } from "@/lib/admin-db";
import { getEntitlement } from "@/lib/billing/entitlement";
import { apiPlanMessage } from "@/lib/billing/plans";
import { checkMcpLimits, recordMcpCall } from "@/lib/mcp/rate-limit";
import { readBearer } from "@/lib/mcp/token";
import { hashApiKey, looksLikeApiKey } from "./key";

/** 呼び出した人。via は何で確かめたか（鍵のときはメールを持たないので空） */
export type ApiCaller = { user: { id: string; email: string }; via: "cookie" | "api_key" };

export type ApiAuthResult = { caller: ApiCaller; response: null } | { caller: null; response: Response };

/** 鍵が駄目なときの共通の 401（無い・形が違う・失効・でたらめを区別しない） */
const badKey = () => error("UNAUTHORIZED", "API キーが正しくありません", 401);

/**
 * 認証する。
 * @param operationId 仕様書（docs/spec/openapi.yaml）の operationId。呼び出し記録（mcp_calls.tool）に残る。
 *   仕様書の「外に出す操作」とコードの対応は tests/unit/openapi-routes.test.ts が見張る
 */
export async function requireAuthOrApiKey(request: Request, operationId: string): Promise<ApiAuthResult> {
  const header = request.headers.get("authorization");

  // 8. 鍵が無ければ画面の使い方（Cookie）。プラン・回数は見ない
  if (header === null) {
    const { user, response } = await requireAuth();
    if (response) return { caller: null, response };
    return { caller: { user, via: "cookie" }, response: null };
  }

  // 1. 見出しから鍵を取り出す。取れない・鍵の形でない（OAuth のトークンなど）は 401。DB には問い合わせない
  const key = readBearer(header);
  if (!key || !looksLikeApiKey(key)) return { caller: null, response: badKey() };

  // 2. ハッシュの一致で引く（平文は比べない・残さない）。無い・失効は 401
  const found = await findActiveApiKeyByHash(hashApiKey(key));
  if (!found) return { caller: null, response: badKey() };

  // 3. scope（いまは read だけ。広げたときの守り）
  if (found.scope !== "read") return { caller: null, response: error("FORBIDDEN", "この API キーでは使えません", 403) };

  // 4. プラン。API_PLAN_IDS のプランと本人だけ
  const entitlement = await getEntitlement({ id: found.userId });
  if (!entitlement.api) return { caller: null, response: error("FORBIDDEN", apiPlanMessage(), 403) };

  // 5・6. 回数（1分60回。AI 接続と合算）を数え、通ったら1回分を記録する（同じトランザクション）
  const limit = await withUserDb(found.userId, async (db) => {
    const check = await checkMcpLimits(db, found.userId, false);
    if (!check.ok) return check;
    await recordMcpCall(db, { userId: found.userId, clientId: `api_key:${found.prefix}`, tool: operationId, isWrite: false, ok: true });
    return check;
  });
  if (!limit.ok) {
    const res = error("RATE_LIMITED", limit.message, 429);
    res.headers.set("Retry-After", "60");
    return { caller: null, response: res };
  }

  // 7. 最後に使った時刻（60秒に1回だけ書く）
  await touchApiKeyLastUsed(found.id, new Date());

  return { caller: { user: { id: found.userId, email: "" }, via: "api_key" }, response: null };
}
