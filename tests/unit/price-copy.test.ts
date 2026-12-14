/**
 * @file tests/unit/price-copy.test.ts
 * @description 値段の文（lib/billing/price-copy.ts、mywork#1729 K11）。確定の文と1字ずつ一致すること、数字を手で書いていないこと。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PRICE_HEADLINE, PRICE_LINES, PRICE_SUBLINE, UPGRADE_TEXT, YEAR_ESTIMATE, YEAR_ESTIMATE_YEN,
} from "@/lib/billing/price-copy";

describe("価格の文（K11）", () => {
  it("P1 入口の1行目・2行目が確定の文と一致する", () => {
    expect(PRICE_HEADLINE).toBe("最初の3か月は月300円（税込）、4か月目から自動で月500円（税込）");
    expect(PRICE_SUBLINE).toBe(
      "はじめて申し込む方が対象です。レシートの写真の読み取りは、最初の3か月は月10枚まで、4か月目からは月60枚まで。解約するまで毎月自動で更新されます。",
    );
  });

  it("P2 料金の3行と1年の目安が確定の文と一致する（5,400円）", () => {
    expect(PRICE_LINES).toEqual([
      "最初の3か月: 月300円（レシートの写真の読み取り 月10枚まで）。はじめて申し込むときだけ選べます",
      "4か月目から: 何もしなければ自動で月500円（60枚プラン・月60枚まで）",
      "150枚プラン: 月1,200円（月150枚まで）。最初から選ぶことも、途中で上げることもできます",
    ]);
    expect(YEAR_ESTIMATE_YEN).toBe(5400);
    expect(YEAR_ESTIMATE).toBe(
      "60枚プランのまま1年使った場合、300円×3か月＋500円×9か月＝5,400円（税込）。途中でプランを上げると変わります。あくまで目安です。",
    );
    expect(UPGRADE_TEXT).toContain("月1,200円");
  });

  it("P3 値段の文には全部「税込」が付いている", () => {
    expect(PRICE_HEADLINE.match(/円/g)?.length).toBe(PRICE_HEADLINE.match(/税込/g)?.length);
    expect(YEAR_ESTIMATE).toContain("税込");
  });

  describe("P4 PLANS の値を変えたら文が変わる（数字を手で書いていない）", () => {
    afterEach(() => vi.resetModules());
    it("intro を 400円に変えると1行目が変わる", async () => {
      vi.resetModules();
      const plans = await import("@/lib/billing/plans");
      plans.PLANS.intro.priceYen = 400;
      const copy = await import("@/lib/billing/price-copy");
      expect(copy.PRICE_HEADLINE).toContain("月400円（税込）");
      expect(copy.YEAR_ESTIMATE_YEN).toBe(400 * 3 + 500 * 9);
    });
  });
});
