/**
 * @file lib/tokushoho-info.ts
 * @description 特定商取引法に基づく表記だけで要る運営者の情報（mywork#1729 K11）。
 * 名義・メールは legal-info.ts（規約・プライバシーと共通）から読み、ここでは二重に書かない。
 * null の項目は黄色い【本人記入】の欄として出る。埋まるまでページは検索に出さない（noindex）。
 */

import { hasBlankLegalInfo } from "./legal-info";

export interface TokushohoInfo {
  /** 所在地（本人が決める） */
  address: string | null;
  /** 電話番号 */
  phone: string | null;
}

export const TOKUSHOHO_INFO: TokushohoInfo = { address: null, phone: null };

/** 本人が埋める欄が残っているか。名義・日付の空欄（legal-info）も含めて見る */
export function hasBlankTokushohoInfo(info: TokushohoInfo = TOKUSHOHO_INFO): boolean {
  return hasBlankLegalInfo() || info.address === null || info.address === "" || info.phone === null || info.phone === "";
}
