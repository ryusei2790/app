/**
 * @file tests/unit/lp-words.test.ts
 * @description 入口・特商法・使い方・値段の文に、使ってはいけない言葉（景表法・K3 の確認）が無いこと（mywork#1729 K11）。
 * コメントも含めた全文を見る（コメントにも書かない）。
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const BANNED = ["無料", "お試し", "通常価格", "定価", "オフ", "円引き", "割引", "今だけ", "期間限定", "キャンペーン", "月300円から", "300円〜", "300円から", "お得"];

const lpDir = path.join(root, "src/components/lp");
const targets = [
  ...readdirSync(lpDir).filter((f) => f.endsWith(".tsx")).map((f) => path.join(lpDir, f)),
  path.join(root, "src/app/about/tokushoho/page.tsx"),
  path.join(root, "src/lib/billing/price-copy.ts"),
  path.join(root, "src/lib/help/sections.ts"),
];

describe("使ってはいけない言葉（K11）", () => {
  for (const f of targets) {
    it(`W ${path.relative(root, f)}`, () => {
      const text = readFileSync(f, "utf8");
      for (const w of BANNED) expect(text.includes(w), `${w} が ${path.relative(root, f)} にある`).toBe(false);
      // 「0円」は数字の末尾の 0（300円・1,200円）に当たらないよう、前が数字・カンマでないものだけ見る
      expect(/(?<![0-9,])0円/.test(text), `0円 が ${path.relative(root, f)} にある`).toBe(false);
    });
  }
  it("W 「いつでも解約」を条件なしで使っていない", () => {
    for (const f of targets) expect(readFileSync(f, "utf8")).not.toContain("いつでも解約");
  });
});
