/**
 * @file lib/mcp/output-schemas.ts
 * @description MCP の道具の出力の形（outputSchema、mywork#1863 段2）。
 *
 * 公式 SDK は outputSchema がある道具の structuredContent を検証する（形が合わないと実行時にエラー）ので、
 * ここは lib/mcp/tools.ts の各関数が返す `data` の形と**同じ**に保つ。ずれたら tests/api/mcp-api.test.ts の
 * 「全部の道具を呼ぶ」試験が落ちる。AI 側はこの形を道具の一覧（tools/list）から読み、結果を機械的に扱える。
 * 追加の項目は許す（z.object は余分な欄を弾かない）が、ここに書いた欄は必ず返す。
 */

import { z } from "zod";

const yen = z.number().describe("円の整数");

/** monthly_summary: 月の集計 */
export const monthlySummaryOutput = z.object({
  month: z.string().describe("YYYY-MM"),
  period: z.object({
    start: z.string(),
    end: z.string().describe("今月なら今日、過去・先の月なら月末"),
    status: z.enum(["past", "current", "future"]),
  }),
  definitions: z.string().describe("数字の定義の一言"),
  income: z.object({ total: yen, count: z.number() }),
  expense: z.object({
    total: yen.describe("購入−返金"),
    purchases: yen,
    refunds: yen,
    purchaseCount: z.number(),
    refundCount: z.number(),
    refundHeavy: z.boolean(),
  }),
  balance: yen.describe("収入−支出（今日まで）"),
  fixed_vs_variable: z.object({
    fixedIncome: yen,
    variableIncome: yen,
    fixedExpense: yen,
    variableExpense: yen,
  }),
  by_category: z.array(
    z.object({ name: z.string(), amount: yen, purchases: yen, refunds: yen, count: z.number(), ratio: z.number() })
  ),
  transfers: z.object({ out: yen, in: yen, count: z.number() }),
  loans: z.object({ repaid: yen, borrowed: yen, count: z.number() }),
  scheduled: z.object({ expense: yen, income: yen, count: z.number() }).describe("今日より後の日付の取引（予定）"),
  upcoming_fixed: z.array(z.object({ date: z.string(), name: z.string(), type: z.enum(["income", "expense"]), amount: yen })),
  needs_review: z
    .object({
      refundCandidates: z.number(),
      unassigned: z.number().describe("未分類の件数"),
      scheduled: z.number(),
      duplicates: z.number(),
    })
    .describe("要確認の件数"),
});

/** category_summary: カテゴリ別の月ごとの推移 */
export const categorySummaryOutput = z.object({
  months: z.array(z.string()).describe("YYYY-MM の並び（amounts はこの順）"),
  totals: z.array(z.object({ month: z.string(), income: yen, expense: yen, balance: yen })),
  categories: z.array(z.object({ name: z.string(), amounts: z.array(yen), total: yen })),
});

/** list_fixed_costs: 定期の収入・支出 */
export const listFixedCostsOutput = z.object({
  items: z.array(
    z.object({
      name: z.string(),
      type: z.enum(["income", "expense"]),
      amount: z.number(),
      currency: z.string(),
      cycle: z.string(),
      billing_day: z.number().nullable(),
      billing_month: z.number().nullable(),
      next_date: z.string().nullable(),
      monthly_equivalent: z.number(),
      category: z.string(),
      is_active: z.boolean(),
      is_subscription: z.boolean(),
      end_date: z.string().nullable(),
    })
  ),
  monthly_total: z.object({
    expense_jpy: yen,
    income_jpy: yen,
    usd_items: z.number().describe("ドル建ての有効な定期の件数（合計には入れない）"),
  }),
});

/** list_categories: カテゴリ名の一覧 */
export const listCategoriesOutput = z.object({
  expense: z.array(z.string()),
  income: z.array(z.string()),
});

/** list_recent: 取引の一覧（新しい順） */
export const listRecentOutput = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      date: z.string(),
      amount: yen,
      type: z.enum(["income", "expense"]),
      kind: z.string(),
      category: z.string(),
      account: z.string(),
      note: z.string().nullable(),
      source: z.string(),
    })
  ),
  returned: z.number(),
  total: z.number().describe("条件に合う取引の全件数"),
});

/** add_expense: 記録した1件（mywork#1962 で書く道具を戻したときに足した） */
export const addExpenseOutput = z.object({
  id: z.string().describe("記録した取引の id（undo_last_added に渡せる）"),
  date: z.string().describe("YYYY-MM-DD（日本時間）"),
  amount: yen,
  category: z.string().describe("入ったカテゴリ名。指定が無ければ「未分類」"),
  account: z.string().describe("入った口座名"),
  note: z.string().nullable(),
  scheduled: z.boolean().describe("未来の日付なら true（その日までは予定として扱う）"),
});

/** undo_last_added: 取り消した1件 */
export const undoLastAddedOutput = z.object({
  id: z.string(),
  date: z.string().describe("YYYY-MM-DD（日本時間）"),
  amount: yen,
  category: z.string(),
  note: z.string().nullable(),
});
