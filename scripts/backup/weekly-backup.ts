/**
 * @file scripts/backup/weekly-backup.ts
 * @description 週1の定期バックアップ本体（mywork#764 ②、全員分に広げたのは mywork#1729 K3）。launchd（com.ryusei.kakebo-backup）から run.sh 経由で呼ばれる。
 *   1. 本番 DB に繋ぎ、auth.users の全員について withUserDb（RLS）→ buildBackup で完全形式 JSON を作り、1つにまとめる（kakebo-all）
 *   2. age で暗号化して BACKUP_DIR（Google Drive の 家計簿バックアップ/）に YYYY-MM-DD_kakebo-all.json.age で置く
 *   3. 置いたファイルの大きさを確かめ、確かめられた回だけ、26本（約半年）を超えた分の一番古い1本を消す（mywork#1730。変えていない）
 *   流れの本体は src/lib/backup/run-weekly.ts、全員分の形は src/lib/backup/all-users.ts（どちらも単体テストあり）。ここは本物の DB・Drive・台帳をつなぐだけ。
 * DB は読むだけ。出力は件数・人数とファイル名だけ（金額・メモ・メールは出さない、S11）。
 *
 * 環境変数: DATABASE_URL（run.sh がキーチェーンから組み立てる）・AGE_RECIPIENT（age1…）・BACKUP_DIR・BACKUP_LEDGER（書いたファイル名の台帳）
 * 引数 --dry-run: 作って暗号化するところまで（Drive には置かない・何も消さない・台帳も触らない）。人数・件数・大きさだけ出す。
 *   出力に "ok":true もファイル名も入れない（check-fresh.sh・見張りが「取れた回」と数えないように）
 */

import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { backupFileName, encryptBackup } from "@/lib/backup/weekly";
import { fileSizeBounded, listDirBounded, removeFileBounded } from "@/lib/backup/list-dir";
import { readLedger, writeLedger } from "@/lib/backup/ledger";
import { runWeeklyBackup } from "@/lib/backup/run-weekly";
import { buildAllUsersFromDb } from "@/lib/backup/all-users-db";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} がありません`);
  return v;
}

async function main() {
  const recipient = need("AGE_RECIPIENT");
  const now = new Date();

  if (process.argv.includes("--dry-run")) {
    const all = await buildAllUsersFromDb(now);
    const data = await encryptBackup(JSON.stringify(all), recipient);
    console.log(JSON.stringify({ dry_run: true, counts: all.counts, bytes: data.byteLength }));
    return;
  }

  const dir = need("BACKUP_DIR");
  const ledger = need("BACKUP_LEDGER");

  const result = await runWeeklyBackup({
    name: backupFileName(now),
    build: async () => {
      // 1人でも作れなければ全体を失敗にする（欠けたファイルで古い1本を消さない）
      const all = await buildAllUsersFromDb(now);
      return { data: await encryptBackup(JSON.stringify(all), recipient), counts: all.counts };
    },
    // 書きかけのファイルが Drive に同期されないよう、別名で書いてから名前を変える
    write: async (name, data) => {
      await mkdir(dir, { recursive: true });
      const tmp = path.join(dir, `.${name}.tmp`);
      await writeFile(tmp, data);
      await rename(tmp, path.join(dir, name));
    },
    sizeOf: (name) => fileSizeBounded(path.join(dir, name)),
    // launchd から起動すると Drive フォルダの一覧は拒まれる（#839）か、返らず止まる（#1031）ので、取れないときは台帳で選ぶ（#1033）
    list: () => listDirBounded(dir),
    remove: (name) => removeFileBounded(path.join(dir, name)),
    readLedger: () => readLedger(ledger),
    writeLedger: (names) => writeLedger(ledger, names),
  });

  console.log(JSON.stringify(result));
}

main()
  .catch((e) => {
    // エラーの文に接続文字列が入ることがあるので、種類と先頭だけ出す
    console.error(JSON.stringify({ ok: false, error: String(e?.message ?? e).replace(/postgres(ql)?:\/\/\S+/g, "<db>").slice(0, 300) }));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
