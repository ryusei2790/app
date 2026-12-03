/**
 * @file lib/receipt/edit-items.ts
 * @description レシートの確認画面で明細を直すための純粋な関数（mywork#1680 ⑤ KP1）。
 * 品名・金額を直す、行を足す・消す、明細の合計と合計金額の差を出す。
 *
 * 画面の状態は「文字のまま」持つ（金額の欄を空にした途中も 0 にしない）。保存するときに toSaveItems で
 * 整数の円に直し、直せない行があれば日本語の理由を返す（POST /api/v1/receipts の検査と同じ条件）。
 * DB・API の形は変えない（送る items の形は今までどおり name / quantity / amount / category_id）。
 */

import type { ReceiptDraft } from "./schema";

/** 確認画面の明細の1行（画面で直せる形） */
export interface EditItem {
  /** 行を足す・消すときに React の key に使う番号（並び順ではない） */
  key: number;
  name: string;
  /** 金額の欄の文字（税込。値引きの行は負の数） */
  amount: string;
  quantity: number | null;
  /**
   * 利用者のカテゴリの ID（未分類は null）。undefined は「選び直していない＝AI の案（aiCategory）を当てはめる」。
   * カテゴリの一覧を読み終わる前に品名を直しても、AI の案が消えないように分けて持つ
   */
  categoryId?: string | null;
  /** AI が付けたカテゴリの案（利用者のカテゴリへの当てはめは画面で行う） */
  aiCategory: ReceiptDraft["items"][number]["category"];
  /** 数量×単価が金額と合わなかった行（読み違いの疑い）。金額を直したら外す */
  flagged: boolean;
}

/** 読み取った下書きから、画面の明細を作る（カテゴリは選び直すまで AI の案に従う） */
export function itemsFromDraft(draft: Pick<ReceiptDraft, "items">): EditItem[] {
  return draft.items.map((it, i) => ({
    key: i,
    name: it.name,
    amount: String(it.amount),
    quantity: it.quantity,
    aiCategory: it.category,
    flagged: it.unitMismatch,
  }));
}

/** 行のカテゴリ: 選び直していれば その値、まだなら AI の案を利用者のカテゴリに当てはめた値 */
export function resolveCategory(
  it: Pick<EditItem, "categoryId" | "aiCategory">,
  matchCategory: (aiCategory: EditItem["aiCategory"]) => string | null
): string | null {
  return it.categoryId !== undefined ? it.categoryId : matchCategory(it.aiCategory);
}

/** 金額の欄の文字を整数の円に。空・小数・数字でないものは null */
export function parseItemAmount(text: string): number | null {
  const t = text.trim();
  if (!/^-?\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : null;
}

/** 明細の合計（まだ数字になっていない行は 0 として足す。途中の入力でも差が見えるように） */
export function itemsSum(items: Pick<EditItem, "amount">[]): number {
  return items.reduce((s, it) => s + (parseItemAmount(it.amount) ?? 0), 0);
}

/** 明細の合計と合計金額の差（合計 − 明細の合計）。合計が数字でなければ null */
export function itemsDiff(items: Pick<EditItem, "amount">[], totalText: string): number | null {
  const total = parseItemAmount(totalText);
  if (total === null || items.length === 0) return null;
  return total - itemsSum(items);
}

export type SaveItemsResult =
  | { ok: true; items: { name: string; quantity: number | null; amount: number; category_id: string | null }[] }
  | { ok: false; message: string };

/**
 * 保存する明細に直す。金額が整数の円でない行があれば、何行目かを添えて止める
 * （サーバーでも同じ検査をするが、押してから英語や「形が正しくありません」で返らないよう先に止める）。
 * 品名が空の行は「（品名なし）」で送る（読み取りの行を消さずに金額だけ足したいとき）。
 */
export function toSaveItems(items: EditItem[], categoryOf: (it: EditItem) => string | null): SaveItemsResult {
  const out: { name: string; quantity: number | null; amount: number; category_id: string | null }[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const amount = parseItemAmount(it.amount);
    if (amount === null) return { ok: false, message: `明細の ${i + 1} 行目の金額を、整数の円で入れてください` };
    const name = it.name.trim().slice(0, 200) || "（品名なし）";
    out.push({ name, quantity: it.quantity, amount, category_id: categoryOf(it) });
  }
  return { ok: true, items: out };
}

/** 1行足す（新しい行は空・未分類。key は今ある行と重ならない番号） */
export function addItem(items: EditItem[], categoryId: string | null = null): EditItem[] {
  const key = items.reduce((m, it) => Math.max(m, it.key), -1) + 1;
  return [...items, { key, name: "", amount: "", quantity: null, categoryId, aiCategory: null, flagged: false }];
}

/** 1行の中身を変える。金額を変えたら「読み違いの疑い」の印は外す（利用者が見て直したので） */
export function updateItem(items: EditItem[], key: number, patch: Partial<Omit<EditItem, "key">>): EditItem[] {
  return items.map((it) =>
    it.key === key ? { ...it, ...patch, flagged: "amount" in patch ? false : (patch.flagged ?? it.flagged) } : it
  );
}

export function removeItem(items: EditItem[], key: number): EditItem[] {
  return items.filter((it) => it.key !== key);
}

const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;

/**
 * 差の説明。差が 0 なら「一致」、あれば、保存するとどう扱うか（split.ts の決まり）を添える。
 * @param largestCategoryName 明細が2つ以上のカテゴリに分かれるとき、差を受け持つ（金額のいちばん大きい）カテゴリ名
 */
export function diffMessage(diff: number, largestCategoryName: string | null): string {
  if (diff === 0) return "明細の合計と合計が一致しています";
  const sign = diff > 0 ? `明細が ${yen(diff)} 足りません` : `明細が ${yen(-diff)} 多すぎます`;
  const how = largestCategoryName
    ? `このまま保存すると、差は「${largestCategoryName}」で合わせます`
    : "このまま保存すると、合計の金額で登録します";
  return `${sign}（読み違い・値引きの行を確かめてください）。${how}`;
}
