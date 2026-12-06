/**
 * @file tests/unit/backup-run-weekly.test.ts
 * @description 週1バックアップの流れ（mywork#1730）。本人 12/06「半年分くらいは残しておこう。
 *   バックアップが正常に取得できたら一番古いバックアップを一つ消す」を、本物の Drive の代わりに一時フォルダで確かめる。
 *   - 成功 → 26本を超えた分の一番古い1本だけ消える
 *   - 26本以下 → 何も消さない
 *   - 作る・置く・確かめるのどこかで失敗 → 何も消さない
 */

import { existsSync } from "node:fs";
import { mkdtemp, readdir, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { runWeeklyBackup, type WeeklyDeps } from "@/lib/backup/run-weekly";
import { backupFileName } from "@/lib/backup/weekly";
import { fileSizeBounded, listDirBounded, removeFileBounded } from "@/lib/backup/list-dir";
import { readLedger, writeLedger } from "@/lib/backup/ledger";

/** 2026-06-07 から毎週日曜の名前を n 本 */
function weekly(n: number): string[] {
  return Array.from({ length: n }, (_, i) => backupFileName(new Date(Date.UTC(2026, 5, 7 + 7 * i, 3))));
}

const TODAY = "2099-01-04_kakebo-full.json.age";
const DATA = new TextEncoder().encode("age-encryption.org/v1 ダミーの暗号文");

let dir: string;
let ledger: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "run-weekly-"));
  ledger = path.join(dir, "..", `${path.basename(dir)}-ledger.txt`);
});

/** 本物と同じ部品（一時フォルダ・台帳ファイル）でつないだ deps。over で一部を差し替える */
function deps(over: Partial<WeeklyDeps<{ n: number }>> = {}): WeeklyDeps<{ n: number }> {
  return {
    name: TODAY,
    build: async () => ({ data: DATA, counts: { n: 1 } }),
    write: async (name, data) => {
      const tmp = path.join(dir, `.${name}.tmp`);
      await writeFile(tmp, data);
      await rename(tmp, path.join(dir, name));
    },
    sizeOf: (name) => fileSizeBounded(path.join(dir, name)),
    list: () => listDirBounded(dir),
    remove: (name) => removeFileBounded(path.join(dir, name)),
    readLedger: () => readLedger(ledger),
    writeLedger: (names) => writeLedger(ledger, names),
    ...over,
  };
}

/** 既存のバックアップを n 本置き、台帳にも書く */
async function seed(n: number): Promise<string[]> {
  const names = weekly(n);
  for (const f of names) await writeFile(path.join(dir, f), "old");
  await writeLedger(ledger, names);
  return names;
}

const files = async () => (await readdir(dir)).filter((f) => f.endsWith(".age")).sort();

describe("成功したとき", () => {
  it("26本あって1本増えたら、一番古い1本だけ消える（26本に戻る）", async () => {
    const old = await seed(26);
    const r = await runWeeklyBackup(deps());
    expect(r).toMatchObject({ ok: true, file: TODAY, verified: true, deleted: [old[0]], list: "drive" });
    const now = await files();
    expect(now).toHaveLength(26);
    expect(now).not.toContain(old[0]);
    expect(now).toContain(old[1]);
    expect(now).toContain(TODAY);
    expect(await readLedger(ledger)).toEqual(now);
  });

  it("30本あっても1回で消すのは一番古い1本だけ", async () => {
    const old = await seed(30);
    const r = await runWeeklyBackup(deps());
    expect(r.deleted).toEqual([old[0]]);
    expect(await files()).toHaveLength(30);
  });

  it("26本未満（今の Drive の 7本など）なら何も消さない", async () => {
    await seed(7);
    const r = await runWeeklyBackup(deps());
    expect(r.deleted).toEqual([]);
    expect(await files()).toHaveLength(8);
  });

  it("25本＋今回で26本ちょうどなら消さない", async () => {
    await seed(25);
    expect((await runWeeklyBackup(deps())).deleted).toEqual([]);
    expect(await files()).toHaveLength(26);
  });

  it("一覧が取れない（launchd）ときは台帳で数え、同じく一番古い1本だけ消す", async () => {
    const old = await seed(26);
    const r = await runWeeklyBackup(deps({ list: async () => null }));
    expect(r).toMatchObject({ list: "ledger", deleted: [old[0]] });
    expect(existsSync(path.join(dir, old[0]))).toBe(false);
  });

  it("一覧が取れたときは、台帳にだけ残った名前（もう Drive に無いもの）を数に入れない", async () => {
    const old = await seed(26);
    await writeLedger(ledger, [...old, "2026-01-04_kakebo-full.json.age"]);
    // Drive には 26本＋今回＝27本、台帳には 28本。Drive の数で数えるので消すのは old[0] だけ
    const r = await runWeeklyBackup(deps());
    expect(r.deleted).toEqual([old[0]]);
  });
});

describe("失敗したとき・確かめられないときは何も消さない", () => {
  it("中身を作る所で失敗（今回の #1730: 古い Prisma client で findMany が undefined）", async () => {
    await seed(30);
    await expect(
      runWeeklyBackup(deps({ build: async () => { throw new TypeError("Cannot read properties of undefined (reading 'findMany')"); } })),
    ).rejects.toThrow("findMany");
    expect(await files()).toHaveLength(30);
  });

  it("置く所で失敗", async () => {
    await seed(30);
    await expect(runWeeklyBackup(deps({ write: async () => { throw new Error("ENOSPC"); } }))).rejects.toThrow("ENOSPC");
    expect(await files()).toHaveLength(30);
  });

  it("置いたファイルの大きさが合わない（途中までしか書けていない）なら失敗にして消さない", async () => {
    const old = await seed(30);
    const removed: string[] = [];
    await expect(
      runWeeklyBackup(deps({ sizeOf: async () => 3, remove: async (n) => (removed.push(n), true) })),
    ).rejects.toThrow("大きさが合いません");
    expect(removed).toEqual([]);
    expect(existsSync(path.join(dir, old[0]))).toBe(true);
  });

  it("大きさを確かめられない（stat が拒まれた・時間切れ）ならバックアップは成功扱い・消さない", async () => {
    const old = await seed(30);
    const r = await runWeeklyBackup(deps({ sizeOf: async () => null }));
    expect(r).toMatchObject({ ok: true, verified: false, deleted: [] });
    expect(existsSync(path.join(dir, old[0]))).toBe(true);
    expect(existsSync(path.join(dir, TODAY))).toBe(true);
  });
});

describe("fileSizeBounded", () => {
  it("大きさを返す・無いファイルは null・返らないコマンドは時間切れで null", async () => {
    const f = path.join(dir, "a.age");
    await writeFile(f, DATA);
    expect(await fileSizeBounded(f)).toBe(DATA.byteLength);
    expect(await fileSizeBounded(path.join(dir, "none"))).toBeNull();
    expect(await fileSizeBounded(f, 1000, "/no/such/command")).toBeNull();
    const t = Date.now();
    expect(await fileSizeBounded(f, 200, "/bin/sleep")).toBeNull();
    expect(Date.now() - t).toBeLessThan(2000);
  });
});
