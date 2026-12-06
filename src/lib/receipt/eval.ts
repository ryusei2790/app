/**
 * @file lib/receipt/eval.ts
 * @description レシート読み取りの評価セットの採点（mywork#1680 KP3）。読み取りの結果と、本人が書いた正解を比べて数える。
 *
 * 評価セットは本人の写真なので、リポ（公開）には入れず手元だけに置く（置き場所と手順は docs/procedures.md）。
 * ここは採点の決まりだけを持つ純粋な関数で、画像・ファイル・AI には触らない（scripts/receipt-eval/run.ts が呼ぶ）。
 *
 * 採点の項目（正解に書いた項目だけを採点する。書いていない項目は「採点しない」）:
 *   total      … 合計金額が正解と1円まで一致
 *   date       … 購入日（YYYY-MM-DD）が一致
 *   merchant   … 店名: 空白・記号を除いて、正解の文字列が読み取りに含まれる（「〇〇店」の付け足しは許す）
 *   itemCount  … 明細の行数が一致
 *   itemsMatch … 明細の和が合計と合う（読み落とし・読み違いが無い見込み）。正解が無くても採点する
 *   noWarning  … 警告なしで読めた（確認画面で直す必要が無い見込み）。正解が無くても採点する
 */

import type { ReceiptDraft } from "./schema";

/** 本人が書く正解（1枚に1つの JSON）。項目はどれも省略してよい */
export interface ReceiptAnswer {
  merchant?: string;
  date?: string;
  total?: number;
  itemCount?: number;
}

export type CheckName = "total" | "date" | "merchant" | "itemCount" | "itemsMatch" | "noWarning";
export const CHECKS: CheckName[] = ["total", "date", "merchant", "itemCount", "itemsMatch", "noWarning"];

/** 1枚の結果。読み取りに失敗した枚は ok=false で、項目の採点は持たない */
export interface ReceiptEvalRow {
  name: string;
  ok: boolean;
  /** 失敗の種類（provider_error / timeout / not_image など） */
  failure?: string;
  seconds: number;
  draftStatus?: ReceiptDraft["status"];
  warningCodes: string[];
  /** true＝合う、false＝合わない、undefined＝採点しない（正解に書いていない） */
  checks: Partial<Record<CheckName, boolean>>;
  costUsd?: number;
}

/** 店名の比べ方: 空白・中黒・記号を除き、全角英数を半角に、英字を小文字にそろえる */
export function normalizeMerchant(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s・･\-ー－_.,，。、'"「」()（）]/g, "");
}

/**
 * 1枚を採点する。
 * 明細の和の判定は「税込の明細の和＝合計」。外税で按分したものも amount は税込なので同じ式でよい（schema.ts の DraftItem）。
 */
export function scoreReceipt(draft: ReceiptDraft, answer: ReceiptAnswer): ReceiptEvalRow["checks"] {
  const checks: ReceiptEvalRow["checks"] = {};
  if (answer.total !== undefined) checks.total = draft.total === answer.total;
  if (answer.date !== undefined) checks.date = draft.date === answer.date;
  if (answer.merchant !== undefined) {
    const expected = normalizeMerchant(answer.merchant);
    checks.merchant = expected.length > 0 && normalizeMerchant(draft.merchant ?? "").includes(expected);
  }
  if (answer.itemCount !== undefined) checks.itemCount = draft.items.length === answer.itemCount;
  const itemsSum = draft.items.reduce((sum, item) => sum + item.amount, 0);
  checks.itemsMatch = draft.total !== null && draft.items.length > 0 && Math.abs(itemsSum - draft.total) < 1;
  checks.noWarning = draft.warnings.length === 0;
  return checks;
}

export interface EvalSummary {
  photos: number;
  succeeded: number;
  failed: number;
  /** 項目ごとの「合う枚数 / 採点した枚数」。失敗した枚は採点した枚数に入れる（読めなかった＝合っていない） */
  checks: Record<CheckName, { pass: number; scored: number }>;
  /** 警告の種類ごとの枚数 */
  warningCodes: Record<string, number>;
  seconds: { median: number | null; max: number | null };
  costUsd: number;
  /** 費用が分かった枚の平均（米ドル）。分かった枚が無ければ null（0円に見せない）。安い AI と高い AI の原価を比べるため（mywork#1729 K2） */
  costUsdPerReceipt: number | null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * 全体を数える。
 * 失敗した枚を各項目の分母に入れるのは、「読めなかった」が精度の数字から消えて良く見えるのを防ぐため。
 * ただし正解に書いていない項目（total など）は、その枚の分母に入れない。
 */
export function summarizeEval(rows: ReceiptEvalRow[], answers: Record<string, ReceiptAnswer>): EvalSummary {
  const checks = Object.fromEntries(CHECKS.map((name) => [name, { pass: 0, scored: 0 }])) as EvalSummary["checks"];
  const warningCodes: Record<string, number> = {};
  for (const row of rows) {
    const answer = answers[row.name] ?? {};
    for (const name of CHECKS) {
      const value = row.checks[name];
      const answerHasIt = name === "itemsMatch" || name === "noWarning" || answer[name as keyof ReceiptAnswer] !== undefined;
      if (row.ok ? value === undefined : !answerHasIt) continue;
      checks[name].scored += 1;
      if (row.ok && value) checks[name].pass += 1;
    }
    for (const code of row.warningCodes) warningCodes[code] = (warningCodes[code] ?? 0) + 1;
  }
  const seconds = rows.filter((row) => row.ok).map((row) => row.seconds);
  const costed = rows.filter((row) => row.costUsd !== undefined);
  const costUsd = rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0);
  return {
    photos: rows.length,
    succeeded: rows.filter((row) => row.ok).length,
    failed: rows.filter((row) => !row.ok).length,
    checks,
    warningCodes,
    seconds: { median: median(seconds), max: seconds.length > 0 ? Math.max(...seconds) : null },
    costUsd,
    costUsdPerReceipt: costed.length > 0 ? costUsd / costed.length : null,
  };
}

/** 結果の表（CSV）。手元の評価フォルダにだけ書く。店名・金額の読み取り値は入れず、採点の印だけ */
export function evalRowsToCsv(rows: ReceiptEvalRow[]): string {
  const mark = (value: boolean | undefined) => (value === undefined ? "" : value ? "1" : "0");
  const header = ["name", "ok", "failure", "seconds", "draft_status", "warning_codes", ...CHECKS, "cost_usd"];
  const lines = rows.map((row) =>
    [
      row.name,
      row.ok ? "1" : "0",
      row.failure ?? "",
      row.seconds.toFixed(1),
      row.draftStatus ?? "",
      row.warningCodes.join(" "),
      ...CHECKS.map((name) => mark(row.checks[name])),
      row.costUsd === undefined ? "" : row.costUsd.toFixed(5),
    ]
      .map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell))
      .join(",")
  );
  return [header.join(","), ...lines].join("\n") + "\n";
}
