/**
 * @file lib/home/month-card.ts
 * @description ホームの「今月の数字」の1枚（mywork#1680 ⑦ KUP5＝KP7・KUP8）。
 *
 * 本人が承認したホームの形（標準は手入力・レシート・決算の3つ。mywork#1150 Q2 A）は変えず、その上に1枚足す。
 * 出すもの: 今月の支出（今日まで）・目標と残り（無ければ「決める」の入口）・要確認の件数・決算までの日数（または決算のお知らせ）。
 *
 * 設計:
 * - 数字は全部 summarize（lib/aggregate/monthly.ts）の定義のまま。画面では足し算しない（D9）。AI は使わない
 * - 「何を出すか」は buildHomeCard（純粋な関数）に寄せ、日付の境目（決算日の当日・過ぎた後・先月の決算がまだ）をテストで固める
 * - DB から読むのは loadHomeMonth だけ。withUserDb を1回だけ開き、その中で今月の取引・目標・決算日・提案の有無を読む（RLS が効く）
 * - 定期の見込み・ドル円は読まない（ホームを開くたびに外へ通信しないため。見込み込みの数字はダッシュボード）
 */

import type { UserDb } from "@/lib/db";
import { withUserDb } from "@/lib/db";
import { dateOnlyToDb } from "@/lib/date/jst";
import { loadMonthTxs } from "@/lib/aggregate/load";
import { monthEnd, summarize } from "@/lib/aggregate/monthly";
import { closingDateOf, prevMonth, type ClosingDay } from "@/lib/closing/bot";

/** buildHomeCard に渡す事実（DB から読んだもの。計算前） */
export interface HomeMonthFacts {
  /** JST の今日 "YYYY-MM-DD" */
  today: string;
  /** 今月の支出（購入−返金、今日まで） */
  expense: number;
  /** 今月の記録の件数（購入・返金・収入。0 なら「まず1件」を出す） */
  recordCount: number;
  /** 今月の支出の目標（円）。決めていなければ null */
  goal: number | null;
  /** 要確認の件数（返金候補＋未割り当て＋重複候補。予定は数えない＝直すものではないので） */
  reviewCount: number;
  /** 決算日（1〜28、null＝月末） */
  closingDay: ClosingDay;
  /** 今月の決算の提案を作ったか */
  reported: boolean;
  /** 先月に記録があるか・先月の決算の提案を作ったか */
  prevHasRecords: boolean;
  prevReported: boolean;
}

/** 決算の1行の中身。画面の文言は HomeMonthCard が決める */
export type ClosingNotice =
  | { kind: "prev-pending"; month: string } // 先月の決算日を過ぎたのに、先月の決算がまだ
  | { kind: "days"; days: number } // 今月の決算日まであと N日
  | { kind: "today" } // 今日が決算日
  | { kind: "ready" } // 決算日を過ぎた（まだ作っていない）
  | { kind: "done" }; // 今月は決算済み

export interface HomeCard {
  /** "YYYY-MM" */
  month: string;
  /** 「12月」 */
  monthLabel: string;
  hasRecords: boolean;
  expense: number;
  /** 目標があるときだけ。ratio は 0〜1（棒の長さ。超えたら 1） */
  goal: { goal: number; left: number; over: boolean; ratio: number } | null;
  reviewCount: number;
  closing: ClosingNotice;
}

/** "YYYY-MM-DD" 同士の日数（b − a）。どちらも JST の日付だけなので UTC で数えてずれない */
export function daysBetween(a: string, b: string): number {
  const ms = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  return Math.round(ms / 86_400_000);
}

/**
 * 決算の1行を決める。
 * 先月の決算がまだなら、それを先に出す（月末締めの人は決算日が月の最後の1日だけなので、翌月に入ると知らせが消えてしまう＝KF7）。
 * 先月に記録が無い人（加入したばかり）には出さない。
 */
export function closingNotice(f: Pick<HomeMonthFacts, "today" | "closingDay" | "reported" | "prevHasRecords" | "prevReported">): ClosingNotice {
  const month = f.today.slice(0, 7);
  const prev = prevMonth(month);
  if (f.prevHasRecords && !f.prevReported && f.today > closingDateOf(prev, f.closingDay)) {
    return { kind: "prev-pending", month: prev };
  }
  if (f.reported) return { kind: "done" };
  const days = daysBetween(f.today, closingDateOf(month, f.closingDay));
  if (days > 0) return { kind: "days", days };
  return days === 0 ? { kind: "today" } : { kind: "ready" };
}

/** 事実 → ホームの1枚の中身（純粋な関数） */
export function buildHomeCard(f: HomeMonthFacts): HomeCard {
  const month = f.today.slice(0, 7);
  const goal =
    f.goal === null
      ? null
      : {
          goal: f.goal,
          left: f.goal - f.expense,
          over: f.expense > f.goal,
          // 目標 0 円は保存できない（1円〜）が、念のため割り算の前に止める
          ratio: f.goal > 0 ? Math.min(1, Math.max(0, f.expense / f.goal)) : 1,
        };
  return {
    month,
    monthLabel: `${Number(month.slice(5, 7))}月`,
    hasRecords: f.recordCount > 0,
    expense: f.expense,
    goal,
    reviewCount: f.reviewCount,
    closing: closingNotice(f),
  };
}

/** 先月に1件でも記録があるか（行は1件だけ読む） */
async function hasRecordsIn(db: UserDb, userId: string, month: string): Promise<boolean> {
  const row = await db.transaction.findFirst({
    where: { userId, deletedAt: null, transactionDate: { gte: dateOnlyToDb(`${month}-01`), lte: dateOnlyToDb(monthEnd(month)) } },
    select: { id: true },
  });
  return row !== null;
}

/**
 * ホームの1枚を DB から読む。
 * 1つのトランザクションの中で順に読む（Prisma の対話型トランザクションは1本の接続なので、並べても速くならない）。
 */
export async function loadHomeMonth(userId: string, today: string): Promise<HomeCard> {
  const month = today.slice(0, 7);
  const prev = prevMonth(month);
  const facts = await withUserDb(userId, async (db) => {
    // 1) 今月の取引を集計（定義は summarize。要確認の件数もここで数えられる）
    const txs = await loadMonthTxs(db, userId, month);
    const s = summarize({ txs, month, today });
    // 2) 目標・決算日・提案の有無（今月と先月）
    const goal = await db.monthlyGoal.findUnique({ where: { userId_month: { userId, month } }, select: { expenseGoal: true } });
    const setting = await db.closingSetting.findUnique({ where: { userId }, select: { closingDay: true } });
    const reports = await db.closingReport.findMany({ where: { userId, month: { in: [month, prev] } }, select: { month: true } });
    // 3) 先月の記録の有無（先月の決算の知らせを出すかどうか）
    const prevHasRecords = await hasRecordsIn(db, userId, prev);
    const done = new Set(reports.map((r) => r.month));
    return {
      today,
      expense: s.expense.total,
      recordCount: s.expense.purchaseCount + s.expense.refundCount + s.income.count,
      goal: goal?.expenseGoal ?? null,
      reviewCount: s.review.refundCandidates + s.review.unassigned + s.review.duplicates,
      closingDay: setting?.closingDay ?? null,
      reported: done.has(month),
      prevHasRecords,
      prevReported: done.has(prev),
    } satisfies HomeMonthFacts;
  });
  return buildHomeCard(facts);
}
