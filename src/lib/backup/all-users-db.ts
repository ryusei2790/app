/**
 * @file lib/backup/all-users-db.ts
 * @description 全員分のバックアップ（mywork#1729 K3）を本物の DB につなぐ部分。定期バックアップ（weekly-backup.ts）と
 *   戻す道具（restore-all.ts）と DB テストが同じ道筋を通るよう、ここにまとめた。
 *   - 人の一覧は管理者の窓口（lib/admin-db.ts）で auth.users を読む（id・メール・作った日時だけ）
 *   - 1人ずつの中身は withUserDb（RLS）→ buildBackup。画面の書き出しと同じ道筋なので、他人の行が混ざらない
 *   - 戻すのも1人ずつ withUserDb → restoreBackup（空の帳簿にだけ入る・1トランザクション）
 */

import { listAuthUsersForBackup } from "@/lib/admin-db";
import { withUserDb } from "@/lib/db";
import { buildBackup, restoreBackup, type BackupCounts, type FullBackup } from "@/lib/export/full-json";
import { buildAllUsersBackup, type AllUsersBackup, type BackupUser } from "@/lib/backup/all-users";

/** auth.users の全員（作った順）。メールは戻すときに同じ人を見つけるために使う */
export async function listBackupUsers(): Promise<BackupUser[]> {
  return listAuthUsersForBackup();
}

/** 全員分を作る（DB は読むだけ） */
export async function buildAllUsersFromDb(now: Date = new Date()): Promise<AllUsersBackup> {
  return buildAllUsersBackup(await listBackupUsers(), (id) => withUserDb(id, (db) => buildBackup(db, id, now)), now);
}

/** 1人分を戻す（空の帳簿にだけ入る。止まるときは RestoreError） */
export function restoreOneToDb(toUserId: string, backup: FullBackup): Promise<BackupCounts> {
  return withUserDb(toUserId, (db) => restoreBackup(db, toUserId, backup));
}
