/**
 * @file tests/unit/openapi-public.test.ts
 * @description 公開用の仕様書（src/lib/api-docs/openapi-public.json）の見張り（mywork#1863 段2）。
 * この JSON は `npm run spec:public` が docs/spec/openapi.yaml から作って commit する。
 * 仕様を直したのに作り直し忘れると、ここで落ちる（CI で bundle と比べる代わり）。
 *   - paths は外に出す6つだけ・全部 GET・x-audience は external だけ
 *   - 画面専用の操作（取引の追加・予算・管理）は入っていない
 *   - 外に出す操作の集合が、いまの docs/spec/openapi.yaml と同じ
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import publicSpec from "@/lib/api-docs/openapi-public.json";

interface Op {
  operationId: string;
  "x-audience"?: string;
}
type Spec = { paths: Record<string, Record<string, Op | unknown>> };
const METHODS = ["get", "put", "post", "delete", "patch"];

const ops = (spec: Spec) =>
  Object.entries(spec.paths).flatMap(([p, item]) => METHODS.filter((m) => item[m]).map((m) => ({ path: p, method: m, op: item[m] as Op })));

describe("公開用の仕様書", () => {
  it("paths は6つだけ・全部 GET・x-audience は external だけ", () => {
    const list = ops(publicSpec as unknown as Spec);
    expect(list).toHaveLength(6);
    expect(Object.keys(publicSpec.paths)).toHaveLength(6);
    for (const o of list) {
      expect(o.method, o.path).toBe("get");
      expect(o.op["x-audience"], o.path).toBe("external");
    }
  });

  it("画面専用・社長専用の操作は入っていない", () => {
    const paths = Object.keys(publicSpec.paths);
    for (const p of ["/api/v1/budget", "/api/v1/admin/requests", "/api/v1/api-keys", "/api/stripe/webhook", "/api/mcp", "/api/v1/billing"]) {
      expect(paths, p).not.toContain(p);
    }
    const postTransactions = (publicSpec.paths as Record<string, Record<string, unknown>>)["/api/v1/transactions"];
    expect(postTransactions.post).toBeUndefined();
  });

  it("いまの docs/spec/openapi.yaml の external の操作と同じ（bundle の作り直し忘れの検出）", () => {
    const yaml = parse(readFileSync(path.resolve(__dirname, "../../docs/spec/openapi.yaml"), "utf8")) as Spec;
    const fromYaml = ops(yaml).filter((o) => o.op["x-audience"] === "external").map((o) => `${o.method} ${o.path} ${o.op.operationId}`).sort();
    const fromPublic = ops(publicSpec as unknown as Spec).map((o) => `${o.method} ${o.path} ${o.op.operationId}`).sort();
    expect(fromPublic).toEqual(fromYaml);
  });
});
