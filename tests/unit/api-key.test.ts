/**
 * @file tests/unit/api-key.test.ts
 * @description API キーの部品（lib/api-key/key.ts、mywork#1863）。
 */

import { describe, expect, it } from "vitest";
import { API_KEY_MARK, generateApiKey, hashApiKey, looksLikeApiKey } from "@/lib/api-key/key";

describe("API キーの部品", () => {
  it("K1 形: 印 kbk_ ＋ 43文字で全体 47文字。looksLikeApiKey が true", () => {
    const { plaintext } = generateApiKey();
    expect(plaintext.startsWith(API_KEY_MARK)).toBe(true);
    expect(plaintext).toHaveLength(47);
    expect(looksLikeApiKey(plaintext)).toBe(true);
    for (const bad of ["", "kbk_", "kbk_short", `kbk_${"a".repeat(44)}`, `xxx_${"a".repeat(43)}`, `kbk_${"a".repeat(42)}!`]) {
      expect(looksLikeApiKey(bad), bad).toBe(false);
    }
  });

  it("K2 hash は64桁の16進で、同じ入力なら同じ値", () => {
    const { plaintext, hash } = generateApiKey();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(plaintext)).toBe(hash);
    expect(hashApiKey(plaintext)).toBe(hashApiKey(plaintext));
  });

  it("K3 2回作ると別の鍵・別のハッシュ", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.plaintext).not.toBe(b.plaintext);
    expect(a.hash).not.toBe(b.hash);
  });

  it("K4 prefix は平文の5〜12文字目（印の後ろの8文字）", () => {
    const { plaintext, prefix } = generateApiKey();
    expect(prefix).toHaveLength(8);
    expect(prefix).toBe(plaintext.slice(4, 12));
    expect(prefix).toMatch(/^[A-Za-z0-9_-]{8}$/);
  });
});
