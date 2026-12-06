/**
 * @file tests/db/backup-all-users.test.ts
 * @description 全員分のバックアップ（mywork#1729 K3）の DB 層。ローカル Supabase だけを相手にする。
 *   weekly-backup.ts と同じ道筋（buildAllUsersFromDb → JSON → age 暗号化）で作ったファイルを復号し、
 *   - 1人だけ戻す: その人の帳簿を消してから --user 相当で戻すと、件数が元と同じ。他の人には触らない
 *   - 全部戻す: 空の人には入り、空でない人は not_empty で止まって中身はそのまま
 *   - 1人分に他人の行が混ざらない（withUserDb＝RLS の道筋で作っている）
 */

import { afterAll, describe, expect, it } from "vitest";
import { generateIdentity, identityToRecipient } from "age-encryption";
import { adminSql, closeAdminSql, createTestUser, type TestUser } from "../helpers/local-supabase";
import { prisma } from "@/lib/prisma";
import { withUserDb } from "@/lib/db";
import { buildBackup } from "@/lib/export/full-json";
import { decryptBackup, encryptBackup } from "@/lib/backup/weekly";
import { parseAllUsersBackup, planRestore, runRestore } from "@/lib/backup/all-users";
import { buildAllUsersFromDb, listBackupUsers, restoreOneToDb } from "@/lib/backup/all-users-db";

const TABLES = ["receipts", "transactions", "budget_rules", "budget_frames", "fixed_costs", "csv_imports", "categories", "accounts"];
const users: TestUser[] = [];

afterAll(async () => {
  const ids = users.map((u) => u.id);
  for (const t of [...TABLES, "monthly_goals", "closing_reports"]) await adminSql(`DELETE FROM ${t} WHERE user_id = ANY($1::uuid[])`, [ids]);
  await prisma.$disconnect();
  await closeAdminSql();
});

const one = async (sql: string, p: unknown[]) => (await adminSql<{ id: string }>(sql, p))[0].id;

/** 口座1つ・カテゴリー1つ・取引 n 件を入れる */
async function seed(userId: string, n: number) {
  const account = await one("INSERT INTO accounts (user_id, name, type) VALUES ($1, '財布', 'cash') RETURNING id", [userId]);
  const cat = await one("INSERT INTO categories (user_id, name, type) VALUES ($1, '外食', 'expense') RETURNING id", [userId]);
  for (let i = 0; i < n; i++) {
    await adminSql(
      "INSERT INTO transactions (user_id, account_id, category_id, amount, type, transaction_date, note, source) VALUES ($1, $2, $3, $4, 'expense', '2026-11-01', 'ランチ', 'manual')",
      [userId, account, cat, 800 + i]
    );
  }
}

async function wipe(userId: string) {
  for (const t of TABLES) await adminSql(`DELETE FROM ${t} WHERE user_id = $1`, [userId]);
}

describe("全員分のバックアップを作って戻す", () => {
  it("1人だけ戻す・全部戻す（空でない人には入れない）", async () => {
    const a = await createTestUser("all-a");
    const b = await createTestUser("all-b");
    users.push(a, b);
    await seed(a.id, 3);
    await seed(b.id, 1);
    const beforeA = await withUserDb(a.id, (db) => buildBackup(db, a.id));
    const beforeB = await withUserDb(b.id, (db) => buildBackup(db, b.id));

    // 作る（weekly-backup.ts と同じ）→ 暗号化 → 復号 → 確かめる
    const id = await generateIdentity();
    const all = await buildAllUsersFromDb();
    const file = await encryptBackup(JSON.stringify(all), await identityToRecipient(id));
    const parsed = parseAllUsersBackup(JSON.parse(await decryptBackup(file, id)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // 他の db テストの人も入っている。a・b の分だけ見る
    const entryA = parsed.backup.users.find((u) => u.id === a.id)!;
    const entryB = parsed.backup.users.find((u) => u.id === b.id)!;
    expect(entryA.email).toBe(a.email);
    expect(entryA.backup.counts).toEqual(beforeA.counts);
    expect(entryB.backup.counts).toEqual(beforeB.counts);
    // 1人分に他人の行が混ざらない
    expect(entryA.backup.data.transactions).toHaveLength(3);
    expect(entryB.backup.data.transactions).toHaveLength(1);

    // 1人だけ戻す: a を消して a だけ戻す。b には触らない
    await wipe(a.id);
    const planA = planRestore(parsed.backup, await listBackupUsers(), { user: a.email });
    expect(planA).toMatchObject([{ to: a.id, matched: "id" }]);
    const outA = await runRestore(parsed.backup, planA, restoreOneToDb);
    expect(outA.map((o) => o.result)).toEqual(["restored"]);
    expect((await withUserDb(a.id, (db) => buildBackup(db, a.id))).counts).toEqual(beforeA.counts);
    expect((await withUserDb(b.id, (db) => buildBackup(db, b.id))).counts).toEqual(beforeB.counts);

    // 全部戻す（a・b だけに絞った段取り）: b を消してから。a は今戻したので空でなく not_empty、b は戻る
    await wipe(b.id);
    const planAll = planRestore(parsed.backup, await listBackupUsers(), { all: true }).filter(
      (p) => p.from.id === a.id || p.from.id === b.id
    );
    const outAll = await runRestore(parsed.backup, planAll, restoreOneToDb);
    expect(Object.fromEntries(outAll.map((o) => [o.from.id, o.result]))).toEqual({ [a.id]: "not_empty", [b.id]: "restored" });
    expect((await withUserDb(a.id, (db) => buildBackup(db, a.id))).counts).toEqual(beforeA.counts);
    expect((await withUserDb(b.id, (db) => buildBackup(db, b.id))).counts).toEqual(beforeB.counts);
  });
});
