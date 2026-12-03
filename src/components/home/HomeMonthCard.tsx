/**
 * @file components/home/HomeMonthCard.tsx
 * @description ホームの上の「今月の数字」の1枚（mywork#1680 ⑦ KUP5・KUP8）。サーバーで描く（クライアントの JS なし）。
 *
 * 並び（UI 調査の 7-1 の案）:
 *   12月の支出（今日まで） ¥76,544      目標 ¥98,000   ← 押すとカレンダー（無ければ収支一覧）
 *   ▓▓▓▓▓▓▓▓░░░  あと ¥21,456
 *   🔍 要確認 3件 ›   🧾 決算まで 29日 ›                 ← それぞれの画面へ
 * - 目標が無いときは「目標 まだ決めていません → 決める」（KUP8 の入口。決算の画面の目標の欄を開いた状態で開く）
 * - 今月の記録が1件も無い人には、数字の代わりに「まず1件入れてみましょう」（下の手入力・レシートを指す）
 * - 押す所はどれも高さ 44px 以上
 */

import Link from "next/link";
import type { HomeCard } from "@/lib/home/month-card";

const yen = (v: number) => `¥${Math.round(v).toLocaleString("ja-JP")}`;

/** 決算の1行の文言と行き先（ClosingNotice → 画面の言葉） */
function closingLink(c: HomeCard["closing"]): { href: string; text: string; strong: boolean } {
  switch (c.kind) {
    case "prev-pending":
      return { href: `/closing?month=${c.month}`, text: "先月の決算がまだ", strong: true };
    case "today":
      return { href: "/closing", text: "今日が決算日です", strong: true };
    case "ready":
      return { href: "/closing", text: "今月の決算ができます", strong: true };
    case "done":
      return { href: "/closing", text: "今月は決算済み", strong: false };
    case "days":
      return { href: "/closing", text: `決算まで ${c.days}日`, strong: false };
  }
}

export function HomeMonthCard({ card, viewHref }: { card: HomeCard; viewHref: string }) {
  const closing = closingLink(card.closing);
  return (
    <section data-testid="home-month" aria-label={`${card.monthLabel}の数字`} className="rounded-2xl border border-gray-200 bg-white shadow-sm">
      {card.hasRecords ? (
        <Link href={viewHref} className="block rounded-t-2xl p-4 hover:bg-blue-50" data-testid="home-month-expense">
          <p className="text-xs font-semibold text-gray-500">{card.monthLabel}の支出（今日まで）</p>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold tabular-nums text-gray-900">{yen(card.expense)}</span>
            {card.goal && <span className="text-xs text-gray-500">目標 {yen(card.goal.goal)}</span>}
          </div>
          {card.goal && (
            <>
              <div
                className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100"
                role="progressbar"
                aria-label="目標に対して使った割合"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(card.goal.ratio * 100)}
              >
                <div className={`h-full ${card.goal.over ? "bg-red-500" : "bg-blue-500"}`} style={{ width: `${card.goal.ratio * 100}%` }} />
              </div>
              <p className={`mt-1 text-right text-sm font-medium tabular-nums ${card.goal.over ? "text-red-600" : "text-gray-700"}`} data-testid="home-month-left">
                {card.goal.over ? `${yen(-card.goal.left)} オーバー` : `あと ${yen(card.goal.left)}`}
              </p>
            </>
          )}
        </Link>
      ) : (
        <div className="rounded-t-2xl p-4" data-testid="home-month-empty">
          <p className="text-xs font-semibold text-gray-500">{card.monthLabel}の記録</p>
          <p className="mt-1 text-sm text-gray-700">まだありません。下の「手入力」か「レシート」で、まず1件入れてみましょう。</p>
        </div>
      )}

      {/* 目標が無ければ入口（KUP8）。決算の画面の「今月の目標」の欄を開いた状態で開く */}
      {!card.goal && (
        <Link
          href="/closing?goal=1"
          data-testid="home-month-goal-setup"
          className="flex min-h-11 items-center justify-between gap-2 border-t border-gray-100 px-4 text-sm hover:bg-blue-50"
        >
          <span className="text-gray-600">🎯 今月の目標 まだ決めていません</span>
          <span className="shrink-0 font-medium text-blue-600">決める ›</span>
        </Link>
      )}

      {/* 決算の行の方が文が長いので 2:3 に分ける（375px で1行に収める） */}
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] border-t border-gray-100 text-sm">
        <Link
          href="/review"
          data-testid="home-month-review"
          className={`flex min-h-11 items-center justify-between gap-1 rounded-bl-2xl px-3 hover:bg-blue-50 ${card.reviewCount > 0 ? "font-medium text-amber-700" : "text-gray-500"}`}
        >
          <span>🔍 要確認 {card.reviewCount}件</span>
          <span aria-hidden>›</span>
        </Link>
        <Link
          href={closing.href}
          data-testid="home-month-closing"
          className={`flex min-h-11 items-center justify-between gap-1 rounded-br-2xl border-l border-gray-100 px-3 hover:bg-blue-50 ${closing.strong ? "font-medium text-blue-700" : "text-gray-500"}`}
        >
          <span>🧾 {closing.text}</span>
          <span aria-hidden>›</span>
        </Link>
      </div>
    </section>
  );
}
