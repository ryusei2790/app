/**
 * @file api/v1/account/delete-account/route.ts
 * @description 退会（アカウントごと消す。mywork#1729 K4、テスト X7）。
 *   POST /api/v1/account/delete-account  本文 { "confirm": "退会" }
 *
 * 返す状態:
 *   401 未ログイン／403 本人（社長、OWNER_USER_IDS）／422 確認語が違う … どれも何も消さない
 *   503 消すための DB の関数がまだ無い（migration 未適用）… 何も消さない（トランザクションごと巻き戻る）
 *   404 もう退会している … 何も消さない
 *   500 その他の失敗 … 何も消さない
 *   200 消した。{ account_deleted: true, deleted: 件数 }。この端末のログインの cookie も消す
 *
 * 直前のバックアップ（完全形式）は画面が必須にしている（全削除と同じ）。
 * GET では消さない（リンクのプリフェッチや誤クリックで消えないように）。
 */

import { NextRequest } from "next/server";
import { withUserDb } from "@/lib/db";
import { error, ok, readJsonBody, requireAuth } from "@/lib/api-helpers";
import { isOwner } from "@/lib/features";
import { createClient } from "@/lib/supabase/server";
import {
  AccountAlreadyDeletedError,
  DELETE_ACCOUNT_CONFIRM_WORD,
  DeleteAccountNotReadyError,
  deleteOwnAccount,
} from "@/lib/account/delete-account";

const CONFIRM_MESSAGE = `確認のため confirm に「${DELETE_ACCOUNT_CONFIRM_WORD}」を入れてください`;

/** POST /api/v1/account/delete-account */
export async function POST(request: NextRequest) {
  // 1. ログイン（JWT は Supabase が検証済み。user.id は body から取らない）
  const { user, response } = await requireAuth();
  if (response) return response;

  // 2. 本人（社長）のアカウントは消させない。予算台帳・待ちリストの管理・定期バックアップの元が全部この ID に付いていて、
  //    消すと OWNER_USER_IDS を書き換えるまで管理の画面に誰も入れなくなるため。消したいときは Supabase の画面から本人が消す
  if (isOwner(user)) {
    return error("FORBIDDEN", "このアカウント（管理者）は画面からは退会できません", 403);
  }

  // 3. 確認語（打ち間違い・取り違えの止め）
  const { body, response: bad } = await readJsonBody(request);
  if (bad || body.confirm !== DELETE_ACCOUNT_CONFIRM_WORD) {
    return error("VALIDATION_ERROR", CONFIRM_MESSAGE, 422);
  }

  // （K9）有料の契約ができたら、ここで Stripe の解約を先に呼ぶ。解約に失敗したら下へ進まず 5xx で止める

  // 4. データとログインのアカウントを1つのトランザクションで消す
  let deleted;
  try {
    deleted = await withUserDb(user.id, (db) => deleteOwnAccount(db, user.id));
  } catch (e) {
    if (e instanceof DeleteAccountNotReadyError) {
      return error("NOT_READY", "いまは退会の準備ができていません（何も消えていません）。時間をおいてもう一度試すか、問い合わせてください", 503);
    }
    if (e instanceof AccountAlreadyDeletedError) {
      return error("NOT_FOUND", "このアカウントはもう退会しています", 404);
    }
    // 途中で失敗したらトランザクションごと巻き戻り、何も消えていない
    return error("INTERNAL_ERROR", "退会に失敗しました（何も消えていません）", 500);
  }

  // 5. この端末のログインの cookie を消す（サーバー側のユーザーはもう無いので、local だけ）。
  //    失敗しても退会は済んでいるので 200 を返す（画面の側でも signOut してからログイン画面へ移る）
  try {
    const supabase = await createClient();
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // 何もしない
  }

  return ok({ account_deleted: true, deleted });
}
