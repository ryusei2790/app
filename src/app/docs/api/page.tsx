/**
 * @file app/docs/api/page.tsx
 * @description 外に出す API（API キーで読む6つの GET）の説明ページ（Server Component。mywork#1863 段2）。ログイン不要。
 *
 * 中身は src/lib/api-docs/openapi-public.json（docs/spec/openapi.yaml から `npm run spec:public` で作った、外に出す操作だけの仕様書）
 * をそのまま描く。外部のスクリプト・Swagger UI の CDN は使わない（このページだけで完結。個人情報・鍵は何も扱わない）。
 * 画面専用の API（取引の追加・予算・管理）は仕様書の段階で除いてあるので、ここには出ない。
 */

import type { Metadata } from "next";
import Link from "next/link";
import publicSpec from "@/lib/api-docs/openapi-public.json";
import { productionOrigin } from "@/lib/app-origin";
import { API_PLAN_IDS, PLANS } from "@/lib/billing/plans";
import { MCP_LIMITS } from "@/lib/mcp/rate-limit";

export const metadata: Metadata = {
  title: "家計簿 API の説明 | カレンダー型家計簿",
  description: "自分のスクリプトやショートカットから、自分の家計簿のデータを読み取る API（読むだけ）の使い方",
};

// ─── 仕様書（OpenAPI）を読む小さな道具。形は仕様の Schema Object のうち、このページで使う分だけ ───

interface Schema {
  $ref?: string;
  type?: string | string[];
  format?: string;
  description?: string;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  oneOf?: Schema[];
}
interface Param {
  $ref?: string;
  name?: string;
  in?: string;
  required?: boolean;
  description?: string;
  schema?: Schema;
}
interface Operation {
  operationId: string;
  summary: string;
  description?: string;
  parameters?: Param[];
  responses: Record<string, { description?: string; content?: { "application/json": { schema: Schema } } }>;
}
type PathItem = { parameters?: Param[]; get?: Operation };
interface Doc {
  paths: Record<string, PathItem>;
  components: { schemas: Record<string, Schema>; parameters?: Record<string, Param> };
}

const doc = publicSpec as unknown as Doc;
const origin = productionOrigin();

/** "#/components/schemas/X" を辿って中身を返す。$ref でなければそのまま */
function deref(s: Schema | undefined): Schema {
  if (!s) return {};
  if (s.$ref) {
    const name = s.$ref.replace("#/components/schemas/", "");
    return deref(doc.components.schemas[name]);
  }
  return s;
}

function derefParam(p: Param): Param {
  if (!p.$ref) return p;
  return doc.components.parameters?.[p.$ref.replace("#/components/parameters/", "")] ?? p;
}

/** 型の短い表記（例: 整数、文字列 または null、配列） */
function typeLabel(s: Schema | undefined): string {
  if (!s) return "";
  if (s.$ref) return typeLabel(deref(s));
  if (s.oneOf) return s.oneOf.map(typeLabel).join(" または ");
  const names: Record<string, string> = { string: "文字列", integer: "整数", number: "数値", boolean: "真偽", array: "配列", object: "オブジェクト", null: "null" };
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  const label = types.map((t) => names[t] ?? t).join(" または ");
  if (s.enum) return `${label}（${s.enum.join(" / ")}）`;
  if (s.format === "uuid") return "ID（UUID）";
  if (s.format === "date") return "日付 YYYY-MM-DD";
  if (s.format === "date-time") return `${label}（日時）`;
  return label;
}

/** 応答の中身（data）の欄を1段だけ取り出す。配列なら要素の欄 */
function responseFields(op: Operation): { fields: [string, Schema][]; required: Set<string>; isArray: boolean; metaFields: [string, Schema][] } {
  const body = deref(op.responses["200"]?.content?.["application/json"].schema);
  const data = deref(body.properties?.data);
  const isArray = data.type === "array";
  const row = isArray ? deref(data.items) : data;
  const meta = deref(body.properties?.meta);
  return {
    fields: Object.entries(row.properties ?? {}),
    required: new Set(row.required ?? []),
    isArray,
    metaFields: Object.entries(meta.properties ?? {}),
  };
}

/** curl の例の query の値（必須の引数だけ） */
function exampleValue(p: Param): string {
  const t = deref(p.schema).type;
  if (p.name === "year") return "2026";
  if (p.name === "month") return t === "integer" ? "12" : "2026-12";
  return "…";
}

function curlFor(path: string, op: Operation, pathParams: Param[]): string {
  const all = [...pathParams, ...(op.parameters ?? [])].map(derefParam);
  const url = path.replace(/\{(\w+)\}/g, (_, n) => `<${n === "id" ? "取引の id" : n}>`);
  const query = all.filter((p) => p.in === "query" && p.required).map((p) => `${p.name}=${exampleValue(p)}`);
  return `curl -H "Authorization: Bearer kbk_…" "${origin}${url}${query.length ? `?${query.join("&")}` : ""}"`;
}

const planLabel = API_PLAN_IDS.map((id) => PLANS[id].label).join("・");

export default function ApiDocsPage() {
  const entries = Object.entries(doc.paths).flatMap(([path, item]) => (item.get ? [{ path, item, op: item.get }] : []));

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-1.5">
          <Link href="/" className="inline-flex items-center text-base font-bold text-gray-900">
            カレンダー家計簿
          </Link>
          <span className="text-sm text-gray-500">API の説明</span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-8 px-4 py-6">
        <article className="space-y-3">
          <h1 className="text-2xl font-bold text-gray-900">家計簿 API の説明</h1>
          <p className="text-sm text-gray-700">
            自分のスクリプトやショートカットから、<strong>自分の家計簿のデータを読み取る</strong>ための API です（読むだけです。記録・編集・削除はできません）。
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
            <li>
              使えるのは<strong>{planLabel}</strong>の人だけです。
            </li>
            <li>
              鍵の作り方: 家計簿にログインして <strong>設定 →「AI との接続」→「API キー」</strong> で名前を付けて発行します。鍵（<code className="rounded bg-gray-100 px-1">kbk_</code> で始まる文字列）は発行した直後の1回しか見られません。
            </li>
            <li>
              呼び方: <code className="rounded bg-gray-100 px-1">Authorization: Bearer kbk_…</code> の見出しを付けて、下の URL を GET で呼びます。
            </li>
            <li>
              回数: 1分に{MCP_LIMITS.perMinute}回まで（AI 接続と合わせた回数）。超えると 429 と <code className="rounded bg-gray-100 px-1">Retry-After: 60</code> が返ります。
            </li>
            <li>金額は日本円の整数。日付は日本時間の YYYY-MM-DD。応答は成功なら {`{ "data": …, "meta": … }`}、失敗なら {`{ "error": { "code", "message" } }`} です。</li>
          </ul>
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            鍵は人に見せないでください（メールや画面共有、公開のリポジトリに書かないでください）。漏れたかもしれないときは、設定の画面ですぐ「失効」できます。ブラウザの中のスクリプトには鍵を入れないでください。
          </p>
          <div className="text-sm">
            <a href="/docs/api/openapi.json" className="font-medium text-blue-600 underline hover:text-blue-700">
              仕様書（OpenAPI）をダウンロード
            </a>
          </div>
        </article>

        <nav aria-label="操作の一覧" className="rounded-xl border border-gray-200 bg-white p-4">
          <h2 className="text-sm font-bold text-gray-900">できること（6つ）</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {entries.map(({ path, op }) => (
              <li key={op.operationId}>
                <a href={`#${op.operationId}`} className="text-blue-600 hover:underline">
                  {op.summary}
                </a>{" "}
                <code className="break-all text-xs text-gray-500">GET {path}</code>
              </li>
            ))}
          </ul>
        </nav>

        {entries.map(({ path, item, op }) => {
          const params = [...(item.parameters ?? []), ...(op.parameters ?? [])].map(derefParam);
          const res = responseFields(op);
          return (
            <section key={op.operationId} id={op.operationId} className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
              <div>
                <h2 className="text-lg font-bold text-gray-900">{op.summary}</h2>
                <p className="mt-1 break-all font-mono text-sm text-gray-800">
                  <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs font-bold text-green-800">GET</span> {path}
                </p>
                {op.description && <p className="mt-2 text-sm text-gray-700">{op.description}</p>}
              </div>

              {params.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold text-gray-900">引数</h3>
                  <div className="mt-1 overflow-x-auto">
                    <table className="w-full min-w-[28rem] text-left text-xs">
                      <thead className="text-gray-500">
                        <tr>
                          <th className="py-1 pr-2 font-medium">名前</th>
                          <th className="py-1 pr-2 font-medium">場所</th>
                          <th className="py-1 pr-2 font-medium">必須</th>
                          <th className="py-1 font-medium">説明</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-gray-800">
                        {params.map((p) => (
                          <tr key={`${p.in}-${p.name}`}>
                            <td className="py-1 pr-2 font-mono">{p.name}</td>
                            <td className="py-1 pr-2">{p.in === "path" ? "パス" : "クエリ"}</td>
                            <td className="py-1 pr-2">{p.required ? "必須" : "任意"}</td>
                            <td className="py-1">
                              {typeLabel(p.schema)}
                              {p.description ? `。${p.description}` : ""}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div>
                <h3 className="text-sm font-bold text-gray-900">応答（200）{res.isArray ? "の data は、次の欄を持つものの配列" : "の data"}</h3>
                <div className="mt-1 overflow-x-auto">
                  <table className="w-full min-w-[28rem] text-left text-xs">
                    <thead className="text-gray-500">
                      <tr>
                        <th className="py-1 pr-2 font-medium">欄</th>
                        <th className="py-1 pr-2 font-medium">型</th>
                        <th className="py-1 font-medium">説明</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-gray-800">
                      {res.fields.map(([name, schema]) => (
                        <tr key={name}>
                          <td className="py-1 pr-2 font-mono">{name}</td>
                          <td className="py-1 pr-2">{typeLabel(schema)}</td>
                          <td className="py-1">{schema.description ?? deref(schema).description ?? ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {res.metaFields.length > 0 && (
                  <p className="mt-2 text-xs text-gray-600">
                    meta: {res.metaFields.map(([n, s]) => `${n}（${typeLabel(s)}${s.description ? `。${s.description}` : ""}）`).join("、")}
                  </p>
                )}
                <p className="mt-2 text-xs text-gray-600">
                  失敗したとき: 401（鍵が正しくない・失効）／403（{planLabel}でない・解約した）／429（回数の超過）
                  {op.responses["404"] ? "／404（見つからない・他人のもの）" : ""}
                  {op.responses["422"] ? "／422（引数が正しくない）" : ""}
                </p>
              </div>

              <div>
                <h3 className="text-sm font-bold text-gray-900">呼び方の例</h3>
                <pre className="mt-1 overflow-x-auto rounded-lg bg-gray-900 p-3 text-xs leading-relaxed text-gray-100">{curlFor(path, op, item.parameters ?? [])}</pre>
              </div>
            </section>
          );
        })}
      </main>
    </div>
  );
}
