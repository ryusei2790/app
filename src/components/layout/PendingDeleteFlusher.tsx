/**
 * @file components/layout/PendingDeleteFlusher.tsx
 * @description 前に開いていたページで「元に戻す」を待ったまま閉じた削除を、アプリを開いたときに送り切る（mywork#1680 KUP2）。
 * 認証済みレイアウトにマウントする（ページを読み込むたびに1回）。控えの仕組みは lib/transactions/pending-deletes.ts。
 * 消せた・もう無い（404）は控えから外す。通信の失敗は控えに残して次に開いたときにもう一度。
 */

"use client";

import { useEffect } from "react";
import { browserStore, readPendingDeletes, removePendingDelete } from "@/lib/transactions/pending-deletes";

export function PendingDeleteFlusher() {
  useEffect(() => {
    const store = browserStore();
    if (!store) return;
    for (const id of readPendingDeletes(store)) {
      fetch(`/api/v1/transactions/${id}`, { method: "DELETE", keepalive: true })
        .then((res) => {
          if (res.ok || res.status === 404) removePendingDelete(store, id);
        })
        .catch(() => {
          // 次に開いたときにもう一度
        });
    }
  }, []);

  return null;
}
