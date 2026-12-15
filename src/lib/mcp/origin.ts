/**
 * @file lib/mcp/origin.ts
 * @description /api/mcp に来た Origin 見出しを確かめる（mywork#1863）。
 *
 * なぜ必要か:
 *   MCP の仕様（Streamable HTTP）は「サーバーは Origin を確かめなければならない」（MUST）と定めている。
 *   ブラウザ上の悪意あるページが DNS リバインディングで手元・社内のサーバーを叩くのを防ぐため。
 *   不正な Origin には 403 を返す。
 *
 * 決め方:
 *   - Origin 見出しが無い → 許す（ブラウザ以外のクライアント＝CLI・サーバー間は付けない）
 *   - あれば、許可の一覧（この窓口自身・本番・claude.ai・chatgpt.com・環境変数 MCP_ALLOWED_ORIGINS）
 *     か、ループバック（MCP Inspector など。http の localhost / 127.0.0.1 / [::1] の任意ポート）だけ許す
 *   - 比べ方は `new URL(x).origin` に直した完全一致。前方一致・部分一致はしない
 *     （claude.ai の後ろに別のドメインを足した偽物を通さないため）。"null" や URL でない値は断る
 *
 * 一覧が広めでよい理由: この窓口は OAuth のトークンが必須で、Origin の確認は
 * トークンの代わりではなく「仕様が求める追加の守り」だから。
 */

import { productionOrigin } from "@/lib/app-origin";

type Env = Record<string, string | undefined>;

/** 常に許す、AI クライアントの Web 画面の Origin */
const KNOWN_CLIENT_ORIGINS = ["https://claude.ai", "https://chatgpt.com"];

/** 環境変数で足せる許可の一覧（カンマ区切り） */
export const MCP_ALLOWED_ORIGINS_ENV = "MCP_ALLOWED_ORIGINS";

/** 値を origin に直す。URL として読めない・origin が "null" のものは null */
function normalizeOrigin(value: string): string | null {
  try {
    const origin = new URL(value.trim()).origin;
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

/**
 * 許可する Origin の一覧を作る。env.MCP_ALLOWED_ORIGINS（カンマ区切り）で足せる。
 * @param selfOrigin この窓口自身の origin（requestOrigin(request)）
 * @param env 環境変数（テストで差し替える。既定は process.env）
 */
export function allowedMcpOrigins(selfOrigin: string, env: Env = process.env): Set<string> {
  const set = new Set<string>();
  const add = (v: string) => {
    const o = normalizeOrigin(v);
    if (o) set.add(o);
  };
  add(selfOrigin);
  add(productionOrigin(env));
  KNOWN_CLIENT_ORIGINS.forEach(add);
  // 読めない値は捨てる
  String(env[MCP_ALLOWED_ORIGINS_ENV] ?? "")
    .split(",")
    .forEach((v) => v.trim() && add(v));
  return set;
}

/** http の localhost / 127.0.0.1 / [::1]（ポートは何でも）か */
function isLoopbackOrigin(origin: string): boolean {
  const url = new URL(origin);
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/**
 * Origin 見出しの値を許すか。設計の意図はファイル冒頭。
 * @param origin Origin 見出しの値（無ければ null）
 * @param selfOrigin この窓口自身の origin
 */
export function isAllowedMcpOrigin(origin: string | null, selfOrigin: string, env: Env = process.env): boolean {
  if (origin === null) return true;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  return allowedMcpOrigins(selfOrigin, env).has(normalized) || isLoopbackOrigin(normalized);
}
