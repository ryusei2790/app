/**
 * @file app/(dashboard)/closing/page.tsx
 * @description 標準機能③「今月の決算」（mywork#1150）。第2弾で提案ボット（集計→Sonnet 5.5→Markdown を HTML 表示）が入った。
 * 中身はクライアントの ClosingView（決算日の設定・作る・保存した提案を読む）。
 *
 * mywork#1680 ⑦: ホーム・チャットから「その月を選んだ状態」「今月の目標の欄を開いた状態」で開けるよう、
 * ?month=YYYY-MM と ?goal=1 を受ける。月の形だけここで確かめ、作れる月かどうかは API が決める。
 */

import { ClosingView } from "@/components/closing/ClosingView";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export default async function ClosingPage({ searchParams }: { searchParams: Promise<{ month?: string; goal?: string }> }) {
  const { month, goal } = await searchParams;
  const initialMonth = month && MONTH_RE.test(month) ? month : null;
  return <ClosingView initialMonth={initialMonth} openGoal={goal === "1"} />;
}
