/**
 * @file tests/unit/delete-account.test.ts
 * @description 退会（mywork#1729 K4、X7）の DB を使わない部分。
 *   - 確認語は全削除と別の語
 *   - DB のエラーから「準備がまだ（migration 未適用）」「もう退会済み」を見分ける
 *     （見分けを誤ると、503／404 のはずが 500 になるか、その逆で原因が分からなくなる）
 */

import { describe, expect, it } from "vitest";
import {
  DELETE_ACCOUNT_CONFIRM_WORD,
  isAlreadyDeletedError,
  isNotReadyError,
  pgErrorCode,
} from "@/lib/account/delete-account";
import { DELETE_CONFIRM_WORD } from "@/lib/export/delete-all";

describe("X7 確認語", () => {
  it("退会の確認語は「退会」で、全削除の「削除」とは違う", () => {
    expect(DELETE_ACCOUNT_CONFIRM_WORD).toBe("退会");
    expect(DELETE_ACCOUNT_CONFIRM_WORD).not.toBe(DELETE_CONFIRM_WORD);
  });
});

describe("X7 DB のエラーの見分け", () => {
  it("Prisma の meta.code（SQLSTATE）から拾う", () => {
    expect(pgErrorCode({ code: "P2010", meta: { code: "42883" } })).toBe("42883");
    expect(pgErrorCode({ code: "P2010", meta: { code: "P0002" } })).toBe("P0002");
  });

  it("driver adapter の originalCode から拾う", () => {
    expect(pgErrorCode({ meta: { driverAdapterError: { cause: { originalCode: "3F000" } } } })).toBe("3F000");
  });

  it("message の中の code から拾う", () => {
    expect(pgErrorCode({ message: 'Raw query failed. Code: `42883`. Message: `function app_private.delete_own_account() does not exist`' })).toBe("42883");
    expect(pgErrorCode({ message: 'db error: ERROR: user not found, code: "P0002"' })).toBe("P0002");
  });

  it("コードが無くても「app_private … does not exist」なら準備がまだ", () => {
    expect(isNotReadyError(new Error("schema \"app_private\" does not exist"))).toBe(true);
  });

  it("関数が無い・スキーマが無いは準備がまだ。P0002 はもう退会済み。それ以外はどちらでもない", () => {
    expect(isNotReadyError({ meta: { code: "42883" } })).toBe(true);
    expect(isNotReadyError({ meta: { code: "3F000" } })).toBe(true);
    expect(isNotReadyError({ meta: { code: "P0002" } })).toBe(false);
    expect(isAlreadyDeletedError({ meta: { code: "P0002" } })).toBe(true);
    expect(isAlreadyDeletedError({ meta: { code: "42883" } })).toBe(false);
    // 権限が無い・接続が切れた等は 500 のまま（準備がまだ、と言わない）
    expect(isNotReadyError({ meta: { code: "42501" } })).toBe(false);
    expect(isNotReadyError(new Error("Connection terminated"))).toBe(false);
    expect(isNotReadyError(null)).toBe(false);
    expect(pgErrorCode("文字列")).toBeNull();
  });
});
