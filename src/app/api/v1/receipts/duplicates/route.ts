/**
 * @file api/v1/receipts/duplicates/route.ts
 * @description レシートを保存する前の「同じものがもう入っていないか」の照合（mywork#1846）。読むだけで、何も書かない。
 * 入れようとしているレシートの 日付 × 合計 で、利用者自身の今のデータを探す（画像は保存していないので使わない）:
 *   A. receipts（purchased_at = 日付 かつ total = 合計。ぶら下がる取引が消されていない）
 *   B. transactions（日付・金額が同じ支出。通常の取引で、source が receipt 以外。カテゴリで分けたレシートは A でだけ当たる）
 * 店名・明細は当たったかどうかには使わず、強さの印（sameMerchant・sameItems）にだけ使う。
 * user は JWT からだけ取り、DB は withUserDb（RLS の中）。回数（usage）には数えない。ログに店名・金額を出さない。
 */

import { withUserDb } from "@/lib/db";
import { dateOnlyToDb, dbToDateOnly } from "@/lib/date/jst";
import { error, ok, readJsonBody, requireAuth } from "@/lib/api-helpers";
import { parseDuplicateCheckInput } from "@/lib/validation/receipt";
import { itemsMatch, merchantsMatch, rankCandidates, type DuplicateCandidate } from "@/lib/receipt/duplicates";

/** 日付の集合で読む最大件数（1回の照合で読みすぎない） */
const READ_LIMIT = 500;

/** POST /api/v1/receipts/duplicates — 入れようとしているレシートと同じものを探す */
export async function POST(request: Request) {
  const { user, response } = await requireAuth();
  if (response) return response;

  const parsed = await readJsonBody(request);
  if (parsed.response) return parsed.response;
  const input = parseDuplicateCheckInput(parsed.body);
  if (!input.ok) return error("VALIDATION_ERROR", input.message, 422);
  const checks = input.value;

  // 入力の日付の集合（重複を除く）
  const dates = [...new Set(checks.map((c) => c.transaction_date))].map(dateOnlyToDb);

  return withUserDb(user.id, async (db) => {
    // 1. 同じ日付のレシートと取引をそれぞれ1回ずつ読む（金額の一致は JS で。Decimal → Number）
    const receipts = await db.receipt.findMany({
      where: { userId: user.id, purchasedAt: { in: dates }, transaction: { deletedAt: null } },
      include: { transaction: { select: { id: true, account: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
      take: READ_LIMIT,
    });
    const txs = await db.transaction.findMany({
      where: {
        userId: user.id,
        transactionDate: { in: dates },
        type: "expense",
        kind: "normal",
        deletedAt: null,
        source: { not: "receipt" },
      },
      include: { account: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: READ_LIMIT,
    });

    // 2. 入力の1枚ごとに、日付×合計が同じものを候補にする
    const results = checks.map((c, index) => {
      const list: DuplicateCandidate[] = [];
      for (const r of receipts) {
        if (dbToDateOnly(r.purchasedAt) !== c.transaction_date || Number(r.total) !== c.total) continue;
        const stored = (Array.isArray(r.items) ? r.items : []) as { name?: unknown; amount?: unknown }[];
        const storedItems = stored.map((it) => ({ name: String(it.name ?? ""), amount: Number(it.amount) }));
        list.push({
          kind: "receipt",
          transactionId: r.transaction.id,
          date: c.transaction_date,
          amount: Number(r.total),
          label: r.merchant,
          source: "receipt",
          accountName: r.transaction.account?.name ?? null,
          createdAt: r.createdAt.toISOString(),
          itemCount: storedItems.length,
          sameMerchant: merchantsMatch(c.merchant, r.merchant),
          sameItems: itemsMatch(c.items, storedItems),
        });
      }
      for (const t of txs) {
        if (dbToDateOnly(t.transactionDate) !== c.transaction_date || Number(t.amount) !== c.total) continue;
        list.push({
          kind: "transaction",
          transactionId: t.id,
          date: c.transaction_date,
          amount: Number(t.amount),
          label: t.note ?? "",
          source: t.source,
          accountName: t.account?.name ?? null,
          createdAt: t.createdAt.toISOString(),
          itemCount: null,
          sameMerchant: merchantsMatch(c.merchant, t.note ?? ""),
          sameItems: false,
        });
      }
      return { index, candidates: rankCandidates(list) };
    });

    return ok({ results });
  });
}
