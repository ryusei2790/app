/**
 * @file tests/unit/pending-deletes.test.ts
 * @description 「元に戻す」を待っている削除の控え（mywork#1680 KUP2、lib/transactions/pending-deletes.ts）。
 * P1 足す・外す・重ねない / P2 壊れた中身は空 / P3 空になったらキーごと消す
 */

import { describe, expect, it } from "vitest";
import {
  PENDING_DELETES_KEY,
  addPendingDelete,
  readPendingDeletes,
  removePendingDelete,
} from "@/lib/transactions/pending-deletes";

function memoryStore() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("待っている削除の控え", () => {
  it("P1 足す・外す・同じ id は重ねない", () => {
    const s = memoryStore();
    addPendingDelete(s, "a");
    addPendingDelete(s, "b");
    addPendingDelete(s, "a");
    expect(readPendingDeletes(s)).toEqual(["a", "b"]);
    removePendingDelete(s, "a");
    expect(readPendingDeletes(s)).toEqual(["b"]);
  });

  it("P2 壊れた中身・文字でないものは無視する", () => {
    const s = memoryStore();
    s.setItem(PENDING_DELETES_KEY, "{oops");
    expect(readPendingDeletes(s)).toEqual([]);
    s.setItem(PENDING_DELETES_KEY, JSON.stringify(["a", 1, null]));
    expect(readPendingDeletes(s)).toEqual(["a"]);
  });

  it("P3 空になったらキーごと消す（id 以外は置かない）", () => {
    const s = memoryStore();
    addPendingDelete(s, "a");
    expect(s.m.get(PENDING_DELETES_KEY)).toBe('["a"]');
    removePendingDelete(s, "a");
    expect(s.m.has(PENDING_DELETES_KEY)).toBe(false);
  });
});
