/**
 * @file components/receipts/DuplicateConfirm.tsx
 * @description 「同じレシートがもう入っているかもしれません」の確認パネル（mywork#1846）。
 * 保存の前に、日付×合計が同じものがもう入っていたら、入れるかどうかを利用者に聞く。自動では消さない・弾かない。
 *
 * 2つの形（中身は同じ板）:
 *   - single: 確認画面の1枚。「入れない」（主）／「それでも入れる」
 *   - batch:  まとめて取り込み。「重なりそうな n件を外して保存（m件）」（主）／「全部保存（N件）」／「やめる」
 * 画面の下から出る板（PC は中央）。alertdialog。開いたら主のボタンにフォーカス。Esc は「入れない」／「やめる」。
 * ボタンは高さ 44px 以上。文言はやさしい日本語（「重複」より「同じものがもう入っている」）。
 */

"use client";

import { useEffect, useId, useRef } from "react";

/** 候補1行の表示（candidateText の文＋印＋口座名） */
export interface DuplicateLine {
  text: string;
  sameMerchant: boolean;
  sameItems: boolean;
  accountName: string | null;
}

/** まとめて取り込みで当たった1行 */
export interface DuplicateHit {
  /** 例「八百屋 12/3 ¥1,234」 */
  rowLabel: string;
  /** もう入っているもの（一覧の中の同じ行は text だけ） */
  lines: DuplicateLine[];
}

type Props =
  | {
      mode: "single";
      /** 「12/3」 */
      dateText: string;
      /** 「¥1,234」 */
      totalText: string;
      lines: DuplicateLine[];
      onDecline: () => void;
      onProceed: () => void;
    }
  | {
      mode: "batch";
      hits: DuplicateHit[];
      /** 保存しようとしている全件数 N */
      totalCount: number;
      onExclude: () => void;
      onSaveAll: () => void;
      onCancel: () => void;
    };

const btnBase = "min-h-11 w-full rounded-lg px-4 py-2 text-sm font-medium";
const primary = `${btnBase} bg-blue-600 text-white`;
const outline = `${btnBase} border border-gray-300 bg-white text-gray-700`;
const textOnly = `${btnBase} text-gray-600`;

function Lines({ lines }: { lines: DuplicateLine[] }) {
  return (
    <ul className="space-y-1.5">
      {lines.map((l, i) => (
        <li key={i} data-testid="dup-candidate" className="rounded-lg bg-gray-50 p-2 text-sm text-gray-800">
          <span className="block">{l.text}</span>
          <span className="mt-0.5 flex flex-wrap gap-1 text-xs">
            {l.sameMerchant && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-900">店名も同じ</span>}
            {l.sameItems && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-900">明細も同じ</span>}
            {l.accountName && <span className="text-gray-500">口座: {l.accountName}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function DuplicateConfirm(props: Props) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef<HTMLButtonElement>(null);
  const escRef = useRef<() => void>(() => undefined);
  const onEscape = props.mode === "single" ? props.onDecline : props.onCancel;
  useEffect(() => {
    escRef.current = onEscape;
  }, [onEscape]);

  // 開いたら主のボタンにフォーカス。Esc は入れない／やめる。Tab は板の中だけで回す
  useEffect(() => {
    focusRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        escRef.current();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const els = [...dialogRef.current.querySelectorAll<HTMLElement>("button, a[href]")].filter((el) => !el.hasAttribute("disabled"));
      if (els.length === 0) return;
      const first = els[0];
      const last = els[els.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const hitCount = props.mode === "batch" ? props.hits.length : 0;
  const keepCount = props.mode === "batch" ? props.totalCount - hitCount : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" data-testid="dup-confirm">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-md sm:rounded-2xl"
      >
        {props.mode === "single" ? (
          <div className="space-y-3">
            <h2 id={titleId} className="text-base font-semibold text-gray-900">同じレシートがもう入っているかもしれません</h2>
            <p id={descId} className="text-sm text-gray-700">
              日付 {props.dateText}・合計 {props.totalText} の支出がもう登録されています。本当に入れますか？
            </p>
            <Lines lines={props.lines} />
            <div className="space-y-2 pt-1">
              <button ref={focusRef} type="button" onClick={props.onDecline} className={primary}>入れない</button>
              <button type="button" onClick={props.onProceed} className={outline}>それでも入れる</button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <h2 id={titleId} className="text-base font-semibold text-gray-900">同じものがもう入っているかもしれません（{hitCount}件）</h2>
            <p id={descId} className="text-sm text-gray-700">日付と合計が同じものが見つかりました。重なりそうな行を外して保存することもできます。</p>
            <ul className="space-y-3">
              {props.hits.map((h, i) => (
                <li key={i} data-testid="dup-hit">
                  <p className="mb-1 text-sm font-medium text-gray-900">{h.rowLabel} →</p>
                  <Lines lines={h.lines} />
                </li>
              ))}
            </ul>
            <div className="space-y-2 pt-1">
              {keepCount > 0 && (
                <button ref={focusRef} type="button" onClick={props.onExclude} className={primary}>
                  重なりそうな {hitCount}件を外して保存（{keepCount}件）
                </button>
              )}
              <button ref={keepCount > 0 ? undefined : focusRef} type="button" onClick={props.onSaveAll} className={outline}>
                全部保存（{props.totalCount}件）
              </button>
              <button type="button" onClick={props.onCancel} className={textOnly}>やめる</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
