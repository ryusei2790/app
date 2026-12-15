/**
 * @file tests/unit/billing-plans.test.ts
 * @description プランと「いま何を使えるか」の判定（mywork#1729 K8、lib/billing/plans.ts）。
 * 本人の決定（12/13）: はじめの3か月 月10枚／月500円 月60枚／月1,200円 月150枚／本人 上限なし、全部高い AI。
 * 正規に進まなかった人は画像入力・決算・案内チャットを止め、手入力・CSV は残す。AI 接続・API は 150枚プランと本人だけ（12/15 ⑥B）。
 */

import { describe, expect, it } from "vitest";
import {
  API_PLAN_IDS,
  PERIOD_END_GRACE_MS,
  PLANS,
  UNLIMITED,
  isContractLive,
  planMonthCapMessage,
  receiptQuotaFor,
  resolveEntitlement,
  type ContractStatus,
  type PlanContract,
} from "@/lib/billing/plans";
import { isUndefinedTableError } from "@/lib/admin-db";
import { capBatch } from "@/lib/receipt/batch";
import { quotaLine } from "@/lib/receipt/usage-text";

const now = new Date("2027-01-15T12:00:00+09:00");
const legacy = { userDay: 5, userMonth: 30 };
const contract = (over: Partial<PlanContract> = {}): PlanContract => ({
  plan: "standard",
  status: "active",
  currentPeriodEnd: new Date("2027-02-01T00:00:00+09:00"),
  ...over,
});

describe("K8-1 プランの値（本人の決定 12/06・12/13）", () => {
  it("はじめの3か月 300円・月10枚／60枚プラン 500円・月60枚／150枚プラン 1,200円・月150枚", () => {
    expect(PLANS.intro).toMatchObject({ priceYen: 300, receiptMonth: 10 });
    expect(PLANS.standard).toMatchObject({ priceYen: 500, receiptMonth: 60 });
    expect(PLANS.large).toMatchObject({ priceYen: 1200, receiptMonth: 150 });
  });
});

describe("K8-2 いま何を使えるか", () => {
  it("本人は契約が無くても全部使える・上限なし・高い AI", () => {
    const e = resolveEntitlement({ owner: true, contract: null, now });
    expect(e).toMatchObject({ kind: "owner", receiptImage: true, closing: true, chat: true, receiptAi: "high" });
    expect(receiptQuotaFor(e, legacy)).toEqual({ userDay: UNLIMITED, userMonth: UNLIMITED, exemptGlobal: true });
  });

  it.each(["intro", "standard", "large"] as const)("%s の契約: 全部使える・高い AI・月の枚数だけ（1日の上限なし・全体から外す）", (plan) => {
    const e = resolveEntitlement({ owner: false, contract: contract({ plan }), now });
    expect(e).toMatchObject({ kind: "plan", receiptImage: true, closing: true, chat: true, receiptAi: "high" });
    expect(e.plan?.id).toBe(plan);
    expect(receiptQuotaFor(e, legacy)).toEqual({ userDay: UNLIMITED, userMonth: PLANS[plan].receiptMonth, exemptGlobal: true });
  });

  it("契約なし: 画像入力・決算・案内チャット・API/AI 接続は止める判定。手入力・CSV は残す", () => {
    const e = resolveEntitlement({ owner: false, contract: null, now });
    expect(e).toMatchObject({
      kind: "none",
      plan: null,
      receiptImage: false,
      closing: false,
      chat: false,
      manualEntry: true,
      csv: true,
      api: false,
      receiptAi: null,
    });
  });

  it("契約なしの上限は K10 までは今の無料の上限のまま（1日5・月30・全体に数える）", () => {
    const e = resolveEntitlement({ owner: false, contract: null, now });
    expect(receiptQuotaFor(e, legacy)).toEqual({ userDay: 5, userMonth: 30, exemptGlobal: false });
  });

  it.each<[ContractStatus, boolean]>([
    ["active", true],
    ["trialing", true],
    ["past_due", true],
    ["canceled", false],
    ["unpaid", false],
    ["incomplete", false],
    ["incomplete_expired", false],
    ["paused", false],
  ])("状態 %s → 使える %s", (status, live) => {
    expect(isContractLive(contract({ status }), now)).toBe(live);
    expect(resolveEntitlement({ owner: false, contract: contract({ status }), now }).kind).toBe(live ? "plan" : "none");
  });

  it("期間の終わりから3日までは使える。それを過ぎても active のまま（Webhook が来ない）なら契約なし", () => {
    const end = new Date("2027-01-10T00:00:00+09:00");
    const c = contract({ currentPeriodEnd: end });
    expect(isContractLive(c, new Date(end.getTime() + PERIOD_END_GRACE_MS))).toBe(true);
    expect(isContractLive(c, new Date(end.getTime() + PERIOD_END_GRACE_MS + 1))).toBe(false);
  });

  it("期間の終わりが無い契約は状態だけで決める", () => {
    expect(isContractLive(contract({ currentPeriodEnd: null }), now)).toBe(true);
  });

  it("知らないプラン名は契約なしに倒す（上限を緩める側に間違えない）", () => {
    const e = resolveEntitlement({ owner: false, contract: contract({ plan: "gold" as never }), now });
    expect(e.kind).toBe("none");
  });
});

describe("K8-3 上限に当たったときの文", () => {
  it("はじめの3か月は、上げればその枚数まで読めることを添える", () => {
    const m = planMonthCapMessage(PLANS.intro);
    expect(m).toMatch(/はじめの3か月の上限（10枚）/);
    expect(m).toMatch(/手入力なら今すぐ/);
    expect(m).toMatch(/月500円（月60枚）・月1,200円（月150枚）のプランに上げると/);
  });

  it("正規のプランは枚数と戻る日だけ", () => {
    const m = planMonthCapMessage(PLANS.standard);
    expect(m).toMatch(/60枚プランの上限（60枚）.*来月1日/);
    expect(m).not.toMatch(/上げると/);
  });
});

describe("K8-4 画面の文（プランの人は1日の上限が無い）", () => {
  const planUsage = {
    day: { remaining: 4, limit: 10 },
    month: { remaining: 4, limit: 10 },
    available: true,
    noDailyLimit: true,
    plan: { id: "intro", label: "はじめの3か月" },
  };

  it("同意の欄は「月◯枚まで」だけ", () => {
    expect(quotaLine(planUsage)).toBe("はじめの3か月: 月10枚まで使えます。");
  });

  it("前と同じ: 契約なしは1日・月の両方", () => {
    expect(quotaLine({ day: { remaining: 5, limit: 5 }, month: { remaining: 30, limit: 30 }, available: true })).toBe(
      "1日5枚・月30枚まで使えます。"
    );
  });

  it("まとめて取り込みで残りで切ったときは「今月は」", () => {
    const r = capBatch(6, planUsage);
    expect(r.take).toBe(4);
    expect(r.message).toMatch(/^今月はあと4枚/);
  });
});

describe("K8-5 表が無い（migration の前の本番）を見分ける", () => {
  it("Postgres の 42P01 を入れ子のどこかに持つエラーは当たり", () => {
    expect(isUndefinedTableError({ code: "42P01" })).toBe(true);
    expect(isUndefinedTableError({ code: "P2010", meta: { code: "42P01" } })).toBe(true);
    expect(isUndefinedTableError({ cause: { driverAdapterError: { cause: { originalCode: "42P01" } } } })).toBe(true);
    expect(isUndefinedTableError(new Error('relation "public.plan_contracts" does not exist'))).toBe(true);
  });

  it("ほかのエラーは外れ（払っている人を黙って下げない）", () => {
    expect(isUndefinedTableError({ code: "42501" })).toBe(false);
    expect(isUndefinedTableError(new Error("connection refused"))).toBe(false);
    expect(isUndefinedTableError(null)).toBe(false);
  });
});

describe("API・AI 接続を使えるプラン（⑥B、mywork#1863）", () => {
  it("P-API1 本人は契約がなくても使える", () => {
    expect(resolveEntitlement({ owner: true, contract: null, now }).api).toBe(true);
  });

  it("P-API2 150枚プラン（large）の有効な契約は使える", () => {
    expect(resolveEntitlement({ owner: false, contract: contract({ plan: "large" }), now }).api).toBe(true);
  });

  it("P-API3 はじめの3か月・60枚プランは使えない（API_PLAN_IDS は large だけ）", () => {
    expect(API_PLAN_IDS).toEqual(["large"]);
    for (const plan of ["intro", "standard"] as const) {
      expect(resolveEntitlement({ owner: false, contract: contract({ plan }), now }).api).toBe(false);
    }
  });

  it("P-API4 150枚プランでも解約・未払いなら使えない", () => {
    for (const status of ["canceled", "unpaid"] as const) {
      expect(resolveEntitlement({ owner: false, contract: contract({ plan: "large", status }), now }).api).toBe(false);
    }
  });
});
