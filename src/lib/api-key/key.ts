/**
 * @file lib/api-key/key.ts
 * @description 外向き API の鍵（API キー）の作り方と照らし方（mywork#1863 段2 PR-B）。DB に触らない純粋な関数だけ。
 *
 * 鍵の形: `kbk_` ＋ 乱数 32 バイトの base64url（43文字）＝全体で47文字。
 *   - 先頭の印 `kbk_` で「これは家計簿の鍵」と分かる（ログ・設定ファイルから漏れを探しやすい）
 *   - 平文は発行したその応答だけで渡し、DB には sha256 の16進（hash）と先頭8文字（prefix）だけを残す。
 *     鍵は十分長い乱数なので、遅いハッシュ（bcrypt など）ではなく sha256 の一致で照合してよい
 */

import { createHash, randomBytes } from "node:crypto";

/** 鍵の先頭の印 */
export const API_KEY_MARK = "kbk_";

/** 1人が同時に持てる有効な（失効していない）鍵の数 */
export const MAX_ACTIVE_KEYS = 10;

/** 鍵の形（印＋base64url 43文字）。Authorization 見出しの値をここで足切りして、でたらめで DB を引かない */
const KEY_RE = /^kbk_[A-Za-z0-9_-]{43}$/;

/** 平文の鍵の sha256（16進）。DB の key_hash と同じ値 */
export function hashApiKey(plaintext: string): string {
  return createHash("sha256").update(plaintext, "utf8").digest("hex");
}

/** 新しい鍵を作る。plaintext は呼び出し側が利用者に1回だけ見せ、保存しない */
export function generateApiKey(): { plaintext: string; hash: string; prefix: string } {
  const plaintext = `${API_KEY_MARK}${randomBytes(32).toString("base64url")}`;
  return {
    plaintext,
    hash: hashApiKey(plaintext),
    // 印の後ろの8文字（画面で「kbk_xxxxxxxx…」と見分ける用）
    prefix: plaintext.slice(API_KEY_MARK.length, API_KEY_MARK.length + 8),
  };
}

/** 鍵の形をしているか（本物かどうかは DB の一致で決める） */
export function looksLikeApiKey(s: string): boolean {
  return KEY_RE.test(s);
}
