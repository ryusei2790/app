/**
 * @file lib/receipt/pricing.ts
 * @description レシート読み取りの1枚あたりの原価の見込み（mywork#1729 K2）。
 *   Anthropic に直接つなぐ経路は費用を返さない（OpenRouter だけ usage.cost がある）ので、
 *   トークン数と公表の単価から米ドルを出す。評価の道具（scripts/receipt-eval）で安い AI と高い AI を比べるのに使う。
 *
 * 単価は Anthropic の公表値（米ドル／百万トークン、2026-11-03 時点。claude-api スキルの表で確かめた）。
 * 値段が変わったらここを直す。知らないモデルは数字を作らずに undefined を返す。
 */

export interface ReceiptPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}

const PRICES: Record<string, ReceiptPrice> = {
  "claude-sonnet-5-5": { inputPerMTok: 2, outputPerMTok: 10 },
  "claude-sonnet-5": { inputPerMTok: 2, outputPerMTok: 10 },
  "claude-haiku-5-5": { inputPerMTok: 0.1, outputPerMTok: 0.5 },
  "claude-haiku-4-5": { inputPerMTok: 1, outputPerMTok: 5 },
};

/**
 * モデル名から単価を引く。
 * OpenRouter 形式（anthropic/claude-haiku-5.5）や、応答に付く日付つきの名前（claude-haiku-4-5-20251001）でも引けるよう、
 * 形をそろえてから「いちばん長く一致する名前」で探す（claude-sonnet-5 が claude-sonnet-5-5 に当たらないように）。
 */
export function receiptPrice(model: string): ReceiptPrice | undefined {
  const id = model.replace(/^anthropic\//, "").replace(/\./g, "-");
  const hit = Object.keys(PRICES)
    .filter((key) => id === key || id.startsWith(`${key}-2`))
    .sort((a, b) => b.length - a.length)[0];
  return hit ? PRICES[hit] : undefined;
}

/** トークン数から米ドルを出す。トークン数か単価が分からなければ undefined（推測で数字を作らない） */
export function estimateReceiptCostUsd(model: string, inputTokens: number | undefined, outputTokens: number | undefined): number | undefined {
  const price = receiptPrice(model);
  if (!price || inputTokens === undefined || outputTokens === undefined) return undefined;
  return (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1_000_000;
}
