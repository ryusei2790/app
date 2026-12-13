/**
 * @file components/lp/PriceBlock.tsx
 * @description 入口ページの値段の表示（mywork#1729 K11・#1835）。Server Component。
 *   - PriceHeadline: いちばん上の枠（説明のすぐ下・ボタンのすぐ上）。値段と条件を1つの枠・同じ大きさ・同じ色で出す
 *   - PricingSection: 「料金と解約」の節。運営者・解約・自動で移ることまで載せる
 * 文は lib/billing/price-copy.ts から読む（特商法・使い方と同じ言葉にするため）。LandingPage には置くだけにして差分を小さくする。
 */

import Link from "next/link";
import { Fill } from "@/components/legal/LegalParts";
import { LEGAL_INFO } from "@/lib/legal-info";
import {
  AFTER_CANCEL_TEXT, AUTO_SWITCH_TEXT, CANCEL_TEXT, PAYMENT_TEXT, PRICE_HEADLINE, PRICE_LINES, PRICE_SUBLINE, YEAR_ESTIMATE,
} from "@/lib/billing/price-copy";
import { TOKUSHOHO_INFO } from "@/lib/tokushoho-info";

/** 値段と条件の枠。1行目の300円と500円は同じ大きさ・太さ・色（片方だけ目立たせない） */
export function PriceHeadline() {
  return (
    <div data-testid="lp-price" className="space-y-1 rounded-xl bg-white p-3 text-left shadow-sm">
      <p className="text-sm font-medium leading-5 text-gray-900">{PRICE_HEADLINE}</p>
      <p className="text-sm leading-5 text-gray-700">{PRICE_SUBLINE}</p>
    </div>
  );
}

/** 「料金と解約」の節。字は text-sm 以上・色は text-gray-700 以上の濃さ（薄い灰色・極小にしない） */
export function PricingSection() {
  return (
    <section id="pricing" data-testid="lp-pricing" className="scroll-mt-4 space-y-3">
      <h2 className="text-center text-lg font-bold text-gray-900">料金と解約</h2>
      <dl className="space-y-3 rounded-xl bg-white p-4 text-sm leading-6 text-gray-700 shadow-sm">
        <div>
          <dt className="font-bold text-gray-900">料金（すべて税込）</dt>
          <dd>
            <ul className="list-disc space-y-1 pl-5">
              {PRICE_LINES.map((t) => <li key={t}>{t}</li>)}
            </ul>
          </dd>
        </div>
        <div>
          <dt className="font-bold text-gray-900">お支払い</dt>
          <dd>{PAYMENT_TEXT}</dd>
        </div>
        <div>
          <dt className="font-bold text-gray-900">自動で移ること</dt>
          <dd>{AUTO_SWITCH_TEXT}</dd>
        </div>
        <div>
          <dt className="font-bold text-gray-900">1年の目安</dt>
          <dd>{YEAR_ESTIMATE}</dd>
        </div>
        <div>
          <dt className="font-bold text-gray-900">解約</dt>
          <dd>{CANCEL_TEXT}</dd>
        </div>
        <div>
          <dt className="font-bold text-gray-900">解約したあと</dt>
          <dd>{AFTER_CANCEL_TEXT}</dd>
        </div>
        <div>
          <dt className="font-bold text-gray-900">運営者</dt>
          <dd>
            {LEGAL_INFO.operator}（運営責任者 {LEGAL_INFO.representative}）
            <br />
            所在地: <Fill value={TOKUSHOHO_INFO.address} label="所在地" />
            <br />
            連絡先: {LEGAL_INFO.email}
          </dd>
        </div>
      </dl>
      <p className="text-center text-sm text-gray-700">
        <Link href="/about/tokushoho" className="text-blue-600 underline">特定商取引法に基づく表記</Link>
      </p>
    </section>
  );
}
