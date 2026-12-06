/**
 * @file scripts/backup/restore-all.ts
 * @description 全員分のバックアップ（YYYY-MM-DD_kakebo-all.json.age、mywork#1729 K3）から戻す道具。本人が端末で流す。
 *   - 1人だけ戻す: --user <id かメール>（戻す先を変えるときは --to <戻す先の id>）
 *   - 全部戻す:    --all（1人ずつ「同じ id の人」→ 無ければ「同じメールの人」に入れる。どちらも居ない人は飛ばす）
 *   - --apply を付けないときは段取りだけ出す（誰を・どこへ・件数・帳簿が空か）。DB には書かない
 *   - 戻すのは空の帳簿にだけ（restoreBackup が止める）。1人ずつ別のトランザクションなので、1人が止まっても他は戻る
 *
 * 守り:
 *   - DATABASE_URL がローカル（127.0.0.1／localhost）でなければ、RESTORE_TARGET_REF に本番のプロジェクトの ref
 *     （vqimpbelkydklhuhhdpg）を入れ、それが接続先に入っているときだけ動く（取り違えて別の DB に入れない）
 *   - 出すのは id・メール・件数だけ（金額・メモは出さない、S11）。復号した JSON はファイルに書かない
 *
 * 使い方（手順は docs/procedures.md「5. バックアップ・監視の確認と復元」）:
 *   AGE_IDENTITY=… DATABASE_URL=… [RESTORE_TARGET_REF=…] node_modules/.bin/tsx --tsconfig tsconfig.json \
 *     scripts/backup/restore-all.ts <ファイル.age> (--user <id|メール> [--to <id>] | --all) [--apply]
 */

import { readFile } from "node:fs/promises";
import { prisma } from "@/lib/prisma";
import { decryptBackup } from "@/lib/backup/weekly";
import { parseAllUsersBackup, planRestore, runRestore } from "@/lib/backup/all-users";
import { listBackupUsers, restoreOneToDb } from "@/lib/backup/all-users-db";
import { checkTarget, parseArgs } from "@/lib/backup/restore-args";

async function main() {
  const { file, select, apply } = parseArgs(process.argv.slice(2));
  checkTarget(process.env.DATABASE_URL ?? "", process.env.RESTORE_TARGET_REF);
  const identity = process.env.AGE_IDENTITY;
  if (!identity) throw new Error("AGE_IDENTITY（age の秘密鍵）がありません");

  const parsed = parseAllUsersBackup(JSON.parse(await decryptBackup(await readFile(file), identity)));
  if (!parsed.ok) throw new Error(parsed.reason);
  const plan = planRestore(parsed.backup, await listBackupUsers(), select);

  if (!apply) {
    console.log(JSON.stringify({ apply: false, exported_at: parsed.backup.exported_at, plan }, null, 2));
    console.log("段取りだけです。戻すときは同じコマンドに --apply を付けてください（空の帳簿の人にだけ入ります）");
    return;
  }
  const out = await runRestore(parsed.backup, plan, restoreOneToDb);
  console.log(JSON.stringify({ apply: true, results: out.map(({ from, to, matched, result, counts, restored }) => ({ from, to, matched, result, counts, restored })) }, null, 2));
  if (out.some((o) => o.result !== "restored")) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(String(e?.message ?? e).replace(/postgres(ql)?:\/\/\S+/g, "<db>").slice(0, 300));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
