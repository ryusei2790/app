/**
 * @file components/legal/LegalParts.tsx
 * @description 利用規約・プライバシーで共通の部品（mywork#1729 K5）。
 *   - Fill: 本人が決める値。null なら黄色い【本人記入】の欄を出す（CompanyBrain の web/app/legal/fill.tsx と同じ考え方）
 *   - LegalDates: 制定日と改定日（改定日＝公開する日）
 *   - LegalContact: 問い合わせ先（メールと窓口のページ）
 * 名義・日付は lib/legal-info.ts の1か所にだけ置き、2つのページで書き分けないようにした（食い違いを防ぐため）。
 */

import { LEGAL_INFO } from "@/lib/legal-info";

/**
 * 値があればそのまま、無ければ「【本人記入】label」を黄色で出す。
 * なぜ空欄にしないか: 空のまま公開されると気づけないので、目立つ印で残す（テスト L4 で公開前に外したか確かめられる）。
 */
export function Fill({ value, label }: { value: string | null; label: string }) {
  if (value) return <>{value}</>;
  return (
    <mark data-testid="legal-fill" className="rounded bg-yellow-200 px-1 text-gray-900">
      【本人記入】{label}
    </mark>
  );
}

/** 制定日と改定日。改定日は公開する日（LEGAL_INFO.revisedOn）が決まるまで【本人記入】 */
export function LegalDates() {
  return (
    <p className="text-xs text-gray-500">
      {LEGAL_INFO.enactedOn} 制定（公開前のお知らせ登録の規約）／ <Fill value={LEGAL_INFO.revisedOn} label="公開する日" /> 改定
    </p>
  );
}

/** 問い合わせ先。メールと窓口のページの両方を出す（どちらでも届くように） */
export function LegalContact() {
  return (
    <p>
      {LEGAL_INFO.operator}（運営責任者: {LEGAL_INFO.representative}）
      <br />
      メール:{" "}
      <a href={`mailto:${LEGAL_INFO.email}`} className="text-blue-600 underline">
        {LEGAL_INFO.email}
      </a>
      <br />
      窓口:{" "}
      <a href={LEGAL_INFO.contactUrl} className="text-blue-600 underline">
        {LEGAL_INFO.contactUrl}
      </a>
    </p>
  );
}
