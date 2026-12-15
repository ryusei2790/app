/**
 * @file tests/unit/openapi-routes.test.ts
 * @description 仕様書（docs/spec/openapi.yaml）とコードのずれの見張り（mywork#1863 段2）。
 * 「外に出す」と仕様に書いた操作（x-audience: external）の集合 ＝ コードで requireAuthOrApiKey(request, "<operationId>") を
 * 呼んでいる operationId の集合。仕様に足してコードを直し忘れた・コードで鍵を通したのに仕様に書き忘れた、のどちらも落ちる。
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const ROOT = path.resolve(__dirname, "../..");
const METHODS = ["get", "put", "post", "delete", "patch"] as const;
const AUDIENCES = new Set(["external", "mcp", "screen", "owner", "system", "public"]);

interface Operation {
  operationId: string;
  "x-audience"?: string;
}
const spec = parse(readFileSync(path.join(ROOT, "docs/spec/openapi.yaml"), "utf8")) as { paths: Record<string, Record<string, Operation>> };

const operations = Object.entries(spec.paths).flatMap(([p, item]) =>
  METHODS.filter((m) => item[m]).map((m) => ({ path: p, method: m, ...item[m] }))
);

/** src 以下の .ts／.tsx を全部たどる */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "generated" || name === "node_modules") return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

describe("OpenAPI の仕様書とコードの対応", () => {
  it("operationId は全部あって重ならない・x-audience は決まった値だけ", () => {
    const ids = operations.map((o) => o.operationId);
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    for (const o of operations) expect(AUDIENCES.has(o["x-audience"] ?? ""), `${o.method} ${o.path}`).toBe(true);
  });

  it("外に出す操作（external）は読む操作（GET）だけ", () => {
    for (const o of operations.filter((x) => x["x-audience"] === "external")) expect(o.method, o.operationId).toBe("get");
  });

  it("仕様の external の操作 ＝ コードで requireAuthOrApiKey を呼んでいる operationId", () => {
    const inSpec = operations.filter((o) => o["x-audience"] === "external").map((o) => o.operationId).sort();

    const inCode = new Set<string>();
    for (const file of sourceFiles(path.join(ROOT, "src"))) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/requireAuthOrApiKey\(\s*[A-Za-z_.]+\s*,\s*"([A-Za-z0-9_]+)"\s*\)/g)) inCode.add(m[1]);
    }
    expect([...inCode].sort()).toEqual(inSpec);
    expect(inSpec).toHaveLength(6);
  });
});
