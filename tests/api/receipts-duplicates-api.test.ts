/**
 * @file tests/api/receipts-duplicates-api.test.ts
 * @description レシートの重複確認 API（POST /api/v1/receipts/duplicates, mywork#1846）。
 * 保存は既存の POST /api/v1/receipts の route を呼んで作り、照合は読むだけであることを確かめる。
 * 日付はテストごとに別の日にして、同じ利用者の中でも前のテストの取引と混ざらないようにする。
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => import("../helpers/supabase-server-mock"));

import { signInAs } from "../helpers/auth-state";
import { jsonRequest, readJson } from "../helpers/api";
import { adminSql, closeAdminSql, createTestUser, seedAccount, seedTransaction, type TestUser } from "../helpers/local-supabase";
import { prisma } from "@/lib/prisma";
import * as dup from "@/app/api/v1/receipts/duplicates/route";
import * as receipts from "@/app/api/v1/receipts/route";

let A: TestUser;
let B: TestUser;
let aAccount: string;
let bAccount: string;

beforeAll(async () => {
  A = await createTestUser("dup-a");
  B = await createTestUser("dup-b");
  aAccount = await seedAccount(A.id, "財布");
  bAccount = await seedAccount(B.id, "B財布");
});

afterEach(() => signInAs(null));

afterAll(async () => {
  await prisma.$disconnect();
  await closeAdminSql();
});

const asA = () => signInAs({ id: A.id, email: A.email });
const asB = () => signInAs({ id: B.id, email: B.email });

const items = [
  { name: "おにぎり", quantity: null, amount: 160, category_id: null },
  { name: "お茶", quantity: null, amount: 200, category_id: null },
];

/** 既存の保存 route で1枚保存する */
async function saveReceipt(account: string, date: string, total: number, merchant: string, its: unknown[] = items) {
  const res = await receipts.POST(jsonRequest("POST", "/api/v1/receipts", { account_id: account, transaction_date: date, total, merchant, items: its }));
  expect(res.status).toBe(201);
  return (await readJson(res)).data;
}

async function check(body: unknown) {
  const res = await dup.POST(jsonRequest("POST", "/api/v1/receipts/duplicates", body));
  return { status: res.status, json: await readJson(res) };
}

const one = (date: string, total: number, extra: Record<string, unknown> = {}) => ({ receipts: [{ transaction_date: date, total, ...extra }] });

async function counts(userId: string) {
  const r = await adminSql<{ t: string; r: string; l: string }>(
    `SELECT (SELECT count(*) FROM transactions WHERE user_id=$1) AS t,
            (SELECT count(*) FROM receipts WHERE user_id=$1) AS r,
            (SELECT count(*) FROM receipt_parse_logs WHERE user_id=$1) AS l`,
    [userId]
  );
  return [Number(r[0].t), Number(r[0].r), Number(r[0].l)];
}

describe("認証・入力", () => {
  it("未ログインは 401", async () => {
    expect((await check(one("2031-01-01", 100))).status).toBe(401);
  });
  it("形が違えば 422", async () => {
    asA();
    expect((await check({})).status).toBe(422);
    expect((await check({ receipts: [] })).status).toBe(422);
    expect((await check(one("2031-02-30", 100))).status).toBe(422);
    const r = await check(one("2031-01-01", 100, { items: [{ name: "a", amount: 1.5 }] }));
    expect(r.status).toBe(422);
    expect(r.json.error?.code).toBe("VALIDATION_ERROR");
  });
});

describe("A. 同じレシート", () => {
  it("何も無ければ空", async () => {
    asA();
    const { status, json } = await check(one("2031-03-01", 999));
    expect(status).toBe(200);
    expect(json.data.results).toEqual([{ index: 0, candidates: [] }]);
  });

  it("保存したレシートと同じ日付×合計 → A。店名の揺れ・明細の一致が印になる", async () => {
    asA();
    const saved = await saveReceipt(aAccount, "2031-03-02", 1234, "セブン-イレブン");
    const { json } = await check(one("2031-03-02", 1234, { merchant: "セブンイレブン渋谷店", items: [{ name: "お茶", amount: 200 }, { name: "おにぎり", amount: 160 }] }));
    const c = json.data.results[0].candidates;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({
      kind: "receipt",
      transactionId: saved.transaction.id,
      date: "2031-03-02",
      amount: 1234,
      label: "セブン-イレブン",
      source: "receipt",
      accountName: "財布",
      itemCount: 2,
      sameMerchant: true,
      sameItems: true,
    });
    expect(typeof c[0].createdAt).toBe("string");
  });

  it("店名も明細も違えば印は付かないが、日付×合計が同じなので候補には出る", async () => {
    asA();
    await saveReceipt(aAccount, "2031-03-03", 500, "ローソン");
    const { json } = await check(one("2031-03-03", 500, { merchant: "ファミマ", items: [{ name: "別", amount: 500 }] }));
    expect(json.data.results[0].candidates[0]).toMatchObject({ kind: "receipt", sameMerchant: false, sameItems: false });
  });

  it("合計違い・日付違いは無し", async () => {
    asA();
    await saveReceipt(aAccount, "2031-03-04", 700, "店");
    expect((await check(one("2031-03-04", 701))).json.data.results[0].candidates).toEqual([]);
    expect((await check(one("2031-03-05", 700))).json.data.results[0].candidates).toEqual([]);
  });

  it("カテゴリで2件に分けたレシートは A で1件", async () => {
    asA();
    const cats = await adminSql<{ id: string; name: string }>("SELECT id, name FROM categories WHERE user_id IS NULL AND name IN ('食費','日用品')");
    const food = cats.find((c) => c.name === "食費")!.id;
    const daily = cats.find((c) => c.name === "日用品")!.id;
    await saveReceipt(aAccount, "2031-03-06", 600, "スーパー", [
      { name: "牛乳", quantity: null, amount: 400, category_id: food },
      { name: "洗剤", quantity: null, amount: 200, category_id: daily },
    ]);
    const c = (await check(one("2031-03-06", 600))).json.data.results[0].candidates;
    expect(c).toHaveLength(1);
    expect(c[0].kind).toBe("receipt");
    expect(c[0].amount).toBe(600);
  });

  it("取引を消した（deleted_at）レシートは無し", async () => {
    asA();
    const saved = await saveReceipt(aAccount, "2031-03-07", 800, "消す店");
    expect((await check(one("2031-03-07", 800))).json.data.results[0].candidates).toHaveLength(1);
    await adminSql("UPDATE transactions SET deleted_at = now() WHERE id=$1", [saved.transaction.id]);
    expect((await check(one("2031-03-07", 800))).json.data.results[0].candidates).toEqual([]);
  });

  it("他人（B）のレシートは見えない（RLS）", async () => {
    asB();
    await saveReceipt(bAccount, "2031-03-08", 900, "Bの店");
    asA();
    expect((await check(one("2031-03-08", 900))).json.data.results[0].candidates).toEqual([]);
    asB();
    expect((await check(one("2031-03-08", 900))).json.data.results[0].candidates).toHaveLength(1);
  });
});

describe("B. 同じ支出", () => {
  it("手入力の同じ日付×金額 → B（source manual）。店名の代わりにメモで印", async () => {
    asA();
    const id = await seedTransaction(A.id, aAccount, { amount: 1500, date: "2031-04-01" });
    await adminSql("UPDATE transactions SET note='ランチ 青山' WHERE id=$1", [id]);
    const { json } = await check(one("2031-04-01", 1500, { merchant: "青山" }));
    const c = json.data.results[0].candidates;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ kind: "transaction", transactionId: id, source: "manual", label: "ランチ 青山", sameMerchant: true, sameItems: false, itemCount: null });
  });

  it("収入・振替（kind transfer）・消した取引は無し", async () => {
    asA();
    await seedTransaction(A.id, aAccount, { amount: 2500, date: "2031-04-02", type: "income" });
    const t = await seedTransaction(A.id, aAccount, { amount: 2500, date: "2031-04-02" });
    await adminSql("UPDATE transactions SET kind='transfer' WHERE id=$1", [t]);
    const d = await seedTransaction(A.id, aAccount, { amount: 2500, date: "2031-04-02" });
    await adminSql("UPDATE transactions SET deleted_at=now() WHERE id=$1", [d]);
    expect((await check(one("2031-04-02", 2500))).json.data.results[0].candidates).toEqual([]);
  });

  it("A と B が両方あれば A が先", async () => {
    asA();
    await seedTransaction(A.id, aAccount, { amount: 3300, date: "2031-04-03" });
    await saveReceipt(aAccount, "2031-04-03", 3300, "店");
    const c = (await check(one("2031-04-03", 3300))).json.data.results[0].candidates;
    expect(c.map((x: { kind: string }) => x.kind)).toEqual(["receipt", "transaction"]);
  });
});

describe("複数枚・書き込みなし", () => {
  it("2枚を一度に照合し、index ごとに返す", async () => {
    asA();
    await saveReceipt(aAccount, "2031-05-01", 111, "店1");
    const { json } = await check({ receipts: [{ transaction_date: "2031-05-01", total: 222 }, { transaction_date: "2031-05-01", total: 111 }] });
    expect(json.data.results.map((r: { index: number; candidates: unknown[] }) => [r.index, r.candidates.length])).toEqual([[0, 0], [1, 1]]);
  });

  it("照合しても transactions・receipts・receipt_parse_logs の件数は変わらない", async () => {
    asA();
    await saveReceipt(aAccount, "2031-05-02", 444, "店");
    const before = await counts(A.id);
    await check(one("2031-05-02", 444));
    await check(one("2031-05-02", 445));
    expect(await counts(A.id)).toEqual(before);
  });
});
