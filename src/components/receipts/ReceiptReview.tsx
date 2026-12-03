/**
 * @file components/receipts/ReceiptReview.tsx
 * @description 読み取った下書きを確認・修正して保存する（設計書 B5・B6、テスト一覧 P8・W4）。
 * AI の結果は自動では保存しない。利用者が「保存」を押したときに、画面の値だけを POST /api/v1/receipts に送る。
 * 警告（読めない・合計が合わない等）は該当の欄の上にまとめて出す。対象外（外貨など）は保存させず手入力へ。
 * 明細ごとのカテゴリは AI の案を初期値にして選び直せる。保存するとカテゴリごとに取引が分かれる（mywork#229）。
 * 小計・消費税・合計が合ったときは、合計の欄の下にその式（内税／外税）を出す（app#42）。
 * 税率ごとの対象額・「内」印の品の税で照合したときはその式を出す（mywork#1508）。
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
import { errorMessage } from "@/lib/errors/api-error";

interface Props {
  draft: ReceiptDraft;
  model: string;
  onSaved: () => void;
  onRetake: () => void;
}

export function ReceiptReview({ draft, model, onSaved, onRetake }: Props) {
  const { accounts, loading: accountsLoading, createAccount } = useAccounts();
  const { categories } = useCategories("expense");
  const [merchant, setMerchant] = useState(draft.merchant ?? "");
  const [date, setDate] = useState(draft.date ?? "");
  const [total, setTotal] = useState(draft.total !== null ? String(draft.total) : "");
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 明細ごとに利用者が選び直したカテゴリ ID（選んでいない行は AI の案を利用者のカテゴリに当てはめた値）
  const [itemOverrides, setItemOverrides] = useState<Record<number, string | null>>({});
  const catOf = (i: number) => (i in itemOverrides ? itemOverrides[i] : matchCategoryId(draft.items[i].category, categories));
  const splitPreview =
    draft.items.length > 0 && Number(total) > 0
      ? splitByCategory(draft.items.map((it, i) => ({ amount: it.amount, categoryId: catOf(i) ?? (categoryId || null) })), Number(total))
      : [];
  const catName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? "未分類";
  // 小計・消費税・合計の照合の結果（app#42）。合わなかったときは上の警告で知らせるので、ここには出さない
  const taxNote = taxNoteOf(draft);

  // 口座が1つだけなら最初から選んでおく（よくある「財布」だけの人の手間を減らす）
  // 口座が 0 の人は口座の欄でその場で「財布（現金）」を作れる（mywork#1680 KUP1。手入力と同じ AccountField）
  const account = pickAccountId(accountId, accounts);

  if (draft.status === "unsupported") {
    return (
      <div className="space-y-3">
        <div className="rounded-xl bg-gray-100 p-4 text-sm text-gray-700" role="alert">
          {draft.warnings.map((w) => <p key={w.code}>{w.message}</p>)}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onRetake} className="flex-1 rounded-lg border border-gray-300 py-2 text-sm">撮り直す</button>
          <Link href="/entry" className="flex-1 rounded-lg bg-blue-600 py-2 text-center text-sm font-medium text-white">手入力する</Link>
        </div>
      </div>
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!merchant || !date || !total || !account) {
      setError("店名・日付・合計・口座を入力してください");
      return;
    }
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
          items: draft.items.map((it, i) => ({ name: it.name, quantity: it.quantity, amount: it.amount, category_id: catOf(i) })),
          model,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message ?? "保存に失敗しました");
      onSaved();
    } catch (err) {
      setError(errorMessage(err, "保存に失敗しました"));
    } finally {
      setSaving(false);
    }
  }

  const input = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
  const label = "block text-xs font-medium text-gray-700 mb-1";

  return (
    <form onSubmit={handleSave} className="space-y-4">
      {draft.warnings.length > 0 && (
        <ul className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 space-y-1" role="alert" aria-label="確認してほしい点">
          {draft.warnings.map((w) => <li key={w.code}>⚠️ {w.message}</li>)}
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

      {draft.items.length > 0 && (
        <div className="rounded-lg border border-gray-200 bg-white p-3 text-sm">
          <p className="text-gray-700">明細 {draft.items.length} 行{draft.taxAllocated ? "（外税を按分した税込の金額）" : ""}</p>
          <ul className="mt-2 divide-y divide-gray-100">
            {draft.items.map((it, i) => (
              <li key={i} className={`flex items-center gap-2 py-1.5 ${it.unitMismatch ? "bg-amber-50" : ""}`}>
                <span className="min-w-0 flex-1 truncate">
                  {it.unitMismatch && "⚠️ "}
                  {it.name}
                  {it.quantity && it.quantity > 1 ? ` ×${it.quantity}` : ""}
                </span>
                <span className="shrink-0">¥{it.amount.toLocaleString("ja-JP")}</span>
                <select
                  aria-label={`${it.name} のカテゴリ`}
                  className="w-24 shrink-0 rounded border border-gray-300 px-1 py-1 text-xs"
                  value={catOf(i) ?? ""}
                  onChange={(e) => setItemOverrides((prev) => ({ ...prev, [i]: e.target.value || null }))}
                >
                  <option value="">未分類</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </li>
            ))}
          </ul>
          {splitPreview.length > 1 && (
            <p className="mt-2 text-xs text-gray-600" aria-label="保存される取引">
              保存すると {splitPreview.map((p) => `${catName(p.categoryId)} ¥${p.amount.toLocaleString("ja-JP")}`).join(" / ")} の {splitPreview.length} 件に分けて登録します
            </p>
          )}
        </div>
      )}

      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</div>}

      <div className="flex gap-2">
        <button type="button" onClick={onRetake} className="flex-1 rounded-lg border border-gray-300 py-2 text-sm text-gray-600">撮り直す</button>
        {/* 口座の一覧を読み込み終わるまでは押せない（読み込み前に押すと「口座が無い」扱いになるため） */}
        <button type="submit" disabled={saving || accountsLoading} className="flex-1 rounded-lg bg-blue-600 py-2 text-sm font-medium text-white disabled:opacity-50">
          {saving ? "保存中…" : "保存"}
        </button>
      </div>
    </form>
  );
}

const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;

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
