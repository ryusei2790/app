/**
 * @file api/v1/transactions/[id]/route.ts
 * @description 収支の詳細取得（GET）・更新（PUT）・削除（DELETE）エンドポイント。
 * - PUT: 口座・カテゴリを付け替えるときは、付け替え先が自分のものかを確かめる（S3）。種類（kind）の変更は向きとの組み合わせを確かめる（#425 D1）
 * - DELETE: source='auto' の場合は論理削除、それ以外は物理削除
 * DB には withUserDb（RLS が効く）経由でだけ触る。
 */

import { NextRequest } from "next/server";
import { isUuid, withUserDb } from "@/lib/db";
import { checkRefs, normalizeCategoryId } from "@/lib/ownership";
import { checkKindType, parseDateOnly, parseKind, parseYenAmount } from "@/lib/validation/transaction";
import { dateOnlyToDb } from "@/lib/date/jst";
import { ok, error, requireAuth, readJsonBody, serializeTransaction } from "@/lib/api-helpers";
import { requireAuthOrApiKey } from "@/lib/api-key/auth";

type Params = { params: Promise<{ id: string }> };

const NOT_FOUND = () => error("NOT_FOUND", "収支が見つかりません", 404);
const INCLUDE = {
  category: { select: { id: true, name: true, color: true, icon: true } },
  account: { select: { id: true, name: true, type: true } },
} as const;

/** GET /api/v1/transactions/:id — 収支詳細（外向き: API キーでも呼べる） */
export async function GET(request: NextRequest, { params }: Params) {
  const { caller, response } = await requireAuthOrApiKey(request, "getTransaction");
  if (response) return response;
  const user = caller.user;

  const { id } = await params;
  if (!isUuid(id)) return NOT_FOUND();

  const transaction = await withUserDb(user.id, (db) =>
    db.transaction.findFirst({ where: { id, userId: user.id, deletedAt: null }, include: INCLUDE })
  );
  if (!transaction) return NOT_FOUND();

  return ok(serializeTransaction(transaction));
}

/** PUT /api/v1/transactions/:id — 収支更新 */
export async function PUT(request: NextRequest, { params }: Params) {
  const { user, response } = await requireAuth();
  if (response) return response;

  const { id } = await params;
  if (!isUuid(id)) return NOT_FOUND();

  const parsed = await readJsonBody(request);
  if (parsed.response) return parsed.response;
  const body = parsed.body;

  // 更新可能なフィールドのみ抽出（source・user_id の変更は不可）
  const updateData: Record<string, unknown> = {};
  if (body.amount !== undefined) {
    // 金額は1円以上の整数円（T1）
    const amount = parseYenAmount(body.amount);
    if (!amount.ok) return error("VALIDATION_ERROR", amount.message, 422);
    updateData.amount = amount.value;
  }
  if (body.type !== undefined) {
    if (!["income", "expense"].includes(body.type as string)) {
      return error("VALIDATION_ERROR", "type は income または expense です", 422);
    }
    updateData.type = body.type;
  }
  if (body.transaction_date !== undefined) {
    // 日付は実在する YYYY-MM-DD（未来日は可。T2）
    const date = parseDateOnly(body.transaction_date);
    if (!date.ok) return error("VALIDATION_ERROR", date.message, 422);
    updateData.transactionDate = dateOnlyToDb(date.value);
  }
  if (body.kind !== undefined) {
    // 種類（#425 D1）。向きとの組み合わせは既存の値と合わせて下で確かめる
    const kind = parseKind(body.kind);
    if (!kind.ok) return error("VALIDATION_ERROR", kind.message, 422);
    updateData.kind = kind.value;
  }
  const categoryId = body.category_id !== undefined ? normalizeCategoryId(body.category_id) : undefined;
  if (categoryId !== undefined) updateData.categoryId = categoryId;
  if (body.account_id !== undefined) updateData.accountId = body.account_id;
  if (body.note !== undefined) updateData.note = body.note;

  return withUserDb(user.id, async (db) => {
    const transaction = await db.transaction.findFirst({
      where: { id, userId: user.id, deletedAt: null },
      select: { id: true, type: true, kind: true },
    });
    if (!transaction) return NOT_FOUND();

    // 変更後の 向き × 種類 が許される組み合わせか（返金は収入の向きだけ。DB の CHECK でも止まるが 500 にしない）
    const nextKind = (updateData.kind as string | undefined) ?? transaction.kind;
    const nextType = (updateData.type as string | undefined) ?? transaction.type;
    const kindType = checkKindType(nextKind as "normal" | "refund" | "transfer" | "loan", nextType as "income" | "expense");
    if (!kindType.ok) return error("VALIDATION_ERROR", kindType.message, 422);

    // 付け替え先の口座・カテゴリが自分のものか（S3）
    const refs = await checkRefs(db, user.id, { accountId: body.account_id, categoryId });
    if (!refs.ok) return error("NOT_FOUND", refs.message, 404);

    const updated = await db.transaction.update({
      where: { id, userId: user.id },
      data: updateData,
      include: INCLUDE,
    });
    return ok(serializeTransaction(updated));
  });
}

/** DELETE /api/v1/transactions/:id — 収支削除 */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { user, response } = await requireAuth();
  if (response) return response;

  const { id } = await params;
  if (!isUuid(id)) return NOT_FOUND();

  return withUserDb(user.id, async (db) => {
    const transaction = await db.transaction.findFirst({
      where: { id, userId: user.id, deletedAt: null },
    });
    if (!transaction) return NOT_FOUND();

    if (transaction.source === "auto") {
      // 固定費由来のレコードは論理削除（deleted_at をセット）。消すと次の自動生成で復活するため
      await db.transaction.update({ where: { id, userId: user.id }, data: { deletedAt: new Date() } });
    } else {
      // 手動・CSV由来は物理削除
      await db.transaction.delete({ where: { id, userId: user.id } });
    }
    return ok({ id });
  });
}
