/**
 * @file tests/unit/mcp-origin.test.ts
 * @description /api/mcp の Origin の確認（mywork#1863）。完全一致で比べ、似た名前の偽物を通さないこと。
 *   O1 Origin 無し／O2 自分・本番・claude.ai・chatgpt.com／O3 ループバック／O4 不正な値／O5 環境変数で足す
 */

import { describe, expect, it } from "vitest";
import { allowedMcpOrigins, isAllowedMcpOrigin } from "@/lib/mcp/origin";

const SELF = "https://app.example.test";

describe("isAllowedMcpOrigin", () => {
  it("O1 Origin 見出しが無ければ許す", () => {
    expect(isAllowedMcpOrigin(null, SELF, {})).toBe(true);
  });

  it("O2 自分・本番・claude.ai・chatgpt.com は許す", () => {
    for (const o of [SELF, "https://kakebo-omega.vercel.app", "https://claude.ai", "https://chatgpt.com"]) {
      expect(isAllowedMcpOrigin(o, SELF, {})).toBe(true);
    }
  });

  it("O3 ループバック（任意のポート）は許す", () => {
    for (const o of ["http://localhost:6274", "http://127.0.0.1:3000", "http://[::1]:8080", "http://localhost"]) {
      expect(isAllowedMcpOrigin(o, SELF, {})).toBe(true);
    }
  });

  it("O4 一覧に無い・似た名前・null・URL でない値は断る", () => {
    for (const o of ["https://evil.example", "https://claude.ai.evil.com", "null", "not a url", "https://localhost:3000", "http://localhost.evil.com"]) {
      expect(isAllowedMcpOrigin(o, SELF, {})).toBe(false);
    }
  });

  it("O5 MCP_ALLOWED_ORIGINS で足した Origin は許す（空白・末尾の / ・読めない値に強い）", () => {
    const env = { MCP_ALLOWED_ORIGINS: "https://a.example, https://b.example/, ???" };
    expect(isAllowedMcpOrigin("https://a.example", SELF, env)).toBe(true);
    expect(isAllowedMcpOrigin("https://b.example", SELF, env)).toBe(true);
    expect(isAllowedMcpOrigin("https://c.example", SELF, env)).toBe(false);
    expect(allowedMcpOrigins(SELF, env).has("https://b.example")).toBe(true);
  });
});
