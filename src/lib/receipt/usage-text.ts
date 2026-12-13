/**
 * @file lib/receipt/usage-text.ts
 * @description レシートの画面に出す回数の文（mywork#1680 ⑨ KUP14・KU29）。
 * - 上限に達したときに「いつ戻るか」まで書く（前は「上限に達しました」だけ）
 * - 本人アカウント（上限なし）に「1日5枚・月30枚」と出さない
 * 文の言い回しはサーバーの理由（lib/quota.ts の quotaMessage）に合わせる。上限の数は GET /api/v1/usage の limit を使う。
 */

/** GET /api/v1/usage の形（画面で使う分だけ） */
export interface ReceiptUsageView {
  day: { remaining: number; limit?: number };
  month: { remaining: number; limit?: number };
  available: boolean;
  unlimited?: boolean;
  /** プランの人（mywork#1729 K8）。1日の上限が無いので「月◯枚」だけを出す */
  noDailyLimit?: boolean;
  plan?: { id: string; label: string } | null;
}

/** 既定の上限（usage を読む前・limit が無い古い応答のとき）。lib/quota.ts の既定と同じ */
const DEFAULT_DAY = 5;
const DEFAULT_MONTH = 30;

/** 同意の欄の「何枚まで使えるか」の1行 */
export function quotaLine(usage: ReceiptUsageView | null): string {
  if (usage?.unlimited) return "このアカウントは回数の上限がありません。";
  const day = usage?.day.limit ?? DEFAULT_DAY;
  const month = usage?.month.limit ?? DEFAULT_MONTH;
  if (usage?.noDailyLimit) return `${usage.plan?.label ? `${usage.plan.label}: ` : ""}月${month}枚まで使えます。`;
  return `1日${day}枚・月${month}枚まで使えます。`;
}

/**
 * 使えないときの理由といつ戻るか。使えるときは null。
 * 判断の順: 今月の分が無い → 今日の分が無い → どちらも残っている（＝アプリ全体の上限）。
 * 月が先なのは、月の分が無ければ明日になっても使えないため。
 */
export function exhaustedText(usage: ReceiptUsageView | null): string | null {
  if (!usage || usage.available) return null;
  if (usage.month.remaining <= 0) {
    return `今月のレシート読み取りは上限（${usage.month.limit ?? DEFAULT_MONTH}枚）に達しました。来月1日に戻ります。`;
  }
  if (usage.day.remaining <= 0) {
    return `今日のレシート読み取りは上限（${usage.day.limit ?? DEFAULT_DAY}枚）に達しました。日本時間の0時に戻ります。`;
  }
  return "今月はアプリ全体のレシート読み取りの上限に達したため、読み取りを止めています。来月1日に再開します。";
}
