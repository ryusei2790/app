/**
 * @file components/receipts/ReceiptCapture.tsx
 * @description レシートを撮る（選ぶ）→ ブラウザで縮小 → 読み取り API に送る（設計書 B1〜B3、テスト一覧 W4）。
 *
 * - `<input type="file" accept="image/*" capture="environment">` で iPhone・Android とも背面カメラが開く
 * - 送る前に長辺1,568px・JPEG に縮小（lib/image/compress.ts。位置情報などの EXIF も落ちる）
 * - 初回だけ「写真の送り先・保存しないこと」を見せて同意を取る（この端末に同意済みの印を残す）
 * - 読み取り中は「やめる」で取り消せる（取り消しは回数に数えない）
 * - 残り回数が0・全体の上限・AI の失敗のときは、理由と「手入力する」を出す
 * mywork#1680 ⑨ KUP14:
 *   - 読み取り中は、撮った写真と経った秒数・動く棒を出す（前は「読み取り中…（10秒ほど）」の文字だけ。KU30）
 *   - 上限の文に「いつ戻るか」、本人アカウントには回数の上限が無いと出す、失敗の文と「手入力する」を分ける（KU29。lib/receipt/usage-text.ts）
 * mywork#1703（選択 1 B）:
 *   - 「📷 撮る」は今のまま（capture 付き・1枚）。2つ目の入力欄「🖼 写真からまとめて選ぶ」を足す（multiple・capture なし）。
 *     capture を付けると multiple は無視されてカメラが開くため、入力欄を分ける。選んだ写真は親（ReceiptFlow）に渡すだけで、ここでは読まない
 */

"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { compressImage } from "@/lib/image/compress";
import type { ReceiptDraft } from "@/lib/receipt/schema";
import { errorMessage } from "@/lib/errors/api-error";
import { exhaustedText, quotaLine, type ReceiptUsageView } from "@/lib/receipt/usage-text";

const CONSENT_KEY = "receipt_consent_v1";

function hasConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === "1";
  } catch {
    return false;
  }
}

export interface ParseResult {
  draft: ReceiptDraft;
  model: string;
  /** 送った（縮小した）写真。確認画面で読み取り結果と見比べるためだけに、この端末の中で見せる（保存も再送もしない。KUP7） */
  image?: Blob;
}

interface Props {
  usage: ReceiptUsageView | null;
  onParsed: (result: ParseResult) => void;
  /** 写真ライブラリからまとめて選んだとき（mywork#1703）。無ければ「まとめて選ぶ」を出さない */
  onPickMany?: (files: File[]) => void;
}

export function ReceiptCapture({ usage, onParsed, onPickMany }: Props) {
  // 同意済みの印は localStorage にある。サーバーで描くときは「未同意」として描き、ブラウザで読み直す（表示のずれを防ぐ）
  const stored = useSyncExternalStore(() => () => undefined, hasConsent, () => false);
  const [justAgreed, setJustAgreed] = useState(false);
  const consented = stored || justAgreed;
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // 読み取り中に見せる写真（この端末の中だけ。送らない・保存しない）と経った秒数（KU30）
  const [preview, setPreview] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => {
      clearInterval(t);
      setElapsed(0);
    };
  }, [busy]);
  // 写真の URL は、次の写真に替わるか画面を離れるときに返す（メモリを残さない）
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function giveConsent() {
    try {
      localStorage.setItem(CONSENT_KEY, "1");
    } catch {
      // 保存できない環境（プライベートブラウズ等）では、この画面を開いている間だけ同意扱い
    }
    setJustAgreed(true);
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setPreview(URL.createObjectURL(file));
    setBusy(true);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      // 1. 縮小（失敗したら元のまま送らず止める。大きい写真をそのまま送らないため）
      const small = await compressImage(file);
      // 2. 送る
      const form = new FormData();
      form.set("image", small, "receipt.jpg");
      const res = await fetch("/api/v1/receipts/parse", { method: "POST", body: form, signal: ac.signal });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message ?? "読み取りに失敗しました");
      onParsed({ draft: json.data.draft, model: json.data.model, image: small });
    } catch (e) {
      if (ac.signal.aborted) setError("読み取りをやめました（回数は減っていません）。");
      else setError(errorMessage(e, "読み取りに失敗しました"));
    } finally {
      setBusy(false);
      setPreview(null);
      abortRef.current = null;
    }
  }

  if (!consented) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3 text-sm text-gray-800">
        <p className="font-semibold">レシート読み取りについて</p>
        <ul className="list-disc pl-5 space-y-1">
          {/* 送り先は本番の実態（2026-10-20 から Anthropic に直接）に合わせる（mywork#1680 ⑨ KP4・KF5。文面は本人の OK 後） */}
          <li>写真は読み取りのため AI の事業者（Anthropic、米国）に送られます。</li>
          {/* 事業者側の保持は Anthropic の説明（API は30日以内に消す）に合わせた（mywork#1729 K5。前は「事業者にも保存されません」で事実と合わなかった） */}
          <li>写真はこのアプリには保存されません（事業者は同社の規約に従い、受け取ってから30日以内に消します）。読み取った文字だけを、あなたが保存を押したときに記録します。</li>
          <li>{quotaLine(usage)}</li>
        </ul>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          上の内容に同意します
        </label>
        <button
          type="button"
          disabled={!agree}
          onClick={giveConsent}
          className="w-full rounded-lg bg-blue-600 py-2 font-medium text-white disabled:opacity-40"
        >
          同意して始める
        </button>
      </div>
    );
  }

  const exhausted = exhaustedText(usage);

  return (
    <div className="space-y-4">
      {usage && (
        <p className="text-xs text-gray-500" data-testid="receipt-remaining">
          {usage.unlimited
            ? "回数の上限なし（本人アカウント）"
            : usage.noDailyLimit
              ? `今月あと ${usage.month.remaining} 枚${usage.plan ? `（${usage.plan.label}）` : ""}`
              : `今日あと ${usage.day.remaining} 枚 ／ 今月あと ${usage.month.remaining} 枚`}
        </p>
      )}

      {exhausted ? (
        <div className="rounded-xl bg-gray-100 p-4 text-sm text-gray-700" data-testid="receipt-exhausted">
          <p>{exhausted}</p>
          <p className="mt-1">手入力なら今すぐ登録できます。</p>
          <Link href="/entry" className="mt-2 inline-flex items-center font-medium text-blue-600 underline">手入力する →</Link>
        </div>
      ) : busy ? (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-center space-y-3" role="status" data-testid="receipt-reading">
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element -- この端末の blob: URL なので next/image の最適化は使えない
            <img src={preview} alt="読み取り中のレシート" className="mx-auto max-h-48 rounded-lg object-contain opacity-80" />
          )}
          <p className="text-sm text-blue-800">
            読み取り中… <span className="tabular-nums" data-testid="receipt-elapsed">{elapsed}</span>秒（10秒ほどかかります）
          </p>
          {/* 秒数が分からないので、動いていることだけを見せる棒 */}
          <div className="h-1.5 overflow-hidden rounded-full bg-blue-100" aria-hidden>
            <div className="h-full w-1/3 animate-pulse rounded-full bg-blue-500" style={{ marginLeft: `${(elapsed * 22) % 67}%`, transition: "margin-left 1s linear" }} />
          </div>
          <button type="button" onClick={() => abortRef.current?.abort()} className="rounded-lg border border-gray-300 bg-white px-4 text-sm text-gray-700">
            やめる
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-gray-300 bg-white p-8 text-center hover:border-blue-400">
            <span className="text-3xl" aria-hidden>📷</span>
            <span className="text-sm font-medium text-gray-800">レシートを撮る・選ぶ（1枚）</span>
            <span className="text-xs text-gray-500">明るい所で、レシート全体が入るように</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              aria-label="レシートの写真"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
          </label>
          {onPickMany && (
            // capture を付けない入力欄。スマホでは写真ライブラリ（写真ピッカー）が開き、複数を選べる
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-gray-300 bg-white px-4 py-3 hover:border-blue-400">
              <span className="text-2xl" aria-hidden>🖼</span>
              <span className="flex-1">
                <span className="block text-sm font-medium text-gray-800">写真からまとめて選ぶ</span>
                <span className="block text-xs text-gray-500">撮っておいたレシートを10枚まで。全部読んでから一覧で確かめて保存します</span>
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                aria-label="レシート写真をまとめて選ぶ"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  // 同じ写真を選び直しても onChange が来るように空にしておく
                  e.target.value = "";
                  if (files.length > 0) onPickMany(files);
                }}
              />
            </label>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
          {/* 前は「…失敗しました手入力する」とくっついて読めた（KU29）→ 行を分ける */}
          <p>{error}</p>
          <Link href="/entry" className="mt-2 inline-flex items-center font-medium underline">手入力する →</Link>
        </div>
      )}
    </div>
  );
}
