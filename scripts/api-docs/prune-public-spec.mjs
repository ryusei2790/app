/**
 * @file scripts/api-docs/prune-public-spec.mjs
 * @description `redocly bundle kakebo-public` の出力（src/lib/api-docs/openapi-public.json）の後始末（mywork#1863）。
 *
 * Redocly の filter-in は操作（get・post など）だけを消し、パスの共通の `parameters` だけが残ったパスを消さない。
 * 外に出す操作（x-audience: external）が1つも残らなかったパスと、使われなくなったタグをここで取り除く。
 * `npm run spec:public` が bundle のあとに続けて実行する。
 */

import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("../../src/lib/api-docs/openapi-public.json", import.meta.url);
const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"];

const spec = JSON.parse(readFileSync(FILE, "utf8"));

const usedTags = new Set();
for (const [path, item] of Object.entries(spec.paths ?? {})) {
  const ops = METHODS.filter((m) => item[m]);
  if (ops.length === 0) {
    delete spec.paths[path];
    continue;
  }
  for (const m of ops) for (const t of item[m].tags ?? []) usedTags.add(t);
}
if (Array.isArray(spec.tags)) spec.tags = spec.tags.filter((t) => usedTags.has(t.name));

writeFileSync(FILE, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`公開用の仕様書: ${Object.keys(spec.paths).length} パス・タグ ${spec.tags?.length ?? 0}`);
