/**
 * @file components/transactions/UndoToast.tsx
 * @description 「消しました。元に戻す」の知らせ（mywork#1680 KUP2）。
 * 一覧では画面の下（下のタブの上）に固定、カレンダーの日の明細（モーダルの中）では明細の上に置く。
 * モーダルの外に固定で出すと、モーダルが開いている間は押せない（外側は操作できない）ため inline を分けた。
 */

"use client";

interface UndoToastProps {
  /** 何を消したか（例:「昼ごはん −¥1,234」） */
  label: string;
  onUndo: () => void;
  /** true: その場に置く（モーダルの中）。false: 画面の下に固定 */
  inline?: boolean;
}

export function UndoToast({ label, onUndo, inline = false }: UndoToastProps) {
  const box =
    "flex items-center gap-3 rounded-xl bg-gray-900 px-4 py-2 text-sm text-white shadow-lg";
  const place = inline
    ? ""
    : "fixed inset-x-4 bottom-20 z-40 mx-auto max-w-md md:bottom-6";
  return (
    <div role="status" aria-live="polite" className={`${box} ${place}`} data-testid="undo-toast">
      <span className="min-w-0 flex-1 break-words">「{label}」を消しました</span>
      <button
        type="button"
        onClick={onUndo}
        className="min-h-11 shrink-0 rounded-lg px-3 font-bold text-yellow-300 underline-offset-2 hover:underline"
      >
        元に戻す
      </button>
    </div>
  );
}
