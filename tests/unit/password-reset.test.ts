/**
 * @file tests/unit/password-reset.test.ts
 * @description パスワードを忘れたときの再設定（mywork#1680 選ぶ点4）の中身。Supabase と Resend は偽物。
 * 本物の Supabase（ローカル）での通しは tests/api/password-reset-api.test.ts。
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
  PasswordResetError,
  confirmPasswordReset,
  readResetConfig,
  requestPasswordReset,
  resetPasswordResetState,
  resolveResetOrigin,
  type ResetConfig,
} from "@/lib/auth/password-reset";
import { DEFAULT_PRODUCTION_ORIGIN } from "@/lib/app-origin";

const config: ResetConfig = {
  supabaseUrl: "http://127.0.0.1:54321",
  anonKey: "anon",
  serviceRoleKey: "service",
  resendApiKey: "re_fake",
  mailFrom: "家計簿 <kakebo@example.com>",
  resendBaseUrl: "http://resend.test",
};

type Call = [string, ...unknown[]];

function fakes(opts: { userExists?: boolean; mailStatus?: number; tokenOk?: boolean } = {}) {
  const { userExists = true, mailStatus = 200, tokenOk = true } = opts;
  const calls: Call[] = [];
  const mails: { to: string[]; subject: string; text: string; from: string }[] = [];
  const adminClient = {
    auth: {
      admin: {
        async generateLink(params: unknown) {
          calls.push(["generateLink", params]);
          return userExists
            ? { data: { properties: { hashed_token: "hashed-abc" } }, error: null }
            : { data: { properties: null }, error: { status: 404, code: "user_not_found", message: "User not found" } };
        },
        async updateUserById(id: string, attrs: { password: string }) {
          calls.push(["updateUserById", id, attrs.password]);
          return { data: {}, error: null };
        },
      },
    },
  };
  const sessionClient = {
    auth: {
      async verifyOtp(params: { token_hash: string; type: string }) {
        calls.push(["verifyOtp", params]);
        return tokenOk && params.token_hash === "hashed-abc"
          ? { data: { user: { id: "user-1" } }, error: null }
          : { data: { user: null }, error: { status: 403, code: "otp_expired" } };
      },
      async signOut(options: unknown) {
        calls.push(["signOut", options]);
        return { error: null };
      },
    },
  };
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    mails.push(JSON.parse(String(init.body)));
    return new Response("{}", { status: mailStatus });
  }) as unknown as typeof fetch;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { calls, mails, deps: { config, fetchImpl, adminClient: adminClient as any, sessionClient: sessionClient as any } };
}

const input = (email: string, ip = "1.1.1.1") => ({ email, ip, origin: "http://localhost:3000" });

beforeEach(() => resetPasswordResetState());

describe("受付", () => {
  it("設定（Resend・MAIL_FROM・service role）が1つでも無ければ not_configured で、何も呼ばない", async () => {
    const f = fakes();
    expect(await requestPasswordReset(input("me@example.com"), { ...f.deps, config: null })).toBe("not_configured");
    expect(f.calls).toEqual([]);
    expect(f.mails).toEqual([]);
    const env = {
      NEXT_PUBLIC_SUPABASE_URL: "u",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "a",
      SUPABASE_SERVICE_ROLE_KEY: "s",
      RESEND_API_KEY: "r",
      MAIL_FROM: "m",
    };
    expect(readResetConfig(env)).not.toBeNull();
    for (const key of ["SUPABASE_SERVICE_ROLE_KEY", "RESEND_API_KEY", "MAIL_FROM"]) {
      expect(readResetConfig({ ...env, [key]: " " })).toBeNull();
    }
  });

  it("メールの形でなければ invalid_email", async () => {
    expect(await requestPasswordReset(input("me at example"), fakes().deps)).toBe("invalid_email");
    expect(await requestPasswordReset(input("a@b.c\nBcc: x@y.z"), fakes().deps)).toBe("invalid_email");
  });

  it("登録されていれば recovery の合言葉でリンクを作り、本人に1通送る", async () => {
    const f = fakes();
    expect(await requestPasswordReset(input("  Me@Example.com "), f.deps)).toBe("accepted");
    expect(f.calls[0]).toEqual(["generateLink", { type: "recovery", email: "me@example.com" }]);
    expect(f.mails).toHaveLength(1);
    expect(f.mails[0].to).toEqual(["me@example.com"]);
    expect(f.mails[0].from).toBe(config.mailFrom);
    expect(f.mails[0].subject).toContain("パスワードの再設定");
    expect(f.mails[0].text).toContain("http://localhost:3000/reset-password?token=hashed-abc");
  });

  it("登録が無くても同じ accepted で、メールは送らない", async () => {
    const f = fakes({ userExists: false });
    expect(await requestPasswordReset(input("nobody@example.com"), f.deps)).toBe("accepted");
    expect(f.mails).toEqual([]);
  });

  it("Resend が失敗したら failed（送りましたと言わない）", async () => {
    const f = fakes({ mailStatus: 500 });
    expect(await requestPasswordReset(input("me@example.com"), f.deps)).toBe("failed");
  });

  it("同じメールは1時間に3回まで（登録の有無に関係なく）・同じ IP は10回まで", async () => {
    for (let i = 0; i < 3; i++) expect(await requestPasswordReset(input("me@example.com"), fakes().deps)).toBe("accepted");
    expect(await requestPasswordReset(input("me@example.com"), fakes().deps)).toBe("rate_limited");
    resetPasswordResetState();
    for (let i = 0; i < 10; i++) {
      expect(await requestPasswordReset(input(`u${i}@example.com`, "9.9.9.9"), fakes({ userExists: false }).deps)).toBe("accepted");
    }
    expect(await requestPasswordReset(input("u99@example.com", "9.9.9.9"), fakes().deps)).toBe("rate_limited");
  });

  it("本番のリンクは Host に関係なく固定の origin", () => {
    expect(resolveResetOrigin("https://evil.example", { VERCEL_ENV: "production" })).toBe(DEFAULT_PRODUCTION_ORIGIN);
    expect(resolveResetOrigin("https://kakebo-git-x.vercel.app/", { VERCEL_ENV: "preview" })).toBe("https://kakebo-git-x.vercel.app");
  });

  it("本番で APP_ORIGIN があれば、そちらの origin でリンクを作る（置き場を移したとき。#1729 K1）", () => {
    const env = { VERCEL_ENV: "production", APP_ORIGIN: "https://kakebo.frural.jp/" };
    expect(resolveResetOrigin("https://evil.example", env)).toBe("https://kakebo.frural.jp");
  });

  it("プレビューでは APP_ORIGIN があってもリクエストの origin（本番の URL でプレビューのリンクを送らない）", () => {
    const env = { VERCEL_ENV: "preview", APP_ORIGIN: "https://kakebo.frural.jp" };
    expect(resolveResetOrigin("https://kakebo-git-x.vercel.app", env)).toBe("https://kakebo-git-x.vercel.app");
  });
});

describe("確定", () => {
  it("verifyOtp で確かめ、そのセッションは閉じ、service role でパスワードを書く", async () => {
    const f = fakes();
    await confirmPasswordReset({ token: "hashed-abc", newPassword: "new-pass-1234" }, f.deps);
    expect(f.calls).toEqual([
      ["verifyOtp", { token_hash: "hashed-abc", type: "recovery" }],
      ["signOut", { scope: "local" }],
      ["updateUserById", "user-1", "new-pass-1234"],
    ]);
  });

  it("短い・長いパスワードは weak_password（合言葉を使わない）", async () => {
    const f = fakes();
    for (const pw of ["short", "x".repeat(73), undefined]) {
      await expect(confirmPasswordReset({ token: "hashed-abc", newPassword: pw }, f.deps)).rejects.toMatchObject({
        code: "weak_password",
      });
    }
    expect(f.calls).toEqual([]);
  });

  it("期限切れ・使用済み・空の合言葉、設定が無いときは invalid_token で、パスワードは書かない", async () => {
    const f = fakes({ tokenOk: false });
    for (const token of ["hashed-abc", "", undefined]) {
      await expect(confirmPasswordReset({ token, newPassword: "new-pass-1234" }, f.deps)).rejects.toBeInstanceOf(
        PasswordResetError,
      );
    }
    await expect(
      confirmPasswordReset({ token: "hashed-abc", newPassword: "new-pass-1234" }, { ...fakes().deps, config: null }),
    ).rejects.toMatchObject({ code: "invalid_token" });
    expect(f.calls.some(([name]) => name === "updateUserById")).toBe(false);
  });
});
