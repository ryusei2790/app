/**
 * @file tests/unit/entry-small.test.ts
 * @description mywork#1680 ⑨ 入口と小さな直し（家計簿）の単体テスト。
 *   ES1〜ES3 ログイン・新規登録のエラーを日本語に（KUP12・KU12）
 *   ES4〜ES5 レシートの回数の文（いつ戻るか・本人アカウント。KUP14・KU29）
 *   ES6 最初のカテゴリの条件（復元の「空」の判定で数えない2つ。KUP16）
 */

import { describe, expect, it } from "vitest";
import { authErrorMessage, checkAuthInput } from "@/lib/auth/error-message";
import { exhaustedText, quotaLine } from "@/lib/receipt/usage-text";
import { INITIAL_OWN_CATEGORIES, INITIAL_OWN_CATEGORY_WHERE } from "@/lib/categories/initial";

/** 英字だけの語（例 Invalid）が残っていないか */
const hasEnglishWord = (s: string) => /[A-Za-z]{3,}/.test(s);

describe("ES1 Supabase のエラーを日本語の1文にする", () => {
  it.each([
    [{ code: "invalid_credentials", message: "Invalid login credentials" }, "メールアドレスかパスワードが違います。"],
    [{ message: "Invalid login credentials" }, "メールアドレスかパスワードが違います。"],
    [{ code: "email_not_confirmed", message: "Email not confirmed" }, /確認がまだ/],
    [{ code: "signup_disabled", message: "Signups not allowed for this instance" }, /新規登録を受け付けていません/],
    [{ code: "user_already_exists", message: "User already registered" }, /もう登録されています/],
    [{ code: "weak_password", message: "Password should be at least 6 characters." }, /6文字以上/],
    [{ code: "email_address_invalid", message: "Email address \"x\" is invalid" }, /形が正しくありません/],
    [{ code: "over_request_rate_limit", message: "Request rate limit reached", status: 429 }, /しばらく待って/],
    [{ name: "AuthRetryableFetchError", message: "Failed to fetch" }, /つながりませんでした/],
  ])("%o → 日本語", (err, expected) => {
    const text = authErrorMessage(err);
    if (typeof expected === "string") expect(text).toBe(expected);
    else expect(text).toMatch(expected);
    expect(hasEnglishWord(text)).toBe(false);
  });

  it("知らないエラーも英語のまま出さない", () => {
    const text = authErrorMessage({ code: "something_new", message: "Some unexpected English error" });
    expect(text).toMatch(/うまくいきませんでした/);
    expect(hasEnglishWord(text)).toBe(false);
  });
});

describe("ES2 送る前の確かめ（ブラウザの英語の吹き出しの代わり）", () => {
  it("空欄・メールの形・パスワードの空", () => {
    expect(checkAuthInput("", "x", "login")).toBe("メールアドレスを入れてください。");
    expect(checkAuthInput("abc", "x", "login")).toBe("メールアドレスの形が正しくありません。");
    expect(checkAuthInput("a@example.test", "", "login")).toBe("パスワードを入れてください。");
  });

  it("新規登録だけパスワードの長さを見る（ログインは今のパスワードが短くても通す）", () => {
    expect(checkAuthInput("a@example.test", "12345", "signup")).toMatch(/6文字以上/);
    expect(checkAuthInput("a@example.test", "12345", "login")).toBeNull();
    expect(checkAuthInput(" a@example.test ", "123456", "signup")).toBeNull();
  });
});

describe("ES4 上限の文にいつ戻るかを書く", () => {
  const base = { day: { remaining: 3, limit: 5 }, month: { remaining: 10, limit: 30 }, available: true };

  it("使えるときは何も出さない", () => {
    expect(exhaustedText(base)).toBeNull();
    expect(exhaustedText(null)).toBeNull();
  });

  it("今日の分 → 0時、今月の分 → 来月1日、どちらも残っている → アプリ全体", () => {
    expect(exhaustedText({ ...base, day: { remaining: 0, limit: 5 }, available: false })).toMatch(/上限（5枚）.*0時に戻ります/);
    expect(exhaustedText({ ...base, day: { remaining: 0, limit: 5 }, month: { remaining: 0, limit: 30 }, available: false })).toMatch(
      /今月.*上限（30枚）.*来月1日に戻ります/
    );
    expect(exhaustedText({ ...base, available: false })).toMatch(/アプリ全体.*来月1日に再開/);
  });
});

describe("ES5 同意の欄の回数", () => {
  it("本人アカウントには「1日5枚・月30枚」と出さない", () => {
    expect(quotaLine({ day: { remaining: 5, limit: 5 }, month: { remaining: 30, limit: 30 }, available: true, unlimited: true })).toBe(
      "このアカウントは回数の上限がありません。"
    );
  });

  it("上限は usage の値を使う（読み込む前は既定の 5・30）", () => {
    expect(quotaLine(null)).toBe("1日5枚・月30枚まで使えます。");
    expect(quotaLine({ day: { remaining: 2, limit: 3 }, month: { remaining: 9, limit: 20 }, available: true })).toBe(
      "1日3枚・月20枚まで使えます。"
    );
  });
});

describe("ES6 最初のカテゴリ「住居」「光熱」", () => {
  it("名前と種別（支出）がそろうものだけを表す", () => {
    expect(INITIAL_OWN_CATEGORIES.map((c) => c.name)).toEqual(["住居", "光熱"]);
    expect(INITIAL_OWN_CATEGORY_WHERE).toEqual({
      OR: [
        { name: "住居", type: "expense" },
        { name: "光熱", type: "expense" },
      ],
    });
  });
});
