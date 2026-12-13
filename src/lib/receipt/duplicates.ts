/**
 * @file lib/receipt/duplicates.ts
 * @description レシートを保存する前の「同じものがもう入っていないか」の確認で使う純粋な関数と、画面から呼ぶ照合（mywork#1846）。
 *
 * 見分け方（migration なし。画像は保存していないので使わない）:
 *   入れようとしているレシートの「日付 × 合計」で、利用者自身の今のデータを探す。
 *   A. 同じレシート（receipts） / B. 同じ支出（手入力・CSV・定期・AI 接続の取引） / C. まとめて取り込みの同じ一覧の中
 *   店名・明細は「当たったか」には使わず、強さの印（sameMerchant・sameItems）にだけ使う（AI の店名の読みは揺れるため）。
 * 照合は助言であって、自動で消したり弾いたりはしない。入れるかどうかは利用者が選ぶ。
 */

/** 照合に送る1枚分（保存しようとしている中身） */
export interface DuplicateCheckBody {
  transaction_date: string;
  total: number;
  merchant?: string;
  items?: { name: string; amount: number }[];
}

/** もう入っているかもしれないもの（API が返す1件） */
export interface DuplicateCandidate {
  kind: "receipt" | "transaction";
  /** A はレシートにぶら下がる取引の id */
  transactionId: string;
  /** YYYY-MM-DD */
  date: string;
  /** A は total、B は amount */
  amount: number;
  /** A は店名（merchant）、B はメモ（note）。無ければ "" */
  label: string;
  /** A は "receipt"、B は transactions.source */
  source: string;
  accountName: string | null;
  /** ISO。画面では「12/3 21:04 に登録」 */
  createdAt: string;
  /** A だけ。明細の行数 */
  itemCount: number | null;
  sameMerchant: boolean;
  /** A だけ。B は常に false */
  sameItems: boolean;
}

/** 候補を並べて残す最大数（1枚につき） */
export const MAX_CANDIDATES = 3;

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;

/**
 * 店名の比較用の形にする。全角・半角をそろえ（NFKC）、小文字にし、空白と記号を除く。
 * ただしカタカナの長音「ー」は店名の一部なので除かない（「コンビニ」と「コンビ二」を混ぜないため）。
 */
export function normalizeMerchant(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s・\-‐‑‒–—―−()「」『』.,、。/]/g, "");
}

/** 店名が「どちらかがどちらかを含む」か。空（正規化後）ならいつも false */
export function merchantsMatch(a: string, b: string): boolean {
  const x = normalizeMerchant(a);
  const y = normalizeMerchant(b);
  if (!x || !y) return false;
  return x.includes(y) || y.includes(x);
}

/** 明細が同じか: 両方1行以上・行数が同じ・（正規化した品名, 金額）の組の多重集合が同じ（順不同） */
export function itemsMatch(a: { name: string; amount: number }[], b: { name: string; amount: number }[]): boolean {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return false;
  const key = (it: { name: string; amount: number }) => `${normalizeMerchant(it.name)}\u0000${it.amount}`;
  const left = a.map(key).sort();
  const right = b.map(key).sort();
  return left.every((k, i) => k === right[i]);
}

/**
 * 候補を並べて3件までにする。A（レシート）→ B（取引）、その中で印（明細も同じ・店名も同じ）の多いものを先、
 * 同じなら登録の新しい順。
 */
export function rankCandidates(list: DuplicateCandidate[]): DuplicateCandidate[] {
  const score = (c: DuplicateCandidate) => (c.sameItems ? 2 : 0) + (c.sameMerchant ? 1 : 0);
  return [...list]
    .sort((p, q) => {
      if (p.kind !== q.kind) return p.kind === "receipt" ? -1 : 1;
      if (score(p) !== score(q)) return score(q) - score(p);
      return q.createdAt.localeCompare(p.createdAt);
    })
    .slice(0, MAX_CANDIDATES);
}

/**
 * まとめて取り込みの一覧の中の重なり（C）。
 * 後の行の id → 同じ日付×合計の「最初の」前の行の id。前の行には付けない（3行同じなら後ろの2行が最初の行を指す）。
 */
export function findInBatchDuplicates(rows: { id: number; date: string; total: number }[]): Map<number, number> {
  const first = new Map<string, number>();
  const result = new Map<number, number>();
  for (const r of rows) {
    const k = `${r.date}|${r.total}`;
    const prev = first.get(k);
    if (prev === undefined) first.set(k, r.id);
    else result.set(r.id, prev);
  }
  return result;
}

/** 取引の source を画面の言葉にする */
export function sourceLabel(source: string): string {
  switch (source) {
    case "receipt":
      return "レシート";
    case "manual":
      return "手入力";
    case "csv":
      return "CSV";
    case "auto":
      return "定期";
    case "api":
      return "AI 接続";
    default:
      return source;
  }
}

/** "YYYY-MM-DD" → 「12/3」 */
export function shortDateText(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

/** ISO の瞬間 → JST の「12/3 21:04」（サーバーの TZ に左右されない） */
export function jstDateTimeText(iso: string): string {
  const t = new Date(new Date(iso).getTime() + JST_OFFSET_MS);
  if (Number.isNaN(t.getTime())) return "";
  const hh = String(t.getUTCHours()).padStart(2, "0");
  const mm = String(t.getUTCMinutes()).padStart(2, "0");
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${hh}:${mm}`;
}

/** 候補1件の説明。例「12/3 セブン-イレブン ¥1,234（レシート・12/3 21:04 に登録）」 */
export function candidateText(c: DuplicateCandidate): string {
  const parts = [shortDateText(c.date), c.label.trim(), yen(c.amount)].filter((p) => p !== "");
  return `${parts.join(" ")}（${sourceLabel(c.source)}・${jstDateTimeText(c.createdAt)} に登録）`;
}

/**
 * 照合の API を呼ぶ（画面から）。結果は送った順の候補の配列。
 * 失敗（ネットワーク・500・形が違う）は null を返す＝確認を出さずにそのまま保存へ進む（照合は助言。保存を止めない）。
 */
export async function checkDuplicates(bodies: DuplicateCheckBody[]): Promise<DuplicateCandidate[][] | null> {
  try {
    const res = await fetch("/api/v1/receipts/duplicates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receipts: bodies }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { results?: { index: number; candidates: DuplicateCandidate[] }[] } };
    const results = json.data?.results;
    if (!Array.isArray(results)) return null;
    const out: DuplicateCandidate[][] = bodies.map(() => []);
    for (const r of results) if (r.index >= 0 && r.index < out.length && Array.isArray(r.candidates)) out[r.index] = r.candidates;
    return out;
  } catch {
    return null;
  }
}
