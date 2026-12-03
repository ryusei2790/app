/**
 * @file app/(dashboard)/ask/page.tsx
 * @description 「質問して集計」の画面（mywork#500 第3弾）。AskView（Client Component）を返す薄いラッパー。
 * 初期画面の固定5つには入れず、機能カタログ（lib/menu/catalog.ts）から本人がマイメニューに置く（#573）。
 * mywork#1680 ⑦ KUP13: 案内チャットのボタンから ?q=質問 で開けるようにした（100字まで。開いたら1回だけ聞く）。
 */

import { AskView } from "@/components/ask/AskView";

export default async function AskPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const question = typeof q === "string" && q.trim() ? q.trim().slice(0, 100) : null;
  return <AskView initialQuestion={question} />;
}
