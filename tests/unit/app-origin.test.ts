/**
 * @file tests/unit/app-origin.test.ts
 * @description 本番の URL を環境変数 APP_ORIGIN で替えられること（mywork#1729 K1「すぐ移せる作り」）。
 * 無い・形がおかしいときは今の URL に戻ること（入れ間違いで本番のリンクを壊さない・http を送らない）。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PRODUCTION_ORIGIN, productionOrigin } from "@/lib/app-origin";

describe("productionOrigin", () => {
  afterEach(() => vi.restoreAllMocks());

  it("APP_ORIGIN が無ければ今の本番の URL", () => {
    expect(productionOrigin({})).toBe("https://kakebo-omega.vercel.app");
    expect(DEFAULT_PRODUCTION_ORIGIN).toBe("https://kakebo-omega.vercel.app");
  });

  it("空・空白だけも無いのと同じ", () => {
    expect(productionOrigin({ APP_ORIGIN: "" })).toBe(DEFAULT_PRODUCTION_ORIGIN);
    expect(productionOrigin({ APP_ORIGIN: "   " })).toBe(DEFAULT_PRODUCTION_ORIGIN);
  });

  it("https の origin ならそれを使う（末尾の / と前後の空白は落とす）", () => {
    expect(productionOrigin({ APP_ORIGIN: "https://kakebo.frural.jp" })).toBe("https://kakebo.frural.jp");
    expect(productionOrigin({ APP_ORIGIN: " https://kakebo.frural.jp/ " })).toBe("https://kakebo.frural.jp");
    expect(productionOrigin({ APP_ORIGIN: "https://kakebo-frural.vercel.app" })).toBe("https://kakebo-frural.vercel.app");
  });

  it("形がおかしいときは今の URL に戻し、値は出さずに警告を1行出す", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const bad = [
      "http://kakebo.frural.jp", // http は送らない
      "kakebo.frural.jp", // スキームなし
      "https://kakebo.frural.jp/app", // パスつき
      "https://kakebo.frural.jp/?x=1", // クエリつき
      "https://kakebo.frural.jp/#a", // # つき
      "https://user:pass@kakebo.frural.jp", // ユーザー名つき
      "javascript:alert(1)",
    ];
    for (const value of bad) expect(productionOrigin({ APP_ORIGIN: value }), value).toBe(DEFAULT_PRODUCTION_ORIGIN);
    expect(warn).toHaveBeenCalledTimes(bad.length);
    for (const [message] of warn.mock.calls) expect(String(message)).not.toContain("frural.jp");
  });
});
