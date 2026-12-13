/**
 * @file tests/unit/receipt-duplicates.test.ts
 * @description レシートの重複確認（mywork#1846）の純粋な関数と入力検査。
 * 店名の正規化・店名/明細の一致・候補の並べ順・まとめて取り込みの一覧の中の重なり・画面の言葉・API の入力検査。
 */

import { describe, expect, it } from "vitest";
import {
  candidateText,
  findInBatchDuplicates,
  itemsMatch,
  merchantsMatch,
  normalizeMerchant,
  rankCandidates,
  sourceLabel,
  type DuplicateCandidate,
} from "@/lib/receipt/duplicates";
import { parseDuplicateCheckInput } from "@/lib/validation/receipt";

const cand = (over: Partial<DuplicateCandidate> = {}): DuplicateCandidate => ({
  kind: "receipt",
  transactionId: "t1",
  date: "2026-12-03",
  amount: 1234,
  label: "セブン-イレブン",
  source: "receipt",
  accountName: "財布",
  createdAt: "2026-12-03T12:04:00.000Z", // JST 21:04
  itemCount: 1,
  sameMerchant: false,
  sameItems: false,
  ...over,
});

describe("normalizeMerchant", () => {
  it("全角・半角・大文字小文字・空白・記号をそろえる", () => {
    expect(normalizeMerchant("セブン-イレブン")).toBe("セブンイレブン");
    expect(normalizeMerchant("セブン‐イレブン（青山店）")).toBe("セブンイレブン青山店");
    expect(normalizeMerchant(" ＡＢＣ　Ｓｔｏｒｅ ")).toBe("abcstore");
    expect(normalizeMerchant("A・B/C.D、E。")).toBe("abcde");
  });
  it("カタカナの長音「ー」は残す", () => {
    expect(normalizeMerchant("ファミリーマート")).toBe("ファミリーマート");
    expect(normalizeMerchant("コーヒー")).not.toBe(normalizeMerchant("コヒ"));
  });
});

describe("merchantsMatch", () => {
  it("どちらかがどちらかを含めば一致", () => {
    expect(merchantsMatch("セブン-イレブン", "セブンイレブン渋谷店")).toBe(true);
    expect(merchantsMatch("セブンイレブン渋谷店", "セブン-イレブン")).toBe(true);
    expect(merchantsMatch("ローソン", "ファミリーマート")).toBe(false);
  });
  it("空は一致しない（記号だけも空）", () => {
    expect(merchantsMatch("", "ローソン")).toBe(false);
    expect(merchantsMatch("・-", "ローソン")).toBe(false);
    expect(merchantsMatch("", "")).toBe(false);
  });
});

describe("itemsMatch", () => {
  const a = [{ name: "おにぎり", amount: 160 }, { name: "お茶", amount: 200 }];
  it("順不同でも同じ組なら一致", () => {
    expect(itemsMatch(a, [{ name: "お茶", amount: 200 }, { name: "おにぎり", amount: 160 }])).toBe(true);
  });
  it("金額違い・行数違い・空は不一致", () => {
    expect(itemsMatch(a, [{ name: "おにぎり", amount: 160 }, { name: "お茶", amount: 210 }])).toBe(false);
    expect(itemsMatch(a, [{ name: "おにぎり", amount: 160 }])).toBe(false);
    expect(itemsMatch([], [])).toBe(false);
    expect(itemsMatch(a, [])).toBe(false);
  });
  it("同じ品が2行でも数えて比べる（多重集合）", () => {
    const x = [{ name: "水", amount: 100 }, { name: "水", amount: 100 }, { name: "茶", amount: 100 }];
    const y = [{ name: "水", amount: 100 }, { name: "茶", amount: 100 }, { name: "茶", amount: 100 }];
    expect(itemsMatch(x, y)).toBe(false);
  });
});

describe("rankCandidates", () => {
  it("レシート → 取引。印の多い順。同じなら登録の新しい順。3件まで", () => {
    const list = [
      cand({ transactionId: "tx-new", kind: "transaction", source: "manual", createdAt: "2026-12-05T00:00:00.000Z", sameMerchant: true }),
      cand({ transactionId: "r-old", createdAt: "2026-12-01T00:00:00.000Z" }),
      cand({ transactionId: "r-new", createdAt: "2026-12-04T00:00:00.000Z" }),
      cand({ transactionId: "r-both", createdAt: "2026-11-01T00:00:00.000Z", sameMerchant: true, sameItems: true }),
      cand({ transactionId: "r-merchant", createdAt: "2026-11-02T00:00:00.000Z", sameMerchant: true }),
    ];
    const ids = rankCandidates(list).map((c) => c.transactionId);
    expect(ids).toEqual(["r-both", "r-merchant", "r-new"]);
  });
  it("元の配列は変えない", () => {
    const list = [cand({ transactionId: "a" }), cand({ transactionId: "b", sameItems: true })];
    rankCandidates(list);
    expect(list.map((c) => c.transactionId)).toEqual(["a", "b"]);
  });
});

describe("findInBatchDuplicates", () => {
  it("後の行だけが、同じ日付×合計の最初の行を指す", () => {
    const m = findInBatchDuplicates([
      { id: 0, date: "2026-12-03", total: 500 },
      { id: 1, date: "2026-12-03", total: 800 },
      { id: 2, date: "2026-12-03", total: 500 },
    ]);
    expect([...m]).toEqual([[2, 0]]);
  });
  it("3行同じなら後ろの2行が最初の行を指す。日付違い・合計違いは別", () => {
    const m = findInBatchDuplicates([
      { id: 5, date: "2026-12-03", total: 500 },
      { id: 6, date: "2026-12-03", total: 500 },
      { id: 7, date: "2026-12-04", total: 500 },
      { id: 8, date: "2026-12-03", total: 500 },
    ]);
    expect([...m].sort()).toEqual([[6, 5], [8, 5]]);
  });
});

describe("sourceLabel", () => {
  it("source を画面の言葉にする", () => {
    expect(sourceLabel("receipt")).toBe("レシート");
    expect(sourceLabel("manual")).toBe("手入力");
    expect(sourceLabel("csv")).toBe("CSV");
    expect(sourceLabel("auto")).toBe("定期");
    expect(sourceLabel("api")).toBe("AI 接続");
    expect(sourceLabel("other")).toBe("other");
  });
});

describe("candidateText", () => {
  it("日付・店名・金額・種類・登録日時（JST）", () => {
    expect(candidateText(cand())).toBe("12/3 セブン-イレブン ¥1,234（レシート・12/3 21:04 に登録）");
  });
  it("店名が無いときは詰める", () => {
    expect(candidateText(cand({ label: "", kind: "transaction", source: "manual" }))).toBe("12/3 ¥1,234（手入力・12/3 21:04 に登録）");
  });
});

describe("parseDuplicateCheckInput", () => {
  const ok = { transaction_date: "2026-12-03", total: 1234, merchant: "店", items: [{ name: "品", amount: 120 }] };
  it("正しい入力は通る（店名・明細は無くてよい）", () => {
    const r = parseDuplicateCheckInput({ receipts: [ok, { transaction_date: "2026-12-04", total: 1 }] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value[1]).toEqual({ transaction_date: "2026-12-04", total: 1, merchant: "", items: [] });
  });
  it("0件・11件・配列でないは 422 の文", () => {
    expect(parseDuplicateCheckInput({ receipts: [] }).ok).toBe(false);
    expect(parseDuplicateCheckInput({ receipts: Array.from({ length: 11 }, () => ok) }).ok).toBe(false);
    expect(parseDuplicateCheckInput({}).ok).toBe(false);
    expect(parseDuplicateCheckInput({ receipts: Array.from({ length: 10 }, () => ok) }).ok).toBe(true);
  });
  it("日付違い・合計0・店名201文字・明細の金額が小数は不正", () => {
    expect(parseDuplicateCheckInput({ receipts: [{ ...ok, transaction_date: "2026-02-30" }] })).toMatchObject({ ok: false });
    expect(parseDuplicateCheckInput({ receipts: [{ ...ok, total: 0 }] })).toMatchObject({ ok: false });
    expect(parseDuplicateCheckInput({ receipts: [{ ...ok, merchant: "あ".repeat(201) }] })).toMatchObject({ ok: false });
    const r = parseDuplicateCheckInput({ receipts: [{ ...ok, items: [{ name: "品", amount: 1.5 }] }] });
    expect(r).toEqual({ ok: false, message: "明細の金額は整数の円で指定してください" });
  });
  it("明細201行・品名201文字は不正", () => {
    expect(parseDuplicateCheckInput({ receipts: [{ ...ok, items: Array.from({ length: 201 }, () => ({ name: "a", amount: 1 })) }] }).ok).toBe(false);
    expect(parseDuplicateCheckInput({ receipts: [{ ...ok, items: [{ name: "a".repeat(201), amount: 1 }] }] }).ok).toBe(false);
  });
});
