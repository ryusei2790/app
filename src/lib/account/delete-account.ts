/**
 * @file lib/account/delete-account.ts
 * @description 退会（アカウントごと消す。mywork#1729 K4、テスト X7）。
 *
 * 本人のデータとログインのアカウント（Supabase auth のユーザー）を、1つのトランザクションでまとめて消す。
 *   1. 全削除と同じ deleteAllData で本人の帳簿を消す（RLS ＋ where: { userId } の二重。画面に出す件数もここで取る）
 *   2. DB の関数 app_private.delete_own_account() で auth.users の本人の行を消す
 *      → profiles・読み取り回数の記録・要望・決算日の設定・MCP の記録・ログインの記録（sessions 等）も
 *        ON DELETE CASCADE で一緒に消える（migration 20261206000000_delete_own_account.sql）
 *
 * なぜ service_role の admin API ではなく DB の関数か（PR と docs/log.md にも書いた）:
 *   - 本番にまだ SUPABASE_SERVICE_ROLE_KEY が無い（K6）。admin API だと鍵が入るまで退会できない
 *   - admin API は HTTP の別の呼び出しなので、DB のトランザクションと一緒に巻き戻せない
 *     （データを消したあとに admin API が落ちると「データだけ消えてログインが残る」）
 *   - DB の関数は withUserDb の同じトランザクションの中で動くので、どこで失敗しても全部が巻き戻る。
 *     引数を取らず auth.uid() だけを消すので、アプリ側の取り違えで他人を消すことも無い
 *
 * withUserDb の中で呼ぶ。確認語（DELETE_ACCOUNT_CONFIRM_WORD）・本人（社長）の止めは route で見る。
 *
 * Stripe の解約（K9 とのつなぎ。mywork#1835 A5）: route がこの関数を呼ぶ「前」に lib/billing/cancel-on-delete.ts で解約する。
 * 解約に失敗したら消さない（お金だけ取り続ける状態を作らないため）。この関数の中では Stripe に触らない
 * （HTTP の呼び出しを DB のトランザクションの中に入れると、トランザクションが長く開いたままになるため）。
 */

import type { UserDb } from "@/lib/db";
import { deleteAllData, type DeleteAllCounts } from "@/lib/export/delete-all";

/** 退会の確認語。全削除の「削除」と分けて、取り違えて押さないようにする。前後の空白も許さない */
export const DELETE_ACCOUNT_CONFIRM_WORD = "退会";

/** 消す関数が DB に無い（migration 20261206000000 が未適用）ときの印 */
export class DeleteAccountNotReadyError extends Error {
  constructor() {
    super("退会のための DB の関数がまだありません（migration 未適用）");
    this.name = "DeleteAccountNotReadyError";
  }
}

/** auth のユーザーがもう無い（2回押した等）ときの印 */
export class AccountAlreadyDeletedError extends Error {
  constructor() {
    super("このアカウントはもう退会しています");
    this.name = "AccountAlreadyDeletedError";
  }
}

/**
 * Postgres のエラーコードを Prisma のエラーから取り出す。
 * $executeRaw の失敗は PrismaClientKnownRequestError（P2010）で、元の SQLSTATE は meta や message に入る。
 * 版によって入り方が違うので、どちらからでも拾えるようにしておく（取れなければ null）。
 */
export function pgErrorCode(e: unknown): string | null {
  if (!e || typeof e !== "object") return null;
  const err = e as { code?: unknown; meta?: Record<string, unknown>; message?: unknown };
  const meta = err.meta ?? {};
  for (const v of [meta.code, (meta.driverAdapterError as { cause?: { originalCode?: unknown } } | undefined)?.cause?.originalCode]) {
    if (typeof v === "string" && /^[0-9A-Z]{5}$/.test(v)) return v;
  }
  if (typeof err.code === "string" && /^[0-9A-Z]{5}$/.test(err.code)) return err.code;
  const msg = typeof err.message === "string" ? err.message : "";
  const m = msg.match(/\bcode:?\s*"?([0-9A-Z]{5})"?/) ?? msg.match(/SQLSTATE\s*([0-9A-Z]{5})/);
  if (m) return m[1];
  // コードが取れないときの最後の頼り（関数が無い・スキーマが無い）
  if (/app_private/.test(msg) && /does not exist/.test(msg)) return "42883";
  return null;
}

/** 関数・スキーマが無い（migration 未適用）か */
export function isNotReadyError(e: unknown): boolean {
  const code = pgErrorCode(e);
  return code === "42883" /* undefined_function */ || code === "3F000" /* invalid_schema_name */;
}

/** auth のユーザーがもう無いか（関数が P0002 で返す） */
export function isAlreadyDeletedError(e: unknown): boolean {
  return pgErrorCode(e) === "P0002";
}

/**
 * 本人のデータとログインのアカウントを消す。withUserDb(userId, ...) の中で呼ぶ。
 *
 * 流れ:
 *   1. auth.uid() が userId と同じか確かめる（withUserDb の本人以外の ID を渡されたら何もしないで止まる）
 *   2. deleteAllData で帳簿を消す（件数を返すため。RLS が効いた状態）
 *   3. app_private.delete_own_account() で auth.users の本人の行を消す（残りは CASCADE）
 * どこで throw しても、呼んだ側の withUserDb のトランザクションごと巻き戻る。
 */
export async function deleteOwnAccount(db: UserDb, userId: string): Promise<DeleteAllCounts> {
  // 1. 取り違えの止め（DB の関数は auth.uid() しか消さないが、件数の表示と食い違わないよう入口でもそろえる）
  const who = await db.$queryRaw<{ uid: string | null }[]>`SELECT auth.uid()::text AS uid`;
  if (who[0]?.uid !== userId) {
    throw new Error("deleteOwnAccount: withUserDb の本人と userId が違います");
  }

  // 2. 帳簿
  const deleted = await deleteAllData(db, userId);

  // 3. ログインのアカウント（と CASCADE で残りの表）
  try {
    await db.$executeRaw`SELECT app_private.delete_own_account()`;
  } catch (e) {
    if (isNotReadyError(e)) throw new DeleteAccountNotReadyError();
    if (isAlreadyDeletedError(e)) throw new AccountAlreadyDeletedError();
    throw e;
  }
  return deleted;
}
