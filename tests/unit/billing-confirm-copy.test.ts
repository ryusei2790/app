/**
 * @file tests/unit/billing-confirm-copy.test.ts
 * @description 申し込みの最終確認の文言と日付計算（mywork#1729 K11 / #1835 (d)）。純粋な関数だけ。
 */
import { describe, expect, it } from "vitest";
import {
  AFTER_CANCEL_TEXT, AVOID_WORDS, CANCEL_TEXT, CONTRACT_TERM_TEXT, DATE_NOTE, PAYMENT_TEXT, PRICE_HEADLINE, PRICE_SUBLINE,
  addMonthsClamped, checkoutAfterSubmitMessage, checkoutSubmitMessage, confirmRows, formatJa, jstDate,
} from "@/lib/billing/confirm-copy";
import { checkoutNotice, checkoutParams, type StripeConfig } from "@/lib/billing/stripe-config";
import type { PlanId } from "@/lib/billing/plans";

const NOW = new Date("2026-12-13T03:00:00Z");
const rows = (c: PlanId, now = NOW) => Object.fromEntries(confirmRows(c, now).map((r) => [r.key, r.text]));

/** 「0円」は 300円・500円の一部にも当たるので、数字・カンマの直後は除く */
function hits(text: string): string[] {
  return AVOID_WORDS.filter((w) => (w === "0円" ? /(^|[^0-9,])0円/.test(text) : text.includes(w)));
}

describe("D1 日付", () => {
  it("jstDate: UTC 15:30 は日本時間で翌日", () => {
    expect(jstDate(new Date("2026-12-13T15:30:00Z"))).toEqual({ y: 2026, m: 12, d: 14 });
  });
  it("addMonthsClamped: その日が無い月は月の最後の日", () => {
    expect(addMonthsClamped({ y: 2026, m: 11, d: 30 }, 3)).toEqual({ y: 2027, m: 2, d: 28 });
    expect(addMonthsClamped({ y: 2027, m: 11, d: 30 }, 3)).toEqual({ y: 2028, m: 2, d: 29 });
    expect(addMonthsClamped({ y: 2026, m: 12, d: 31 }, 1)).toEqual({ y: 2027, m: 1, d: 31 });
    expect(addMonthsClamped({ y: 2026, m: 12, d: 31 }, 2)).toEqual({ y: 2027, m: 2, d: 28 });
    expect(addMonthsClamped({ y: 2026, m: 12, d: 31 }, 3)).toEqual({ y: 2027, m: 3, d: 31 });
    expect(addMonthsClamped({ y: 2026, m: 12, d: 13 }, 12)).toEqual({ y: 2027, m: 12, d: 13 });
  });
  it("formatJa", () => {
    expect(formatJa({ y: 2027, m: 3, d: 13 })).toBe("2027年3月13日");
  });
});

describe("D2 確認の行", () => {
  it("intro: key の順と文が表のとおり", () => {
    expect(confirmRows("intro", NOW).map((r) => r.key)).toEqual(["plan", "today", "intro", "switch", "term", "payment", "cancel", "afterCancel", "year"]);
    expect(rows("intro")).toEqual({
      plan: PRICE_HEADLINE,
      today: "300円（税込）。決済が終わるとすぐ使えます。レシートの写真の読み取りは月10枚まで。",
      intro: "2027年1月13日・2027年2月13日に、300円（税込）ずつ。",
      switch: "2027年3月13日のお支払いから、何もしなければ自動で月500円（税込）の60枚プラン（レシートの写真の読み取り 月60枚まで）に移ります。",
      term: CONTRACT_TERM_TEXT,
      payment: PAYMENT_TEXT,
      cancel: CANCEL_TEXT,
      afterCancel: AFTER_CANCEL_TEXT,
      year: "60枚プランのまま1年使った場合、300円×3か月＋500円×9か月＝5,400円（税込）。途中でプランを上げると変わります。あくまで目安です。",
    });
  });
  it("intro: 30日に申し込むと移る日は2月28日", () => {
    expect(rows("intro", new Date("2026-11-30T03:00:00Z")).switch).toMatch(/^2027年2月28日のお支払いから/);
  });
  it("large: 表のとおり", () => {
    const r = confirmRows("large", NOW);
    expect(r.map((x) => x.key)).toEqual(["plan", "today", "next", "term", "payment", "cancel", "afterCancel", "year"]);
    expect(rows("large")).toMatchObject({
      plan: "150枚プラン 月1,200円（税込）",
      today: "1,200円（税込）。決済が終わるとすぐ使えます。レシートの写真の読み取りは月150枚まで。",
      next: "2027年1月13日。その後も毎月の更新日に1,200円（税込）。",
      year: "150枚プランのまま1年使った場合、1,200円×12か月＝14,400円（税込）。あくまで目安です。",
    });
  });
  it("standard: 500円・60枚・6,000円。「自動で月500円」は含まない", () => {
    expect(rows("standard")).toMatchObject({
      plan: "60枚プラン 月500円（税込）",
      today: "500円（税込）。決済が終わるとすぐ使えます。レシートの写真の読み取りは月60枚まで。",
      next: "2027年1月13日。その後も毎月の更新日に500円（税込）。",
      year: "60枚プランのまま1年使った場合、500円×12か月＝6,000円（税込）。あくまで目安です。",
    });
    for (const c of ["standard", "large"] as PlanId[]) {
      expect(confirmRows(c, NOW).map((r) => r.text).join("\n")).not.toContain("自動で月500円");
    }
  });
});

describe("D3 Stripe の画面の文", () => {
  const nows = [NOW, new Date("2026-12-31T03:00:00Z")];
  it("1,200 字以内", () => {
    for (const c of ["intro", "standard", "large"] as PlanId[]) {
      for (const n of nows) {
        expect(checkoutSubmitMessage(c, n).length).toBeLessThanOrEqual(1200);
      }
      expect(checkoutAfterSubmitMessage(c).length).toBeLessThanOrEqual(1200);
    }
  });
  it("intro の submit は日付と「4か月目から自動で月500円（税込）」を含む", () => {
    const m = checkoutSubmitMessage("intro", NOW);
    expect(m).toContain("4か月目から自動で月500円（税込）");
    expect(m).toContain("2027年3月13日のお支払いから月500円（60枚プラン・レシートの写真の読み取り 月60枚まで）");
    // 最終確認画面（押すと申込みが終わる＝Stripe の画面）にも分量と提供の時期（照合表 K3-11・K3-13）
    expect(m).toContain("レシートの写真の読み取りは、最初の3か月は月10枚まで。");
    expect(m).toContain("決済が終わるとすぐ使えます。");
    expect(checkoutSubmitMessage("large", NOW)).toContain("レシートの写真の読み取りは月150枚まで。");
    expect(checkoutAfterSubmitMessage("intro")).toContain("300円×3か月＋500円×9か月＝5,400円（税込）");
    expect(checkoutAfterSubmitMessage("large")).toContain("14,400円");
  });
  it("checkoutParams は custom_text の submit と after_submit に入れる", () => {
    const cfg = { standardPriceId: "p1", largePriceId: "p2", introCouponId: "c" } as StripeConfig;
    const p = checkoutParams({ choice: "intro", userId: "u", email: null, customerId: null, origin: "https://x", cfg, now: NOW });
    expect((p.custom_text?.submit as { message: string }).message).toBe(checkoutSubmitMessage("intro", NOW));
    expect((p.custom_text?.after_submit as { message: string }).message).toBe(checkoutAfterSubmitMessage("intro"));
  });
});

describe("D4 言葉", () => {
  it("使わない言葉が1つも無い", () => {
    const all: string[] = [DATE_NOTE];
    for (const c of ["intro", "standard", "large"] as PlanId[]) {
      all.push(...confirmRows(c, NOW).flatMap((r) => [r.label, r.text]), checkoutNotice(c), checkoutSubmitMessage(c, NOW), checkoutAfterSubmitMessage(c));
    }
    for (const t of all) expect(hits(t), t).toEqual([]);
  });
  it("#70 と同じ文", () => {
    expect(PRICE_HEADLINE).toBe("最初の3か月は月300円（税込）、4か月目から自動で月500円（税込）");
    expect(PRICE_SUBLINE).toBe("はじめて申し込む方が対象です。レシートの写真の読み取りは、最初の3か月は月10枚まで、4か月目からは月60枚まで。解約するまで毎月自動で更新されます。");
    expect(PAYMENT_TEXT).toBe("申し込みの時に1か月分、その後は毎月の更新日に、登録したクレジットカードから自動でお支払いいただきます。決済は Stripe が行います。");
    expect(CANCEL_TEXT).toBe("設定の「プラン」→「お支払いの管理」から手続きできます。解約すると次の更新日からのお支払いが止まり、支払い済みの期間の終わりまで使えます。日割りの返金はありません。");
    expect(AFTER_CANCEL_TEXT).toBe("手入力・CSV の取り込み・グラフ・データの書き出しは使えます。レシートの写真の読み取り・決算・案内のチャットは止まります。データは消えません。");
    expect(CONTRACT_TERM_TEXT).toBe("1か月ごとの契約で、解約するまで毎月自動で更新されます（終わりの日はありません）。");
  });
});
