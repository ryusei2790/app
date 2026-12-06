/**
 * @file lib/backup/restore-args.ts
 * @description 戻す道具（scripts/backup/restore-all.ts、mywork#1729 K3）の引数と接続先の確かめ。
 *   DB に触らない部品なので単体テストで確かめる（スクリプトの本体は prisma を読み込むので分けた）。
 */

import type { RestoreSelect } from "@/lib/backup/all-users";

/** 引数を読む。--user と --all はどちらか1つ。--to は --user と一緒だけ。足りない・ぶつかるときは使い方を投げる */
export function parseArgs(argv: string[]): { file: string; select: RestoreSelect; apply: boolean } {
  const usage = "使い方: restore-all.ts <ファイル.age> (--user <id|メール> [--to <id>] | --all) [--apply]";
  const rest = [...argv];
  const take = (flag: string) => {
    const i = rest.indexOf(flag);
    if (i < 0) return undefined;
    const v = rest[i + 1];
    if (!v || v.startsWith("--")) throw new Error(`${flag} の値がありません。${usage}`);
    rest.splice(i, 2);
    return v;
  };
  const flag = (f: string) => {
    const i = rest.indexOf(f);
    if (i >= 0) rest.splice(i, 1);
    return i >= 0;
  };
  const user = take("--user");
  const to = take("--to");
  const all = flag("--all");
  const apply = flag("--apply");
  if (rest.length !== 1 || rest[0].startsWith("--")) throw new Error(usage);
  if (all === Boolean(user)) throw new Error(`--user か --all のどちらか1つを付けてください。${usage}`);
  if (to && !user) throw new Error(`--to は --user と一緒に使います。${usage}`);
  return { file: rest[0], select: all ? { all: true } : { user: user!, ...(to ? { to } : {}) }, apply };
}

/**
 * 接続先の確かめ。ローカルはそのまま通す。それ以外は ref（20文字）を明示させ、接続先に入っていることを見る。
 * なぜ: 戻すのは書き込みなので、DATABASE_URL の取り違え（別プロジェクト・本番のつもりでない）で入れないため
 */
export function checkTarget(url: string, ref: string | undefined): void {
  if (/@(127\.0\.0\.1|localhost)[:/]/.test(url)) return;
  if (!ref || !/^[a-z0-9]{20}$/.test(ref)) throw new Error("ローカルでない DB に戻すときは RESTORE_TARGET_REF に本番の ref を入れてください");
  if (!url.includes(ref)) throw new Error("RESTORE_TARGET_REF と DATABASE_URL の接続先が違います");
}
