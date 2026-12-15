/**
 * @file api/v1/fixed-costs/route.ts
 * @description 定期支出・定期収入の一覧取得（GET）・登録（POST）エンドポイント（テスト一覧 C）。
 * DB には withUserDb（RLS が効く）経由でだけ触る。口座・カテゴリは自分のものだけ使える（S3）。
 * 件数の上限は設けない（R1）。周期は毎週・隔週・毎月・毎年、種別は支出・収入（R2・R4）。
 * サブスクの管理欄（is_subscription・管理/解約 URL・次回更新日・支払いカード・メモ、mywork#742 ②）も同じ1件に持つ。
 */

import { withUserDb } from "@/lib/db";
import { checkRefs, normalizeCategoryId } from "@/lib/ownership";
import { parseFixedCostInput, type FixedCostFields, type SubscriptionFields } from "@/lib/validation/fixed-cost";
import { dateOnlyToDb, todayJst } from "@/lib/date/jst";
import { monthlyEquivalent, type Cycle } from "@/lib/fixed-costs/schedule";
import { conditionFromRecord, nextDueDate, txFromRecord } from "@/lib/fixed-costs/expand";
import { countMatches } from "@/lib/fixed/classify";
import { getUsdJpyRate, usdToYen } from "@/lib/fx/usd-jpy";
import { ok, created, error, requireAuth, readJsonBody, serializeFixedCost } from "@/lib/api-helpers";
import { requireAuthOrApiKey } from "@/lib/api-key/auth";

const INCLUDE = {
  category: { select: { id: true, name: true, color: true } },
  account: { select: { id: true, name: true, type: true } },
} as const;

/**
 * GET /api/v1/fixed-costs — 一覧（R9）（外向き: API キーでも呼べる）
 * 次回の支払日（next_date）の昇順。止めている・終わったものは next_date=null で最後。
 * meta に月あたりの支出合計・収入合計（有効なものだけ。毎年は ÷12、毎週は ×52÷12）。
 * ドル建ての定期は、いまのドル円（latest）で円に直した目安 amount_yen を付け、月の合計にもその円で入れる。
 *   相場が取れなければ amount_yen=null・合計に入れない・meta.usd_jpy=null（画面で「相場が取れず合計に入っていない」と出す）。
 * 各定期に matched_count（固定の条件に当てはまった手入力・CSV の取引の件数。条件が合っているかを本人が確かめる用）。
 */
export async function GET(request: Request) {
  const { caller, response } = await requireAuthOrApiKey(request, "listFixedCosts");
  if (response) return response;
  const user = caller.user;

  const { fixedCosts, txs } = await withUserDb(user.id, async (db) => {
    const fixedCosts = await db.fixedCost.findMany({ where: { userId: user.id }, include: INCLUDE, orderBy: { createdAt: "asc" } });
    // 条件のある定期があるときだけ、全期間の手入力・CSV の取引を読んで件数を数える
    const txs = fixedCosts.some((fc) => fc.matchNote || fc.categoryId)
      ? await db.transaction.findMany({
          where: { userId: user.id, deletedAt: null, source: { not: "auto" } },
          select: { transactionDate: true, amount: true, type: true, categoryId: true, note: true, source: true },
        })
      : [];
    return { fixedCosts, txs };
  });

  const today = todayJst();
  const usdJpy = fixedCosts.some((fc) => fc.currency === "USD") ? await getUsdJpyRate("latest") : null;
  const yenOf = (fc: (typeof fixedCosts)[number]): number | null =>
    fc.currency === "USD" ? (usdJpy === null ? null : usdToYen(Number(fc.amount), usdJpy)) : Number(fc.amount);
  const counts = countMatches(txs.map(txFromRecord), fixedCosts.map(conditionFromRecord));
  const items = fixedCosts.map((fc) => ({
    ...serializeFixedCost(fc),
    amount_yen: yenOf(fc),
    next_date: nextDueDate(fc, today),
    matched_count: counts[fc.id] ?? 0,
  }));
  // next_date の昇順・null は最後。同じ日なら登録順（findMany の並びを保つ安定ソート）
  items.sort((a, b) => {
    if (a.next_date === b.next_date) return 0;
    if (a.next_date === null) return 1;
    if (b.next_date === null) return -1;
    return a.next_date < b.next_date ? -1 : 1;
  });

  let monthlyExpense = 0;
  let monthlyIncome = 0;
  for (const fc of fixedCosts) {
    const yen = yenOf(fc);
    if (!fc.isActive || yen === null) continue;
    const m = monthlyEquivalent(yen, fc.cycle as Cycle);
    if (fc.type === "income") monthlyIncome += m;
    else monthlyExpense += m;
  }

  return ok(items, {
    total: items.length,
    monthly_expense_total: monthlyExpense,
    monthly_income_total: monthlyIncome,
    usd_jpy: usdJpy,
  });
}

/** POST /api/v1/fixed-costs — 登録 */
export async function POST(request: Request) {
  const { user, response } = await requireAuth();
  if (response) return response;

  const parsed = await readJsonBody(request);
  if (parsed.response) return parsed.response;
  const body = parsed.body;

  if (!body.account_id) return error("VALIDATION_ERROR", "account_id は必須です", 422);
  const input = parseFixedCostInput(body, "create", todayJst());
  if (!input.ok) return error("VALIDATION_ERROR", input.message, 422);
  const f = input.value as FixedCostFields & SubscriptionFields;
  const categoryId = normalizeCategoryId(body.category_id) ?? null;

  return withUserDb(user.id, async (db) => {
    // 口座・カテゴリの所有確認
    const refs = await checkRefs(db, user.id, { accountId: body.account_id, categoryId });
    if (!refs.ok) return error("NOT_FOUND", refs.message, 404);

    const fixedCost = await db.fixedCost.create({
      data: {
        userId: user.id,
        accountId: body.account_id as string,
        categoryId: categoryId as string | null,
        name: f.name,
        amount: f.amount,
        type: f.type,
        cycle: f.cycle,
        billingDay: f.billingDay,
        billingMonth: f.billingMonth,
        startDate: dateOnlyToDb(f.startDate),
        endDate: f.endDate ? dateOnlyToDb(f.endDate) : null,
        isActive: f.isActive,
        matchNote: f.matchNote,
        matchAnyAmount: f.matchAnyAmount,
        currency: f.currency,
        isSubscription: f.isSubscription,
        manageUrl: f.manageUrl,
        cancelUrl: f.cancelUrl,
        nextRenewalDate: f.nextRenewalDate ? dateOnlyToDb(f.nextRenewalDate) : null,
        paymentCard: f.paymentCard,
        memo: f.memo,
      },
      include: INCLUDE,
    });
    return created(serializeFixedCost(fixedCost));
  });
}
