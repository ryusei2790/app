/**
 * @file tests/unit/calendar-widget-totals.test.ts
 * @description mywork#1898: カレンダーの上の収入・支出・残りが、ホームのウィジェットと同じ数字（定期の見込み込み）になること。
 *   本物の loadMonthlySummary・serializeSummary・widgetSummaryGet を、同じ入力（作った DB の行）で動かして比べる。
 *   a 同じ入力で同じ数字 / b 今日までに実績になった定期を二重に数えない / c 月末の当日でも1回だけ / d 過去の月・先の月は見込みを足さない
 *   数字はすべて作った値。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ today: "2026-12-18", db: null as unknown }));

vi.mock("@/lib/db", () => ({
  withUserDb: vi.fn(async (_id: string, fn: (db: unknown) => unknown) => fn(state.db)),
}));
vi.mock(import("@/lib/date/jst"), async (orig) => ({ ...(await orig()), todayJst: () => state.today }));

import { serializeSummary } from "@/app/api/v1/summary/handler";
import { widgetSummaryGet } from "@/app/api/v1/widget/summary/handler";
import { loadMonthlySummary } from "@/lib/aggregate/load";
import { monthTotals } from "@/lib/aggregate/forecast";

type Row = Record<string, unknown>;
const setDb = (fixedCosts: Row[], rows: Row[]) => {
  state.db = {
    transaction: { findMany: vi.fn(async () => rows) },
    fixedCost: { findMany: vi.fn(async () => fixedCosts) },
    category: { findMany: vi.fn(async () => []) },
  };
};

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const fcRow = (over: Row = {}): Row => ({
  id: "fc",
  userId: "u1",
  accountId: "a1",
  categoryId: "C:給料",
  name: "給料",
  amount: 160000,
  type: "income",
  cycle: "monthly",
  billingDay: 25,
  billingMonth: null,
  startDate: utc("2026-01-01"),
  endDate: null,
  generatedThrough: utc("2026-12-17"),
  isActive: true,
  matchNote: null,
  matchAnyAmount: false,
  currency: "JPY",
  ...over,
});
const salary = (over: Row = {}) => fcRow({ id: "fc-salary", ...over });
const rent = (over: Row = {}) => fcRow({ id: "fc-rent", name: "家賃", type: "expense", categoryId: "C:家賃", amount: 70000, billingDay: 31, ...over });

let seq = 0;
const txRow = (over: Row = {}): Row => ({
  id: `t${++seq}`,
  transactionDate: utc("2026-12-05"),
  amount: 1000,
  type: "income",
  kind: "normal",
  categoryId: "C:その他",
  note: null,
  source: "manual",
  fixedCostId: null,
  category: null,
  ...over,
});
// 条件（カテゴリー・金額）が定期と合わない手入力
const otherIncome = () => txRow({ transactionDate: utc("2026-12-05"), amount: 25150, type: "income", categoryId: "C:副収入" });
const otherExpense = () => txRow({ transactionDate: utc("2026-12-10"), amount: 62759, type: "expense", categoryId: "C:食費" });

const widgetReq = () => new Request("http://localhost/api/v1/widget/summary", { headers: { authorization: "Bearer tok" } });
async function widgetTotals() {
  const j = await (await widgetSummaryGet(widgetReq())).json();
  return j.data as { income: number; expense: number; balance: number };
}
async function calendarData(month: string) {
  return loadMonthlySummary(state.db as never, "u1", month, { today: state.today, owner: false });
}
async function calendarTotals(month: string) {
  return monthTotals(serializeSummary(await calendarData(month)).forecast);
}

beforeEach(() => {
  vi.stubEnv("WIDGET_TOKEN", "tok");
  vi.stubEnv("WIDGET_USER_ID", "u1");
  state.today = "2026-12-18";
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a 同じ入力でウィジェットとカレンダーの上が同じ数字（見込み込み）", () => {
  it("12/18 に、25日の給料と月末の家賃を足した数字が両方に出る", async () => {
    setDb([salary(), rent()], [otherIncome(), otherExpense()]);
    const w = await widgetTotals();
    const c = await calendarTotals("2026-12");
    expect(w).toMatchObject({ income: 185150, expense: 132759, balance: 52391 });
    expect({ income: c.income, expense: c.expense, balance: c.balance }).toEqual({ income: w.income, expense: w.expense, balance: w.balance });
    expect(c.withForecast).toBe(true);
  });
});

describe("b 今日までに実績になった定期を二重に数えない", () => {
  it("12/25 に給料が取引になった（印も進んだ）ら、収入は実績の1回分だけ", async () => {
    const auto = txRow({ transactionDate: utc("2026-12-25"), amount: 160000, type: "income", categoryId: "C:給料", source: "auto", fixedCostId: "fc-salary" });
    setDb([salary({ generatedThrough: utc("2026-12-25") }), rent({ generatedThrough: utc("2026-12-17") })], [otherIncome(), auto, otherExpense()]);
    state.today = "2026-12-25";
    const w = await widgetTotals();
    const c = await calendarTotals("2026-12");
    expect(c.income).toBe(25150 + 160000); // 給料は1回だけ
    expect(c.expense).toBe(62759 + 70000); // 家賃はまだ見込み
    expect(c).toMatchObject({ income: w.income, expense: w.expense, balance: w.balance });
  });
});

describe("c 月末の当日（印が進む前）でも1回だけ", () => {
  it("12/31 に家賃がまだ取引になっていない: 見込みで1回", async () => {
    setDb([rent({ generatedThrough: utc("2026-12-30") })], [otherExpense()]);
    state.today = "2026-12-31";
    const w = await widgetTotals();
    const c = await calendarTotals("2026-12");
    expect(c.expense).toBe(62759 + 70000);
    expect(c.withForecast).toBe(true);
    expect(c).toMatchObject({ income: w.income, expense: w.expense, balance: w.balance });
  });

  it("同じ日に取引ができ印も進んだ: 実績で1回、見込みは付かない", async () => {
    const auto = txRow({ transactionDate: utc("2026-12-31"), amount: 70000, type: "expense", categoryId: "C:家賃", source: "auto", fixedCostId: "fc-rent" });
    setDb([rent({ generatedThrough: utc("2026-12-31") })], [otherExpense(), auto]);
    state.today = "2026-12-31";
    const w = await widgetTotals();
    const c = await calendarTotals("2026-12");
    expect(c.expense).toBe(62759 + 70000);
    expect(c.withForecast).toBe(false);
    expect(c).toMatchObject({ income: w.income, expense: w.expense, balance: w.balance });
  });
});

describe("d 過去の月・先の月は見込みを足さない", () => {
  it("11月（過去）と 2027-01（先）は実績と同じで、見込みの印も付かない", async () => {
    const novIncome = txRow({ transactionDate: utc("2026-11-05"), amount: 30000, type: "income", categoryId: "C:副収入" });
    const novExpense = txRow({ transactionDate: utc("2026-11-12"), amount: 12000, type: "expense", categoryId: "C:食費" });
    setDb([salary(), rent()], [novIncome, novExpense]);
    for (const month of ["2026-11", "2027-01"]) {
      const data = await calendarData(month);
      const s = serializeSummary(data);
      const c = monthTotals(s.forecast);
      expect(c.withForecast).toBe(false);
      expect(c).toMatchObject({ income: s.income.total, expense: s.expense.total, balance: s.balance });
    }
  });
});
