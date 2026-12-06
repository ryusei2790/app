/**
 * @file lib/backup/run-weekly.ts
 * @description 週1バックアップの流れ（作る→置く→確かめる→一番古い1本を消す）。mywork#1730 で weekly-backup.ts から切り出した。
 *   DB・Drive・台帳は引数（deps）で受け取るので、単体テストで「成功→古い1本だけ消える／失敗→消えない／26本以下なら消さない」を確かめられる。
 *
 *   順番の決まり（本人 12/06「バックアップが正常に取得できたら一番古いバックアップを一つ消す」）:
 *   1. 中身を作る・暗号化する・置く。ここで1つでも失敗したら例外のまま上に返し、何も消さない
 *   2. 置いたファイルの大きさが書いたバイト数と同じかを確かめる
 *      - 違う → 置けていないので例外（ok:false）。何も消さない
 *      - 確かめられない（stat が拒まれた・時間切れ）→ バックアップは成功扱いにするが、消さない（verified:false）
 *   3. 確かめられた回だけ、KEEP_COUNT を超えていれば一番古い1本を消す
 */

import { backupDateOf, selectToDelete } from "@/lib/backup/weekly";

export type WeeklyDeps<C> = {
  /** 中身を作って暗号化する。counts はログ用の件数（中身は出さない） */
  build: () => Promise<{ data: Uint8Array; counts: C }>;
  /** 置くファイル名（YYYY-MM-DD_kakebo-full.json.age） */
  name: string;
  /** name で置く（書きかけが同期されないよう、実装側で別名→rename） */
  write: (name: string, data: Uint8Array) => Promise<void>;
  /** 置いたファイルの大きさ。確かめられなければ null */
  sizeOf: (name: string) => Promise<number | null>;
  /** フォルダの一覧。取れなければ null（launchd からは拒まれることがある #839・#1031） */
  list: () => Promise<string[] | null>;
  /** 消す。消せた・元から無いは true */
  remove: (name: string) => Promise<boolean>;
  readLedger: () => Promise<string[]>;
  writeLedger: (names: string[]) => Promise<void>;
};

export type WeeklyResult<C> = {
  ok: true;
  file: string;
  counts: C;
  verified: boolean;
  deleted: string[];
  list: "drive" | "ledger";
  deleteFailed?: string[];
};

export async function runWeeklyBackup<C>(d: WeeklyDeps<C>): Promise<WeeklyResult<C>> {
  // 1. 作る・置く（失敗はそのまま投げる＝何も消さない）
  const { data, counts } = await d.build();
  await d.write(d.name, data);

  // 書けたら先に台帳へ。以降が失敗してもバックアップ自体は残る
  const known = [...new Set([...(await d.readLedger()), d.name])];
  await d.writeLedger(known);

  // 2. 確かめる
  const size = await d.sizeOf(d.name);
  if (size !== null && size !== data.byteLength) {
    throw new Error(`置いたバックアップの大きさが合いません（${size} / ${data.byteLength} バイト）。古いものは消していません`);
  }
  const verified = size === data.byteLength;

  // 一覧が取れたらそれを正とする（台帳にだけ残った名前で本数を多く数えない）。取れなければ台帳で
  const listed = await d.list();
  const names = (listed ? [...new Set([...listed, d.name])] : known).filter((n) => backupDateOf(n) !== null);

  // 3. 確かめられた回だけ、一番古い1本を消す
  const remove = verified ? selectToDelete(names) : [];
  const deleted: string[] = [];
  for (const f of remove) if (await d.remove(f)) deleted.push(f);
  const failed = remove.filter((f) => !deleted.includes(f));
  await d.writeLedger(names.filter((n) => !deleted.includes(n)));

  return {
    ok: true,
    file: d.name,
    counts,
    verified,
    deleted,
    list: listed ? "drive" : "ledger",
    ...(failed.length ? { deleteFailed: failed } : {}),
  };
}
