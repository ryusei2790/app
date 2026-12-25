/**
 * @file app/about/tokushoho/page.tsx
 * @description 特定商取引法に基づく表記（mywork#1729 K11・#1835）。ログイン前でも読める。
 * 値段・解約の文は lib/billing/price-copy.ts から読み、入口ページと食い違わないようにする。
 * 所在地・電話番号は「請求があれば遅滞なく開示します」（2026-12-14 本人決定）。公開する日（legal-info の revisedOn）が埋まるまで noindex。
 * 法務の確認はしていない（PR と mywork#1729 で本人に伝える）。
 */

import type { Metadata } from "next";
import { Fill } from "@/components/legal/LegalParts";
import {
  AFTER_CANCEL_TEXT, CONTRACT_TERM_TEXT, PRICE_LINES, REFUND_TEXT, UPGRADE_TEXT, YEAR_ESTIMATE,
} from "@/lib/billing/price-copy";
import { LEGAL_INFO } from "@/lib/legal-info";
import { TOKUSHOHO_INFO, hasBlankTokushohoInfo } from "@/lib/tokushoho-info";

export const metadata: Metadata = {
  title: "特定商取引法に基づく表記 — カレンダー家計簿",
  // 公開する日（legal-info の revisedOn）など本人の空欄が埋まるまで検索に出さない
  robots: hasBlankTokushohoInfo() ? { index: false, follow: false } : undefined,
};

type Row = { label: string; body: React.ReactNode };

/** 表の中身。上から順に出す（法の項目の順に近づけた） */
function rows(): Row[] {
  return [
    { label: "販売事業者", body: LEGAL_INFO.operator },
    { label: "運営責任者", body: LEGAL_INFO.representative },
    { label: "所在地", body: <Fill value={TOKUSHOHO_INFO.address} label="所在地" /> },
    { label: "電話番号", body: <Fill value={TOKUSHOHO_INFO.phone} label="電話番号" /> },
    { label: "メールアドレス", body: LEGAL_INFO.email },
    { label: "問い合わせ窓口", body: LEGAL_INFO.contactUrl },
    { label: "サービスの名前と内容", body: "カレンダー家計簿（ウェブで使う家計簿のアプリ。月額のプラン）" },
    {
      label: "販売価格（すべて税込）",
      body: (
        <ul className="list-disc space-y-1 pl-5">
          {PRICE_LINES.map((t) => <li key={t}>{t}</li>)}
        </ul>
      ),
    },
    { label: "1年の目安", body: YEAR_ESTIMATE },
    { label: "商品代金のほかに必要な料金", body: "インターネットにつなぐための通信料は、お客様のご負担です。" },
    { label: "支払方法", body: "クレジットカード（決済は Stripe が行います）" },
    { label: "支払時期", body: "申し込みの時に1か月分。その後は毎月の更新日に自動でお支払いいただきます。" },
    { label: "提供時期", body: "お支払いの手続きが終わった時から使えます。" },
    { label: "契約の期間と自動更新", body: CONTRACT_TERM_TEXT },
    { label: "プランを上げるとき", body: UPGRADE_TEXT },
    { label: "解約（申込みの撤回・解除）", body: REFUND_TEXT },
    { label: "解約したあと", body: AFTER_CANCEL_TEXT },
    { label: "動作環境", body: "iPhone の Safari、Android とパソコンの Chrome・Edge（いずれも最新版）。JavaScript とクッキーを有効にしてお使いください。" },
    { label: "不具合のとき", body: "不具合があったときは、上の問い合わせ先にご連絡ください。" },
  ];
}

export default function TokushohoPage() {
  return (
    <article className="max-w-none space-y-4 text-sm leading-6 text-gray-800">
      <h1 className="text-xl font-bold">特定商取引法に基づく表記</h1>
      <dl className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white" data-testid="tokushoho-table">
        {rows().map((r) => (
          <div key={r.label} className="space-y-1 p-3 sm:grid sm:grid-cols-[12rem_1fr] sm:gap-3 sm:space-y-0">
            <dt className="font-bold text-gray-900">{r.label}</dt>
            <dd className="break-words text-gray-700">{r.body}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}
