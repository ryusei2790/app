/**
 * @file lib/backup/weekly.ts
 * @description 週1の定期バックアップ（mywork#764 ②、設計書 kakebo_next/docs/2026-10-24_定期バックアップ_設計.md）の純粋な部品。
 *   - ファイル名: `YYYY-MM-DD_kakebo-all.json.age`（日付は JST。全員分、mywork#1729 K3）。
 *     12/06 までの本人の分だけのファイル `YYYY-MM-DD_kakebo-full.json.age` もバックアップとして数え、26本の中に入れる
 *   - 暗号化・復号: age（age-encryption。age CLI と同じ形式なので `age -d -i 鍵` でも戻せる）
 *   - 間引き: 半年分（週1で KEEP_COUNT=26 本）を残す。正常に取れて置けたのを確かめた回だけ、超えた分の一番古い1本を消す
 *     （mywork#1730 本人 12/06「半年分くらいは残しておこう。バックアップが正常に取得できたら一番古いバックアップを一つ消す」。
 *      失敗・途中で止まった回は呼ばれないので何も消えない。前の「直近8本＋月初12か月」は置き換え）
 * 中身（金額・メモ）はここでは扱わない。ログにも出さない（S11）。
 */

import { Decrypter, Encrypter } from "age-encryption";
import { todayJst } from "@/lib/date/jst";

/** 全員分のファイルの名前の後ろ（mywork#1729 K3 から） */
export const BACKUP_SUFFIX = "_kakebo-all.json.age";
/** 残す本数。週1なので約半年分（mywork#1730） */
export const KEEP_COUNT = 26;

// 前の本人だけの kakebo-full も数える（消すのも26本を超えたときの一番古い1本だけ。名前で区別しない）
const NAME_RE = /^(\d{4})-(\d{2})-(\d{2})_kakebo-(?:full|all)\.json\.age$/;

/** その日のバックアップのファイル名（JST の日付） */
export function backupFileName(now: Date): string {
  return `${todayJst(now)}${BACKUP_SUFFIX}`;
}

/** ファイル名から日付（YYYY-MM-DD）を取る。バックアップでなければ null（間引きで触らない） */
export function backupDateOf(name: string): string | null {
  const m = NAME_RE.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/**
 * 消すファイルを選ぶ（成功を確かめたあとにだけ呼ぶ）。バックアップの名前でないものは選ばない。
 * バックアップが KEEP_COUNT 本を超えていれば一番古い1本だけを返す。超えていなければ空。
 * 1回で消すのは1本だけ（本人の言葉どおり）。週1で1本増えて1本減るので、ふだんは KEEP_COUNT 本で釣り合う。
 * 別の日に手で流して増えた分は、そのぶん本数が多いまま残る（多く残る向きにだけずれる）。
 */
export function selectToDelete(names: string[]): string[] {
  const dates = [...new Set(names)]
    .map((name) => ({ name, date: backupDateOf(name) }))
    .filter((f): f is { name: string; date: string } => f.date !== null)
    // 同じ日に kakebo-full と kakebo-all があるときは名前で並べる（full が先＝古い方として先に消える）
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
  return dates.length > KEEP_COUNT ? [dates[0].name] : [];
}

/** JSON の文字列を age の公開鍵（age1…）で暗号化する */
export async function encryptBackup(json: string, recipient: string): Promise<Uint8Array> {
  const e = new Encrypter();
  e.addRecipient(recipient);
  return e.encrypt(json);
}

/** age の秘密鍵（AGE-SECRET-KEY-1…）で戻す */
export async function decryptBackup(data: Uint8Array, identity: string): Promise<string> {
  const d = new Decrypter();
  d.addIdentity(identity);
  return d.decrypt(data, "text");
}
