/**
 * @file app/page.tsx
 * @description トップページ。ログイン済みなら /start（標準3つの画面、mywork#1150）へ、未ログインなら広告の着地ページ（mywork#878）を出す。
 * proxy.ts の保護対象に / は入っていないので、未ログインでもここまで来る（UTM のクエリも落ちない）。
 */

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/api-helpers";
import { LandingPage } from "@/components/lp/LandingPage";

export const metadata: Metadata = {
  title: "カレンダー家計簿 — 1か月の支出がひと目で分かる",
  description: "手入力・レシートの写真・クレカ明細（CSV）で記録して、1か月の支出がカレンダーで見える家計簿。新規登録を受け付けています。",
  openGraph: {
    title: "カレンダー家計簿 — 1か月の支出がひと目で分かる",
    description: "手入力・レシートの写真・クレカ明細で記録して、1か月の支出がカレンダーで見える。",
    type: "website",
    locale: "ja_JP",
  },
};

export default async function Home() {
  if (await getAuthUser()) redirect("/start");
  return <LandingPage />;
}
