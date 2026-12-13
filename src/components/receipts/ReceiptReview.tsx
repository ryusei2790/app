/**
 * @file components/receipts/ReceiptReview.tsx
 * @description 読み取った下書きを確認・修正して保存する（設計書 B5・B6、テスト一覧 P8・W4）。
 * AI の結果は自動では保存しない。利用者が「保存」を押したときに、画面の値だけを POST /api/v1/receipts に送る。
 * 警告（読めない・合計が合わない等）は該当の欄の上にまとめて出す。対象外（外貨など）は保存させず手入力へ。
 * 明細ごとのカテゴリは AI の案を初期値にして選び直せる。保存するとカテゴリごとに取引が分かれる（mywork#229）。
 * 小計・消費税・合計が合ったときは、合計の欄の下にその式（内税／外税）を出す（app#42）。
 * 税率ごとの対象額・「内」印の品の税で照合したときはその式を出す（mywork#1508）。
 *
 * mywork#1680 ⑤（KP1・KUP7）:
 *   - 明細の品名・金額を直せる。行を足す・消す。明細の合計と合計金額の差をその場で出す（lib/receipt/edit-items.ts）。
 *     今までは直せるのがカテゴリだけで、読み違いの差はいちばん大きいカテゴリに黙って寄せられていた（KF1）
 *   - 撮った写真を上に小さく出し、押すと大きくなる（読み取り結果と見比べる。写真はこの端末の中で見せるだけ）
 *   - 口座は前回保存に使ったものを選んでおく（無ければ、口座が1つならそれ。KU09）
 *   - 保存ボタンを画面の下に固定（長いレシートでも、開いたときから見える。KU17）。入力欄の文字は 16px
 *
 * mywork#1846（重複確認）:
 *   - 「保存」を押したら、保存の前に日付×合計で今のデータを照合する（lib/receipt/duplicates.ts）。
 *     同じものがもう入っていそうなら確認の板（DuplicateConfirm）を出し、「入れない」か「それでも入れる」を選んでもらう。
 *     照合に失敗したときは確認なしでそのまま保存する（照合は助言。保存を止めない）。保存 API・一覧の「この内容にする」は変えない
 *
 * mywork#1703（まとめて取り込み・選択 4 B）:
 *   - 一覧から1枚を開いて直すときにも使う。initial（前に直した中身）で始め、onConfirm があれば
 *     「保存」の代わりに「この内容にする」で中身を親に返す（このときは保存 API を呼ばない。保存は一覧の「まとめて保存」）
 *   - retakeLabel で「撮り直す」の文言を変える（一覧からは「一覧に戻る」）
 */

"use client";

import Link from "next/link";
import { useState } from "react";
import { useAccounts } from "@/hooks/useAccounts";
import { AccountField } from "@/components/transactions/AccountField";
import { pickAccountId } from "@/lib/transactions/edit";
import { useCategories } from "@/hooks/useCategories";
import type { ReceiptDraft } from "@/lib/receipt/schema";
import { matchCategoryId } from "@/lib/receipt/categories";
import { splitByCategory } from "@/lib/receipt/split";
import {
  addItem,
  diffMessage,
  itemsDiff,
  itemsFromDraft,
  parseItemAmount,
  removeItem,
  resolveCategory,
  toSaveItems,
  updateItem,
  type EditItem,
} from "@/lib/receipt/edit-items";
import { readLastAccountId, writeLastAccountId } from "@/lib/transactions/saved-note";
import { errorMessage } from "@/lib/errors/api-error";
import { activeWarnings, type ReviewValues } from "@/lib/receipt/batch";
import { candidateText, checkDuplicates, shortDateText, type DuplicateCandidate } from "@/lib/receipt/duplicates";
import { DuplicateConfirm } from "./DuplicateConfirm";

/** 保存できたときに親（ReceiptFlow）へ渡す中身。「〇〇 ¥1,234 を保存しました（食費 ¥1,000・日用品 ¥234）」に使う */
export interface ReceiptSaved {
  merchant: string;
  total: number;
  date: string;
  parts: { categoryName: string | null; amount: number }[];
}

interface Props {
  draft: ReceiptDraft;
  model: string;
  /** 撮った写真（blob: の URL）。無ければ写真の欄を出さない */
  imageUrl?: string | null;
  onSaved?: (saved: ReceiptSaved) => void;
  onRetake: () => void;
  /** 前に直した中身（一覧から開き直したとき）。無ければ下書きから始める */
  initial?: ReviewValues;
  /** 一覧で使うとき: 「この内容にする」で中身を返す（保存 API は呼ばない） */
  onConfirm?: (values: ReviewValues) => void;
  /** 口座の初期値（一覧の上で選んだ口座）。無ければ前回保存に使った口座 */
  defaultAccountId?: string;
  /** 「撮り直す」の文言（一覧からは「一覧に戻る」） */
  retakeLabel?: string;
}

const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;

export function ReceiptReview({
  draft,
  model,
  imageUrl = null,
  onSaved,
  onRetake,
  initial,
  onConfirm,
  defaultAccountId,
  retakeLabel = "撮り直す",
}: Props) {
  const { accounts, loading: accountsLoading, createAccount } = useAccounts();
  const { categories } = useCategories("expense");
  const [merchant, setMerchant] = useState(initial?.merchant ?? draft.merchant ?? "");
  const [date, setDate] = useState(initial?.date ?? draft.date ?? "");
  const [total, setTotal] = useState(initial?.total ?? (draft.total !== null ? String(draft.total) : ""));
  // 口座: 行で選び直した口座 → 一覧の口座 → 前回の口座（この端末に控えた ID）。口座の一覧に無ければ pickAccountId が外す
  const [accountId, setAccountId] = useState(() => initial?.accountId || defaultAccountId || readLastAccountId());
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [saving, setSaving] = useState(false);
  // 重複確認（mywork#1846）: 照合中・確認の板に出す候補・「入れない」を選んだ知らせ
  const [checking, setChecking] = useState(false);
  const [dups, setDups] = useState<DuplicateCandidate[] | null>(null);
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  // 明細（品名・金額・カテゴリを直せる形）。カテゴリは選び直すまで AI の案に従う（resolveCategory）
  const [items, setItems] = useState<EditItem[]>(() => initial?.items ?? itemsFromDraft(draft));
  const change = (next: EditItem[]) => setItems(next);
  const rowCategory = (it: EditItem) => resolveCategory(it, (c) => matchCategoryId(c, categories));

  // 明細のカテゴリが空の行は、画面で選んだ「明細で未分類の分」のカテゴリ（無ければ未分類）
  const catOf = (it: EditItem) => rowCategory(it) ?? (categoryId || null);
  const amounts = items.map((it) => ({ amount: parseItemAmount(it.amount) ?? 0, categoryId: catOf(it) }));
  const splitPreview = items.length > 0 && Number(total) > 0 ? splitByCategory(amounts, Number(total)) : [];
  const catName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? "未分類";
  const diff = itemsDiff(items, total);
  // 差を受け持つカテゴリ（明細が2つ以上のカテゴリに分かれるときだけ。split.ts と同じく明細の和がいちばん大きいもの）
  const largest = largestCategory(amounts);
  // 小計・消費税・合計の照合の結果（app#42）。合わなかったときは上の警告で知らせるので、ここには出さない
  const taxNote = taxNoteOf(draft);
  // 読み取り時の警告のうち、明細の差・単価の読み違いは、直したら消す（下の差の表示・行の ⚠️ がその場の状態を出す）。
  // 一覧の ⚠️ の数とずれないよう、決まりは lib/receipt/batch.ts の1か所
  const warnings = activeWarnings(draft, items, total);

  // 口座: 前回のもの → 口座が1つならそれ（mywork#1680 KUP1・KUP7）。口座が 0 なら欄でその場で「財布（現金）」を作れる
  const account = pickAccountId(accountId, accounts);

  if (draft.status === "unsupported") {
    return (
      <div className="space-y-3">
        <div className="rounded-xl bg-gray-100 p-4 text-sm text-gray-700" role="alert">
          {draft.warnings.map((w) => <p key={w.code}>{w.message}</p>)}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onRetake} className="flex-1 rounded-lg border border-gray-300 py-2 text-sm">{retakeLabel}</button>
          <Link href="/entry" className="flex-1 rounded-lg bg-blue-600 py-2 text-center text-sm font-medium text-white">手入力する</Link>
        </div>
      </div>
    );
  }

  /** 保存の前の検査。通れば保存する中身（明細）を返す。通らなければ画面にエラーを出して null */
  function validate() {
    if (!merchant || !date || !total || !account) {
      setError("店名・日付・合計・口座を入力してください");
      return null;
    }
    const saveItems = toSaveItems(items, rowCategory);
    if (!saveItems.ok) {
      setError(saveItems.message);
      return null;
    }
    return saveItems.items;
  }

  /** 保存 API を呼ぶ（照合を済ませた後、または「それでも入れる」から） */
  async function doSave() {
    setError(null);
    const saveItems = validate();
    if (!saveItems) return;
    setSaving(true);
    try {
      const res = await fetch("/api/v1/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account_id: account,
          category_id: categoryId || null,
          transaction_date: date,
          total: Number(total),
          merchant,
          items: saveItems,
          model,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message ?? "保存に失敗しました");
      writeLastAccountId(account);
      const txs = (json.data.transactions ?? []) as { amount: number; category: { name: string } | null }[];
      onSaved?.({
        merchant: merchant.trim(),
        total: Number(total),
        date,
        parts: txs.map((t) => ({ categoryName: t.category?.name ?? null, amount: Number(t.amount) })),
      });
    } catch (err) {
      setError(errorMessage(err, "保存に失敗しました"));
    } finally {
      setSaving(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDeclined(false);
    const saveItems = validate();
    if (!saveItems) return;
    if (onConfirm) {
      // 一覧の1枚: 中身を返すだけ。口座は一覧の口座と同じなら空にしておく（一覧で口座を変えたらそちらに従う）
      onConfirm({ merchant, date, total, accountId: account === defaultAccountId ? "" : account, categoryId, items });
      return;
    }
    // 保存の前に、同じものがもう入っていないか照合する（押すたびに照合し直す。失敗したら確認なしで保存）
    setChecking(true);
    const found = await checkDuplicates([
      { transaction_date: date, total: Number(total), merchant, items: saveItems.map((i) => ({ name: i.name, amount: i.amount })) },
    ]);
    setChecking(false);
    const candidates = found?.[0] ?? [];
    if (candidates.length > 0) {
      setDups(candidates);
      return;
    }
    await doSave();
  }

  // 入力欄の文字は 16px（text-base）。16px 未満だと iPhone の Safari が欄を押したときに画面を拡大する（KU21）
  const input = "w-full rounded-lg border border-gray-300 px-3 py-2 text-base";
  const label = "block text-xs font-medium text-gray-700 mb-1";

  return (
    <form onSubmit={handleSave} noValidate className="space-y-4">
      {imageUrl && (
        <div className="rounded-lg border border-gray-200 bg-white p-2">
          <button
            type="button"
            onClick={() => setPhotoOpen((v) => !v)}
            aria-expanded={photoOpen}
            aria-label={photoOpen ? "写真を小さくする" : "撮った写真を大きく見る"}
            className="block w-full"
          >
            {/* blob: の URL なので next/image の最適化は使えない（写真はこの端末の中だけ） */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageUrl}
              alt="撮ったレシートの写真"
              className={photoOpen ? "mx-auto w-full" : "mx-auto h-28 w-auto object-contain"}
            />
          </button>
          <p className="mt-1 text-center text-xs text-gray-500">
            {photoOpen ? "押すと小さくなります" : "押すと大きくなります。読み取りと見比べてください"}
          </p>
        </div>
      )}

      {warnings.length > 0 && (
        <ul className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 space-y-1" role="alert" aria-label="確認してほしい点">
          {warnings.map((w) => <li key={w.code}>⚠️ {w.message}</li>)}
        </ul>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="rc-merchant" className={label}>店名</label>
          <input id="rc-merchant" className={input} value={merchant} onChange={(e) => setMerchant(e.target.value)} />
        </div>
        <div>
          <label htmlFor="rc-date" className={label}>日付</label>
          <input id="rc-date" type="date" className={input} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label htmlFor="rc-total" className={label}>合計（円）</label>
          <input id="rc-total" type="number" inputMode="numeric" min="1" step="1" className={input} value={total} onChange={(e) => setTotal(e.target.value)} />
          {taxNote && <p className="mt-1 text-xs text-gray-600" aria-label="消費税の確認">{taxNote}</p>}
        </div>
        <AccountField
          id="rc-account"
          label="口座"
          value={account}
          onChange={setAccountId}
          accounts={accounts}
          loading={accountsLoading}
          createAccount={createAccount}
          selectClassName={input}
          labelClassName={label}
        />
        <div>
          <label htmlFor="rc-category" className={label}>カテゴリ（明細で未分類の分）</label>
          <select id="rc-category" className={input} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">未分類</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      </div>

      <section className="rounded-lg border border-gray-200 bg-white p-3 text-sm" aria-label="明細">
        <p className="text-gray-700">
          明細 {items.length} 行{draft.taxAllocated ? "（外税を按分した税込の金額）" : ""}。品名・金額も直せます
        </p>
        <ul className="mt-2 divide-y divide-gray-100">
          {items.map((it, i) => (
            <li key={it.key} className={`space-y-1.5 py-2 ${it.flagged ? "bg-amber-50" : ""}`}>
              <div className="flex items-center gap-2">
                {it.flagged && <span aria-label="読み違いの疑い">⚠️</span>}
                <input
                  aria-label={`${i + 1}行目の品名`}
                  className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1.5 text-base"
                  value={it.name}
                  placeholder="品名"
                  onChange={(e) => change(updateItem(items, it.key, { name: e.target.value }))}
                />
                {it.quantity && it.quantity > 1 ? <span className="shrink-0 text-xs text-gray-500">×{it.quantity}</span> : null}
                <button
                  type="button"
                  aria-label={`${i + 1}行目（${it.name || "品名なし"}）を消す`}
                  onClick={() => change(removeItem(items, it.key))}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-lg text-gray-500 hover:bg-red-50 hover:text-red-600"
                >
                  ×
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  aria-label={`${i + 1}行目の金額`}
                  type="text"
                  inputMode="numeric"
                  className="w-28 shrink-0 rounded border border-gray-300 px-2 py-1.5 text-right text-base"
                  value={it.amount}
                  placeholder="金額"
                  onChange={(e) => change(updateItem(items, it.key, { amount: e.target.value }))}
                />
                <select
                  aria-label={`${it.name || `${i + 1}行目`} のカテゴリ`}
                  className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1.5 text-base"
                  value={rowCategory(it) ?? ""}
                  onChange={(e) => change(updateItem(items, it.key, { categoryId: e.target.value || null }))}
                >
                  <option value="">未分類</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => change(addItem(items))}
          className="mt-2 min-h-11 w-full rounded-lg border border-dashed border-gray-300 text-sm text-gray-700 hover:bg-gray-50"
        >
          ＋ 行を足す
        </button>
        {diff !== null && (
          <p
            className={`mt-2 rounded p-2 text-xs ${diff === 0 ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-900"}`}
            aria-label="明細と合計の差"
          >
            明細の合計 {yen(Number(total) - diff)} ／ 合計 {yen(Number(total))}。{diffMessage(diff, largest ? catName(largest.categoryId) : null)}
          </p>
        )}
        {splitPreview.length > 1 && (
          <p className="mt-2 text-xs text-gray-600" aria-label="保存される取引">
            保存すると {splitPreview.map((p) => `${catName(p.categoryId)} ¥${p.amount.toLocaleString("ja-JP")}`).join(" / ")} の {splitPreview.length} 件に分けて登録します
          </p>
        )}
      </section>

      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</div>}
      {declined && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 space-y-1" role="status" data-testid="dup-declined">
          <p>保存しませんでした。同じものは収支一覧で確かめられます</p>
          <Link href="/transactions" className="inline-flex min-h-11 items-center font-medium underline">収支一覧へ</Link>
        </div>
      )}

      {/* 保存ボタンは画面の下に固定（長いレシートでも見える。KU17）。下のタブの上（main の中）に止まる */}
      <div className="sticky bottom-0 -mx-4 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        {diff !== null && diff !== 0 && (
          <p className="mb-2 text-xs text-amber-900" data-testid="sticky-diff">
            明細と合計の差 {yen(Math.abs(diff))}（{diff > 0 ? "明細が足りない" : "明細が多い"}）
          </p>
        )}
        <div className="flex gap-2">
          <button type="button" onClick={onRetake} className="min-h-11 flex-1 rounded-lg border border-gray-300 py-2 text-sm text-gray-600">{retakeLabel}</button>
          {/* 口座の一覧を読み込み終わるまでは押せない（読み込み前に押すと「口座が無い」扱いになるため） */}
          <button type="submit" disabled={saving || checking || accountsLoading} className="min-h-11 flex-1 rounded-lg bg-blue-600 py-2 text-sm font-medium text-white disabled:opacity-50">
            {checking ? "確かめています…" : saving ? "保存中…" : onConfirm ? "この内容にする" : "保存"}
          </button>
        </div>
      </div>
      {dups && (
        <DuplicateConfirm
          mode="single"
          dateText={shortDateText(date)}
          totalText={yen(Number(total))}
          lines={dups.map((c) => ({ text: candidateText(c), sameMerchant: c.sameMerchant, sameItems: c.sameItems, accountName: c.accountName }))}
          onDecline={() => {
            setDups(null);
            setDeclined(true);
          }}
          onProceed={() => {
            setDups(null);
            void doSave();
          }}
        />
      )}
    </form>
  );
}

/** 明細が2つ以上のカテゴリに分かれるとき、明細の和がいちばん大きいカテゴリ（split.ts が差を寄せる先）。1つなら null */
function largestCategory(amounts: { amount: number; categoryId: string | null }[]): { categoryId: string | null } | null {
  const sums = new Map<string | null, number>();
  for (const a of amounts) sums.set(a.categoryId, (sums.get(a.categoryId) ?? 0) + a.amount);
  if (sums.size <= 1) return null;
  const [categoryId] = [...sums].sort((x, y) => y[1] - x[1])[0];
  return { categoryId };
}

/** 合計の欄の下に出す照合の式。合わなかったとき・照合できないときは null（警告で知らせる） */
function taxNoteOf(draft: ReceiptDraft): string | null {
  const { subtotal, total, taxTotal } = draft;
  if (subtotal === null || total === null) return null;
  if (draft.taxCheck === "exclusive") {
    if (draft.taxBasis === "by_rate") {
      const parts = draft.rateTotals.map((r) => `${r.rate}%対象 ${yen(r.amount)}`).join(" ＋ ");
      return `外税: ${parts} ＝ 合計 ${yen(total)}（税込の合計を登録）`;
    }
    if (draft.taxBasis === "inner_mixed") {
      const added = total - subtotal;
      return `外税: 小計 ${yen(subtotal)} ＋ 税 ${yen(added)} ＝ 合計 ${yen(total)}（消費税 ${yen(taxTotal)} のうち ${yen(taxTotal - added)} は「内」の品に含まれる分）`;
    }
    return `外税: 小計 ${yen(subtotal)} ＋ 消費税 ${yen(taxTotal)} ＝ 合計 ${yen(total)}（税込の合計を登録）`;
  }
  if (draft.taxCheck === "inclusive" && !draft.warnings.some((w) => w.code === "total_looks_like_subtotal")) {
    return `内税: 小計と合計が一致（${yen(total)}${taxTotal > 0 ? `・うち消費税 ${yen(taxTotal)}` : ""}）`;
  }
  return null;
}
