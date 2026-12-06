/**
 * @file tests/unit/backup.test.ts
 * @description 週1の定期バックアップ（mywork#764 ②）の部品。暗号化→復号で同じ・ファイル名・間引き。
 * DB を通した「作ったファイルが restoreBackup に通る」は tests/db/backup.test.ts。
 */

import { describe, expect, it } from "vitest";
import { generateIdentity, identityToRecipient } from "age-encryption";
import { KEEP_COUNT, backupDateOf, backupFileName, decryptBackup, encryptBackup, selectToDelete } from "@/lib/backup/weekly";

describe("暗号化", () => {
  it("暗号化→復号で同じ文字列に戻る。暗号文に元の文字列は含まれない", async () => {
    const id = await generateIdentity();
    const json = JSON.stringify({ format: "kakebo-full", memo: "家賃 85000 円" });
    const enc = await encryptBackup(json, await identityToRecipient(id));
    expect(Buffer.from(enc).toString("latin1")).not.toContain("85000");
    expect(await decryptBackup(enc, id)).toBe(json);
  });

  it("違う鍵では戻せない", async () => {
    const enc = await encryptBackup("{}", await identityToRecipient(await generateIdentity()));
    await expect(decryptBackup(enc, await generateIdentity())).rejects.toThrow();
  });
});

describe("ファイル名", () => {
  it("JST の日付で付ける（UTC の前日 15:30 は JST の翌日）", () => {
    expect(backupFileName(new Date("2026-10-24T15:30:00Z"))).toBe("2026-10-25_kakebo-all.json.age");
    expect(backupDateOf("2026-10-25_kakebo-all.json.age")).toBe("2026-10-25");
    expect(backupDateOf("メモ.txt")).toBeNull();
  });

  it("12/06 までの本人だけのファイル（kakebo-full）もバックアップとして数える（mywork#1729 K3）", () => {
    expect(backupDateOf("2026-12-06_kakebo-full.json.age")).toBe("2026-12-06");
    expect(backupDateOf("2026-12-06_kakebo-other.json.age")).toBeNull();
  });
});

/** 2025-01-05 から毎週日曜の名前を n 本 */
function weekly(n: number): string[] {
  return Array.from({ length: n }, (_, i) => backupFileName(new Date(Date.UTC(2025, 0, 5 + 7 * i, 3))));
}

describe("間引き（半年分＝26本を残し、超えたら一番古い1本だけ。mywork#1730）", () => {
  it("26本までは何も消さない", () => {
    expect(KEEP_COUNT).toBe(26);
    expect(selectToDelete(weekly(7))).toEqual([]);
    expect(selectToDelete(weekly(26))).toEqual([]);
  });

  it("27本なら一番古い1本だけ", () => {
    const names = weekly(27);
    expect(selectToDelete(names)).toEqual([names[0]]);
  });

  it("多くても1回に消すのは一番古い1本だけ（並び順に関係なく日付で選ぶ）", () => {
    const names = weekly(40);
    expect(selectToDelete([...names].reverse())).toEqual(["2025-01-05_kakebo-all.json.age"]);
  });

  it("同じ名前が重なっても1本と数える", () => {
    const names = weekly(26);
    expect(selectToDelete([...names, names[3]])).toEqual([]);
  });

  it("バックアップの名前でないファイルには触らず、数にも入れない", () => {
    const names = [...weekly(26), "README.txt", ".2025-01-05_kakebo-all.json.age.tmp"];
    expect(selectToDelete(names)).toEqual([]);
    expect(selectToDelete(["README.txt", ...weekly(27)])).toEqual([weekly(1)[0]]);
  });

  it("前の kakebo-full と新しい kakebo-all を合わせて26本。超えたら一番古い（kakebo-full）から1本（mywork#1729 K3）", () => {
    const old = Array.from({ length: 8 }, (_, i) => `2025-0${Math.floor(i / 4) + 1}-1${i % 4}_kakebo-full.json.age`);
    const all = weekly(26).map((n) => n.replace(/^2025-/, "2026-"));
    expect(selectToDelete([...old.slice(0, 1), ...all.slice(0, 25)])).toEqual([]);
    expect(selectToDelete([...old, ...all])).toEqual([old[0]]);
  });

  it("同じ日に両方あるときは kakebo-full を先に（古い形を先に消す）", () => {
    const names = [...weekly(26).slice(1), "2025-01-05_kakebo-all.json.age", "2025-01-05_kakebo-full.json.age"];
    expect(selectToDelete(names)).toEqual(["2025-01-05_kakebo-full.json.age"]);
  });
});
