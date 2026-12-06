/**
 * @file lib/backup/all-users.ts
 * @description 全員分のバックアップ（mywork#1729 K3）の形と、戻すときの段取り。DB には触らない純粋な部品。
 *
 * 形（暗号化する前の JSON）:
 *   { format: "kakebo-all", version: 1, exported_at, counts: { users, ...表ごとの合計 },
 *     users: [{ id, email, created_at, backup: <画面の書き出しと同じ kakebo-full> }] }
 *   1人ごとの中身は画面の「完全形式で書き出す」と同じ kakebo-full にした。こうすると
 *   - 1人だけ戻す・全部戻す、のどちらも今の restoreBackup（空の帳簿にだけ入る・1トランザクション）をそのまま使える
 *   - 1人分を取り出せば、その人が画面の「復元」に自分で入れることもできる
 *   入らないもの（kakebo-full と同じ）: ログインのパスワード・決算日の設定・画面の並び・使った回数などのログ・事前登録の一覧。
 *
 * 戻す段取り（planRestore）:
 *   - 戻す先は「同じ id の人」→ 無ければ「同じメールの人」（作り直した DB で登録し直してもらった場合）→ どちらも無ければ戻さない
 *   - --to で戻す先の id を直接指定もできる（1人だけのとき。年1回の復元テストでローカルの人に入れる等）
 *   - 帳簿が空でない人には入れない（restoreBackup が not_empty で止める。先に本人に書き出し→全削除をしてもらう）
 *
 * 中身（金額・メモ）はここでは扱わない。結果に出すのは件数・id・メールだけ（S11）。
 */

import { z } from "zod";
import { isUuid } from "@/lib/db";
import { parseBackup, type BackupCounts, type FullBackup } from "@/lib/export/full-json";

export const ALL_FORMAT = "kakebo-all";
/** 形を変えたら上げる */
export const ALL_VERSION = 1;

export type BackupUser = { id: string; email: string | null; created_at: string };
export type AllUsersEntry = BackupUser & { backup: FullBackup };
export type AllUsersBackup = {
  format: typeof ALL_FORMAT;
  version: typeof ALL_VERSION;
  exported_at: string;
  counts: { users: number } & BackupCounts;
  users: AllUsersEntry[];
};

/** 表ごとの件数を全員分足す（ログ・見出し用） */
export function sumCounts(entries: { backup: FullBackup }[]): BackupCounts {
  const total: Record<string, number> = {};
  for (const e of entries) for (const [k, v] of Object.entries(e.backup.counts)) total[k] = (total[k] ?? 0) + v;
  return total as BackupCounts;
}

/**
 * 全員分を作る。users の1人ずつ build（本番では withUserDb＋buildBackup）を呼ぶ。
 * 1人でも失敗したら全体を失敗にする（欠けたファイルを「取れた回」として数えて古い1本を消さないため）。
 */
export async function buildAllUsersBackup(
  users: BackupUser[],
  build: (userId: string) => Promise<FullBackup>,
  now: Date = new Date()
): Promise<AllUsersBackup> {
  const ids = new Set<string>();
  const entries: AllUsersEntry[] = [];
  for (const u of users) {
    if (!isUuid(u.id)) throw new Error("ユーザーの id の形が違います");
    if (ids.has(u.id)) throw new Error("同じユーザーが2回あります");
    ids.add(u.id);
    // 1人ずつ順に（並べると接続プールとトランザクションの時間制限に当たる）
    entries.push({ ...u, backup: await build(u.id) });
  }
  return {
    format: ALL_FORMAT,
    version: ALL_VERSION,
    exported_at: now.toISOString(),
    counts: { users: entries.length, ...sumCounts(entries) },
    users: entries,
  };
}

const entryHead = z.object({
  id: z.string().refine(isUuid, "id の形が違います"),
  email: z.string().max(320).nullable(),
  created_at: z.string(),
  backup: z.unknown(),
});
const head = z.object({
  format: z.literal(ALL_FORMAT),
  version: z.literal(ALL_VERSION),
  exported_at: z.string(),
  users: z.array(entryHead),
});

/** 復号した JSON を確かめる。1人ずつの中身は parseBackup（画面の復元と同じ確かめ方）に通す */
export function parseAllUsersBackup(input: unknown): { ok: true; backup: AllUsersBackup } | { ok: false; reason: string } {
  const h = head.safeParse(input);
  if (!h.success) return { ok: false, reason: "全員分のバックアップ（kakebo-all）の形ではありません" };
  const entries: AllUsersEntry[] = [];
  for (const [i, u] of h.data.users.entries()) {
    const p = parseBackup(u.backup);
    if (!p.ok) return { ok: false, reason: `${i + 1}人目: ${p.reason}` };
    entries.push({ id: u.id, email: u.email, created_at: u.created_at, backup: p.backup });
  }
  return {
    ok: true,
    backup: {
      format: ALL_FORMAT,
      version: ALL_VERSION,
      exported_at: h.data.exported_at,
      counts: { users: entries.length, ...sumCounts(entries) },
      users: entries,
    },
  };
}

export type RestoreSelect = { all: true } | { all?: false; user: string; to?: string };

export type RestorePlanItem = {
  /** バックアップの中の人 */
  from: { id: string; email: string | null };
  /** 戻す先の id。null なら戻さない */
  to: string | null;
  /** 戻す先をどう決めたか */
  matched: "id" | "email" | "to" | "none";
  counts: BackupCounts;
};

/**
 * 戻す人と戻す先を決める（DB には書かない）。
 * @param targets 戻す先の DB にいる人（auth.users の id とメール）
 * @param select  { all: true } か、{ user: id かメール, to?: 戻す先の id }
 */
export function planRestore(
  backup: AllUsersBackup,
  targets: { id: string; email: string | null }[],
  select: RestoreSelect
): RestorePlanItem[] {
  let entries = backup.users;
  if (!select.all) {
    const key = select.user.toLowerCase();
    entries = backup.users.filter((u) => u.id.toLowerCase() === key || (u.email ?? "").toLowerCase() === key);
    if (entries.length === 0) throw new Error("バックアップの中にその人がいません（id かメールで指定）");
    if (entries.length > 1) throw new Error("その指定に当たる人が2人以上います。id で指定してください");
    if (select.to !== undefined && !isUuid(select.to)) throw new Error("--to が UUID ではありません");
  }

  const byId = new Map(targets.map((t) => [t.id.toLowerCase(), t.id]));
  const byEmail = new Map<string, string>();
  for (const t of targets) if (t.email) byEmail.set(t.email.toLowerCase(), t.id);

  const plan = entries.map((u): RestorePlanItem => {
    const base = { from: { id: u.id, email: u.email }, counts: u.backup.counts };
    if (!select.all && select.to) {
      const to = byId.get(select.to.toLowerCase());
      return to ? { ...base, to, matched: "to" } : { ...base, to: null, matched: "none" };
    }
    const sameId = byId.get(u.id.toLowerCase());
    if (sameId) return { ...base, to: sameId, matched: "id" };
    const sameEmail = u.email ? byEmail.get(u.email.toLowerCase()) : undefined;
    if (sameEmail) return { ...base, to: sameEmail, matched: "email" };
    return { ...base, to: null, matched: "none" };
  });

  // 2人を同じ先に入れない（2人目は not_empty か conflict で止まるが、先に分かるようにする）
  const seen = new Set<string>();
  for (const p of plan) {
    if (!p.to) continue;
    if (seen.has(p.to)) throw new Error("2人が同じ戻す先になります。--user と --to で1人ずつ戻してください");
    seen.add(p.to);
  }
  return plan;
}

export type RestoreOutcome = RestorePlanItem & {
  result: "restored" | "skipped_no_target" | "not_empty" | "conflict" | "invalid" | "error";
  /** 戻したあと数え直した件数（restored のとき） */
  restored?: BackupCounts;
};

/**
 * 段取りどおり1人ずつ戻す。1人ごとに別のトランザクション（restore の中）なので、
 * 1人が止まっても他の人は戻る。止まった人は理由（not_empty 等）を返す。中身は返さない。
 */
export async function runRestore(
  backup: AllUsersBackup,
  plan: RestorePlanItem[],
  restore: (toUserId: string, backup: FullBackup) => Promise<BackupCounts>
): Promise<RestoreOutcome[]> {
  const byId = new Map(backup.users.map((u) => [u.id, u]));
  const out: RestoreOutcome[] = [];
  for (const p of plan) {
    if (!p.to) {
      out.push({ ...p, result: "skipped_no_target" });
      continue;
    }
    const entry = byId.get(p.from.id);
    if (!entry) throw new Error("段取りとバックアップが合いません");
    try {
      out.push({ ...p, result: "restored", restored: await restore(p.to, entry.backup) });
    } catch (e) {
      const kind = (e as { kind?: string })?.kind;
      out.push({ ...p, result: kind === "not_empty" || kind === "conflict" || kind === "invalid" ? kind : "error" });
    }
  }
  return out;
}
