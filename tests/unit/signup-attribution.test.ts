/**
 * @file tests/unit/signup-attribution.test.ts
 * @description 登録のときに user_metadata へ入れる広告の値（lib/lp/signup-attribution.ts、mywork#1729 K11）と、特商法の空欄判定。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSignupMetadata, fetchSignupAttribution } from "@/lib/lp/signup-attribution";
import { ON_REQUEST_TEXT, TOKUSHOHO_INFO, hasBlankTokushohoInfo } from "@/lib/tokushoho-info";

const VID = "123e4567-e89b-42d3-a456-426614174000";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("登録の広告の記録（K11）", () => {
  it("A1 UTM と visitorId があれば両方入る", () => {
    expect(buildSignupMetadata({ data: { utm: { utm_source: "ig", utm_campaign: "c" }, visitorId: VID } })).toEqual({
      signup_utm: { utm_source: "ig", utm_campaign: "c" },
      signup_vid: VID,
    });
  });
  it("A2 UTM が無ければ signup_utm を付けない／visitorId だけでもよい", () => {
    expect(buildSignupMetadata({ data: { utm: {}, visitorId: VID } })).toEqual({ signup_vid: VID });
    expect(buildSignupMetadata({ data: { utm: {}, visitorId: null } })).toEqual({});
    expect(buildSignupMetadata(null)).toEqual({});
    expect(buildSignupMetadata({ data: { utm: { utm_source: "<>!" }, visitorId: "bad" } })).toEqual({});
  });
  it("A3 fetch が成功すれば返事から作る", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ data: { utm: { utm_source: "a" }, visitorId: VID } }) })));
    expect(await fetchSignupAttribution()).toEqual({ signup_utm: { utm_source: "a" }, signup_vid: VID });
  });
  it("A4 fetch が失敗・非 2xx でも空を返して登録を止めない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("net"); }));
    expect(await fetchSignupAttribution()).toEqual({});
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    expect(await fetchSignupAttribution()).toEqual({});
  });
  it("A5 2秒で打ち切る", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_u: string, init: { signal: AbortSignal }) =>
      new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("abort"))))));
    const p = fetchSignupAttribution();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await p).toEqual({});
  });
  it("A6 特商法の空欄判定", () => {
    expect(hasBlankTokushohoInfo({ address: null, phone: "03" })).toBe(true);
    expect(hasBlankTokushohoInfo({ address: "x", phone: null })).toBe(true);
    // 名義・日付（legal-info の revisedOn）が null の間は、住所・電話が埋まっていても空欄あり
    expect(hasBlankTokushohoInfo({ address: "x", phone: "03" })).toBe(true);
  });
  it("A7 所在地・電話番号は載せず、請求があれば開示（2026-12-14 本人決定）", () => {
    expect(TOKUSHOHO_INFO).toEqual({ address: ON_REQUEST_TEXT, phone: ON_REQUEST_TEXT });
    expect(ON_REQUEST_TEXT).toBe("請求があれば遅滞なく開示します");
  });
});
