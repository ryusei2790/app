/**
 * @file components/receipts/ReceiptBatch.tsx
 * @description 写真ライブラリから選んだ複数のレシートを、先に全部読んで一覧で確かめ、まとめて保存する画面
 * （mywork#1703。本人の選択 4 B・5 A。状態と判定は lib/receipt/batch.ts）。
 *
 * 流れ:
 *   1. 読む: 選んだ写真を1枚ずつ縮小して読み取り API に送る（同時に2枚まで）。進み具合 n/N と「やめる」
 *   2. 一覧: 読めた写真を1枚1行で並べる（写真・店名・日付・合計・⚠️・保存する✓）。行を押すと今の確認画面で直せる
 *   3. 読めなかった写真: 一覧の最後にまとめて「もう一度読む／手入力する／捨てる」（選択 5 A）
 *   4. まとめて保存: ✓の付いた行を、今の保存 API で1件ずつ保存。失敗した行は理由を出して一覧に残す
 *
 * mywork#1846（重複確認）: 「まとめて保存」の前に、✓の行を日付×合計で今のデータ（API 1回）と一覧の中で照合する。
 * 当たりがあれば確認の板（DuplicateConfirm・まとめての形）を出し、「重なりそうな行を外して保存」「全部保存」「やめる」を選んでもらう。
 * 当たった行には「⚠️ 同じものがあるかも」の印を出す（印は state の Map。lib/receipt/batch.ts の型は変えない）。照合に失敗したら確認なしで保存する。
 *
 * 写真はこの端末の中だけで見せる（blob: URL）。行を捨てる・画面を離れるときに URL を返す。
 * 画面を離れたら読み取り中の分を取り消す（取り消しは回数に数えない）。サーバー・DB・回数の上限は変えない。
 */

"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { compressImage } from "@/lib/image/compress";
import { errorMessage } from "@/lib/errors/api-error";
import { useAccounts } from "@/hooks/useAccounts";
import { useCategories } from "@/hooks/useCategories";
import { AccountField } from "@/components/transactions/AccountField";
import { pickAccountId } from "@/lib/transactions/edit";
import { fetchMonthSummary, monthTotalMessage, readLastAccountId, writeLastAccountId } from "@/lib/transactions/saved-note";
import { matchCategoryId } from "@/lib/receipt/categories";
import { resolveCategory, type EditItem } from "@/lib/receipt/edit-items";
import {
  applyParsed,
  checkEntry,
  countBatch,
  createEntries,
  emptyDraft,
  nextToRead,
  summarizeEntry,
  updateEntry,
  type BatchEntry,
  type ReceiptSaveBody,
  type ReviewValues,
} from "@/lib/receipt/batch";
import { candidateText, checkDuplicates, findInBatchDuplicates, shortDateText } from "@/lib/receipt/duplicates";
import { ReceiptReview } from "./ReceiptReview";
import { DuplicateConfirm, type DuplicateHit } from "./DuplicateConfirm";

interface Props {
  /** 読む写真（10枚・残り回数で切ったあと） */
  files: File[];
  /** 切ったときに知らせる文（capBatch） */
  capMessage: string | null;
  /** 本人アカウント（回数の上限なし）。「読んだ分は回数に数えます」の注意を出さない */
  unlimited: boolean;
  /** 読み取りのたびに残り回数を読み直してもらう */
  onUsageChanged: () => void;
  /** 「続けて読む」: 最初の画面に戻る */
  onRestart: () => void;
}

const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;
/** 一覧の日付は短く「12/3」 */
const shortDate = (d: string) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : "日付なし");

/** 画面で開いている1枚（直す・手入力する） */
type Editing = { id: number; manual: boolean } | null;

export function ReceiptBatch({ files, capMessage, unlimited, onUsageChanged, onRestart }: Props) {
  const [entries, setEntries] = useState<BatchEntry[]>(() => createEntries(files));
  // 読み取りの関数（非同期）から今の行を読むための写し。描く途中では書かず、描いたあとにそろえる
  const entriesRef = useRef(entries);
  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);
  const [editing, setEditing] = useState<Editing>(null);
  const [savingAll, setSavingAll] = useState(false);
  // 重複確認（mywork#1846）: 照合中・確認の板に出す当たり・行ごとの印（entry id → 文・外したか）
  const [checkingDup, setCheckingDup] = useState(false);
  const [dupConfirm, setDupConfirm] = useState<{ hits: DuplicateHit[]; hitIds: number[]; rows: BatchEntry[] } | null>(null);
  const [dupMarks, setDupMarks] = useState<Map<number, { text: string; excluded: boolean }>>(new Map());
  const [saved, setSaved] = useState<{ message: string; total: string | null } | null>(null);
  const { accounts, loading: accountsLoading, createAccount } = useAccounts();
  const { categories, loading: categoriesLoading } = useCategories("expense");
  const [listAccountId, setListAccountId] = useState(readLastAccountId);
  const listAccount = pickAccountId(listAccountId, accounts);

  // 読み取り中の取り消し用。画面を離れたら全部取り消す（回数に数えない）
  const aborts = useRef(new Map<number, AbortController>());
  // 同じ1枚を二重に読み始めない印（effect が続けて走っても1回だけ）
  const started = useRef(new Set<number>());
  const alive = useRef(true);
  // 利用者が「やめる」を押したか。押していないのに取り消された読み取り（開発時の StrictMode が
  // 一度だけ後始末を走らせたとき）は、待ちに戻して読み直す
  const userStopped = useRef(false);
  useEffect(() => {
    alive.current = true;
    const map = aborts.current;
    return () => {
      alive.current = false;
      map.forEach((ac) => ac.abort());
    };
  }, []);

  // --- 写真の URL（この端末の中だけ）。写真が替わったら前のものを返し、画面を離れたら全部返す ---
  const urls = useRef(new Map<number, { blob: Blob; url: string }>());
  const urlOf = useCallback((e: BatchEntry): string | null => {
    const blob = e.image ?? e.file;
    if (!blob) return null;
    const cur = urls.current.get(e.id);
    if (cur?.blob === blob) return cur.url;
    if (cur) URL.revokeObjectURL(cur.url);
    const url = URL.createObjectURL(blob);
    urls.current.set(e.id, { blob, url });
    return url;
  }, []);
  useEffect(() => {
    const map = urls.current;
    return () => map.forEach((u) => URL.revokeObjectURL(u.url));
  }, []);

  /**
   * 1枚を読む。縮小 → 読み取り API。縮小できない写真・失敗・取り消しは「読めなかった」に回す（止めない）。
   * 縮小した写真は行に残す（もう一度読むときに縮小し直さない・一覧で見せる）
   */
  const read = useCallback(
    async (id: number) => {
      const e = entriesRef.current.find((x) => x.id === id);
      if (!e) return;
      const ac = new AbortController();
      aborts.current.set(id, ac);
      let small: Blob | null = e.image;
      try {
        if (!small) {
          if (!e.file) throw new Error("写真がありません");
          try {
            small = await compressImage(e.file);
          } catch {
            throw new Error("この写真を開けませんでした。別の写真で試すか、手入力してください。");
          }
        }
        const form = new FormData();
        form.set("image", small, "receipt.jpg");
        const res = await fetch("/api/v1/receipts/parse", { method: "POST", body: form, signal: ac.signal });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error?.message ?? "読み取りに失敗しました");
        if (!alive.current) return;
        const image = small;
        setEntries((cur) => cur.map((x) => (x.id === id ? applyParsed(x, json.data.draft, json.data.model, image) : x)));
      } catch (err) {
        if (!alive.current) return;
        if (ac.signal.aborted && !userStopped.current) {
          // 取り消しは回数に数えないので、待ちに戻すだけ
          setEntries((cur) => updateEntry(cur, id, { status: "queued", image: small }));
          return;
        }
        const message = ac.signal.aborted ? "読み取りをやめました（回数は減っていません）。" : errorMessage(err, "読み取りに失敗しました");
        setEntries((cur) => updateEntry(cur, id, { status: "failed", image: small, error: message }));
      } finally {
        aborts.current.delete(id);
        started.current.delete(id);
        if (alive.current) onUsageChanged();
      }
    },
    [onUsageChanged]
  );

  // 空きがあれば次の1枚を読み始める（同時に2枚まで。並び順に）
  useEffect(() => {
    const ids = nextToRead(entries).filter((id) => !started.current.has(id));
    if (ids.length === 0) return;
    ids.forEach((id) => started.current.add(id));
    setEntries((cur) => ids.reduce((acc, id) => updateEntry(acc, id, { status: "reading", error: null }), cur));
    ids.forEach((id) => void read(id));
  }, [entries, read]);

  /** 読み取りをやめる: 読み取り中は取り消し（数えない）、まだの写真は「読めなかった」に回す（あとで読み直せる） */
  function stopReading() {
    userStopped.current = true;
    aborts.current.forEach((ac) => ac.abort());
    setEntries((cur) =>
      cur.map((e) => (e.status === "queued" ? { ...e, status: "failed", error: "読み取りをやめました（まだ読んでいない写真です）。" } : e))
    );
  }

  /** 行を捨てる（一覧から外す。写真の URL も返す） */
  function discard(id: number) {
    const u = urls.current.get(id);
    if (u) URL.revokeObjectURL(u.url);
    urls.current.delete(id);
    setEntries((cur) => cur.filter((e) => e.id !== id));
  }

  // AI のカテゴリの案を、利用者のカテゴリに当てはめる（確認画面と同じ）
  const categoryOf = useCallback(
    (it: EditItem) => resolveCategory(it, (c) => matchCategoryId(c, categories)),
    [categories]
  );

  const counts = countBatch(entries);
  // 保存できる行（✓が付いていて、店名・日付・合計・口座・明細の金額がそろっている）
  const checks = useMemo(
    () => new Map(entries.map((e) => [e.id, e.values ? checkEntry(e.values, e.model, listAccount, categoryOf) : null])),
    [entries, listAccount, categoryOf]
  );
  const ready = entries.filter(
    (e) => (e.status === "read" || e.status === "save_failed") && e.include && checks.get(e.id)?.ok
  );

  /**
   * まとめて保存: ✓の付いた行を、今の保存 API で1件ずつ保存する。
   * 1件ずつにするのは、失敗した1件だけを一覧に残し、ほかは保存できるようにするため（サーバーは変えない）
   */
  async function saveAll(rows: BatchEntry[] = ready) {
    setSavingAll(true);
    let lastDate: string | null = null;
    let savedNow = 0;
    let savedSum = 0;
    for (const e of rows) {
      const check = checks.get(e.id);
      if (!check?.ok) continue;
      setEntries((cur) => updateEntry(cur, e.id, { status: "saving", error: null }));
      try {
        const res = await fetch("/api/v1/receipts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(check.body),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error?.message ?? "保存に失敗しました");
        if (!alive.current) return;
        setEntries((cur) => updateEntry(cur, e.id, { status: "saved" }));
        lastDate = check.body.transaction_date;
        savedNow += 1;
        savedSum += check.body.total;
      } catch (err) {
        if (!alive.current) return;
        setEntries((cur) => updateEntry(cur, e.id, { status: "save_failed", error: errorMessage(err, "保存に失敗しました") }));
      }
    }
    setSavingAll(false);
    if (savedNow === 0 || !lastDate) return;
    writeLastAccountId(listAccount);
    setSaved({ message: `${savedNow}件 ${yen(savedSum)} を保存しました`, total: null });
    const total = monthTotalMessage({ type: "expense", date: lastDate }, await fetchMonthSummary(lastDate));
    if (alive.current) setSaved((cur) => (cur ? { ...cur, total } : cur));
  }

  /**
   * 「まとめて保存」を押したとき: 保存の前に照合する。
   * 1. ✓の行を API で1回照合（今のデータ）＋ 一覧の中の同じ日付×合計を見る（こちらは失敗しない）
   * 2. 当たりが無い・照合に失敗 → そのまま保存。当たりがあれば確認の板を出す（保存はまだしない）
   */
  async function startSave() {
    setDupMarks(new Map());
    setCheckingDup(true);
    const rows = ready;
    const bodies = rows.map((e) => {
      const b = (checks.get(e.id) as { ok: true; body: ReceiptSaveBody }).body;
      return { transaction_date: b.transaction_date, total: b.total, merchant: b.merchant, items: b.items.map((i) => ({ name: i.name, amount: i.amount })) };
    });
    const found = await checkDuplicates(bodies);
    setCheckingDup(false);
    const inList = findInBatchDuplicates(rows.map((e, i) => ({ id: e.id, date: bodies[i].transaction_date, total: bodies[i].total })));
    const hits: DuplicateHit[] = [];
    const hitIds: number[] = [];
    const marks = new Map<number, { text: string; excluded: boolean }>();
    rows.forEach((e, i) => {
      const lines: DuplicateHit["lines"] = [];
      (found?.[i] ?? []).forEach((c) =>
        lines.push({ text: `もう入っているもの: ${candidateText(c)}`, sameMerchant: c.sameMerchant, sameItems: c.sameItems, accountName: c.accountName })
      );
      const first = inList.get(e.id);
      if (first !== undefined) {
        const f = rows.find((x) => x.id === first);
        const name = f?.values?.merchant || "前の行";
        lines.push({ text: `この一覧の ${name} と同じ日付・合計です`, sameMerchant: false, sameItems: false, accountName: null });
      }
      if (lines.length === 0) return;
      hitIds.push(e.id);
      hits.push({ rowLabel: `${bodies[i].merchant} ${shortDateText(bodies[i].transaction_date)} ${yen(bodies[i].total)}`, lines });
      marks.set(e.id, { text: lines[0].text.replace(/^もう入っているもの: /, ""), excluded: false });
    });
    if (hits.length === 0) {
      await saveAll(rows);
      return;
    }
    setDupMarks(marks);
    setDupConfirm({ hits, hitIds, rows });
  }

  /** 確認の板の「重なりそうな n件を外して保存」: 当たった行の ✓ を外し、残りを保存 */
  function excludeAndSave() {
    if (!dupConfirm) return;
    const { hitIds, rows } = dupConfirm;
    setDupConfirm(null);
    setDupMarks((cur) => new Map([...cur].map(([id, m]) => [id, { ...m, excluded: true }])));
    setEntries((cur) => cur.map((e) => (hitIds.includes(e.id) ? { ...e, include: false } : e)));
    void saveAll(rows.filter((e) => !hitIds.includes(e.id)));
  }

  // --- 1枚を開いて直す・手入力する（今の確認画面をそのまま使う） ---
  const open = editing ? entries.find((e) => e.id === editing.id) : null;
  if (editing && open) {
    const draft = editing.manual ? emptyDraft() : open.draft;
    if (draft) {
      return (
        <div className="space-y-3">
          <p className="text-sm text-gray-600">
            {editing.manual ? "写真を見ながら手で入れてください" : "直したら「この内容にする」で一覧に戻ります"}
          </p>
          <ReceiptReview
            key={`${open.id}-${editing.manual}`}
            draft={draft}
            model={editing.manual ? "" : (open.model ?? "")}
            imageUrl={urlOf(open)}
            initial={editing.manual ? undefined : (open.values ?? undefined)}
            defaultAccountId={listAccount}
            retakeLabel="一覧に戻る"
            onRetake={() => setEditing(null)}
            onConfirm={(values: ReviewValues) => {
              setEntries((cur) =>
                cur.map((e) =>
                  e.id === open.id
                    ? {
                        ...e,
                        status: "read",
                        // 手入力は読み取りの下書きが無いので、空の下書きを持たせる（一覧の要約・警告の数に使う）
                        draft,
                        model: editing.manual ? null : e.model,
                        values,
                        include: true,
                        error: null,
                        unsupported: false,
                      }
                    : e
                )
              );
              setEditing(null);
            }}
          />
        </div>
      );
    }
  }

  const listed = entries.filter((e) => e.status !== "failed");
  const failed = entries.filter((e) => e.status === "failed");

  return (
    <div className="space-y-4 pb-2">
      {capMessage && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status" data-testid="batch-cap">
          {capMessage}
        </p>
      )}

      {counts.reading ? (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-2" role="status" data-testid="batch-reading">
          <p className="text-sm text-blue-800">
            読み取り中… <span className="tabular-nums">{counts.done}/{counts.all}</span> 枚（1枚10秒ほど。2枚ずつ読みます）
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-blue-100" aria-hidden>
            <div className="h-full rounded-full bg-blue-500 transition-all" style={{ width: `${(counts.done / Math.max(1, counts.all)) * 100}%` }} />
          </div>
          <button type="button" onClick={stopReading} className="min-h-11 rounded-lg border border-gray-300 bg-white px-4 text-sm text-gray-700">
            やめる
          </button>
        </div>
      ) : (
        !saved && (
          <p className="text-sm text-gray-700" data-testid="batch-ready">
            {counts.listed > 0
              ? `${counts.listed}枚を読みました。内容を確かめて「まとめて保存」を押してください。直したい行は押すと開きます。`
              : "保存できるレシートがありません。"}
          </p>
        )
      )}
      {!unlimited && (
        <p className="text-xs text-gray-500">読んだ枚数は回数に数えます（保存しなかった分も）。読めなかった写真は数えません。</p>
      )}

      {saved && (
        <div className="rounded-xl bg-green-50 p-4 text-sm text-green-800 space-y-3" role="status" data-testid="batch-saved">
          <p className="font-medium">{saved.message}</p>
          {saved.total && <p data-testid="saved-month-total">{saved.total}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={onRestart} className="min-h-11 flex-1 rounded-lg border border-green-300 py-2">続けて読む</button>
            <Link href="/transactions" className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-green-600 py-2 text-center font-medium text-white">収支一覧へ</Link>
          </div>
        </div>
      )}

      {counts.listed > 0 && (
        <AccountField
          id="batch-account"
          label="口座（まとめて保存する口座）"
          value={listAccount}
          onChange={setListAccountId}
          accounts={accounts}
          loading={accountsLoading}
          createAccount={createAccount}
          selectClassName="w-full rounded-lg border border-gray-300 px-3 py-2 text-base"
          labelClassName="block text-xs font-medium text-gray-700 mb-1"
        />
      )}

      {listed.length > 0 && (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white" aria-label="読んだレシート">
          {listed.map((e, i) => {
            const url = urlOf(e);
            const s = summarizeEntry(e);
            const check = checks.get(e.id);
            const name = s?.merchant || `${i + 1}行目`;
            const pending = e.status === "queued" || e.status === "reading";
            return (
              <li key={e.id} className="flex items-center gap-2 px-2 py-2" data-testid="batch-row">
                {e.status === "saved" ? (
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center text-lg" aria-label="保存しました">✅</span>
                ) : (
                  <label className="flex h-11 w-11 shrink-0 items-center justify-center">
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      aria-label={`${name} を保存する`}
                      checked={e.include && !!check?.ok}
                      disabled={pending || !check?.ok || e.status === "saving" || savingAll}
                      onChange={(ev) => setEntries((cur) => updateEntry(cur, e.id, { include: ev.target.checked }))}
                    />
                  </label>
                )}
                {url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- この端末の blob: URL なので next/image の最適化は使えない
                  <img src={url} alt="" className="h-14 w-11 shrink-0 rounded object-cover" />
                ) : (
                  <span className="h-14 w-11 shrink-0 rounded bg-gray-100" aria-hidden />
                )}
                <button
                  type="button"
                  className="min-h-11 min-w-0 flex-1 text-left disabled:cursor-default"
                  disabled={pending || e.status === "saved" || e.status === "saving" || savingAll}
                  onClick={() => setEditing({ id: e.id, manual: false })}
                  aria-label={pending ? undefined : `${name} を開いて直す`}
                >
                  {pending ? (
                    <span className="text-sm text-gray-500">{e.status === "reading" ? "読み取り中…" : "待っています"}</span>
                  ) : (
                    <>
                      <span className="block truncate text-sm font-medium text-gray-900">{s?.merchant || "店名なし"}</span>
                      <span className="block text-xs text-gray-500">
                        {shortDate(s?.date ?? "")} ・ 明細{s?.itemCount ?? 0}行
                        {s && s.warningCount > 0 ? <span className="text-amber-700"> ・ ⚠️{s.warningCount}</span> : null}
                        {e.status === "saved" ? " ・ 保存しました" : e.status === "saving" ? " ・ 保存中…" : " ・ 直す ›"}
                      </span>
                      {dupMarks.get(e.id) && e.status !== "saved" && (
                        <span className="block text-xs text-amber-800" data-testid="batch-dup-mark">
                          ⚠️ 同じものがあるかも: {dupMarks.get(e.id)!.text}
                          {dupMarks.get(e.id)!.excluded ? "（外しました）" : ""}
                        </span>
                      )}
                      {check && !check.ok && e.status !== "saved" && (
                        <span className="block text-xs text-red-600">要確認: {check.message}</span>
                      )}
                      {e.status === "save_failed" && e.error && (
                        <span className="block text-xs text-red-600" role="alert">保存できませんでした: {e.error}</span>
                      )}
                    </>
                  )}
                </button>
                <span className="shrink-0 text-right text-sm font-semibold tabular-nums text-gray-900">
                  {s?.total !== null && s?.total !== undefined ? yen(s.total) : "—"}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {failed.length > 0 && (
        <section className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-2" aria-label="読めなかった写真">
          <p className="text-sm font-medium text-red-800">読めなかった写真（{failed.length}枚）</p>
          <ul className="space-y-2">
            {failed.map((e) => {
              const url = urlOf(e);
              return (
                <li key={e.id} className="flex gap-2 rounded-lg bg-white p-2" data-testid="batch-failed">
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element -- この端末の blob: URL
                    <img src={url} alt="" className="h-14 w-11 shrink-0 rounded object-cover" />
                  ) : (
                    <span className="h-14 w-11 shrink-0 rounded bg-gray-100" aria-hidden />
                  )}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="text-xs text-red-700">{e.error}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {!e.unsupported && (
                        <button
                          type="button"
                          onClick={() => {
                            userStopped.current = false;
                            setEntries((cur) => updateEntry(cur, e.id, { status: "queued", error: null }));
                          }}
                          className="min-h-11 rounded-lg border border-gray-300 px-3 text-xs text-gray-700"
                        >
                          もう一度読む
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditing({ id: e.id, manual: true })}
                        className="min-h-11 rounded-lg border border-gray-300 px-3 text-xs text-gray-700"
                      >
                        手入力する
                      </button>
                      <button
                        type="button"
                        onClick={() => discard(e.id)}
                        className="min-h-11 rounded-lg border border-gray-300 px-3 text-xs text-gray-700"
                      >
                        捨てる
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* まとめて保存は画面の下に固定（一覧が長くても見える）。読み終わるまでは押せない（選択 4 B: 先に全部読む） */}
      {dupConfirm && (
        <DuplicateConfirm
          mode="batch"
          hits={dupConfirm.hits}
          totalCount={dupConfirm.rows.length}
          onExclude={excludeAndSave}
          onSaveAll={() => {
            const rows = dupConfirm.rows;
            setDupConfirm(null);
            setDupMarks(new Map());
            void saveAll(rows);
          }}
          onCancel={() => setDupConfirm(null)}
        />
      )}

      {(ready.length > 0 || counts.reading || savingAll) && (
        <div className="sticky bottom-0 -mx-4 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          <button
            type="button"
            onClick={() => void startSave()}
            disabled={counts.reading || savingAll || checkingDup || ready.length === 0 || accountsLoading || categoriesLoading}
            className="min-h-11 w-full rounded-lg bg-blue-600 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {checkingDup ? "確かめています…" : savingAll ? "保存中…" : counts.reading ? "読み終わると保存できます" : `まとめて保存（${ready.length}件）`}
          </button>
        </div>
      )}
    </div>
  );
}
