/**
 * @file api/v1/api-keys/route.ts
 * @description API キーの一覧（GET）・発行（POST）エンドポイント（mywork#1863 段2）。設定画面専用（Cookie のログインだけ。
 * API キー自身で鍵を作らせない）。
 * - GET: 自分の鍵（失効済みも）を新しい順に。ハッシュ・平文は返さない。meta.api_allowed で画面が先に「使えるプランか」を知る
 * - POST: 名前（1〜50字）を受けて発行。使えるプラン（API_PLAN_IDS）と本人だけ（403）、有効な鍵は MAX_ACTIVE_KEYS 本まで（409）。
 *   **平文はこの応答だけ**（DB にはハッシュだけ）。Cache-Control: no-store
 * DB には withUserDb（RLS が効く）経由でだけ触る。
 */

import { withUserDb } from "@/lib/db";
import { created, error, ok, readJsonBody, requireAuth, serializeApiKey } from "@/lib/api-helpers";
import { generateApiKey, MAX_ACTIVE_KEYS } from "@/lib/api-key/key";
import { getEntitlement } from "@/lib/billing/entitlement";
import { apiPlanMessage } from "@/lib/billing/plans";

const MAX_NAME = 50;

/** GET /api/v1/api-keys — 自分の鍵の一覧 */
export async function GET() {
  const { user, response } = await requireAuth();
  if (response) return response;

  const [keys, entitlement] = await Promise.all([
    withUserDb(user.id, (db) => db.apiKey.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } })),
    getEntitlement(user),
  ]);

  return ok(keys.map(serializeApiKey), { total: keys.length, api_allowed: entitlement.api, max_active: MAX_ACTIVE_KEYS });
}

/** POST /api/v1/api-keys — 鍵の発行 */
export async function POST(request: Request) {
  const { user, response } = await requireAuth();
  if (response) return response;

  const parsed = await readJsonBody(request);
  if (parsed.response) return parsed.response;
  const name = typeof parsed.body.name === "string" ? parsed.body.name.trim() : "";
  if (name.length < 1 || name.length > MAX_NAME) {
    return error("VALIDATION_ERROR", `名前は1〜${MAX_NAME}文字で入力してください`, 422);
  }

  // 1. 使えるプランか（使えない人に鍵を作らせない。鍵を使うたびにも見る: lib/api-key/auth.ts）
  const entitlement = await getEntitlement(user);
  if (!entitlement.api) return error("FORBIDDEN", apiPlanMessage(), 403);

  // 2. 発行（有効な鍵の数を数えてから作る。同時に押された場合はわずかに超えうるが、悪用の余地は小さい）
  const key = generateApiKey();
  const result = await withUserDb(user.id, async (db) => {
    const active = await db.apiKey.count({ where: { userId: user.id, revokedAt: null } });
    if (active >= MAX_ACTIVE_KEYS) return null;
    return db.apiKey.create({
      data: { userId: user.id, name, keyHash: key.hash, keyPrefix: key.prefix, scope: "read" },
    });
  });
  if (!result) {
    return error("CONFLICT", `有効な API キーは${MAX_ACTIVE_KEYS}本までです。使わない鍵を失効してから作ってください`, 409);
  }

  // 3. 平文はこの応答だけ。キャッシュさせない
  const res = created({ ...serializeApiKey(result), key: key.plaintext });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
