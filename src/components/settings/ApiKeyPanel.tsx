/**
 * @file components/settings/ApiKeyPanel.tsx
 * @description 設定の「AI との接続」タブの下に出す API キーの欄（mywork#1863 段2）。
 *   1. 名前を付けて鍵を発行する（読むだけの鍵。使えるのは API_PLAN_IDS のプランと本人だけ）
 *   2. 発行した直後だけ、平文の鍵を見せる。閉じる・タブを移ると二度と見られない（state だけに持ち、localStorage などには入れない）
 *   3. 鍵の一覧（名前・先頭の印・作った日・最後に使った日）と、2段の「失効」
 * 中身は /api/v1/api-keys（画面専用・Cookie のログインだけ）。使えない人にはフォームを出さずプランへ案内する。
 */

"use client";

import { useCallback, useEffect, useState } from "react";
import { API_PLAN_IDS, PLANS } from "@/lib/billing/plans";
import { apiErrorMessage } from "@/lib/errors/api-error";

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

/** 発行した直後だけ持つ平文の鍵 */
interface Issued {
  name: string;
  key: string;
}

const planLabel = API_PLAN_IDS.map((id) => PLANS[id].label).join("・");
const dateJa = (iso: string) => new Date(iso).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" });

/** @param onOpenPlan 「プラン」のタブを開く（使えないプランの人への案内。SettingsView が渡す） */
export function ApiKeyPanel({ onOpenPlan }: { onOpenPlan?: () => void }) {
  const [keys, setKeys] = useState<ApiKeyRow[] | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [name, setName] = useState("");
  const [issued, setIssued] = useState<Issued | null>(null);
  const [copied, setCopied] = useState(false);
  /** 失効の確認中の鍵 id（1回目の押下で確認、2回目で失効） */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** 一覧を読んで画面に反映する（setState は await の後＝effect の中で同期的に呼ばない） */
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/api-keys");
      if (!res.ok) throw new Error(await apiErrorMessage(res, "API キーの一覧を読めませんでした"));
      const json = await res.json();
      setKeys(json.data);
      setAllowed(json.meta?.api_allowed === true);
      setError(null);
    } catch (e) {
      setKeys([]);
      setAllowed(false);
      setError(e instanceof Error ? e.message : "API キーの一覧を読めませんでした");
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function issue(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/v1/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "発行できませんでした"));
      const json = await res.json();
      setIssued({ name: json.data.name, key: json.data.key });
      setCopied(false);
      setName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "発行できませんでした");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.key);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // クリップボードが使えない環境では、表示された鍵を手で選んでもらう
    }
  }

  async function revoke(id: string) {
    if (confirming !== id) {
      setConfirming(id);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/api-keys/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "失効できませんでした"));
      setError(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "失効できませんでした");
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  return (
    <section aria-labelledby="api-keys-heading" className="mt-8 space-y-3 border-t border-gray-200 pt-5">
      <div>
        <h3 id="api-keys-heading" className="text-base font-bold text-gray-900">
          API キー（自作の道具から読む）
        </h3>
        <p className="mt-1 text-sm text-gray-700">
          家計簿のデータを、自分のスクリプトやショートカットから読み取れます（読むだけ）。使い方は{" "}
          <a href="/docs/api" className="text-blue-600 underline hover:text-blue-700">
            /docs/api
          </a>
          。
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}

      {allowed === false && keys !== null && (
        <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
          <p>API キーは{planLabel}で使えます。</p>
          {onOpenPlan && (
            <button type="button" onClick={onOpenPlan} className="font-medium text-blue-600 underline hover:text-blue-700">
              プランを見る
            </button>
          )}
        </div>
      )}

      {allowed === true && (
        <form onSubmit={issue} className="flex gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={50}
            required
            aria-label="API キーの名前"
            placeholder="名前（例: ショートカット用）"
            className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900"
          />
          <button
            type="submit"
            disabled={busy || name.trim() === ""}
            className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            発行
          </button>
        </form>
      )}

      {issued && (
        <div role="status" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
          <p className="text-sm font-medium text-amber-900">「{issued.name}」の鍵を発行しました</p>
          <p className="text-xs text-amber-900">この画面を閉じると二度と表示されません。いまコピーしてください。人に見せないでください。</p>
          <div className="flex gap-2">
            <input
              readOnly
              value={issued.key}
              aria-label="発行した API キー"
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 py-2 font-mono text-xs text-gray-800"
            />
            <button type="button" onClick={copy} className="shrink-0 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700">
              {copied ? "コピーしました" : "コピー"}
            </button>
          </div>
          <button type="button" onClick={() => setIssued(null)} className="text-sm font-medium text-gray-700 underline hover:text-gray-900">
            コピーしたので閉じる
          </button>
        </div>
      )}

      {keys === null ? (
        <p className="text-sm text-gray-500">読み込み中…</p>
      ) : keys.length === 0 ? (
        allowed ? <p className="text-sm text-gray-500">まだ鍵はありません。</p> : null
      ) : (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          {keys.map((k) => {
            const revoked = k.revoked_at !== null;
            return (
              <li key={k.id} className="flex items-center justify-between gap-3 p-3">
                <div className={`min-w-0 ${revoked ? "text-gray-400" : ""}`}>
                  <p className={`truncate text-sm font-medium ${revoked ? "text-gray-400" : "text-gray-900"}`}>{k.name}</p>
                  <p className="break-all font-mono text-xs">kbk_{k.prefix}…</p>
                  <p className="text-xs">
                    {dateJa(k.created_at)} に作成・最後に使った日: {k.last_used_at ? dateJa(k.last_used_at) : "まだ"}
                  </p>
                </div>
                {revoked ? (
                  <span className="shrink-0 rounded-lg bg-gray-100 px-3 py-1.5 text-sm text-gray-500">失効</span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => revoke(k.id)}
                    className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${
                      confirming === k.id ? "bg-red-600 text-white hover:bg-red-700" : "border border-gray-300 text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    {confirming === k.id ? "本当に失効する" : "失効"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
