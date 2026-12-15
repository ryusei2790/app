/**
 * @file tests/api/openapi-conformance.test.ts
 * @description 外に出す6つの GET の実際の応答が、仕様書（docs/spec/openapi.yaml）の 200 のスキーマに合っていることの確認（mywork#1863 段2）。
 * 仕様の書き方（JSON Schema 2020-12）をそのまま ajv（2020 版）に渡す。仕様側に additionalProperties は書かない
 * （コードが欄を足しても落とさない）が、仕様の required に書いた欄が応答から抜けたら落ちる。
 * ローカル Supabase（RLS 有効）に本当に書いて、本当の API キーで呼ぶ。
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { parse } from "yaml";
import { NextRequest } from "next/server";
import { params } from "../helpers/api";
import { adminSql, closeAdminSql, createTestUser, seedAccount, seedTransaction } from "../helpers/local-supabase";
import { prisma } from "@/lib/prisma";
import { todayJst } from "@/lib/date/jst";
import { generateApiKey } from "@/lib/api-key/key";
import * as txList from "@/app/api/v1/transactions/route";
import * as txOne from "@/app/api/v1/transactions/[id]/route";
import * as categories from "@/app/api/v1/categories/route";
import * as accounts from "@/app/api/v1/accounts/route";
import * as summary from "@/app/api/v1/summary/route";
import * as fixedCosts from "@/app/api/v1/fixed-costs/route";

const spec = parse(readFileSync(path.resolve(__dirname, "../../docs/spec/openapi.yaml"), "utf8")) as {
  paths: Record<string, Record<string, { operationId: string; responses: Record<string, unknown> }>>;
};

/** JSON Pointer の1片（~ と / を逃がす） */
const esc = (s: string) => s.replace(/~/g, "~0").replace(/\//g, "~1");

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: "kakebo", ...spec }, "kakebo");

/** operationId の 200 応答のスキーマを検査する関数にする */
function validatorFor(operationId: string) {
  for (const [p, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (typeof op !== "object" || !op || (op as { operationId?: string }).operationId !== operationId) continue;
      const ref = `kakebo#/paths/${esc(p)}/${method}/responses/200/content/application~1json/schema`;
      return ajv.compile({ $ref: ref });
    }
  }
  throw new Error(`仕様書に ${operationId} がありません`);
}

function withKey(p: string, key: string) {
  return new NextRequest(`http://localhost:3000${p}`, { headers: { authorization: `Bearer ${key}` } });
}

let key: string;
let txId: string;
const planUser: string[] = [];

beforeAll(async () => {
  const U = await createTestUser("conf");
  planUser.push(U.id);
  await adminSql("INSERT INTO plan_contracts (user_id, plan, status) VALUES ($1, 'large', 'active')", [U.id]);
  const acc = await seedAccount(U.id, "適合の財布");
  const food = await adminSql<{ id: string }>("SELECT id FROM categories WHERE user_id IS NULL AND type = 'expense' AND name = '外食' LIMIT 1");
  txId = await seedTransaction(U.id, acc, { amount: 1280, date: todayJst(), categoryId: food[0].id });
  await seedTransaction(U.id, acc, { amount: 300, date: todayJst() });
  await adminSql(
    `INSERT INTO fixed_costs (user_id, account_id, category_id, name, amount, billing_day, match_note)
     VALUES ($1, $2, $3, 'Aの家賃', 80000, 27, '家賃'), ($1, $2, NULL, '動画の定額', 1490, 5, NULL)`,
    [U.id, acc, food[0].id]
  );
  const k = generateApiKey();
  key = k.plaintext;
  await adminSql("INSERT INTO api_keys (user_id, name, key_hash, key_prefix) VALUES ($1, '適合の鍵', $2, $3)", [U.id, k.hash, k.prefix]);
});

afterAll(async () => {
  await adminSql("DELETE FROM plan_contracts WHERE user_id = ANY($1::uuid[])", [planUser]);
  await prisma.$disconnect();
  await closeAdminSql();
});

const [year, month] = todayJst().split("-").map(Number);
const ym = todayJst().slice(0, 7);

/** 6つの GET。応答は仕様の 200 のスキーマに合う */
const CASES: [string, () => Promise<Response>][] = [
  ["listTransactions", () => txList.GET(withKey(`/api/v1/transactions?year=${year}&month=${month}`, key))],
  ["getTransaction", () => txOne.GET(withKey(`/api/v1/transactions/${txId}`, key), params(txId))],
  ["listCategories", () => categories.GET(withKey("/api/v1/categories", key))],
  ["listAccounts", () => accounts.GET(withKey("/api/v1/accounts", key))],
  ["getMonthlySummary", () => summary.GET(withKey(`/api/v1/summary?month=${ym}`, key))],
  ["listFixedCosts", () => fixedCosts.GET(withKey("/api/v1/fixed-costs", key))],
];

describe("OpenAPI への適合（外に出す6つの GET）", () => {
  for (const [operationId, call] of CASES) {
    it(`${operationId} の応答が 200 のスキーマに合う`, async () => {
      const res = await call();
      expect(res.status).toBe(200);
      const body = await res.json();
      const validate = validatorFor(operationId);
      const ok = validate(body);
      expect(ok, JSON.stringify(validate.errors, null, 2)).toBe(true);
    });
  }

  it("必須の欄が抜けた応答は落ちる（検査が空振りしていない）", async () => {
    const body = await (await CASES[0][1]()).json();
    const validate = validatorFor("listTransactions");
    expect(validate(body)).toBe(true);
    delete body.data[0].amount;
    expect(validate(body)).toBe(false);

    const sum = await (await CASES[4][1]()).json();
    const validateSum = validatorFor("getMonthlySummary");
    expect(validateSum(sum)).toBe(true);
    delete sum.data.balance;
    expect(validateSum(sum)).toBe(false);

    const fixed = await (await CASES[5][1]()).json();
    const validateFixed = validatorFor("listFixedCosts");
    expect(validateFixed(fixed)).toBe(true);
    delete fixed.meta.monthly_expense_total;
    expect(validateFixed(fixed)).toBe(false);
  });
});
