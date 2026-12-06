/**
 * @file lib/legal-info.ts
 * @description 利用規約・プライバシーに載せる運営者の情報（mywork#1729 K5）。CompanyBrain の web/lib/legal-info.ts と同じ形。
 *
 * null の項目は、ページに黄色い【本人記入】の欄として出る（AI は日付を決めない）。
 * 公開する日が決まったら revisedOn の null を文字（例 "2026年12月20日"）に替えるだけでよい（ページ側は触らない）。
 */

export interface LegalInfo {
  /** 運営（屋号） */
  operator: string;
  /** 運営責任者（氏名） */
  representative: string;
  /** お問い合わせのメールアドレス（公開してよいもの） */
  email: string;
  /** 問い合わせの窓口のページ */
  contactUrl: string;
  /** 最初に定めた日（事前登録の規約、mywork#878） */
  enactedOn: string;
  /** アプリを使う規約に改めた日（公開する日）。決まるまで null */
  revisedOn: string | null;
}

// 名義は mywork#1729 の部門長の指示（frural／上田琉聖／ryusei.ueda@frural.jp）。CompanyBrain と同じ
export const LEGAL_INFO: LegalInfo = {
  operator: "frural",
  representative: "上田琉聖",
  email: "ryusei.ueda@frural.jp",
  contactUrl: "https://frural.jp/contact",
  enactedOn: "2026年11月1日",
  revisedOn: null,
};

/** 本人が埋める欄が残っているか。残っている間は規約・プライバシーを検索に出さない（noindex） */
export function hasBlankLegalInfo(info: LegalInfo = LEGAL_INFO): boolean {
  return Object.values(info).some((value) => value === null || value === "");
}
