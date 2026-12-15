/**
 * @file api/v1/api-keys/[id]/route.ts
 * @description API キーの失効（DELETE）エンドポイント（mywork#1863 段2）。設定画面専用（Cookie のログインだけ）。
 * 行は消さず revoked_at を入れる（「いつ・どの鍵を失効したか」を残す。DB の権限も revoked_at の更新だけ）。
 * 本人の行だけが対象（他人の id は 404）。すでに失効した鍵は 200 でそのまま返す（押し直しで失敗にしない）。
 */

import { isUuid, withUserDb } from "@/lib/db";
import { error, ok, requireAuth, serializeApiKey } from "@/lib/api-helpers";

type Params = { params: Promise<{ id: string }> };

const NOT_FOUND = () => error("NOT_FOUND", "API キーが見つかりません", 404);

/** DELETE /api/v1/api-keys/:id — 失効 */
export async function DELETE(_request: Request, { params }: Params) {
  const { user, response } = await requireAuth();
  if (response) return response;

  const { id } = await params;
  if (!isUuid(id)) return NOT_FOUND();

  return withUserDb(user.id, async (db) => {
    // まだ有効なものだけ失効する。0件なら「もう失効済み」か「無い・他人のもの」
    await db.apiKey.updateMany({ where: { id, userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    const key = await db.apiKey.findFirst({ where: { id, userId: user.id } });
    if (!key) return NOT_FOUND();
    return ok(serializeApiKey(key));
  });
}
