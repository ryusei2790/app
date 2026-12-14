/**
 * @file lib/tokushoho-info.ts
 * @description 特定商取引法に基づく表記だけで要る運営者の情報（mywork#1729 K11）。
 * 名義・メールは legal-info.ts（規約・プライバシーと共通）から読み、ここでは二重に書かない。
 * 所在地・電話番号は載せず「請求があれば遅滞なく開示します」と書く（2026-12-14 本人決定、判断ページ 2026-12-13_1835-kakebo-lp-price ②）。
 * null の項目は黄色い【本人記入】の欄として出る。名義・公開する日（legal-info）も含めて埋まるまでページは検索に出さない（noindex）。
 */

import { hasBlankLegalInfo } from "./legal-info";

export interface TokushohoInfo {
  /** 所在地（本人が決める。いまは ON_REQUEST_TEXT） */
  address: string | null;
  /** 電話番号 */
  phone: string | null;
}

/** 住所・電話を載せないときの文（本人の決定の言葉のまま） */
export const ON_REQUEST_TEXT = "請求があれば遅滞なく開示します";

export const TOKUSHOHO_INFO: TokushohoInfo = { address: ON_REQUEST_TEXT, phone: ON_REQUEST_TEXT };

/** 本人が埋める欄が残っているか。名義・日付の空欄（legal-info）も含めて見る */
export function hasBlankTokushohoInfo(info: TokushohoInfo = TOKUSHOHO_INFO): boolean {
  return hasBlankLegalInfo() || info.address === null || info.address === "" || info.phone === null || info.phone === "";
}
