/**
 * @file components/layout/MobileNav.tsx
 * @description スマホ幅（md 未満）用の上部バー＋メニュー（テスト一覧 W3・W6）。
 * 広い画面では Sidebar を出し、狭い画面ではこちらを出す（サイドバーが 375px の半分以上を取っていたため）。
 * メニューの項目は Sidebar と同じ NavList（固定の5つ＋マイメニュー。社長専用の項目は社長にだけ）。
 * 左上のアプリ名はホーム（/start）へのリンク（mywork#1238）。下のタブ（MobileTabBar）と合わせて、どの画面からも1回で戻れる。
 * 開いたメニューは、上のバーと下のタブの間の高さまで（mywork#1680 ⑧ KUP10）。拡張機能が多くても中だけが送られ、
 * 下のタブとログアウト（いちばん下に固定）は画面の中に残る（UX 調査 KU18: 12個でメニューが 917px になり、下のタブが画面の外へ出ていた）。
 */

"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { HOME_PATH, type NavMenu } from "@/lib/nav";
import { NavList } from "./NavList";

export function MobileNav({ userEmail, menu }: { userEmail: string; menu: NavMenu }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  async function handleLogout() {
    await createClient().auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="md:hidden border-b border-gray-200 bg-white">
      {/* 押す所が 44px になった分（globals.css）、上下の余白を詰めて上のバーの高さ（約 57px）を変えない */}
      <div className="flex items-center justify-between px-4 py-1.5">
        <Link
          href={HOME_PATH}
          onClick={() => setOpen(false)}
          aria-label="カレンダー家計簿（ホームへ）"
          className="-mx-1 flex items-center rounded px-1 text-base font-bold text-gray-900 active:bg-gray-100"
        >
          カレンダー家計簿
        </Link>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen((v) => !v)}
          className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700"
        >
          メニュー
        </button>
      </div>
      {open && (
        // 高さの上限 = 画面 − 上のバー（57px）− 下のタブ（57px＋iPhone の下の余白）。中身が収まれば上限より低いまま
        <nav
          id="mobile-menu"
          data-testid="mobile-menu"
          className="flex max-h-[calc(100dvh-114px-env(safe-area-inset-bottom))] flex-col border-t border-gray-100"
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2" data-testid="mobile-menu-scroll">
            <p className="px-3 py-2 text-xs text-gray-500 truncate">{userEmail}</p>
            <NavList menu={menu} onNavigate={() => setOpen(false)} />
          </div>
          <div className="shrink-0 border-t border-gray-100 px-2 py-1">
            <button
              type="button"
              onClick={handleLogout}
              className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-gray-600 active:bg-gray-100"
            >
              ログアウト
            </button>
          </div>
        </nav>
      )}
    </header>
  );
}
