/**
 * @file components/settings/PlanPanel.tsx
 * @description 設定の「プラン」タブ（mywork#1729 K9）。いまのプラン・申し込み・途中で上げる・お支払いの管理。
 *   中身は GET /api/v1/billing（lib/billing/billing-service.ts の BillingView）。
 *   申し込みの料金の説明（最初の3か月は月300円 → 4か月目から自動で月500円）は、押す前のこの画面と
 *   Stripe の決済画面の両方に出す（本人の決定 K10 ②「申し込み画面に明記」。最終確認画面の決まりの本体は K11）。
 *   (d) #1835・K11: 申し込むボタンは先に「申し込みの内容の確認」の段（confirmRows）を開き、そこで決済の画面へ進む（特商法 12条の6）。
 *   プランが変わるのは Webhook（申し込み）か、上げる API の返り値だけ。決済から戻った直後は数秒待って読み直す。
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "@/lib/errors/api-error";
import { DATE_NOTE, PRICE_HEADLINE, confirmRows } from "@/lib/billing/confirm-copy";

interface PlanInfo { id: string; label: string; priceYen: number; receiptMonth: number }
interface BillingView {
  enabled: boolean;
  kind: "owner" | "plan" | "none";
  plan: PlanInfo | null;
  status: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  canManage: boolean;
  choices: { id: string; label: string; notice: string }[];
  upgrades: PlanInfo[];
}

const yen = (n: number) => `月${n.toLocaleString("ja-JP")}円`;
const dateJa = (iso: string) => new Date(iso).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric" });

/** 申し込みの選択肢の見出し（はじめの3か月は値段が2段なので分けて書く） */
function choiceTitle(id: string, label: string) {
  if (id === "intro") return `${label}：${PRICE_HEADLINE}`;
  if (id === "standard") return `${label}：月500円（税込・レシート月60枚）`;
  if (id === "large") return `${label}：月1,200円（税込・レシート月150枚）`;
  return label;
}

export function PlanPanel() {
  const [view, setView] = useState<BillingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 申し込みの内容を確認中のプラン（null なら選択肢の一覧） */
  const [confirming, setConfirming] = useState<"intro" | "standard" | "large" | null>(null);
  const confirmRef = useRef<HTMLElement | null>(null);

  // 確認の段を出したら、その段の頭までスクロールする
  useEffect(() => {
    if (confirming) confirmRef.current?.scrollIntoView?.({ block: "start" });
  }, [confirming]);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/billing");
      if (!res.ok) throw new Error(await apiErrorMessage(res, "プランを読み込めませんでした"));
      setView((await res.json()).data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "プランを読み込めませんでした");
    }
  }, []);

  useEffect(() => {
    // 決済から戻った直後は、Webhook が契約を書くまで少し待って読み直す（?billing=success）
    const back = new URLSearchParams(window.location.search).get("billing");
    void Promise.resolve().then(load);
    if (back === "success") {
      void Promise.resolve().then(() => setMessage("お申し込みを受け付けました。プランの反映に数秒かかることがあります。"));
      const t = setTimeout(load, 3000);
      return () => clearTimeout(t);
    }
  }, [load]);

  /** 決済画面・お支払いの管理へ（URL は Stripe が作る。押したあとは Stripe の画面に移る） */
  async function go(path: string, body?: unknown) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "開けませんでした"));
      window.location.assign((await res.json()).data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "開けませんでした");
      setBusy(false);
    }
  }

  async function upgrade(p: PlanInfo) {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const res = await fetch("/api/v1/billing/upgrade", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: p.id }) });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "プランを上げられませんでした"));
      setMessage(`${p.label}に上げました。今月からレシート月${p.receiptMonth}枚まで読めます。`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "プランを上げられませんでした");
    } finally {
      setBusy(false);
    }
  }

  if (!view) return error ? <p className="text-sm text-red-600" role="alert">{error}</p> : <p className="text-sm text-gray-500">読み込み中…</p>;

  return (
    <div className="space-y-4 text-sm text-gray-800" data-testid="plan-panel">
      {message && <p className="rounded-lg bg-green-50 p-3 text-green-800" role="status">{message}</p>}
      {error && <p className="rounded-lg bg-red-50 p-3 text-red-700" role="alert">{error}</p>}

      {/* いまのプラン */}
      <section className="rounded-xl border border-gray-200 bg-white p-4 space-y-1">
        <h3 className="text-xs font-semibold text-gray-500">いまのプラン</h3>
        <p data-testid="plan-name" className="text-base font-bold">
          {view.kind === "owner" ? "本人アカウント（上限なし）" : view.plan ? `${view.plan.label}（${view.plan.id === "intro" ? "月300円" : yen(view.plan.priceYen)}）` : "契約なし"}
        </p>
        {view.plan && <p className="text-xs text-gray-600">レシートの読み取りは月{view.plan.receiptMonth}枚まで。</p>}
        {view.plan?.id === "intro" && <p className="text-xs text-gray-600">最初の3か月が過ぎると、何もしなければ自動で月500円（レシート月60枚）の60枚プランに移ります。</p>}
        {view.cancelAtPeriodEnd && view.currentPeriodEnd && (
          <p className="text-xs text-amber-700">解約の手続き済みです。{dateJa(view.currentPeriodEnd)}まで使えます。</p>
        )}
        {view.status === "past_due" && <p className="text-xs text-amber-700">お支払いが確認できていません。「お支払いの管理」からカードを確かめてください。</p>}
      </section>

      {!view.enabled && view.kind !== "owner" && <p className="text-xs text-gray-500">プランの申し込みは準備中です。</p>}

      {/* 申し込み（契約が無い人）: 先に確認の段、そのあと決済の画面へ */}
      {view.choices.length > 0 && confirming && (
        <section ref={confirmRef} data-testid="confirm-panel" className="space-y-3 rounded-xl border border-gray-300 bg-white p-4">
          <h3 className="text-base font-bold">申し込みの内容の確認</h3>
          <p className="text-xs leading-relaxed text-gray-600">次の画面（Stripe の決済の画面）でカードを入れて申し込みを確定します。同じ内容を決済の画面のボタンの近くにも出します。</p>
          <dl className="space-y-2">
            {confirmRows(confirming, new Date()).map((r) => (
              <div
                key={r.key}
                data-testid={"confirm-" + r.key}
                className={r.key === "switch" || r.key === "year" ? "rounded-lg border border-gray-400 p-2 font-semibold" : "p-2"}
              >
                <dt className="text-xs text-gray-500">{r.label}</dt>
                <dd className="leading-relaxed">{r.text}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-gray-500">{DATE_NOTE}</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => go("/api/v1/billing/checkout", { plan: confirming })}
            className="min-h-11 w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            カードを登録して申し込む（決済の画面へ）
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirming(null)}
            className="min-h-11 w-full rounded-lg border border-gray-400 px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-50"
          >
            選び直す
          </button>
        </section>
      )}
      {view.choices.length > 0 && !confirming && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">プランを申し込む</h3>
          {view.choices.map((c) => (
            <div key={c.id} className="rounded-xl border border-gray-200 bg-white p-4 space-y-2">
              <p className="font-semibold">{choiceTitle(c.id, c.label)}</p>
              <p className="text-xs leading-relaxed text-gray-600" data-testid={`notice-${c.id}`}>{c.notice}</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirming(c.id as "intro" | "standard" | "large")}
                className="min-h-11 w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {c.label}の申し込み内容を確かめる
              </button>
            </div>
          ))}
        </section>
      )}

      {/* 途中で上げる */}
      {view.upgrades.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">プランを上げる</h3>
          <p className="text-xs text-gray-600">
            上げた日から、今月もその枚数まで読めます。150枚プランへは今の期間の残りの差額をその場でお支払いいただき、次の請求から新しい値段です。
            はじめの3か月から60枚プランへは、次の請求から月500円です。
          </p>
          {view.upgrades.map((u) => (
            <button
              key={u.id}
              type="button"
              disabled={busy}
              onClick={() => upgrade(u)}
              className="w-full rounded-lg border border-blue-600 px-4 py-2 text-sm font-semibold text-blue-700 disabled:opacity-50"
            >
              {u.label}（{yen(u.priceYen)}・レシート月{u.receiptMonth}枚）に上げる
            </button>
          ))}
        </section>
      )}

      {/* お支払いの管理（カード・解約・請求書） */}
      {view.canManage && (
        <section className="space-y-1">
          <button type="button" disabled={busy} onClick={() => go("/api/v1/billing/portal")} className="text-sm text-blue-600 underline disabled:opacity-50">
            お支払いの管理（カードの変更・解約・請求書）
          </button>
          <p className="text-xs text-gray-500">解約すると次の更新日からのお支払いが止まり、支払い済みの期間の終わりまで使えます。日割りの返金はありません。</p>
        </section>
      )}
    </div>
  );
}
