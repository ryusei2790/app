/**
 * @file components/calendar/CalendarView.tsx
 * @description 月次カレンダーのメインコンポーネント（Client Component）。
 * 月を切り替えて収支を表示し、日付クリックで詳細モーダルを開く。
 *
 * データフロー:
 * CalendarView → useTransactions → GET /api/v1/transactions
 *              ← トランザクション一覧
 *              → CalendarDay（日付セル）× 最大42個
 *              → Dialog（モーダル）→ DayTransactionList
 * CalendarView → GET /api/v1/summary?month=YYYY-MM（上の収入・支出・残高）
 *
 * mywork#1680 ⑦ KUP9: 上の合計は3列に固定（金額が大きいと4行に折れていた）。数字はホーム・ダッシュボードと同じ定義
 * （summarize。支出＝購入−返金、振替・借入は入れない、今月は今日まで）で、画面で足し算しない（D9）。
 * mywork#1898: 上の収入・支出・残りは、ホームのウィジェットと同じ「定期の見込み込み」の数字（monthTotals を通す）。
 * 今月の定期のまだ来ていない回を足すので、ホームのカード「支出（今日まで）」と同じになるのは、先の定期が無いときだけ。
 * 違いはラベル（「定期の見込み込み」／「今日までの数字」）で分ける。日のマスに出るのは今までどおり入れた取引だけ。
 * 読めなかったときだけ、取引の足し算で出す。
 */

"use client";

import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { DEFINITIONS_PATH } from "@/lib/aggregate/definitions";
import { monthTotals } from "@/lib/aggregate/forecast";
import { CalendarDay } from "./CalendarDay";
import { DayTransactionList } from "./DayTransactionList";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTransactions } from "@/hooks/useTransactions";
import { ErrorNotice } from "@/components/ui/error-notice";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/** 金額フォーマット */
function formatAmount(amount: number): string {
  return `${amount < 0 ? "−" : ""}¥${Math.abs(Math.round(amount)).toLocaleString("ja-JP")}`;
}

export function CalendarView() {
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);

  const { transactions, loading, error, refetch, createTransaction, updateTransaction, deleteTransaction } =
    useTransactions({ year, month });

  // カレンダーグリッドを構築（前月末・当月・翌月頭を含む最大42マス）
  const calendarGrid = useMemo(() => {
    const firstDay = new Date(year, month - 1, 1).getDay(); // 0=日, 6=土
    const daysInMonth = new Date(year, month, 0).getDate();
    const daysInPrevMonth = new Date(year, month - 1, 0).getDate();

    const cells: Array<{
      day: number;
      isCurrentMonth: boolean;
      date: string; // "YYYY-MM-DD"
    }> = [];

    // 前月の末尾日を埋める
    for (let i = firstDay - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      const prevMonth = month === 1 ? 12 : month - 1;
      const prevYear = month === 1 ? year - 1 : year;
      cells.push({
        day: d,
        isCurrentMonth: false,
        date: `${prevYear}-${String(prevMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      });
    }

    // 当月の日を埋める
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        day: d,
        isCurrentMonth: true,
        date: `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      });
    }

    // 次月の頭を埋めて6行×7列 = 42マスにする
    const remaining = 42 - cells.length;
    for (let d = 1; d <= remaining; d++) {
      const nextMonth = month === 12 ? 1 : month + 1;
      const nextYear = month === 12 ? year + 1 : year;
      cells.push({
        day: d,
        isCurrentMonth: false,
        date: `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      });
    }

    return cells;
  }, [year, month]);

  // 日付ごとのトランザクションマップを生成 { "YYYY-MM-DD": [...] }
  const txByDate = useMemo(() => {
    const map = new Map<string, typeof transactions>();
    for (const tx of transactions) {
      const dateStr = new Date(tx.transaction_date)
        .toISOString()
        .split("T")[0];
      if (!map.has(dateStr)) map.set(dateStr, []);
      map.get(dateStr)!.push(tx);
    }
    return map;
  }, [transactions]);

  // 上の合計（summarize の定義）。取引を足した・直した後も読み直す
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const [summary, setSummary] = useState<{ month: string; income: number; expense: number; balance: number; withForecast: boolean; current: boolean } | null>(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`/api/v1/summary?month=${ym}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => {
        if (!alive) return;
        const d = j.data;
        // ウィジェットと同じ関数で見込み込みの数字を出す。forecast が無いときだけ実績で代える
        const t = monthTotals(d.forecast ?? { applies: false, income: d.income.total, expense: d.expense.total, balance: d.balance });
        setSummary({ month: d.month, ...t, current: d.period?.status === "current" });
        setSummaryFailed(false);
      })
      .catch(() => alive && setSummaryFailed(true));
    return () => {
      alive = false;
    };
  }, [ym, transactions]);

  // 読めなかったときの代わり（取引の足し算。定義とずれうるので、API が読めたら使わない）
  const monthSummary = useMemo(() => {
    const income = transactions
      .filter((t) => t.type === "income")
      .reduce((sum, t) => sum + Number(t.amount), 0);
    const expense = transactions
      .filter((t) => t.type === "expense")
      .reduce((sum, t) => sum + Number(t.amount), 0);
    return { income, expense, balance: income - expense };
  }, [transactions]);

  // 選択した日のデータ
  const selectedDate = selectedDay
    ? `${year}-${String(month).padStart(2, "0")}-${String(selectedDay).padStart(2, "0")}`
    : null;
  const selectedTransactions = selectedDate
    ? (txByDate.get(selectedDate) ?? [])
    : [];

  /** 月を前後に移動する */
  function changeMonth(delta: number) {
    const d = new Date(year, month - 1 + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth() + 1);
  }

  return (
    <div className="p-3 sm:p-6 space-y-4">
      {/* ヘッダー：月移動 + サマリー（スマホ幅では折り返す） */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 sm:gap-4">
          <button
            onClick={() => changeMonth(-1)}
            className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm hover:bg-gray-50"
          >
            ← 前月
          </button>
          <h2 className="text-xl font-bold text-gray-900">
            {year}年{month}月
          </h2>
          <button
            onClick={() => changeMonth(1)}
            className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm hover:bg-gray-50"
          >
            翌月 →
          </button>
          <button
            onClick={() => {
              setYear(today.getFullYear());
              setMonth(today.getMonth() + 1);
            }}
            className="rounded-lg bg-blue-50 px-3 py-1.5 text-sm text-blue-600 hover:bg-blue-100"
          >
            今月
          </button>
        </div>

      </div>

      {/* 月の合計（3列に固定。KUP9） */}
      {(() => {
        const s = summary && summary.month === ym ? summary : summaryFailed && !loading ? { ...monthSummary, withForecast: false, current: false } : null;
        const cells = [
          { key: "income", label: "収入", value: s?.income, cls: "text-green-700" },
          { key: "expense", label: "支出", value: s?.expense, cls: "text-red-600" },
          { key: "balance", label: "残り", value: s?.balance, cls: (s?.balance ?? 0) >= 0 ? "text-blue-600" : "text-orange-700" },
        ];
        return (
          <div data-testid="calendar-month-summary">
            <dl className="grid grid-cols-3 gap-2" aria-label={s?.withForecast ? "今月の収入・支出・残り（定期の見込み込み）" : undefined}>
              {cells.map((c) => (
                <div key={c.key} className="min-w-0 rounded-lg bg-white px-2 py-1.5 shadow-sm">
                  <dt className="text-[11px] text-gray-500">{c.label}</dt>
                  <dd className={`truncate text-[13px] font-bold tabular-nums tracking-tight sm:text-sm ${c.cls}`} data-testid={`calendar-sum-${c.key}`}>
                    {c.value === undefined ? "…" : `${c.key === "balance" && c.value > 0 ? "+" : ""}${formatAmount(c.value)}`}
                  </dd>
                </div>
              ))}
            </dl>
            {(s?.withForecast || s?.current) && (
              <p className="mt-1 text-right text-[11px] text-gray-500" data-testid="calendar-sum-note">
                {s.withForecast ? "定期の見込み込み（" : "今日までの数字（"}
                <Link href={DEFINITIONS_PATH} className="text-blue-600 underline">
                  数字の定義
                </Link>
                ）
              </p>
            )}
          </div>
        );
      })()}

      {/* エラー表示 */}
      {error && <ErrorNotice message={error} onRetry={refetch} />}

      {/* 曜日ヘッダー */}
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((w, i) => (
          <div
            key={w}
            className={`py-2 text-center text-xs font-medium ${
              i === 0 ? "text-red-400" : i === 6 ? "text-blue-400" : "text-gray-500"
            }`}
          >
            {w}
          </div>
        ))}
      </div>

      {/* カレンダーグリッド */}
      {loading ? (
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: 42 }).map((_, i) => (
            <div
              key={i}
              className="min-h-[72px] animate-pulse rounded-lg bg-gray-100"
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-1">
          {calendarGrid.map((cell, i) => (
            <CalendarDay
              key={`${cell.date}-${i}`}
              day={cell.day}
              dateLabel={cell.isCurrentMonth ? `${month}月${cell.day}日` : undefined}
              isCurrentMonth={cell.isCurrentMonth}
              isToday={
                cell.date ===
                `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
              }
              transactions={
                cell.isCurrentMonth
                  ? (txByDate.get(cell.date) ?? [])
                  : []
              }
              onClick={(day) => {
                if (cell.isCurrentMonth) setSelectedDay(day);
              }}
            />
          ))}
        </div>
      )}

      {/* 日付クリック時のモーダル */}
      <Dialog
        open={selectedDay !== null}
        onOpenChange={(open) => !open && setSelectedDay(null)}
      >
        <DialogContent className="max-w-md max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {year}年{month}月{selectedDay}日
            </DialogTitle>
          </DialogHeader>
          {selectedDate && (
            <DayTransactionList
              date={selectedDate}
              transactions={selectedTransactions}
              onAdd={createTransaction}
              onUpdate={updateTransaction}
              onDelete={deleteTransaction}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
