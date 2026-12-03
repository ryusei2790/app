/**
 * @file hooks/useUndoableDelete.ts
 * @description 「×」で消した取引を数秒だけ「元に戻す」できるようにするフック（mywork#1680 KUP2・KU02）。
 *
 * 設計意図: 「元に戻す」を「同じ中身で作り直す」にすると、レシートの明細（receipts は取引の削除で一緒に消える）・
 * 定期の印（fixed_cost_id）・CSV の行の目印（import_key）が戻らない。DB を変えずに元どおりに戻すため、
 * サーバーへの削除を UNDO_MS 遅らせ、その間は画面から隠すだけにする。
 *
 * 流れ:
 *   1. request(item): 前に待っている削除があれば先に送る → この item を隠して待ちに置き、時計を回す
 *   2. undo(): 時計を止めて隠すのをやめる（サーバーには何も送っていない）
 *   3. 時間切れ・画面を離れる（アンマウント）・ページを閉じる／別のアプリへ移る（pagehide・visibilitychange）→ flush() で削除を送る
 *   4. 削除が失敗したら隠すのをやめて error に文を入れる（行が戻る＝消えていないことが見える）
 *   5. 待っている id は端末にも控える（lib/transactions/pending-deletes.ts）。閉じる時の送信が届かなくても、
 *      次に開いたとき PendingDeleteFlusher が送り切る。控えにある id は最初から隠しておく
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { UNDO_MS } from "@/lib/transactions/edit";
import { addPendingDelete, browserStore, readPendingDeletes, removePendingDelete } from "@/lib/transactions/pending-deletes";

export function useUndoableDelete<T extends { id: string }>(
  commit: (id: string) => Promise<boolean>,
  onCommitted?: () => void,
) {
  const [pending, setPending] = useState<T | null>(null);
  // 前のページで待ったまま閉じた削除（PendingDeleteFlusher が送っている最中）は、最初から隠しておく
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(() => {
    const store = browserStore();
    return new Set(store ? readPendingDeletes(store) : []);
  });
  const [error, setError] = useState<string | null>(null);

  // 時計・ページの出来事から呼ばれるので、最新の値は ref で持つ（古いクロージャで別の取引を消さないように）
  const pendingRef = useRef<T | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(commit);
  const onCommittedRef = useRef(onCommitted);
  useEffect(() => {
    commitRef.current = commit;
    onCommittedRef.current = onCommitted;
  });

  const unhide = useCallback((id: string) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  /** 待っている削除を今すぐ送る（無ければ何もしない） */
  const flush = useCallback(() => {
    const item = pendingRef.current;
    if (!item) return;
    pendingRef.current = null;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setPending(null);
    void commitRef.current(item.id).then((ok) => {
      const store = browserStore();
      if (store) removePendingDelete(store, item.id);
      if (ok) {
        onCommittedRef.current?.();
      } else {
        unhide(item.id);
        setError("消せませんでした。行を元に戻しました。もう一度「×」を押してください");
      }
    });
  }, [unhide]);

  /** 「×」が押された: 隠して、UNDO_MS 後に消す */
  const request = useCallback(
    (item: T) => {
      flush(); // 前の1件は待たずに確定（「元に戻す」は最後の1件だけ）
      setError(null);
      pendingRef.current = item;
      setPending(item);
      setHiddenIds((prev) => new Set(prev).add(item.id));
      const store = browserStore();
      if (store) addPendingDelete(store, item.id);
      timerRef.current = setTimeout(flush, UNDO_MS);
    },
    [flush],
  );

  /** 「元に戻す」: サーバーには何も送らずに行を戻す */
  const undo = useCallback(() => {
    const item = pendingRef.current;
    if (!item) return;
    pendingRef.current = null;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setPending(null);
    const store = browserStore();
    if (store) removePendingDelete(store, item.id);
    unhide(item.id);
  }, [unhide]);

  // ページを閉じる・別のアプリへ移る・この画面を離れるときは、待たずに送る（「消した」のに残っている、を作らない）
  useEffect(() => {
    const onHide = () => flush();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [flush]);

  return { pending, hiddenIds, error, request, undo, flush, clearError: () => setError(null) };
}
