/**
 * @file tests/unit/home-month.test.ts
 * @description ホームの「今月の数字」とカレンダーの短い金額（mywork#1680 ⑦ KUP5・KUP8・KUP9）。
 *   H1 目標と残り（超えたら赤・棒は 100% で止まる）／目標が無ければ goal は null（＝「決める」の入口）
 *   H2 決算の1行: 決算日まで N日・当日・過ぎた・決算済み・先月の決算がまだ（月末締めでも翌月に知らせが残る）
 *   H3 記録が0件なら「まず1件」
 *   H4 カレンダーのマスの短い金額（37px に入る長さ）
 */

import { describe, expect, it } from "vitest";
import { buildHomeCard, closingNotice, daysBetween, type HomeMonthFacts } from "@/lib/home/month-card";
import { compactYen, fullYen } from "@/lib/format/compact-yen";

const base: HomeMonthFacts = {
  today: "2026-12-03",
  expense: 76_544,
  recordCount: 12,
  goal: null,
  reviewCount: 0,
  closingDay: null,
  reported: false,
  prevHasRecords: false,
  prevReported: false,
};

describe("H1 目標と残り", () => {
  it("目標が無ければ null（ホームは「決める」の入口を出す）", () => {
    const c = buildHomeCard(base);
    expect(c.goal).toBeNull();
    expect(c.monthLabel).toBe("12月");
    expect(c.month).toBe("2026-12");
  });
  it("目標内なら残りと割合", () => {
    const c = buildHomeCard({ ...base, goal: 98_000 });
    expect(c.goal).toEqual({ goal: 98_000, left: 21_456, over: false, ratio: 76_544 / 98_000 });
  });
  it("超えたらオーバー・棒は 1 で止まる", () => {
    const c = buildHomeCard({ ...base, goal: 50_000 });
    expect(c.goal?.over).toBe(true);
    expect(c.goal?.left).toBe(-26_544);
    expect(c.goal?.ratio).toBe(1);
  });
  it("返金が多くて支出がマイナスでも棒は 0 から", () => {
    expect(buildHomeCard({ ...base, expense: -500, goal: 10_000 }).goal?.ratio).toBe(0);
  });
});

describe("H2 決算の1行", () => {
  it("日数の差（月・年をまたぐ）", () => {
    expect(daysBetween("2026-12-03", "2026-12-31")).toBe(28);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2027-03-01", "2027-02-28")).toBe(-1);
  });
  it("月末締め: 12/3 は決算まで 28日、12/31 は当日", () => {
    expect(closingNotice(base)).toEqual({ kind: "days", days: 28 });
    expect(closingNotice({ ...base, today: "2026-12-31" })).toEqual({ kind: "today" });
  });
  it("25日締め: 26日からは「今月の決算ができます」、作ったら「決算済み」", () => {
    expect(closingNotice({ ...base, today: "2026-12-26", closingDay: 25 })).toEqual({ kind: "ready" });
    expect(closingNotice({ ...base, today: "2026-12-26", closingDay: 25, reported: true })).toEqual({ kind: "done" });
  });
  it("先月の決算がまだなら先に知らせる（月末締めの人は翌月1日から）", () => {
    const f = { ...base, today: "2026-12-01", prevHasRecords: true };
    expect(closingNotice(f)).toEqual({ kind: "prev-pending", month: "2026-11" });
    expect(closingNotice({ ...f, prevReported: true })).toEqual({ kind: "days", days: 30 });
  });
  it("先月の記録が無い人（加入したばかり）には先月の知らせを出さない", () => {
    expect(closingNotice({ ...base, today: "2026-12-01" })).toEqual({ kind: "days", days: 30 });
  });
  it("25日締め: 先月の決算日（11/25）の後で先月の決算がまだなら知らせる。1月は前の年の12月", () => {
    expect(closingNotice({ ...base, today: "2026-12-03", closingDay: 25, prevHasRecords: true })).toEqual({ kind: "prev-pending", month: "2026-11" });
    expect(closingNotice({ ...base, today: "2027-01-05", prevHasRecords: true })).toEqual({ kind: "prev-pending", month: "2026-12" });
  });
});

describe("H3 記録が0件", () => {
  it("hasRecords=false（数字の代わりに「まず1件」）", () => {
    expect(buildHomeCard({ ...base, recordCount: 0, expense: 0 }).hasRecords).toBe(false);
  });
});

describe("H4 カレンダーのマスの短い金額（KUP9）", () => {
  it.each([
    [0, "0"],
    [980, "980"],
    [8_450, "8,450"],
    [9_999, "9,999"],
    [10_000, "1万"],
    [74_340, "7.4万"],
    [70_200, "7万"],
    [99_960, "10万"],
    [123_456, "12万"],
    [1_247_756, "125万"],
    [-74_340, "7.4万"],
  ])("%d → %s", (v, s) => {
    expect(compactYen(v)).toBe(s);
  });
  it("どの金額も5文字まで（マスに入る長さ。1,000万円未満）", () => {
    for (const v of [1, 999, 9_999, 10_001, 99_999, 100_000, 999_999, 9_990_000]) expect([...compactYen(v)].length).toBeLessThanOrEqual(5);
  });
  it("正確な額（読み上げ用）", () => {
    expect(fullYen(74_340)).toBe("¥74,340");
  });
});
