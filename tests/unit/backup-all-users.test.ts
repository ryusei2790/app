/**
 * @file tests/unit/backup-all-users.test.ts
 * @description 全員分のバックアップ（mywork#1729 K3）の部品。DB を使わない。
 *   - 作る: 全員を1つにまとめ、件数を足す。1人でも作れなければ全体を失敗に（古い1本を消さないため）
 *   - 暗号化→復号→確かめる が通る。形が違うファイルは理由つきで断る
 *   - 戻す段取り: 同じ id → 同じメール → 居なければ飛ばす。--user（id かメール）・--to。2人を同じ先に入れない
 *   - 戻す: 1人が止まっても他は戻る。止まった理由（not_empty 等）を返す
 *   - 引数・接続先の確かめ（restore-args）
 */

import { describe, expect, it } from "vitest";
import { generateIdentity, identityToRecipient } from "age-encryption";
import { emptyBackupData, parseBackup, RestoreError, type FullBackup } from "@/lib/export/full-json";
import { decryptBackup, encryptBackup } from "@/lib/backup/weekly";
import {
  ALL_FORMAT,
  buildAllUsersBackup,
  parseAllUsersBackup,
  planRestore,
  runRestore,
  type AllUsersBackup,
} from "@/lib/backup/all-users";
import { checkTarget, parseArgs } from "@/lib/backup/restore-args";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const ACC = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AT = "2026-12-01T00:00:00.000Z";

/** 口座が n 個ある1人分の完全形式（parseBackup を通した本物の形） */
function fullFor(n: number): FullBackup {
  const data = emptyBackupData();
  data.accounts = Array.from({ length: n }, (_, i) => ({
    id: ACC.replace(/a{12}$/, String(i).padStart(12, "0")),
    name: `口座${i}`,
    type: "cash" as const,
    currency: "JPY",
    created_at: AT,
  }));
  const p = parseBackup({ format: "kakebo-full", version: 1, exported_at: AT, definitions_version: "1", data });
  if (!p.ok) throw new Error(p.reason);
  return p.backup;
}

const users = [
  { id: A, email: "a@example.test", created_at: AT },
  { id: B, email: "b@example.test", created_at: AT },
];

async function sample(): Promise<AllUsersBackup> {
  return buildAllUsersBackup(users, async (id) => fullFor(id === A ? 2 : 1), new Date(AT));
}

describe("全員分を作る", () => {
  it("全員を1つにまとめ、人数と表ごとの合計を見出しに入れる", async () => {
    const all = await sample();
    expect(all.format).toBe(ALL_FORMAT);
    expect(all.users.map((u) => u.id)).toEqual([A, B]);
    expect(all.counts.users).toBe(2);
    expect(all.counts.accounts).toBe(3);
    expect(all.counts.transactions).toBe(0);
  });

  it("1人でも作れなければ全体を失敗にする（欠けたファイルを取れた回として数えない）", async () => {
    await expect(
      buildAllUsersBackup(users, async (id) => {
        if (id === B) throw new Error("時間切れ");
        return fullFor(1);
      })
    ).rejects.toThrow("時間切れ");
  });

  it("id の形が違う・同じ人が2回、は止める", async () => {
    await expect(buildAllUsersBackup([{ id: "x", email: null, created_at: AT }], async () => fullFor(0))).rejects.toThrow("id の形");
    await expect(buildAllUsersBackup([users[0], users[0]], async () => fullFor(0))).rejects.toThrow("2回");
  });

  it("誰も居なくても作れる（空のファイル）", async () => {
    const all = await buildAllUsersBackup([], async () => fullFor(0));
    expect(all.counts.users).toBe(0);
    expect(all.users).toEqual([]);
  });
});

describe("暗号化して戻す・確かめる", () => {
  it("暗号化→復号→parseAllUsersBackup で同じ中身に戻る", async () => {
    const all = await sample();
    const id = await generateIdentity();
    const file = await encryptBackup(JSON.stringify(all), await identityToRecipient(id));
    expect(Buffer.from(file).toString("latin1")).not.toContain("a@example.test");
    const parsed = parseAllUsersBackup(JSON.parse(await decryptBackup(file, id)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.counts).toEqual(all.counts);
    expect(parsed.backup.users[0].backup.data.accounts).toEqual(all.users[0].backup.data.accounts);
  });

  it("本人だけの kakebo-full・形の違う人が混じったファイルは断る（理由に何人目かだけ）", async () => {
    expect(parseAllUsersBackup(fullFor(1))).toEqual({ ok: false, reason: expect.stringContaining("kakebo-all") });
    const all = JSON.parse(JSON.stringify(await sample()));
    all.users[1].backup.data.accounts[0].type = "金庫";
    const r = parseAllUsersBackup(all);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toMatch(/^2人目/);
      expect(r.reason).not.toContain("金庫");
    }
  });
});

describe("戻す段取り", () => {
  it("全部: 同じ id → 同じメール → 居なければ飛ばす", async () => {
    const all = await buildAllUsersBackup(
      [...users, { id: C, email: "c@example.test", created_at: AT }],
      async () => fullFor(1)
    );
    const NEW_B = "44444444-4444-4444-8444-444444444444";
    const plan = planRestore(all, [{ id: A, email: "a@example.test" }, { id: NEW_B, email: "B@Example.test" }], { all: true });
    expect(plan.map((p) => [p.from.id, p.to, p.matched])).toEqual([
      [A, A, "id"],
      [B, NEW_B, "email"],
      [C, null, "none"],
    ]);
  });

  it("1人だけ: id でもメールでも選べる。--to で戻す先を変えられる", async () => {
    const all = await sample();
    const targets = [{ id: A, email: "a@example.test" }, { id: C, email: "c@example.test" }];
    expect(planRestore(all, targets, { user: "a@example.test" }).map((p) => p.to)).toEqual([A]);
    expect(planRestore(all, targets, { user: A }).map((p) => p.to)).toEqual([A]);
    expect(planRestore(all, targets, { user: B, to: C })).toMatchObject([{ from: { id: B }, to: C, matched: "to" }]);
    // --to の人が戻す先の DB に居なければ戻さない
    expect(planRestore(all, targets, { user: B, to: "55555555-5555-4555-8555-555555555555" })[0].to).toBeNull();
  });

  it("バックアップに居ない人・--to が UUID でない、は止める", async () => {
    const all = await sample();
    expect(() => planRestore(all, [], { user: "z@example.test" })).toThrow("いません");
    expect(() => planRestore(all, [], { user: A, to: "abc" })).toThrow("UUID");
  });

  it("2人が同じ戻す先になるときは止める", async () => {
    const all = await sample();
    // A は id で、B はメールで、どちらも A に当たる
    expect(() => planRestore(all, [{ id: A, email: "b@example.test" }], { all: true })).toThrow("同じ戻す先");
  });
});

describe("戻す", () => {
  it("1人が止まっても他は戻る。止まった理由を返し、戻す先の居ない人は呼ばない", async () => {
    const all = await buildAllUsersBackup(
      [...users, { id: C, email: null, created_at: AT }],
      async (id) => fullFor(id === A ? 2 : 1)
    );
    const plan = planRestore(all, [{ id: A, email: null }, { id: B, email: null }], { all: true });
    const called: string[] = [];
    const out = await runRestore(all, plan, async (to, backup) => {
      called.push(to);
      if (to === B) throw new RestoreError("not_empty", "帳簿が空ではありません");
      return backup.counts;
    });
    expect(called).toEqual([A, B]);
    expect(out.map((o) => o.result)).toEqual(["restored", "not_empty", "skipped_no_target"]);
    expect(out[0].restored?.accounts).toBe(2);
  });

  it("思わぬ失敗は error として返す（他の人は続ける）", async () => {
    const all = await sample();
    const plan = planRestore(all, [{ id: A, email: null }, { id: B, email: null }], { all: true });
    const out = await runRestore(all, plan, async (to, b) => {
      if (to === A) throw new Error("接続が切れました");
      return b.counts;
    });
    expect(out.map((o) => o.result)).toEqual(["error", "restored"]);
  });
});

describe("戻す道具の引数と接続先", () => {
  it("--user・--to・--all・--apply を読む", () => {
    expect(parseArgs(["f.age", "--user", "a@example.test"])).toEqual({ file: "f.age", select: { user: "a@example.test" }, apply: false });
    expect(parseArgs(["--all", "f.age", "--apply"])).toEqual({ file: "f.age", select: { all: true }, apply: true });
    expect(parseArgs(["f.age", "--user", A, "--to", C, "--apply"])).toEqual({ file: "f.age", select: { user: A, to: C }, apply: true });
  });

  it("--user と --all のどちらか1つ・--to は --user と一緒・ファイルは1つ", () => {
    expect(() => parseArgs(["f.age"])).toThrow("どちらか");
    expect(() => parseArgs(["f.age", "--all", "--user", A])).toThrow("どちらか");
    expect(() => parseArgs(["f.age", "--all", "--to", A])).toThrow("--to");
    expect(() => parseArgs(["--all"])).toThrow("使い方");
    expect(() => parseArgs(["a.age", "b.age", "--all"])).toThrow("使い方");
    expect(() => parseArgs(["f.age", "--user"])).toThrow("値がありません");
  });

  it("ローカルはそのまま。それ以外は ref を指定し、接続先に入っているときだけ", () => {
    expect(() => checkTarget("postgresql://postgres:pw@127.0.0.1:54322/postgres", undefined)).not.toThrow();
    const prod = "postgresql://postgres.vqimpbelkydklhuhhdpg:pw@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres";
    expect(() => checkTarget(prod, undefined)).toThrow("RESTORE_TARGET_REF");
    expect(() => checkTarget(prod, "vqimpbelkydklhuhhdpg")).not.toThrow();
    expect(() => checkTarget(prod, "abcdefghijabcdefghij")).toThrow("違います");
    expect(() => checkTarget("", "vqimpbelkydklhuhhdpg")).toThrow("違います");
  });
});
