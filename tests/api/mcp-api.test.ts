/**
 * @file tests/api/mcp-api.test.ts
 * @description /api/mcp（利用者の AI エージェントの窓口、mywork#882）の結合テスト。
 * 偽物を使わない: ローカル Supabase の OAuth サーバーが発行した本物のトークンで、
 * 公式 MCP SDK のクライアントから route handler を（HTTP サーバー無しで）呼ぶ。DB も本物（RLS 有効）。
 *
 * 確かめること（12/15 の本人の決定 ⑤A「読むだけ」・⑥B「上のプランだけ」で、道具は読む5つだけ。mywork#1863）:
 *   M1 トークン無し → 401 と案内（WWW-Authenticate の resource_metadata）
 *   M2 画面のログインのトークン（client_id 無し）・でたらめ → 401
 *   M3 道具は5つ・全部 readOnlyHint・全部に outputSchema
 *   M4 読む道具は画面と同じ数字を返す（集計・一覧）。全部の道具を呼んで outputSchema の検証も通る
 *   M5 書く道具（add_expense・undo_last_added）は無い。呼んでも何も書かれない
 *   M6 他人のデータは見えない（B のトークンで A の取引は出ない）
 *   M8 1分60回の上限
 *   M9 接続を解除したトークンはすぐ 401
 *   M10 呼び出し記録（mcp_calls）は道具名・成否だけで、金額やメモは残さない。書き込みの印は付かない
 *   M11〜M13 Origin の確認（不正な Origin は 403、claude.ai は通る、OPTIONS も確認）
 *   M14 上のプラン（150枚プラン）でも本人でもない人は、道具が isError で「150枚プラン」と返す（記録もしない）
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import * as mcpRoute from "@/app/api/mcp/route";
import { prisma } from "@/lib/prisma";
import { todayJst } from "@/lib/date/jst";
import { adminSql, closeAdminSql, createTestUser, seedAccount, seedTransaction, type TestUser } from "../helpers/local-supabase";
import { obtainOAuthToken } from "../helpers/oauth";

const MCP_URL = "http://localhost:3000/api/mcp";
const apiUrl = () => process.env.NEXT_PUBLIC_SUPABASE_URL!;

/** route handler を fetch の代わりに呼ぶ（SDK のクライアントはこれを通して HTTP をしゃべる） */
async function routeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init);
  switch (req.method) {
    case "POST":
      return mcpRoute.POST(req);
    case "GET":
      return mcpRoute.GET(req);
    case "DELETE":
      return mcpRoute.DELETE(req);
    default:
      return mcpRoute.OPTIONS(req);
  }
}

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: "vitest", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: routeFetch,
  });
  await client.connect(transport);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  return (await client.callTool({ name, arguments: args })) as CallToolResult & { structuredContent?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const text = (r: CallToolResult) => r.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

let A: TestUser;
let B: TestUser;
let tokenA: string;
let tokenB: string;
let clientIdA: string;
let a: Client;
let b: Client;
let aManualTx: string;
let aFoodTx: string;
const planUsers: string[] = [];

/** 150枚プランの契約を入れる（⑥B: MCP は上のプランだけ。K9 の Webhook の代わり） */
async function giveLargePlan(u: TestUser) {
  planUsers.push(u.id);
  await adminSql(
    "INSERT INTO plan_contracts (user_id, plan, status) VALUES ($1, 'large', 'active') ON CONFLICT (user_id) DO UPDATE SET plan = 'large', status = 'active'",
    [u.id]
  );
}

beforeAll(async () => {
  A = await createTestUser("mcp-a");
  B = await createTestUser("mcp-b");
  await giveLargePlan(A);
  await giveLargePlan(B);
  const accA = await seedAccount(A.id, "Aの財布");
  aManualTx = await seedTransaction(A.id, accA, { amount: 3333, date: todayJst() });
  const food = await adminSql<{ id: string }>("SELECT id FROM categories WHERE user_id IS NULL AND type = 'expense' AND name = '外食' LIMIT 1");
  aFoodTx = await seedTransaction(A.id, accA, { amount: 850, date: todayJst(), categoryId: food[0].id });
  await adminSql("UPDATE transactions SET note = '昼ごはん' WHERE id = $1", [aFoodTx]);
  await adminSql("INSERT INTO fixed_costs (user_id, account_id, name, amount, billing_day) VALUES ($1, $2, 'Aの家賃', 80000, 27)", [A.id, accA]);
  const accB = await seedAccount(B.id, "Bの財布");
  await seedTransaction(B.id, accB, { amount: 500, date: todayJst() });
  const tA = await obtainOAuthToken(apiUrl(), A.client, "Claude（テスト）");
  const tB = await obtainOAuthToken(apiUrl(), B.client, "ChatGPT（テスト）");
  tokenA = tA.access_token;
  clientIdA = tA.clientId;
  tokenB = tB.access_token;
  a = await connect(tokenA);
  b = await connect(tokenB);
});

afterAll(async () => {
  await a?.close();
  await b?.close();
  await adminSql("DELETE FROM plan_contracts WHERE user_id = ANY($1::uuid[])", [planUsers]);
  await closeAdminSql();
  await prisma.$disconnect();
});

describe("M1・M2 認証", () => {
  it("M1 トークン無しは 401 と案内の URL", async () => {
    const res = await mcpRoute.POST(new Request(MCP_URL, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/api/mcp"');
  });

  it("M2 画面のログインのトークン（client_id 無し）は 401（AI の窓口は OAuth の同意を経たものだけ）", async () => {
    const { data } = await A.client.auth.getSession();
    const res = await mcpRoute.POST(
      new Request(MCP_URL, { method: "POST", headers: { authorization: `Bearer ${data.session!.access_token}`, "content-type": "application/json" }, body: "{}" })
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("M2 でたらめ・署名の違うトークンは 401", async () => {
    const [h, p] = tokenA.split(".");
    for (const bad of ["abc", `${h}.${p}.forged-signature`]) {
      const res = await mcpRoute.POST(
        new Request(MCP_URL, { method: "POST", headers: { authorization: `Bearer ${bad}`, "content-type": "application/json" }, body: "{}" })
      );
      expect(res.status).toBe(401);
    }
  });
});

const READ_TOOLS = ["category_summary", "list_categories", "list_fixed_costs", "list_recent", "monthly_summary"];

describe("M3 道具の一覧", () => {
  it("5つで、全部読むだけ（readOnlyHint）・全部に outputSchema", async () => {
    const { tools } = await a.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(READ_TOOLS);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    expect(tools.every((t) => t.outputSchema && t.outputSchema.type === "object")).toBe(true);
  });
});

describe("M4〜M6 読む・書く道具は無い・分離", () => {
  it("M4 集計は画面と同じ数字（3333 円＋850 円）。カテゴリ別・一覧にも出る", async () => {
    const sum = await call(a, "monthly_summary", {});
    expect(sum.isError).toBeFalsy();
    expect(sum.structuredContent.expense.total).toBe(3333 + 850);
    expect(sum.structuredContent.by_category.find((c: { name: string }) => c.name === "外食").amount).toBe(850);

    const recent = await call(a, "list_recent", { limit: 5 });
    expect(recent.structuredContent.items.map((t: { id: string }) => t.id)).toContain(aFoodTx);
    expect(recent.structuredContent.items.map((t: { id: string }) => t.id)).toContain(aManualTx);
  });

  it("M4 全部の道具を呼んで、outputSchema の検証を通る（形のずれは実行時エラーになる）", async () => {
    const cases: [string, Record<string, unknown>][] = [
      ["monthly_summary", {}],
      ["category_summary", {}],
      ["list_fixed_costs", {}],
      ["list_categories", {}],
      ["list_recent", { limit: 10 }],
    ];
    for (const [name, args] of cases) {
      const r = await call(a, name, args);
      expect(r.isError, `${name}: ${text(r)}`).toBeFalsy();
      expect(r.structuredContent, name).toBeTruthy();
    }
    const fixed = await call(a, "list_fixed_costs", {});
    expect(fixed.structuredContent.items.map((i: { name: string }) => i.name)).toContain("Aの家賃");
    const cats = await call(a, "category_summary", {});
    expect(cats.structuredContent.categories.map((c: { name: string }) => c.name)).toContain("外食");
  });

  it("M5 書く道具（add_expense・undo_last_added）は無い。呼んでも何も書かれない", async () => {
    const before = await adminSql<{ n: string }>("SELECT count(*) AS n FROM transactions WHERE user_id = $1", [A.id]);
    for (const name of ["add_expense", "undo_last_added"]) {
      // 道具が無いので、SDK は例外か isError のどちらかで返す
      const r = await call(a, name, { amount: 100 }).catch((e: unknown) => ({ isError: true, content: [{ type: "text", text: String(e) }] }));
      expect(r.isError, name).toBe(true);
    }
    const after = await adminSql<{ n: string }>("SELECT count(*) AS n FROM transactions WHERE user_id = $1", [A.id]);
    expect(after[0].n).toBe(before[0].n);
  });

  it("M6 B のトークンでは A の取引は見えない", async () => {
    const recent = await call(b, "list_recent", { limit: 200 });
    expect(JSON.stringify(recent.structuredContent)).not.toContain("昼ごはん");
    expect(JSON.stringify(recent.structuredContent)).not.toContain("3333");
  });

  it("M6 B の集計は B の分だけ（A の金額が混ざらない）", async () => {
    const sum = await call(b, "monthly_summary", {});
    expect(sum.structuredContent.expense.total).toBe(500);
  });
});

describe("M8〜M10 上限・解除・記録", () => {
  it("M10 記録は道具名・成否だけ（金額やメモの列は無い）で、A の client_id で残る。書き込みの印は付かない", async () => {
    const rows = await adminSql<Record<string, unknown>>("SELECT * FROM mcp_calls WHERE user_id = $1 ORDER BY created_at", [A.id]);
    expect(rows.length).toBeGreaterThan(0);
    expect(Object.keys(rows[0]).sort()).toEqual(["client_id", "created_at", "id", "is_write", "ok", "tool", "user_id"]);
    expect(rows.every((r) => r.client_id === clientIdA)).toBe(true);
    expect(rows.every((r) => r.is_write === false)).toBe(true);
    expect(rows.some((r) => r.tool === "monthly_summary")).toBe(true);
  });

  it("M8 1分に60回を超えると実行しない", async () => {
    const C = await createTestUser("mcp-c");
    await giveLargePlan(C);
    const t = await obtainOAuthToken(apiUrl(), C.client);
    await adminSql(
      "INSERT INTO mcp_calls (user_id, client_id, tool) SELECT $1, $2, 'list_categories' FROM generate_series(1, 60)",
      [C.id, t.clientId]
    );
    const c = await connect(t.access_token);
    const r = await call(c, "list_categories", {});
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("1分に60回");
    // 断った呼び出しは記録に積まない（60行のまま）
    const rows = await adminSql<{ n: string }>("SELECT count(*) AS n FROM mcp_calls WHERE user_id = $1", [C.id]);
    expect(Number(rows[0].n)).toBe(60);
    await c.close();
  });

  it("M9 本人が接続を解除したら、そのトークンはすぐ 401", async () => {
    const D = await createTestUser("mcp-d");
    await giveLargePlan(D);
    const t = await obtainOAuthToken(apiUrl(), D.client);
    const d = await connect(t.access_token);
    expect((await call(d, "list_categories")).isError).toBeFalsy();
    const { error } = await D.client.auth.oauth.revokeGrant({ clientId: t.clientId });
    expect(error).toBeNull();
    const res = await mcpRoute.POST(
      new Request(MCP_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${t.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    );
    expect(res.status).toBe(401);
    await d.close();
  });
});

describe("M11〜M13 Origin の確認", () => {
  const initBody = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "vitest", version: "1.0.0" } },
  });
  const post = (origin: string) =>
    mcpRoute.POST(
      new Request(MCP_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${tokenA}`, origin, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: initBody,
      })
    );

  it("M11 正しいトークンでも、許可していない Origin は 403 forbidden_origin", async () => {
    const res = await post("https://evil.example");
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("forbidden_origin");
  });

  it("M12 Origin が https://claude.ai なら今までどおり通る", async () => {
    const res = await post("https://claude.ai");
    expect(res.status).toBe(200);
  });

  it("M13 OPTIONS も不正な Origin は 403、許可された Origin は 204", async () => {
    const bad = await mcpRoute.OPTIONS(new Request(MCP_URL, { method: "OPTIONS", headers: { origin: "https://evil.example" } }));
    expect(bad.status).toBe(403);
    const ok = await mcpRoute.OPTIONS(new Request(MCP_URL, { method: "OPTIONS", headers: { origin: "https://claude.ai" } }));
    expect(ok.status).toBe(204);
  });
});

describe("M14 上のプランだけ", () => {
  it("M14 契約なし・60枚プランの人は、道具が isError で「150枚プラン」と返す。記録もしない", async () => {
    for (const plan of [null, "standard"]) {
      const U = await createTestUser("mcp-noplan");
      if (plan) {
        planUsers.push(U.id);
        await adminSql("INSERT INTO plan_contracts (user_id, plan, status) VALUES ($1, $2, 'active')", [U.id, plan]);
      }
      const t = await obtainOAuthToken(apiUrl(), U.client);
      const c = await connect(t.access_token);
      const r = await call(c, "list_categories", {});
      expect(r.isError, String(plan)).toBe(true);
      expect(text(r)).toContain("150枚プラン");
      const rows = await adminSql<{ n: string }>("SELECT count(*) AS n FROM mcp_calls WHERE user_id = $1", [U.id]);
      expect(Number(rows[0].n)).toBe(0);
      await c.close();
    }
  });

  it("M14 本人（OWNER_USER_IDS）は契約が無くても使える", async () => {
    const O = await createTestUser("mcp-owner");
    process.env.OWNER_USER_IDS = O.id;
    try {
      const t = await obtainOAuthToken(apiUrl(), O.client);
      const c = await connect(t.access_token);
      expect((await call(c, "list_categories", {})).isError).toBeFalsy();
      await c.close();
    } finally {
      delete process.env.OWNER_USER_IDS;
    }
  });
});
