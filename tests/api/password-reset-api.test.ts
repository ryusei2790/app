/**
 * @file tests/api/password-reset-api.test.ts
 * @description パスワードを忘れたときの再設定（mywork#1680 選ぶ点4）を、本物のローカル Supabase（GoTrue）で通す。
 * メールは偽の Resend（このファイルのサーバー）で受ける。route handler を直接呼ぶ。
 *
 * 確かめること:
 * - 設定が無い（今の本番）と 503 mail_not_configured・1通も送らない・ログインは変わらない
 * - 受付 → メールのリンク → 確定 → 新しいパスワードでログインでき、古いのは不可
 * - 同じリンクは2回目は使えない／登録の無いメールでも同じ 200 で、メールは送らない
 * - 確定は Cookie（セッション）を出さない
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { inject } from "vitest";
import { anonClient, createTestUser, type TestUser } from "../helpers/local-supabase";
import { jsonRequest } from "../helpers/api";
import { resetPasswordResetState } from "@/lib/auth/password-reset";
import * as requestRoute from "@/app/api/auth/password-reset/request/route";
import * as confirmRoute from "@/app/api/auth/password-reset/confirm/route";

const mails: { to: string[]; subject: string; text: string }[] = [];
let server: Server;
let user: TestUser;
const MAIL_ENV = ["SUPABASE_SERVICE_ROLE_KEY", "RESEND_API_KEY", "MAIL_FROM", "RESEND_BASE_URL"] as const;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.url === "/emails") mails.push(JSON.parse(raw));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "m" }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});

afterAll(async () => {
  for (const key of MAIL_ENV) delete process.env[key];
  await new Promise((r) => server.close(r));
});

beforeEach(async () => {
  mails.length = 0;
  resetPasswordResetState();
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  process.env.SUPABASE_SERVICE_ROLE_KEY = inject("supabase").serviceRoleKey;
  process.env.RESEND_API_KEY = "re_fake";
  process.env.MAIL_FROM = "家計簿 <kakebo@example.test>";
  process.env.RESEND_BASE_URL = `http://127.0.0.1:${port}`;
  user = await createTestUser("pwreset");
});

const requestReset = (email: string) =>
  requestRoute.POST(jsonRequest("POST", "/api/auth/password-reset/request", { email }));
const confirm = (token: string, newPassword: string) =>
  confirmRoute.POST(jsonRequest("POST", "/api/auth/password-reset/confirm", { token, newPassword }));

async function canLogin(email: string, password: string) {
  const { error } = await anonClient().auth.signInWithPassword({ email, password });
  return !error;
}

function tokenFromMail() {
  const match = mails.at(-1)?.text.match(/http:\/\/localhost:3000\/reset-password\?token=(\S+)/);
  expect(match, "本文に再設定のリンク").toBeTruthy();
  return decodeURIComponent(match![1]);
}

describe("パスワードを忘れたとき（ローカル Supabase）", () => {
  it("設定が無いと 503 mail_not_configured で1通も送らない", async () => {
    delete process.env.RESEND_API_KEY;
    const res = await requestReset(user.email);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("mail_not_configured");
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.RESEND_API_KEY = "re_fake";
    expect((await requestReset(user.email)).status).toBe(503);
    expect(mails).toHaveLength(0);
  });

  it("受付 → リンク → 確定 → 新しいパスワードでログインでき、古いのは不可。同じリンクは2回目は使えない", async () => {
    const res = await requestReset(user.email.toUpperCase());
    expect(res.status).toBe(200);
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toEqual([user.email]);
    const token = tokenFromMail();

    const ok = await confirm(token, "brand-new-pass-1");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toBeNull();
    expect(await canLogin(user.email, "brand-new-pass-1")).toBe(true);

    const again = await confirm(token, "another-pass-22");
    expect(again.status).toBe(400);
    expect((await again.json()).code).toBe("invalid_token");
    expect(await canLogin(user.email, "another-pass-22")).toBe(false);
  });

  it("確定の前のパスワードは、確定のあとは使えない", async () => {
    // createTestUser のパスワードは分からないので、一度決めてから再設定する
    await requestReset(user.email);
    await confirm(tokenFromMail(), "first-pass-1234");
    resetPasswordResetState();
    await requestReset(user.email);
    await confirm(tokenFromMail(), "second-pass-1234");
    expect(await canLogin(user.email, "first-pass-1234")).toBe(false);
    expect(await canLogin(user.email, "second-pass-1234")).toBe(true);
  });

  it("登録の無いメールでも同じ 200 で、メールは送らない", async () => {
    const res = await requestReset(`nobody-${Date.now()}@example.test`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mails).toHaveLength(0);
  });

  it("でたらめな合言葉は 400 invalid_token、短いパスワードは 400 weak_password", async () => {
    const bad = await confirm("0".repeat(56), "brand-new-pass-1");
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe("invalid_token");
    const weak = await confirm("whatever", "short");
    expect((await weak.json()).code).toBe("weak_password");
  });
});
