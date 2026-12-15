/**
 * @file components/settings/SettingsView.tsx
 * @description 設定画面（Client Component）。
 * 口座管理（追加・削除）・カスタムカテゴリ管理（追加・削除）・「データと書き出し」（書き出し・取り込みの取り消し・復元・全削除。mywork#425 第2弾）・
 * 「データの流れ」（何が外に出るかの表）をタブで切り替える。
 * mywork#1680 ⑨ KUP14: 口座と自分のカテゴリの「名前を変える」（今ある PUT を呼ぶだけ。表は変えない。KU19）／
 *   タブは 3列2行・「+ 口座を追加」を1行に・口座の「JPY」はやめる（KU25）。
 */

"use client";

import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { useState, useCallback, useEffect, useSyncExternalStore } from "react";
import type { Account, Category } from "@/types/database";
import { DataFlowTable } from "./DataFlowTable";
import { DataPanel } from "./DataPanel";
import { AiConnectionPanel } from "./AiConnectionPanel";
import { ApiKeyPanel } from "./ApiKeyPanel";
import { PlanPanel } from "./PlanPanel";
import { apiErrorMessage, errorMessage } from "@/lib/errors/api-error";

/**
 * 行の中で名前を変える小さな欄（口座・カテゴリで共通）。
 * 別の画面やダイアログにせず、その行だけを入力欄に替える（押す回数を増やさないため）。
 * 保存は親が PUT を呼ぶ。失敗したら欄を残し、エラーは親の欄に出す。
 */
function RenameRow({ label, initial, onSave, onCancel }: {
  label: string;
  initial: string;
  onSave: (name: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="flex w-full items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        const ok = await onSave(name.trim());
        if (!ok) setSaving(false);
      }}
    >
      <input
        aria-label={label}
        value={name}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-base"
      />
      <button type="button" onClick={onCancel} className="shrink-0 rounded-lg px-2 text-sm text-gray-600 hover:bg-gray-50">
        やめる
      </button>
      <button
        type="submit"
        disabled={saving || !name.trim()}
        className="shrink-0 rounded-lg bg-blue-600 px-3 text-sm font-medium text-white disabled:opacity-50"
      >
        保存
      </button>
    </form>
  );
}

type Tab = "accounts" | "categories" | "data" | "data-flow" | "ai" | "plan";
const TAB_LABELS: Record<Tab, string> = {
  accounts: "口座管理",
  categories: "カテゴリ管理",
  data: "データと書き出し",
  "data-flow": "データの流れ",
  ai: "AI との接続",
  plan: "プラン",
};

const ACCOUNT_TYPES = [
  { value: "cash", label: "現金" },
  { value: "credit_card", label: "クレジットカード" },
  { value: "bank", label: "銀行口座" },
] as const;

/** /settings#ai で「AI との接続」、/settings#plan で「プラン」を開く（同意画面・MCP の案内・決済から戻るリンク。mywork#882・#1729 K9） */
function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/**
 * @param isOwner 本人（管理者、OWNER_USER_IDS）か。退会のボタンを出さないために使う（サーバーの page から渡す）
 */
export function SettingsView({ isOwner = false }: { isOwner?: boolean }) {
  const hashTab = useSyncExternalStore(subscribeHash, () => (window.location.hash === "#ai" ? "ai" : window.location.hash === "#plan" ? "plan" : null), () => null);
  const [chosenTab, setTab] = useState<Tab | null>(null);
  const tab: Tab = chosenTab ?? hashTab ?? "accounts";

  // ─── 口座管理 ──────────────────────────────────────────
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accLoading, setAccLoading] = useState(true);
  const [accError, setAccError] = useState<string | null>(null);
  const [accForm, setAccForm] = useState({ name: "", type: "cash" as Account["type"] });
  const [showAccForm, setShowAccForm] = useState(false);

  const fetchAccounts = useCallback(async () => {
    setAccLoading(true);
    try {
      const res = await fetch("/api/v1/accounts");
      if (!res.ok) throw new Error(await apiErrorMessage(res, "口座の取得に失敗しました"));
      const json = await res.json();
      setAccounts(json.data);
    } catch (e) {
      setAccError(errorMessage(e, "不明なエラー"));
    } finally {
      setAccLoading(false);
    }
  }, []);

  // 読み込みは次のマイクロタスクで始める（effect の中で同期的に setState しない: react-hooks/set-state-in-effect）
  useEffect(() => { void Promise.resolve().then(fetchAccounts); }, [fetchAccounts]);

  async function handleAddAccount(e: React.FormEvent) {
    e.preventDefault();
    setAccError(null);
    if (!accForm.name) { setAccError("口座名は必須です"); return; }
    try {
      const res = await fetch("/api/v1/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: accForm.name, type: accForm.type, currency: "JPY" }),
      });
      if (!res.ok) {
        throw new Error(await apiErrorMessage(res, "追加に失敗しました"));
      }
      setAccForm({ name: "", type: "cash" });
      setShowAccForm(false);
      await fetchAccounts();
    } catch (e) {
      setAccError(errorMessage(e, "不明なエラー"));
    }
  }

  /** 口座の名前を変える（PUT /api/v1/accounts/:id。成功で true） */
  const [renamingAcc, setRenamingAcc] = useState<string | null>(null);
  async function handleRenameAccount(id: string, name: string): Promise<boolean> {
    setAccError(null);
    if (!name) { setAccError("口座名を入れてください"); return false; }
    try {
      const res = await fetch(`/api/v1/accounts/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "名前を変えられませんでした"));
      setRenamingAcc(null);
      await fetchAccounts();
      return true;
    } catch (e) {
      setAccError(errorMessage(e, "不明なエラー"));
      return false;
    }
  }

  async function handleDeleteAccount(id: string) {
    if (!confirm("この口座を削除しますか？（関連する収支がある場合は削除できません）")) return;
    try {
      const res = await fetch(`/api/v1/accounts/${id}`, { method: "DELETE" });
      if (!res.ok) {
        throw new Error(await apiErrorMessage(res, "削除に失敗しました"));
      }
      await fetchAccounts();
    } catch (e) {
      setAccError(errorMessage(e, "不明なエラー"));
    }
  }

  // ─── カテゴリ管理 ────────────────────────────────────────
  const [categories, setCategories] = useState<Category[]>([]);
  const [catLoading, setCatLoading] = useState(true);
  const [catError, setCatError] = useState<string | null>(null);
  const [catForm, setCatForm] = useState({
    name: "", type: "expense" as "income" | "expense", color: "#4ECDC4",
  });
  const [showCatForm, setShowCatForm] = useState(false);

  const fetchCategories = useCallback(async () => {
    setCatLoading(true);
    try {
      const res = await fetch("/api/v1/categories");
      if (!res.ok) throw new Error(await apiErrorMessage(res, "カテゴリの取得に失敗しました"));
      const json = await res.json();
      setCategories(json.data);
    } catch (e) {
      setCatError(errorMessage(e, "不明なエラー"));
    } finally {
      setCatLoading(false);
    }
  }, []);

  useEffect(() => { void Promise.resolve().then(fetchCategories); }, [fetchCategories]);

  async function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    setCatError(null);
    if (!catForm.name) { setCatError("カテゴリ名は必須です"); return; }
    try {
      const res = await fetch("/api/v1/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: catForm.name, type: catForm.type, color: catForm.color }),
      });
      if (!res.ok) {
        throw new Error(await apiErrorMessage(res, "追加に失敗しました"));
      }
      setCatForm({ name: "", type: "expense", color: "#4ECDC4" });
      setShowCatForm(false);
      await fetchCategories();
    } catch (e) {
      setCatError(errorMessage(e, "不明なエラー"));
    }
  }

  /** 自分のカテゴリの名前を変える（PUT /api/v1/categories/:id。デフォルトは API が 403） */
  const [renamingCat, setRenamingCat] = useState<string | null>(null);
  async function handleRenameCategory(id: string, name: string): Promise<boolean> {
    setCatError(null);
    if (!name) { setCatError("カテゴリ名を入れてください"); return false; }
    try {
      const res = await fetch(`/api/v1/categories/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) throw new Error(await apiErrorMessage(res, "名前を変えられませんでした"));
      setRenamingCat(null);
      await fetchCategories();
      return true;
    } catch (e) {
      setCatError(errorMessage(e, "不明なエラー"));
      return false;
    }
  }

  async function handleDeleteCategory(id: string) {
    if (!confirm("このカテゴリを削除しますか？")) return;
    try {
      const res = await fetch(`/api/v1/categories/${id}`, { method: "DELETE" });
      if (!res.ok) {
        throw new Error(await apiErrorMessage(res, "削除に失敗しました"));
      }
      await fetchCategories();
    } catch (e) {
      setCatError(errorMessage(e, "不明なエラー"));
    }
  }

  const PRESET_COLORS = [
    "#FF6B6B", "#4ECDC4", "#45B7D1", "#96CEB4", "#FFEAA7",
    "#DDA0DD", "#F0E68C", "#FFB347", "#98FB98", "#87CEEB",
  ];

  return (
    <div className="p-4 space-y-6 sm:p-6">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-xl font-bold text-gray-900">設定 <HelpLink section="setup" /></h2>
        <Link href="/requests" className="text-sm text-blue-600 underline">
          📝 送った要望
        </Link>
      </div>

      {/* タブ */}
      {/* スマホ幅（375px）では1行に入らず、横スクロールだと右のタブが隠れるので 3列2行に並べる（前は 2列3行。KU25） */}
      <div className="grid grid-cols-3 border-b border-gray-200 sm:flex">
        {(["accounts", "categories", "data", "data-flow", "ai", "plan"] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-1 py-2 text-[13px] leading-tight font-medium border-b-2 transition-colors sm:whitespace-nowrap sm:px-5 sm:py-2.5 sm:text-sm ${
              tab === t
                ? "border-blue-500 text-blue-600"
                : "border-transparent text-gray-500 hover:text-gray-700"
            }`}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>

      {/* ─── データと書き出し（mywork#425 第2弾） ─────────── */}
      {tab === "data" && <DataPanel canDeleteAccount={!isOwner} />}

      {/* ─── データの流れ（何が外に出るか。mywork#425 第1弾） ─────────── */}
      {tab === "data-flow" && <DataFlowTable />}

      {/* ─── AI との接続（利用者の AI エージェントからの読み取り。mywork#882）と API キー（mywork#1863） ─────────── */}
      {tab === "ai" && (
        <>
          <AiConnectionPanel />
          <ApiKeyPanel onOpenPlan={() => setTab("plan")} />
        </>
      )}

      {/* ─── プラン（申し込み・上げる・お支払いの管理。mywork#1729 K9） ─────────── */}
      {tab === "plan" && <PlanPanel />}

      {/* ─── 口座管理タブ ─────────────────────────────────── */}
      {tab === "accounts" && (
        <div className="space-y-4">
          <div className="flex justify-between items-center gap-3">
            <p className="text-sm text-gray-500">
              現金・クレカ・銀行口座を登録します
            </p>
            <button
              onClick={() => setShowAccForm(true)}
              className="shrink-0 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              + 口座を追加
            </button>
          </div>

          {accError && (
            <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
              {accError}
            </div>
          )}

          {/* 追加フォーム */}
          {showAccForm && (
            <form
              onSubmit={handleAddAccount}
              className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    口座名 *
                  </label>
                  <input
                    type="text"
                    value={accForm.name}
                    onChange={(e) => setAccForm({ ...accForm, name: e.target.value })}
                    placeholder="現金、エポスカード..."
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    種別
                  </label>
                  <select
                    value={accForm.type}
                    onChange={(e) =>
                      setAccForm({ ...accForm, type: e.target.value as Account["type"] })
                    }
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  >
                    {ACCOUNT_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowAccForm(false)}
                  className="flex-1 rounded-lg border border-gray-300 py-2 text-sm text-gray-600 hover:bg-gray-50"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="flex-1 rounded-lg bg-blue-600 py-2 text-sm font-medium text-white hover:bg-blue-700"
                >
                  追加
                </button>
              </div>
            </form>
          )}

          {accLoading ? (
            <div className="space-y-2">
              {[1, 2].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-gray-100" />
              ))}
            </div>
          ) : (
            <ul className="space-y-2">
              {accounts.map((acc) => (
                <li
                  key={acc.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3"
                  data-testid="account-row"
                >
                  {renamingAcc === acc.id ? (
                    <RenameRow
                      label={`${acc.name} の新しい名前`}
                      initial={acc.name}
                      onSave={(name) => handleRenameAccount(acc.id, name)}
                      onCancel={() => setRenamingAcc(null)}
                    />
                  ) : (
                    <>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900">{acc.name}</p>
                        <p className="text-xs text-gray-500">
                          {ACCOUNT_TYPES.find((t) => t.value === acc.type)?.label ?? acc.type}
                          {/* 円の口座しか作れないので「JPY」は出さない（KU25）。円以外のときだけ通貨を出す */}
                          {acc.currency && acc.currency !== "JPY" ? ` · ${acc.currency}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center">
                        <button
                          onClick={() => setRenamingAcc(acc.id)}
                          className="rounded-lg px-2 text-sm text-blue-600 hover:bg-blue-50"
                          aria-label={`名前を変える: ${acc.name}`}
                        >
                          名前を変える
                        </button>
                        <button
                          onClick={() => handleDeleteAccount(acc.id)}
                          className="rounded-lg px-2 text-gray-500 hover:text-red-500 transition-colors text-sm"
                          aria-label={`削除: ${acc.name}`}
                        >
                          削除
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ─── カテゴリ管理タブ ──────────────────────────────── */}
      {tab === "categories" && (
        <div className="space-y-4">
          <div className="flex justify-between items-center gap-3">
            <p className="text-sm text-gray-500">
              カスタムカテゴリを追加・名前の変更ができます。デフォルトカテゴリは変えられません。
            </p>
            <button
              onClick={() => setShowCatForm(true)}
              className="shrink-0 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              + カテゴリを追加
            </button>
          </div>

          {catError && (
            <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
              {catError}
            </div>
          )}

          {/* 追加フォーム */}
          {showCatForm && (
            <form
              onSubmit={handleAddCategory}
              className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    カテゴリ名 *
                  </label>
                  <input
                    type="text"
                    value={catForm.name}
                    onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                    placeholder="ペット、旅行..."
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    種別
                  </label>
                  <select
                    value={catForm.type}
                    onChange={(e) =>
                      setCatForm({ ...catForm, type: e.target.value as "income" | "expense" })
                    }
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  >
                    <option value="expense">支出</option>
                    <option value="income">収入</option>
                  </select>
                </div>
              </div>
              {/* カラー選択 */}
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-2">
                  カラー
                </label>
                <div className="flex gap-2 flex-wrap">
                  {PRESET_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setCatForm({ ...catForm, color })}
                      className={`h-7 w-7 rounded-full border-2 transition-transform ${
                        catForm.color === color
                          ? "border-gray-800 scale-110"
                          : "border-transparent"
                      }`}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowCatForm(false)}
                  className="flex-1 rounded-lg border border-gray-300 py-2 text-sm text-gray-600 hover:bg-gray-50"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="flex-1 rounded-lg bg-blue-600 py-2 text-sm font-medium text-white hover:bg-blue-700"
                >
                  追加
                </button>
              </div>
            </form>
          )}

          {catLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-xl bg-gray-100" />
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              {(["expense", "income"] as const).map((type) => {
                const cats = categories.filter((c) => c.type === type);
                return (
                  <div key={type}>
                    <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
                      {type === "expense" ? "支出" : "収入"}
                    </h4>
                    <ul className="space-y-1">
                      {cats.map((cat) => (
                        <li
                          key={cat.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5"
                          data-testid="category-row"
                        >
                          {renamingCat === cat.id ? (
                            <RenameRow
                              label={`${cat.name} の新しい名前`}
                              initial={cat.name}
                              onSave={(name) => handleRenameCategory(cat.id, name)}
                              onCancel={() => setRenamingCat(null)}
                            />
                          ) : (
                            <>
                              <div className="flex min-w-0 items-center gap-3">
                                <span
                                  className="h-3 w-3 shrink-0 rounded-full"
                                  style={{ backgroundColor: cat.color ?? "#D3D3D3" }}
                                />
                                <span className="text-sm text-gray-900">{cat.name}</span>
                                {cat.is_default && (
                                  <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-500">
                                    デフォルト
                                  </span>
                                )}
                              </div>
                              {!cat.is_default && (
                                <div className="flex shrink-0 items-center">
                                  <button
                                    onClick={() => setRenamingCat(cat.id)}
                                    className="rounded-lg px-2 text-sm text-blue-600 hover:bg-blue-50"
                                    aria-label={`名前を変える: ${cat.name}`}
                                  >
                                    名前を変える
                                  </button>
                                  <button
                                    onClick={() => handleDeleteCategory(cat.id)}
                                    className="rounded-lg px-2 text-gray-500 hover:text-red-500 transition-colors text-sm"
                                    aria-label={`削除: ${cat.name}`}
                                  >
                                    削除
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
