/**
 * @file app/about/layout.tsx
 * @description ログイン前でも読めるページ（数字の定義など）の共通の枝。
 * ダッシュボードのメニューは出さず、上に戻り先だけ置く（proxy.ts の保護対象ではない）。
 * 戻り先はホーム（/start、mywork#1238）。未ログインならログイン画面を経てホームに着く。
 */

import Link from "next/link";
import { HOME_PATH } from "@/lib/nav";

export default function AboutLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-1.5">
          <Link href={HOME_PATH} aria-label="カレンダー家計簿（ホームへ）" className="inline-flex items-center text-base font-bold text-gray-900">
            カレンダー家計簿
          </Link>
          <div className="flex gap-4">
            <Link href="/about/help" className="inline-flex items-center text-sm text-blue-600 hover:underline">
              使い方
            </Link>
            <Link href="/about/changes" className="inline-flex items-center text-sm text-blue-600 hover:underline">
              更新履歴
            </Link>
            <Link href={HOME_PATH} className="inline-flex items-center text-sm text-blue-600 hover:underline">
              ホームへ →
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
      {/* 規約・プライバシーへの入口（mywork#1729 K5）。ログイン後は入口ページを通らないので、使い方・更新履歴から辿れるようにする */}
      <footer className="mx-auto flex max-w-3xl gap-4 px-4 pb-8 text-xs text-gray-500">
        <Link href="/about/terms" className="hover:underline">
          利用規約
        </Link>
        <Link href="/about/privacy" className="hover:underline">
          プライバシー
        </Link>
      </footer>
    </div>
  );
}
