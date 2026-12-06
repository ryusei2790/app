/**
 * @file tests/unit/proxy-no-env.test.ts
 * @description Supabase の URL・キーが無い環境でも Proxy が例外を出さない（PX1〜PX3）。
 * Vercel の Preview には環境変数が無く（Production だけ）、Proxy の createServerClient が
 * 全パスで例外を投げて、規約・ログイン画面まで全部 500 になっていた（mywork#1729、2026-12-06）。
 * 設定が無いときは未ログインとして扱い、公開ページはそのまま・ログインが要る画面は /login へ回す。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const saved = {
  url: process.env.NEXT_PUBLIC_SUPABASE_URL,
  key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
};

beforeEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
});

afterEach(() => {
  if (saved.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = saved.url;
  if (saved.key === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = saved.key;
  vi.resetModules();
});

const req = (path: string) => new NextRequest(new URL(path, "https://preview.example"));

describe("Proxy: Supabase の設定が無い環境", () => {
  it("PX1: 公開ページ（規約・プライバシー・入口・ログイン）は例外を出さずにそのまま通す", async () => {
    const { proxy } = await import("@/proxy");
    for (const path of ["/", "/about/terms", "/about/privacy", "/login", "/signup"]) {
      const res = await proxy(req(path));
      expect(res.status, path).toBe(200);
      expect(res.headers.get("location"), path).toBeNull();
    }
  });

  it("PX2: ログインが要る画面は /login へ回す（中身は見せない）", async () => {
    const { proxy } = await import("@/proxy");
    for (const path of ["/calendar", "/settings", "/receipts/new", "/start"]) {
      const res = await proxy(req(path));
      expect(res.status, path).toBe(307);
      expect(new URL(res.headers.get("location")!).pathname, path).toBe("/login");
    }
  });

  it("PX3: URL だけあってキーが無いときも同じ扱い（片方だけでも例外にしない）", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    const { proxy } = await import("@/proxy");
    const res = await proxy(req("/about/terms"));
    expect(res.status).toBe(200);
  });
});

describe("getAuthUser: Supabase の設定が無い環境", () => {
  it("PX4: 例外を出さずに未ログイン（null）を返す（入口 / が着地ページを出し、API は 401 になる）", async () => {
    const { getAuthUser } = await import("@/lib/api-helpers");
    await expect(getAuthUser()).resolves.toBeNull();
  });
});
