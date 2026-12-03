/**
 * @file components/calendar/CalendarDay.tsx
 * @description カレンダーの1日分のセルコンポーネント。
 * 日付・その日の合計支出・合計収入を表示する。
 * クリックするとその日のトランザクション一覧を開く。
 *
 * mywork#1680 ⑦ KUP9: マスの金額は短く書く（「7.4万」。lib/format/compact-yen.ts）。375px ではマスに 37px ほどしか無く、
 * 「¥74,340」が「¥74…」と切れていた。正確な額は押すと開く明細と、ボタンの読み上げ名（aria-label）に入れる。
 */

"use client";

import type { TransactionWithRelations } from "@/types/database";
import { compactYen, fullYen } from "@/lib/format/compact-yen";

interface CalendarDayProps {
  /** 表示する日（1〜31）*/
  day: number;
  /** 今月の日付かどうか（前月・翌月の日は薄く表示） */
  isCurrentMonth: boolean;
  /** 今日かどうか */
  isToday: boolean;
  /** この日の収支データ */
  transactions: TransactionWithRelations[];
  /** クリック時のコールバック */
  onClick: (day: number) => void;
  /** 読み上げ名の頭（「12月3日」）。無ければ日だけ */
  dateLabel?: string;
}

export function CalendarDay({
  day,
  isCurrentMonth,
  isToday,
  transactions,
  onClick,
  dateLabel,
}: CalendarDayProps) {
  // この日の合計支出・収入を計算
  const totalExpense = transactions
    .filter((t) => t.type === "expense")
    .reduce((sum, t) => sum + Number(t.amount), 0);

  const totalIncome = transactions
    .filter((t) => t.type === "income")
    .reduce((sum, t) => sum + Number(t.amount), 0);

  const hasTransactions = transactions.length > 0;

  // 読み上げ・長押しの名前には正確な額を入れる（マスの中は短い書き方なので）
  const label = [
    dateLabel ?? `${day}日`,
    totalExpense > 0 ? `支出 ${fullYen(totalExpense)}` : null,
    totalIncome > 0 ? `収入 ${fullYen(totalIncome)}` : null,
  ]
    .filter(Boolean)
    .join("、");

  return (
    <button
      type="button"
      aria-current={isToday ? "date" : undefined}
      aria-label={label}
      title={label}
      onClick={() => onClick(day)}
      className={`
        relative min-h-[56px] sm:min-h-[72px] w-full min-w-0 overflow-hidden rounded-lg border px-0.5 py-1 sm:p-2 text-left transition-colors
        hover:bg-blue-50 hover:border-blue-200
        ${isCurrentMonth ? "bg-white border-gray-200" : "bg-gray-50 border-gray-100"}
        ${isToday ? "border-blue-400 ring-1 ring-blue-400" : ""}
        ${hasTransactions ? "cursor-pointer" : "cursor-pointer"}
      `}
    >
      {/* 日付番号 */}
      <span
        className={`
          inline-flex h-6 w-6 items-center justify-center rounded-full text-sm font-medium
          ${isToday ? "bg-blue-500 text-white" : isCurrentMonth ? "text-gray-900" : "text-gray-500"}
        `}
      >
        {day}
      </span>

      {/* 収支サマリー */}
      <div className="mt-1 space-y-0.5">
        {totalExpense > 0 && (
          <div className="truncate text-[11px] font-medium tabular-nums tracking-tight text-red-600 sm:text-xs" data-testid="calendar-day-expense">
            {compactYen(totalExpense)}
          </div>
        )}
        {totalIncome > 0 && (
          <div className="truncate text-[11px] font-medium tabular-nums tracking-tight text-green-700 sm:text-xs" data-testid="calendar-day-income">
            +{compactYen(totalIncome)}
          </div>
        )}
      </div>
    </button>
  );
}
