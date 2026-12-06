/**
 * @file tests/unit/plan.test.ts
 * @description 人ごとの区分（本人／有料／無料）とレシートの AI の選び方の単体テスト（mywork#1729 K2）。DB 不要。
 *   区分: 本人＝OWNER_USER_IDS、有料＝契約の表（K8 で入る。今は誰も有料でない）、それ以外＝無料
 *   AI: 無料＝RECEIPT_MODEL_FREE、本人・有料＝RECEIPT_MODEL_PAID。未設定なら今の RECEIPT_MODEL のまま
 */

import { describe, expect, it } from "vitest";
import { getUserPlan, usesPaidAi } from "@/lib/plan";
import { getReceiptProvider, receiptModelFor } from "@/lib/receipt/providers";
import { estimateReceiptCostUsd, receiptPrice } from "@/lib/receipt/pricing";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const env = { OWNER_USER_IDS: OWNER };

describe("人ごとの区分", () => {
  it("本人は owner、それ以外は今は free（有料の契約はまだ無い）", async () => {
    expect(await getUserPlan({ id: OWNER }, { env })).toBe("owner");
    expect(await getUserPlan({ id: OTHER }, { env })).toBe("free");
  });

  it("有料の判定を差し込めば paid を返す（K8 で契約の表につなぐ口）", async () => {
    const hasPaidPlan = async (userId: string) => userId === OTHER;
    expect(await getUserPlan({ id: OTHER }, { env, hasPaidPlan })).toBe("paid");
    // 本人は契約があっても owner（上限なしの扱いを崩さない）
    expect(await getUserPlan({ id: OWNER }, { env, hasPaidPlan: async () => true })).toBe("owner");
  });

  it("有料の判定が失敗したら free に倒す（払っていない人に高い AI を出さない）", async () => {
    const hasPaidPlan = async () => {
      throw new Error("db down");
    };
    expect(await getUserPlan({ id: OTHER }, { env, hasPaidPlan })).toBe("free");
  });

  it("高い AI を使うのは本人と有料", () => {
    expect(usesPaidAi("owner")).toBe(true);
    expect(usesPaidAi("paid")).toBe(true);
    expect(usesPaidAi("free")).toBe(false);
  });
});

describe("区分ごとのレシートの AI", () => {
  const both = { RECEIPT_MODEL: "claude-sonnet-5-5", RECEIPT_MODEL_FREE: "claude-haiku-5-5", RECEIPT_MODEL_PAID: "claude-sonnet-5-5" };

  it("無料は RECEIPT_MODEL_FREE、本人・有料は RECEIPT_MODEL_PAID", () => {
    expect(receiptModelFor("free", both)).toBe("claude-haiku-5-5");
    expect(receiptModelFor("owner", both)).toBe("claude-sonnet-5-5");
    expect(receiptModelFor("paid", both)).toBe("claude-sonnet-5-5");
  });

  it("未設定・空なら今の RECEIPT_MODEL のまま（設定を入れるまで動きは変わらない）", () => {
    expect(receiptModelFor("free", { RECEIPT_MODEL: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
    expect(receiptModelFor("owner", { RECEIPT_MODEL: "claude-sonnet-5-5", RECEIPT_MODEL_PAID: " " })).toBe("claude-sonnet-5-5");
    expect(receiptModelFor("free", {})).toBeUndefined();
  });

  it("getReceiptProvider に区分を渡すと、その AI で読む（Anthropic の ID に直す）", () => {
    const e = { ...both, RECEIPT_PARSER: "anthropic", ANTHROPIC_API_KEY: "k", RECEIPT_MODEL_FREE: "anthropic/claude-haiku-5.5" };
    expect(getReceiptProvider(e, { plan: "free" }).model).toBe("claude-haiku-5-5");
    expect(getReceiptProvider(e, { plan: "owner" }).model).toBe("claude-sonnet-5-5");
    // 区分を渡さない呼び方（評価の道具など）は今までどおり RECEIPT_MODEL
    expect(getReceiptProvider({ ...e, RECEIPT_MODEL: "claude-sonnet-5-5" }).model).toBe("claude-sonnet-5-5");
  });

  it("区分を渡しても何も設定が無ければ今の既定（Sonnet 5.5）", () => {
    expect(getReceiptProvider({ RECEIPT_PARSER: "anthropic", ANTHROPIC_API_KEY: "k" }, { plan: "free" }).model).toBe("claude-sonnet-5-5");
  });

  it("OpenRouter の経路でも区分ごとの AI を使う", () => {
    const e = { RECEIPT_PARSER: "openrouter", OPENROUTER_API_KEY: "k", RECEIPT_MODEL_FREE: "anthropic/claude-haiku-5.5" };
    expect(getReceiptProvider(e, { plan: "free" }).model).toBe("anthropic/claude-haiku-5.5");
    expect(getReceiptProvider(e, { plan: "owner" }).model).toBe("anthropic/claude-sonnet-5.5");
  });
});

describe("1枚あたりの原価の見込み", () => {
  it("知っているモデルはトークン数から米ドルを出す", () => {
    // Sonnet 5.5: 入力 $2・出力 $10／百万トークン
    expect(estimateReceiptCostUsd("claude-sonnet-5-5", 1_000_000, 0)).toBeCloseTo(2);
    expect(estimateReceiptCostUsd("claude-sonnet-5-5", 0, 1_000_000)).toBeCloseTo(10);
    // Haiku 5.5: 入力 $0.10・出力 $0.50
    expect(estimateReceiptCostUsd("claude-haiku-5-5", 1_000_000, 1_000_000)).toBeCloseTo(0.6);
    // OpenRouter 形式・日付つきの応答のモデル名でも引ける
    expect(receiptPrice("anthropic/claude-haiku-4.5")).toEqual({ inputPerMTok: 1, outputPerMTok: 5 });
  });

  it("知らないモデル・トークン数が無いときは出さない（推測で数字を作らない）", () => {
    expect(estimateReceiptCostUsd("mock", 100, 100)).toBeUndefined();
    expect(estimateReceiptCostUsd("claude-sonnet-5-5", undefined, 100)).toBeUndefined();
  });
});
