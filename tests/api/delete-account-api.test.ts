/**
 * @file tests/api/delete-account-api.test.ts
 * @description テスト一覧 X7 退会（アカウントごと消す。mywork#1729 K4）。
 *   POST /api/v1/account/delete-account  本文 { "confirm": "退会" }
 *
 * 確かめること:
 *   - 未ログイン 401／確認語が違えば 422／本人（社長、OWNER_USER_IDS）は 403。どれも何も消えない
 *   - 確認語「退会」で、本人のデータ・profiles・auth のユーザー・ログインの記録（sessions・identities）が消える
 *   - 他人のデータ・他人のユーザー・共通カテゴリーは消えない（RLS と「auth.uid() の本人だけ」の二重）
 *   - 途中で失敗したら全部が巻き戻る（データだけ消えてログインが残る、が起きない）
 *   - 消すための DB の関数（app_private.delete_own_account）は、ブラウザ（anon キー＋ログイン）から直接は呼べない
 * DB はローカル Supabase（RLS 有効）。
 */

import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => import("../helpers/supabase-server-mock"));

import { signInAs } from "../helpers/auth-state";
import { jsonRequest, readJson } from "../helpers/api";
import { adminSql, anonClient, closeAdminSql, commonCategoryId, createTestUser, type TestUser } from "../helpers/local-supabase";
import { prisma } from "@/lib/prisma";
import { withUserDb } from "@/lib/db";
import { deleteOwnAccount } from "@/lib/account/delete-account";
import * as deleteAccountRoute from "@/app/api/v1/account/delete-account/route";

const users: TestUser[] = [];
async function newUser(label: string) {
  const u = await createTestUser(label);
  users.push(u);
  return u;
}
const as = (u: TestUser | null) => signInAs(u ? { id: u.id, email: u.email } : null);
const deleteAccount = (body?: unknown) =>
  deleteAccountRoute.POST(jsonRequest("POST", "/api/v1/account/delete-account", body));

afterEach(() => {
  signInAs(null);
  delete process.env.OWNER_USER_IDS;
  vi.restoreAllMocks();
});

afterAll(async () => {
  // 残ったテスト用ユーザーを消す（auth.users を消せば各表は ON DELETE CASCADE で消える。管理者接続）
  await adminSql("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [users.map((u) => u.id)]);
  await prisma.$disconnect();
  await closeAdminSql();
});

/** 本人の行がある表（ON DELETE CASCADE で消える表を含む） */
const TABLES = [
  "accounts", "categories", "fixed_costs", "csv_imports", "transactions", "receipts", "budget_frames", "budget_rules",
  "closing_reports", "monthly_goals", "closing_settings", "receipt_parse_logs", "feature_requests",
] as const;
async function countAll(userId: string) {
  const out: Record<string, number> = {};
  for (const t of TABLES) {
    out[t] = Number((await adminSql<{ n: string }>(`SELECT count(*) AS n FROM ${t} WHERE user_id = $1`, [userId]))[0].n);
  }
  out.profiles = Number((await adminSql<{ n: string }>("SELECT count(*) AS n FROM profiles WHERE id = $1", [userId]))[0].n);
  out.auth_users = Number((await adminSql<{ n: string }>("SELECT count(*) AS n FROM auth.users WHERE id = $1", [userId]))[0].n);
  out.auth_identities = Number((await adminSql<{ n: string }>("SELECT count(*) AS n FROM auth.identities WHERE user_id = $1", [userId]))[0].n);
  out.auth_sessions = Number((await adminSql<{ n: string }>("SELECT count(*) AS n FROM auth.sessions WHERE user_id = $1", [userId]))[0].n);
  return out;
}
const commonCount = async () =>
  Number((await adminSql<{ n: string }>("SELECT count(*) AS n FROM categories WHERE user_id IS NULL"))[0].n);

/** 各表に1行以上ある帳簿を作る（作り物。管理者接続） */
async function seed(userId: string, marker: string) {
  const one = async (sql: string, p: unknown[]) => (await adminSql<{ id: string }>(sql, p))[0].id;
  const account = await one("INSERT INTO accounts (user_id, name, type) VALUES ($1, '財布', 'cash') RETURNING id", [userId]);
  const ownCat = await one("INSERT INTO categories (user_id, name, type, color) VALUES ($1, '推し活', 'expense', '#FF6B6B') RETURNING id", [userId]);
  const common = await commonCategoryId("expense");
  const fixed = await one(
    `INSERT INTO fixed_costs (user_id, account_id, category_id, name, amount, type, cycle, billing_day, start_date, match_note)
     VALUES ($1, $2, $3, '家賃', 80000, 'expense', 'monthly', 25, '2026-01-01', '家賃') RETURNING id`,
    [userId, account, common]
  );
  const imp = await one(
    "INSERT INTO csv_imports (user_id, account_id, filename, status, row_count) VALUES ($1, $2, 'old.csv', 'success', 1) RETURNING id",
    [userId, account]
  );
  const tx = await one(
    `INSERT INTO transactions (user_id, account_id, category_id, fixed_cost_id, amount, type, transaction_date, note, source, csv_import_id)
     VALUES ($1, $2, $3, $4, 1200, 'expense', '2026-09-03', $5, 'csv', $6) RETURNING id`,
    [userId, account, ownCat, fixed, `${marker} ランチ`, imp]
  );
  await adminSql(
    `INSERT INTO receipts (user_id, transaction_id, merchant, purchased_at, total, items, model)
     VALUES ($1, $2, 'パン屋', '2026-09-03', 1200, '[{"name":"パン","price":1200}]'::jsonb, 'mock')`,
    [userId, tx]
  );
  const frame = await one("INSERT INTO budget_frames (user_id, name, monthly_limit, sort_order) VALUES ($1, '食費', 30000, 1) RETURNING id", [userId]);
  await adminSql("INSERT INTO budget_rules (user_id, category_id, frame_id, priority) VALUES ($1, $2, $3, 1)", [userId, common, frame]);
  await adminSql("INSERT INTO closing_reports (user_id, month, markdown) VALUES ($1, '2026-09', $2)", [userId, `## ${marker} 9月`]);
  await adminSql("INSERT INTO monthly_goals (user_id, month, expense_goal) VALUES ($1, '2026-10', 140000)", [userId]);
  await adminSql("INSERT INTO closing_settings (user_id, closing_day) VALUES ($1, 25)", [userId]);
  await adminSql("INSERT INTO receipt_parse_logs (user_id) VALUES ($1)", [userId]);
  await adminSql("INSERT INTO feature_requests (user_id, text) VALUES ($1, $2)", [userId, `${marker} の要望`]);
}

const allZero = (c: Record<string, number>) => Object.values(c).every((n) => n === 0);

describe("X7 退会: 消さない場合（何も消えない）", () => {
  it("未ログインは 401", async () => {
    as(null);
    expect((await deleteAccount({ confirm: "退会" })).status).toBe(401);
  });

  it("確認語が無い・違うなら 422 で、データもログインも残る", async () => {
    const me = await newUser("x7-422");
    await seed(me.id, "自分");
    as(me);
    const before = await countAll(me.id);
    expect((await deleteAccount()).status).toBe(422);
    expect((await deleteAccount({})).status).toBe(422);
    expect((await deleteAccount({ confirm: "削除" })).status).toBe(422); // 全削除の確認語では退会しない
    expect((await deleteAccount({ confirm: "たいかい" })).status).toBe(422);
    expect((await deleteAccount({ confirm: "退会 " })).status).toBe(422);
    expect(await countAll(me.id)).toEqual(before);
  });

  it("本人（社長、OWNER_USER_IDS）は確認語が合っていても 403 で何も消えない", async () => {
    const owner = await newUser("x7-owner");
    await seed(owner.id, "社長");
    process.env.OWNER_USER_IDS = `11111111-1111-4111-8111-111111111111, ${owner.id}`;
    as(owner);
    const before = await countAll(owner.id);
    const res = await deleteAccount({ confirm: "退会" });
    expect(res.status).toBe(403);
    expect(await countAll(owner.id)).toEqual(before);
    expect(before.auth_users).toBe(1);
  });
});

describe("X7 退会: 消す場合", () => {
  it("確認語「退会」で本人のデータ・profiles・auth のユーザー・ログインの記録が消える。他人と共通カテゴリーは残る", async () => {
    const me = await newUser("x7-me");
    const other = await newUser("x7-other");
    await seed(me.id, "自分");
    await seed(other.id, "他人");
    // 他人が社長でも、自分の退会には関係しない
    process.env.OWNER_USER_IDS = other.id;
    const otherBefore = await countAll(other.id);
    const commonBefore = await commonCount();
    expect((await countAll(me.id)).auth_sessions).toBeGreaterThan(0); // createTestUser でログイン済み
    as(me);

    const res = await deleteAccount({ confirm: "退会" });
    expect(res.status).toBe(200);
    const json = await readJson(res);
    expect(json.data.account_deleted).toBe(true);
    // 画面に出す件数（全削除と同じ内訳）
    expect(json.data.deleted).toMatchObject({ transactions: 1, accounts: 1, receipts: 1, closing_reports: 1, monthly_goals: 1 });

    const after = await countAll(me.id);
    expect(after, JSON.stringify(after)).toSatisfy(allZero);
    expect(await countAll(other.id)).toEqual(otherBefore);
    expect(await commonCount()).toBe(commonBefore);

    // 消したユーザーの古いログイン（JWT）ではもう誰だか分からない
    const { data, error } = await me.client.auth.getUser();
    expect(data.user).toBeNull();
    expect(error).not.toBeNull();
  });

  it("2回目（もう消えたユーザーとして）は 500 にならず、何も消さない", async () => {
    const me = await newUser("x7-twice");
    const other = await newUser("x7-twice-other");
    await seed(other.id, "他人");
    const otherBefore = await countAll(other.id);
    as(me);
    expect((await deleteAccount({ confirm: "退会" })).status).toBe(200);
    const again = await deleteAccount({ confirm: "退会" });
    expect(again.status).toBe(404);
    expect(await countAll(other.id)).toEqual(otherBefore);
  });
});

describe("X7 退会: 中途半端にならない・他人に触らない（DB の層）", () => {
  it("同じトランザクションの中で失敗したら、データもログインも全部巻き戻る", async () => {
    const me = await newUser("x7-rollback");
    await seed(me.id, "自分");
    const before = await countAll(me.id);
    await expect(
      withUserDb(me.id, async (db) => {
        await deleteOwnAccount(db, me.id);
        throw new Error("消したあとに何かが失敗した");
      })
    ).rejects.toThrow("消したあとに何かが失敗した");
    const after = await countAll(me.id);
    // sessions は「最後に使った時刻」などが動くことがあるので件数だけ比べる（他も件数）
    expect(after).toEqual(before);
  });

  it("消す関数は引数を取らず auth.uid() の本人だけを消す（B として呼ぶと B だけが消え、A は残る）", async () => {
    const a = await newUser("x7-fn-a");
    const b = await newUser("x7-fn-b");
    await seed(a.id, "A");
    await seed(b.id, "B");
    const aBefore = await countAll(a.id);
    // アプリのコードが間違って A の ID を渡しても、DB の関数は B（ログイン中の本人）しか消さない
    await withUserDb(b.id, (db) => db.$executeRaw`SELECT app_private.delete_own_account()`);
    expect(await countAll(b.id)).toSatisfy(allZero);
    expect(await countAll(a.id)).toEqual(aBefore);
  });

  it("deleteOwnAccount は withUserDb の本人と違う userId を渡されたら何も消さずに止まる", async () => {
    const a = await newUser("x7-mismatch-a");
    const b = await newUser("x7-mismatch-b");
    await seed(a.id, "A");
    await seed(b.id, "B");
    const aBefore = await countAll(a.id);
    const bBefore = await countAll(b.id);
    await expect(withUserDb(b.id, (db) => deleteOwnAccount(db, a.id))).rejects.toThrow();
    expect(await countAll(a.id)).toEqual(aBefore);
    expect(await countAll(b.id)).toEqual(bBefore);
  });

  it("ブラウザ（anon キー＋ログイン）からは消す関数を直接呼べない", async () => {
    const me = await newUser("x7-rpc");
    await seed(me.id, "自分");
    const before = await countAll(me.id);
    // public には無い
    const pub = await me.client.rpc("delete_own_account");
    expect(pub.error).not.toBeNull();
    // app_private は API に出していないスキーマ
    const priv = await me.client.schema("app_private").rpc("delete_own_account");
    expect(priv.error).not.toBeNull();
    // 未ログイン（anon キーだけ）でも同じ
    const anon = await anonClient().schema("app_private").rpc("delete_own_account");
    expect(anon.error).not.toBeNull();
    expect(await countAll(me.id)).toEqual(before);
  });

  it("anon ロール・ログインしていない接続では、DB の関数を実行する権限が無い", async () => {
    const rows = await adminSql<{ anon: boolean; authenticated: boolean; public_role: boolean }>(
      `SELECT has_function_privilege('anon', 'app_private.delete_own_account()', 'EXECUTE') AS anon,
              has_function_privilege('authenticated', 'app_private.delete_own_account()', 'EXECUTE') AS authenticated,
              EXISTS (SELECT 1 FROM information_schema.routine_privileges
                       WHERE routine_schema = 'app_private' AND routine_name = 'delete_own_account' AND grantee = 'PUBLIC') AS public_role`
    );
    expect(rows[0]).toEqual({ anon: false, authenticated: true, public_role: false });
  });
});
