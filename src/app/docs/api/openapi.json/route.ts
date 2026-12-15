/**
 * @file app/docs/api/openapi.json/route.ts
 * @description 外に出す API の仕様書（OpenAPI）をそのまま返す（mywork#1863 段2）。ログイン不要。
 * 中身は src/lib/api-docs/openapi-public.json（`npm run spec:public` で docs/spec/openapi.yaml から作る）。
 * /docs/api の説明ページの「仕様書をダウンロード」の行き先。ほかのツール（コード生成・API クライアント）にそのまま渡せる。
 */

import publicSpec from "@/lib/api-docs/openapi-public.json";

export const dynamic = "force-static";

export function GET() {
  return new Response(JSON.stringify(publicSpec, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="kakebo-openapi.json"',
      "cache-control": "public, max-age=3600",
    },
  });
}
