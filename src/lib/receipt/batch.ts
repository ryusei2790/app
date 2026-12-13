/**
 * @file lib/receipt/batch.ts
 * @description 写真ライブラリから選んだ複数のレシートを「先に全部読んで、一覧で確かめ、まとめて保存」する流れの
 * 状態と判定（mywork#1703。本人の選択 1 B・2 B・3 A・4 B・5 A）。画面（ReceiptBatch）から使う純粋な関数だけを置く。
 *
 * - 一度に読むのは10枚まで、かつ今日・今月の残り回数まで。超えた分は外して、理由の文を返す（capBatch。選択 2 B・3 A）
 * - 1枚ごとの状態: 待ち → 読み取り中 → 読めた／読めなかった → 保存中 → 保存した／保存できなかった
 * - 読み取りは同時に2枚まで（nextToRead）。DB の予約は読み取り中も数えるので、同時に読んでも上限は超えない
 * - 一覧の1行の要約・保存できるかの判定・保存の中身（POST /api/v1/receipts と同じ形）・最後のまとめの数字
 *
 * サーバー・DB・回数の上限は変えない。保存は今の API を1件ずつ呼ぶ（画面の「まとめて保存」は1ボタン）。
 */

import type { ReceiptDraft } from "./schema";
import { itemsDiff, itemsFromDraft, toSaveItems, type EditItem } from "./edit-items";
import type { ReceiptUsageView } from "./usage-text";

/** 一度に選べる枚数（選択 2 B） */
export const BATCH_MAX = 10;
/** 同時に読む枚数。多くすると AI の事業者側の制限に当たりやすい */
export const BATCH_CONCURRENCY = 2;

/**
 * 確認画面で直せる中身。一覧の1行もこの形で持つ（開いて直したら差し替える）。
 * accountId が "" のときは、一覧の上で選んだ口座で保存する（行ごとに口座を変えたときだけ値が入る）
 */
export interface ReviewValues {
  merchant: string;
  date: string;
  total: string;
  accountId: string;
  /** 明細で未分類の分のカテゴリ（"" は未分類） */
  categoryId: string;
  items: EditItem[];
}

export type BatchStatus = "queued" | "reading" | "read" | "failed" | "saving" | "saved" | "save_failed";

/** まとめて取り込む1枚 */
export interface BatchEntry {
  id: number;
  /** 選んだ写真（縮小前）。読み終わったら捨てる（メモリを持ち続けない） */
  file: Blob | null;
  /** 縮小した写真（この端末の中で見せるだけ。保存も再送もしない） */
  image: Blob | null;
  status: BatchStatus;
  draft: ReceiptDraft | null;
  model: string | null;
  values: ReviewValues | null;
  /** 保存するか（一覧の ✓）。保存できない行は false で始まる */
  include: boolean;
  /** 読めなかった・保存できなかった理由（画面に出す文） */
  error: string | null;
  /** もう一度読んでも結果が変わらない（外貨・レシートでない等）。読み直しのボタンを出さない */
  unsupported: boolean;
}

/** 選んだ写真から列を作る。id は 0 からの通し番号（並び順＝選んだ順） */
export function createEntries(files: Blob[], startId = 0): BatchEntry[] {
  return files.map((file, i) => ({
    id: startId + i,
    file,
    image: null,
    status: "queued",
    draft: null,
    model: null,
    values: null,
    include: false,
    error: null,
    unsupported: false,
  }));
}

export interface CapResult {
  /** 読む枚数（先頭からこの枚数） */
  take: number;
  /** 外した枚数 */
  dropped: number;
  /** 外したときに知らせる文。外していなければ null */
  message: string | null;
}

/**
 * 選んだ枚数を、10枚と残り回数で切る（選択 2 B・3 A）。
 * 残り回数は今日と今月の少ない方。本人のアカウント（上限なし）は10枚だけで切る。
 * usage を読めていないとき（null）は10枚だけで切る（サーバーが 429 で止めるので、超えた分は「読めなかった」に回る）。
 */
export function capBatch(selected: number, usage: ReceiptUsageView | null): CapResult {
  const quota = usage && !usage.unlimited ? Math.max(0, Math.min(usage.day.remaining, usage.month.remaining)) : Infinity;
  const take = Math.min(selected, BATCH_MAX, quota);
  const dropped = selected - take;
  if (dropped === 0) return { take, dropped, message: null };
  // どちらで切ったかで文を変える。残り回数の方が小さければ回数の文（いつ戻るかが分かるように今日／今月を分ける）
  if (quota < BATCH_MAX && quota < selected) {
    // 1日の上限が無いプランの人（K8）は今月だけ
    const which = usage && (usage.noDailyLimit || usage.month.remaining < usage.day.remaining) ? "今月" : "今日";
    return { take, dropped, message: `${which}はあと${quota}枚まで読めます。選んだ${selected}枚のうち先頭の${take}枚を読み、${dropped}枚を外しました。` };
  }
  return { take, dropped, message: `一度に読めるのは${BATCH_MAX}枚までです。選んだ${selected}枚のうち先頭の${take}枚を読み、${dropped}枚を外しました。` };
}

/** 次に読み始める行の id（同時に読む数が上限に達していれば空）。並び順に読む */
export function nextToRead(entries: BatchEntry[], limit = BATCH_CONCURRENCY): number[] {
  const reading = entries.filter((e) => e.status === "reading").length;
  const free = Math.max(0, limit - reading);
  return entries.filter((e) => e.status === "queued").slice(0, free).map((e) => e.id);
}

/** 1行を差し替える（ほかの行はそのまま） */
export function updateEntry(entries: BatchEntry[], id: number, patch: Partial<Omit<BatchEntry, "id">>): BatchEntry[] {
  return entries.map((e) => (e.id === id ? { ...e, ...patch } : e));
}

/** 読み取りの下書きから、確認画面の初期値を作る（今の1枚の確認画面と同じ初期値） */
export function valuesFromDraft(draft: ReceiptDraft): ReviewValues {
  return {
    merchant: draft.merchant ?? "",
    date: draft.date ?? "",
    total: draft.total !== null ? String(draft.total) : "",
    accountId: "",
    categoryId: "",
    items: itemsFromDraft(draft),
  };
}

/**
 * 手入力用の空の下書き（読めなかった写真を、写真を見ながら手で入れるとき。選択 5 A の「手入力する」）。
 * /entry に移ると一覧が消えるので、同じ画面の確認画面を空で開く
 */
export function emptyDraft(): ReceiptDraft {
  return {
    status: "needs_review",
    merchant: null,
    date: null,
    total: null,
    subtotal: null,
    taxTotal: 0,
    taxCheck: "unchecked",
    taxBasis: null,
    rateTotals: [],
    taxAllocated: false,
    items: [],
    warnings: [],
  };
}

/**
 * 今も出すべき警告。明細の差・単価の読み違いは、直したら消す（確認画面と同じ決まり）。
 * 確認画面（ReceiptReview）と一覧の ⚠️ の数がずれないよう、ここ1か所で決める
 */
export function activeWarnings(draft: ReceiptDraft, items: EditItem[], total: string): ReceiptDraft["warnings"] {
  const diff = itemsDiff(items, total);
  return draft.warnings.filter(
    (w) => !(w.code === "items_total_mismatch" && diff === 0) && !(w.code === "item_unit_mismatch" && !items.some((it) => it.flagged))
  );
}

/** POST /api/v1/receipts に送る中身（ReceiptReview の保存と同じ形） */
export interface ReceiptSaveBody {
  account_id: string;
  category_id: string | null;
  transaction_date: string;
  total: number;
  merchant: string;
  items: { name: string; quantity: number | null; amount: number; category_id: string | null }[];
  model: string | null;
}

export type SaveCheck = { ok: true; body: ReceiptSaveBody } | { ok: false; message: string };

/**
 * 保存できるかを確かめて、送る中身を作る。確認画面の保存と同じ条件（店名・日付・合計・口座、明細の金額が整数の円）。
 * @param listAccountId 一覧の上で選んだ口座（行に口座が無いときに使う）
 * @param categoryOf 明細のカテゴリ（AI の案を利用者のカテゴリに当てはめる関数。画面から渡す）
 */
export function checkEntry(
  values: ReviewValues,
  model: string | null,
  listAccountId: string,
  categoryOf: (it: EditItem) => string | null
): SaveCheck {
  const account = values.accountId || listAccountId;
  if (!values.merchant.trim() || !values.date || !values.total || !account) {
    const missing = [
      !values.merchant.trim() && "店名",
      !values.date && "日付",
      !values.total && "合計",
      !account && "口座",
    ].filter(Boolean);
    return { ok: false, message: `${missing.join("・")}を入れてください` };
  }
  const total = Number(values.total);
  if (!Number.isInteger(total) || total < 1) return { ok: false, message: "合計は1円以上の整数で入れてください" };
  const saveItems = toSaveItems(values.items, categoryOf); // 未分類の明細は、サーバーが category_id（明細で未分類の分）を当てる
  if (!saveItems.ok) return { ok: false, message: saveItems.message };
  return {
    ok: true,
    body: {
      account_id: account,
      category_id: values.categoryId || null,
      transaction_date: values.date,
      total,
      merchant: values.merchant.trim(),
      items: saveItems.items,
      model,
    },
  };
}

/** 一覧の1行の要約 */
export interface EntrySummary {
  merchant: string;
  date: string;
  total: number | null;
  itemCount: number;
  warningCount: number;
}

export function summarizeEntry(e: BatchEntry): EntrySummary | null {
  if (!e.values || !e.draft) return null;
  const total = Number(e.values.total);
  return {
    merchant: e.values.merchant.trim(),
    date: e.values.date,
    total: e.values.total && Number.isFinite(total) ? total : null,
    itemCount: e.values.items.length,
    warningCount: activeWarnings(e.draft, e.values.items, e.values.total).length,
  };
}

/** 一覧の状態の数（進み具合・ボタンの文・最後のまとめに使う） */
export interface BatchCounts {
  all: number;
  /** 読み終わった（読めた・読めなかった・保存まで進んだ）枚数 */
  done: number;
  reading: boolean;
  /** 一覧に並ぶ（読めた）行 */
  listed: number;
  saved: number;
  savedTotal: number;
  failed: number;
}

export function countBatch(entries: BatchEntry[]): BatchCounts {
  const saved = entries.filter((e) => e.status === "saved");
  return {
    all: entries.length,
    done: entries.filter((e) => e.status !== "queued" && e.status !== "reading").length,
    reading: entries.some((e) => e.status === "queued" || e.status === "reading"),
    listed: entries.filter((e) => e.status === "read" || e.status === "save_failed" || e.status === "saving").length,
    saved: saved.length,
    savedTotal: saved.reduce((s, e) => s + (Number(e.values?.total) || 0), 0),
    failed: entries.filter((e) => e.status === "failed").length,
  };
}

/**
 * 読み取りの結果を行に入れる。対象外（外貨・レシートでない等）は「読めなかった写真」に回す
 * （一覧で保存できない行を並べるより、最後にまとめて「手入力する／捨てる」を選べる方が迷わない。選択 5 A）
 */
export function applyParsed(e: BatchEntry, draft: ReceiptDraft, model: string, image: Blob): BatchEntry {
  if (draft.status === "unsupported") {
    return {
      ...e,
      file: null,
      image,
      status: "failed",
      draft,
      model,
      error: draft.warnings.map((w) => w.message).join(" ") || "このレシートは読み取りの対象外です。",
      unsupported: true,
    };
  }
  const values = valuesFromDraft(draft);
  return { ...e, file: null, image, status: "read", draft, model, values, include: true, error: null, unsupported: false };
}
