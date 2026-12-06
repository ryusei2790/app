/**
 * @file tests/unit/receipt-eval.test.ts
 * @description mywork#1680 KP3（レシートの評価セットと読み取りの記録）の単体テスト。DB も AI も使わない。
 * - 記録に残す種類（draftOutcome）は状態と警告のコードだけで、店名・金額・警告の文面を含まない
 * - 採点（scoreReceipt）: 合計・日付・店名・行数・明細の和・警告なし。正解に無い項目は採点しない
 * - 集計（summarizeEval）: 読めなかった枚も分母に入れる・警告の種類・秒数
 * - 結果の CSV に読み取った中身（店名・金額）が出ない
 */

import { describe, expect, it } from "vitest";
import normal from "../fixtures/receipts/normal.json";
import { toDraft } from "@/lib/receipt/schema";
import { draftOutcome } from "@/lib/receipt/outcome";
import { evalRowsToCsv, normalizeMerchant, scoreReceipt, summarizeEval, type ReceiptEvalRow } from "@/lib/receipt/eval";

const TODAY = "2026-10-08";
const draftOf = (o: unknown) => toDraft(JSON.stringify(o), TODAY);

describe("記録に残す種類（draftOutcome）", () => {
  it("警告なしは ok とコードなし", () => {
    expect(draftOutcome(draftOf(normal))).toEqual({ draftStatus: "ok", warningCodes: [] });
  });

  it("警告ありは needs_review とコードだけ（文面・中身は入らない）", () => {
    const draft = draftOf({ ...normal, merchant: "", total: 999 });
    const outcome = draftOutcome(draft);
    expect(outcome.draftStatus).toBe("needs_review");
    expect(outcome.warningCodes).toContain("missing_merchant");
    expect(outcome.warningCodes.length).toBeGreaterThan(0);
    const printed = JSON.stringify(outcome);
    expect(printed).not.toContain("999");
    expect(printed).not.toContain("ファミリーマート");
    expect(Object.keys(outcome).sort()).toEqual(["draftStatus", "warningCodes"]);
  });

  it("同じコードは1回だけ", () => {
    expect(
      draftOutcome({
        status: "needs_review",
        warnings: [
          { code: "item_unit_mismatch", message: "a" },
          { code: "item_unit_mismatch", message: "b" },
        ],
      }).warningCodes
    ).toEqual(["item_unit_mismatch"]);
  });
});

describe("採点（scoreReceipt）", () => {
  const draft = draftOf(normal); // ファミリーマート 青山店・2026-10-07・598円・3行

  it("正解と合えば全部 true", () => {
    expect(scoreReceipt(draft, { merchant: "ファミリーマート", date: "2026-10-07", total: 598, itemCount: 3 })).toEqual({
      merchant: true,
      date: true,
      total: true,
      itemCount: true,
      itemsMatch: true,
      noWarning: true,
    });
  });

  it("違う項目だけ false。正解に無い項目は採点しない", () => {
    const checks = scoreReceipt(draft, { total: 600 });
    expect(checks.total).toBe(false);
    expect(checks).not.toHaveProperty("date");
    expect(checks).not.toHaveProperty("merchant");
    expect(checks.itemsMatch).toBe(true);
  });

  it("店名は空白・記号・全角半角の違いを見ない", () => {
    expect(normalizeMerchant("ファミリーマート　青山店")).toBe(normalizeMerchant("ファミリーマート青山店"));
    expect(scoreReceipt(draft, { merchant: "ﾌｧﾐﾘｰﾏｰﾄ" }).merchant).toBe(true);
    expect(scoreReceipt(draft, { merchant: "ローソン" }).merchant).toBe(false);
    expect(scoreReceipt(draft, { merchant: "" }).merchant).toBe(false);
  });

  it("明細の和が合計と合わなければ itemsMatch は false・警告あり", () => {
    const off = draftOf({ ...normal, total: 700, subtotal: 700 });
    const checks = scoreReceipt(off, {});
    expect(checks.itemsMatch).toBe(false);
    expect(checks.noWarning).toBe(false);
  });
});

describe("集計（summarizeEval）と CSV", () => {
  const rows: ReceiptEvalRow[] = [
    { name: "a", ok: true, seconds: 4, draftStatus: "ok", warningCodes: [], checks: { total: true, date: true, itemsMatch: true, noWarning: true }, costUsd: 0.01 },
    { name: "b", ok: true, seconds: 6, draftStatus: "needs_review", warningCodes: ["items_total_mismatch"], checks: { total: false, itemsMatch: false, noWarning: false }, costUsd: 0.02 },
    { name: "c", ok: false, failure: "timeout", seconds: 60, warningCodes: [], checks: {} },
  ];
  const answers = { a: { total: 598, date: "2026-10-07" }, b: { total: 1200 }, c: { total: 300 } };

  it("読めなかった枚も分母に入れる。正解に無い項目は分母に入れない", () => {
    const summary = summarizeEval(rows, answers);
    expect(summary).toMatchObject({ photos: 3, succeeded: 2, failed: 1 });
    expect(summary.checks.total).toEqual({ pass: 1, scored: 3 });
    expect(summary.checks.date).toEqual({ pass: 1, scored: 1 });
    expect(summary.checks.itemsMatch).toEqual({ pass: 1, scored: 3 });
    expect(summary.checks.merchant).toEqual({ pass: 0, scored: 0 });
    expect(summary.warningCodes).toEqual({ items_total_mismatch: 1 });
    expect(summary.seconds).toEqual({ median: 5, max: 6 });
    expect(summary.costUsd).toBeCloseTo(0.03);
    // 1枚あたりは費用が分かった枚（a・b）で割る（mywork#1729 K2: 安い AI と高い AI の原価の比較）
    expect(summary.costUsdPerReceipt).toBeCloseTo(0.015);
  });

  it("費用が1枚も分からなければ1枚あたりは null（0円に見せない）", () => {
    expect(summarizeEval([{ ...rows[0], costUsd: undefined }], answers).costUsdPerReceipt).toBeNull();
  });

  it("CSV は採点の印だけ（読み取った店名・金額は持たない）", () => {
    const csv = evalRowsToCsv(rows);
    expect(csv.split("\n")[0]).toBe("name,ok,failure,seconds,draft_status,warning_codes,total,date,merchant,itemCount,itemsMatch,noWarning,cost_usd");
    expect(csv).toContain("c,0,timeout,60.0,,,,,,,,,");
    expect(csv).not.toMatch(/598|1200/);
  });
});
