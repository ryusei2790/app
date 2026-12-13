/**
 * @file lib/quota.ts
 * @description レシート読み取りの使いすぎ対策（テスト一覧 E: L1〜L6）。
 *
 * 上限: 1人 1日5枚・月30枚、アプリ全体 月3,000枚（環境変数で変えられる）。
 * 社長アカウント（OWNER_USER_IDS）は全体の上限から除き、全体の枚数にも数えない（本人決定 2026-10-08）。
 * 社長は1日・月の上限もなし（本人決定 2026-10-30 mywork#878）。使った記録（費用の把握用）は残す。
 * プランの契約がある人（mywork#1729 K8）は、プランの月の枚数だけ（1日の上限なし・全体の上限から外す）。
 * 人ごとの上限の決め方は lib/billing/plans.ts の receiptQuotaFor。契約なしの人は K10 までは上の無料の上限のまま。
 *
 * 使い方（レシート API）:
 *   const q = await reserveReceiptParse(user);      // 上限内なら予約（ここで1枚分を押さえる）
 *   if (!q.ok) return 429 + q.message;               // 日本語の理由
 *   try { AI で読む; await finishReceiptParse(q.logId, user.id, "succeeded", 使用量) }
 *   catch { await finishReceiptParse(q.logId, user.id, "failed") }  // 失敗は数えない（L6）
 * 予約と数える処理は DB 関数の中で1本に並べて行うので、同時に何回呼ばれても上限を超えない（L5）。
 */

import { getEntitlement } from "@/lib/billing/entitlement";
import { planMonthCapMessage, receiptQuotaFor, type Entitlement } from "@/lib/billing/plans";
import { countReceiptUsage, finishReceiptParseRow, reserveReceiptParseRow, type ReceiptParseOutcome } from "@/lib/admin-db";

export type QuotaReason = "user_day" | "user_month" | "global_month";

export interface QuotaLimits {
  userDay: number;
  userMonth: number;
  globalMonth: number;
}

function intEnv(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v > 0 ? v : fallback;
}

/** 上限（呼ぶたびに環境変数を読む。テストや運用で変えたとき再起動なしで効くように） */
export function quotaLimits(): QuotaLimits {
  return {
    userDay: intEnv("RECEIPT_QUOTA_USER_DAY", 5),
    userMonth: intEnv("RECEIPT_QUOTA_USER_MONTH", 30),
    globalMonth: intEnv("RECEIPT_QUOTA_GLOBAL_MONTH", 3000),
  };
}

/** 画面にそのまま出す理由。どれも「手入力ならできる」ことを添える */
export function quotaMessage(reason: QuotaReason, limits: QuotaLimits = quotaLimits()): string {
  switch (reason) {
    case "user_day":
      return `今日のレシート読み取りは上限（${limits.userDay}枚）に達しました。日本時間の0時に戻ります。手入力なら今すぐ登録できます。`;
    case "user_month":
      return `今月のレシート読み取りは上限（${limits.userMonth}枚）に達しました。来月1日に戻ります。手入力なら今すぐ登録できます。`;
    case "global_month":
      return "今月はアプリ全体のレシート読み取りの上限に達したため、読み取りを止めています。来月1日に再開します。手入力なら今すぐ登録できます。";
  }
}

type User = { id: string; email?: string };

export type ReserveResult =
  | { ok: true; logId: string }
  | { ok: false; reason: QuotaReason; message: string };

/**
 * 1枚分を予約する。
 * @param opts.now テストで日・月の切り替えを確かめるためだけに使う（本番は省略＝いま）
 */
export async function reserveReceiptParse(user: User, opts: { now?: Date } = {}): Promise<ReserveResult> {
  const limits = quotaLimits();
  const now = opts.now ?? new Date();
  // 1. その人の上限を決める（本人＝上限なし／プラン＝月の枚数だけ／契約なし＝今の無料の上限）
  const ent = await getEntitlement(user, { now });
  const q = receiptQuotaFor(ent, limits);
  // 2. 予約（判定と記録は DB 関数の中で1本に並べる: L5）
  const r = await reserveReceiptParseRow({
    userId: user.id,
    userMonth: q.userMonth,
    userDay: q.userDay,
    globalMonth: limits.globalMonth,
    exemptGlobal: q.exemptGlobal,
    now,
  });
  if (r.logId) return { ok: true, logId: r.logId };
  const reason = r.reason as QuotaReason;
  return { ok: false, reason, message: messageFor(reason, ent, limits) };
}

/** 断るときの文。プランの人が月の上限に当たったら、プランの名前と枚数で書く */
function messageFor(reason: QuotaReason, ent: Entitlement, limits: QuotaLimits): string {
  if (ent.kind === "plan" && reason === "user_month") return planMonthCapMessage(ent.plan!);
  return quotaMessage(reason, limits);
}

/** 予約を閉じる。succeeded だけが枚数に数える（failed・cancelled は数えない: L6） */
export async function finishReceiptParse(
  logId: string,
  userId: string,
  status: "succeeded" | "failed" | "cancelled",
  usage?: { model?: string; inputTokens?: number; outputTokens?: number; costUsd?: number },
  outcome?: ReceiptParseOutcome
): Promise<void> {
  await finishReceiptParseRow(logId, userId, status, usage, outcome);
}

export interface ReceiptUsage {
  day: { used: number; limit: number; remaining: number };
  month: { used: number; limit: number; remaining: number };
  /** いま読み取りを使えるか（本人の残りがあり、全体も止まっていない） */
  available: boolean;
  /** 社長アカウント（回数の上限なし）。画面は残り枚数の代わりに「上限なし」と出す */
  unlimited: boolean;
  /** 1日の上限が無い（プランの人）。画面は「今月あと◯枚」だけを出す。day は month と同じ数にしてある */
  noDailyLimit: boolean;
  /** 契約中のプラン（無ければ null）。画面に名前を出す用 */
  plan: { id: string; label: string } | null;
}

/** 残り回数（画面の表示用） */
export async function getReceiptUsage(user: User, opts: { now?: Date } = {}): Promise<ReceiptUsage> {
  const limits = quotaLimits();
  const now = opts.now ?? new Date();
  const ent = await getEntitlement(user, { now });
  const c = await countReceiptUsage(user.id, now);
  const usage = (used: number, limit: number) => ({ used, limit, remaining: Math.max(0, limit - used) });

  // 本人: 上限なし（数は無料の上限で出すが、画面は「上限なし」と出す。前と同じ）
  if (ent.kind === "owner") {
    return {
      day: usage(c.usedDay, limits.userDay),
      month: usage(c.usedMonth, limits.userMonth),
      available: true,
      unlimited: true,
      noDailyLimit: false,
      plan: null,
    };
  }
  // プラン: 月の枚数だけ。1日の上限は無いので、day は「今日読んだ数」と今月の残りをそのまま入れる
  if (ent.kind === "plan") {
    const month = usage(c.usedMonth, ent.plan!.receiptMonth);
    return {
      day: { used: c.usedDay, limit: month.limit, remaining: month.remaining },
      month,
      available: month.remaining > 0,
      unlimited: false,
      noDailyLimit: true,
      plan: { id: ent.plan!.id, label: ent.plan!.label },
    };
  }
  // 契約なし: 今の無料の上限（K10 までは前と同じ）
  const day = usage(c.usedDay, limits.userDay);
  const month = usage(c.usedMonth, limits.userMonth);
  const globalOpen = c.usedGlobal < limits.globalMonth;
  return {
    day,
    month,
    available: day.remaining > 0 && month.remaining > 0 && globalOpen,
    unlimited: false,
    noDailyLimit: false,
    plan: null,
  };
}
