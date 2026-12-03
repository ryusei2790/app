/**
 * @file lib/transactions/pending-deletes.ts
 * @description 「元に戻す」を待っている削除の控え（端末の localStorage。mywork#1680 KUP2）。
 *
 * 設計意図: 削除は数秒遅らせて送る（useUndoableDelete）。待っている間にページを閉じる・別のページへ移ると、
 * pagehide で keepalive の削除を送るが、ブラウザによっては届かないことがある（E2E で 4回中 3回届かなかった）。
 * 「消しました」と出したのに残る、を作らないため、待っている取引の id だけを端末に控え、
 * 次にアプリを開いたとき（PendingDeleteFlusher）に必ず送る。控えるのは id だけ（金額・メモは置かない）。
 * 置き場所は引数で受ける（テストで localStorage の代わりを渡せるように）。
 */

export const PENDING_DELETES_KEY = "kakebo.pendingDeletes";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** 控えの id 一覧（壊れた中身は空として扱う） */
export function readPendingDeletes(store: StorageLike): string[] {
  try {
    const raw = store.getItem(PENDING_DELETES_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function write(store: StorageLike, ids: string[]) {
  try {
    if (ids.length === 0) store.removeItem(PENDING_DELETES_KEY);
    else store.setItem(PENDING_DELETES_KEY, JSON.stringify(ids));
  } catch {
    // 容量切れ・プライベートモードなど。控えが無くても pagehide の送信とタイマーで消える
  }
}

export function addPendingDelete(store: StorageLike, id: string) {
  const ids = readPendingDeletes(store);
  if (!ids.includes(id)) write(store, [...ids, id]);
}

export function removePendingDelete(store: StorageLike, id: string) {
  write(store, readPendingDeletes(store).filter((x) => x !== id));
}

/** ブラウザの localStorage（使えなければ null） */
export function browserStore(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}
