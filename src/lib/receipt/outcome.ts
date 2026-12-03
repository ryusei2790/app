/**
 * @file lib/receipt/outcome.ts
 * @description 読み取りの下書きから「記録に残す種類」だけを取り出す（mywork#1680 KP3）。
 *
 * 記録（receipt_parse_logs）に入れてよいのは、成功・失敗・秒数・警告の有無と種類のコードだけ（P5）。
 * 店名・日付・金額・明細・警告の文面（日付などの中身を含むことがある）は入れない。
 * ここで形を絞っておくと、呼び出し側がうっかり下書きごと渡しても中身が記録に流れない。
 */

import type { ReceiptDraft } from "./schema";

export interface DraftOutcome {
  draftStatus: ReceiptDraft["status"];
  warningCodes: string[];
}

/** 下書きの状態と、警告の種類のコード（重ならないように・出た順） */
export function draftOutcome(draft: Pick<ReceiptDraft, "status" | "warnings">): DraftOutcome {
  return {
    draftStatus: draft.status,
    warningCodes: [...new Set(draft.warnings.map((warning) => warning.code))],
  };
}
