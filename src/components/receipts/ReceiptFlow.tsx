/**
 * @file components/receipts/ReceiptFlow.tsx
 * @description レシート画面の流れ（撮る → 確認・修正 → 保存）をまとめる（テスト一覧 W4）。
 * 残り回数（GET /api/v1/usage）を最初と保存のたびに読み直す。
 *
 * mywork#1680 ⑤:
 *   - 撮った写真（縮小したもの）を確認画面に渡すため、ブラウザの中だけの URL（blob:）を作る。
 *     撮り直す・続けて読む・画面を離れるときに捨てる（URL.revokeObjectURL）。写真はどこにも保存・送信しない（KUP7）
 *   - 保存の後は「〇〇 ¥1,234 を保存しました（食費 ¥1,000・日用品 ¥234）。12月の支出 ¥76,544」と出す（KU10）
 */

"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ReceiptCapture, type ParseResult } from "./ReceiptCapture";
import { ReceiptReview, type ReceiptSaved } from "./ReceiptReview";
import { fetchMonthSummary, monthTotalMessage } from "@/lib/transactions/saved-note";

type Usage = { day: { remaining: number }; month: { remaining: number }; available: boolean; unlimited?: boolean };

const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;

export function ReceiptFlow() {
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ message: string; total: string | null } | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [reload, setReload] = useState(0);
  // 画面を離れるときに捨てる URL（effect の後始末から今の値を読むため ref にも持つ）
  const imageUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/v1/usage")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && j && setUsage(j.data))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [reload]);

  useEffect(() => () => {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
  }, []);

  /** 写真の URL を差し替える（前のものは捨てる） */
  function setImage(blob: Blob | undefined) {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    const url = blob ? URL.createObjectURL(blob) : null;
    imageUrlRef.current = url;
    setImageUrl(url);
  }

  const restart = () => {
    setParsed(null);
    setImage(undefined);
    setSaved(null);
    setReload((n) => n + 1);
  };

  async function handleSaved(r: ReceiptSaved) {
    const parts = r.parts.length > 1 ? `（${r.parts.map((p) => `${p.categoryName ?? "未分類"} ${yen(p.amount)}`).join("・")}）` : r.parts[0]?.categoryName ? `（${r.parts[0].categoryName}）` : "";
    setSaved({ message: `${r.merchant} ${yen(r.total)} を保存しました${parts}`, total: null });
    setImage(undefined);
    const total = monthTotalMessage({ type: "expense", date: r.date }, await fetchMonthSummary(r.date));
    setSaved((cur) => (cur ? { ...cur, total } : cur));
  }

  return (
    <div className="mx-auto max-w-xl p-4 sm:p-6 space-y-4">
      <h2 className="text-xl font-bold text-gray-900">レシートで登録</h2>

      {saved ? (
        <div className="rounded-xl bg-green-50 p-4 text-sm text-green-800 space-y-3" role="status">
          <p className="font-medium">{saved.message}</p>
          {saved.total && <p data-testid="saved-month-total">{saved.total}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={restart} className="min-h-11 flex-1 rounded-lg border border-green-300 py-2">続けて読む</button>
            <Link href="/transactions" className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-green-600 py-2 text-center font-medium text-white">収支一覧へ</Link>
          </div>
        </div>
      ) : parsed ? (
        <ReceiptReview draft={parsed.draft} model={parsed.model} imageUrl={imageUrl} onSaved={handleSaved} onRetake={restart} />
      ) : (
        <ReceiptCapture
          usage={usage}
          onParsed={(r) => {
            setParsed(r);
            setImage(r.image);
            setReload((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
