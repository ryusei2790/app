/**
 * @file lib/menu/chat.ts
 * @description メニューのチャット（mywork#573）。Claude Sonnet 5.5（Anthropic 直）に機能カタログと tool を渡し、
 * 「ダッシュボード出して」のような頼みをマイメニューの変更に変える。
 *
 * - tool は並びを変えるものだけ（applyTool を通るので、カタログに無い id・固定の機能は拒まれる）
 * - 家計簿のデータ（金額など）は AI に渡さない。会話は保存しない（ブラウザのメモリだけ）
 * - 無い機能の要望（request_feature）は本人の確認を取ってから要望文だけ保存する（1回の送信で1件まで。第2弾）
 * - 画面への案内（show_screen。mywork#1680 ⑦ KUP13＝KP6 の a）: 「先月の決算をして」「今月の食費は？」のように
 *   画面でできることを頼まれたら、断らずにその画面を開くボタンを返す。リンクは AI に作らせず、カタログの id から
 *   こちらで組み立てる（screenLink）。足せるのは決算の月（?month）と「質問して集計」の質問文（?q）だけ。AI は金額を見ないまま
 */

import Anthropic from "@anthropic-ai/sdk";
import { toAnthropicModelId } from "@/lib/receipt/providers";
import { cleanRequestText } from "@/lib/requests/status";
import { applyTool, describeCatalog, type LayoutItem } from "./layout";
import { catalogFor } from "./catalog";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatChange {
  message: string;
}

/** 返事の下に出す「画面を開く」ボタン（show_screen） */
export interface ChatLink {
  href: string;
  label: string;
}

/** 1回の返事で出すボタンの上限（並びすぎると選べないので） */
const MAX_LINKS = 3;
/** 「質問して集計」に渡す質問文の上限（URL に載せるので短く） */
const MAX_ASK_QUESTION = 100;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const MAX_TURNS = 5;
const MAX_HISTORY = 10;
const MAX_TEXT = 500;

const TOOLS: Anthropic.Tool[] = [
  {
    name: "add_feature",
    description: "機能をマイメニューに追加する。position は1始まり（省略で末尾）。icon は絵文字1つ、label は表示名（省略で既定）",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        position: { type: "integer" },
        icon: { type: "string" },
        label: { type: "string" },
      },
      required: ["id"],
    },
  },
  {
    name: "update_feature",
    description: "マイメニューにある機能のアイコン・表示名を変える。空文字で既定に戻す",
    input_schema: {
      type: "object",
      properties: { id: { type: "string" }, icon: { type: "string" }, label: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "remove_feature",
    description: "機能をマイメニューから外す（機能やデータは消えない。また追加できる）",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "reorder",
    description: "マイメニューの並びを変える。ids にマイメニューの機能 id を全部、新しい順に入れる",
    input_schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] },
  },
  {
    name: "show_screen",
    description:
      "画面を開くボタンを返事の下に出す。家計の数字の質問・決算・目標・入力など、一覧の機能でできることを頼まれたら使う（拡張機能に追加していなくても開ける）。" +
      "id は一覧の id。決算（closing）は month に YYYY-MM を入れるとその月を選んだ状態で開く。質問して集計（ask）は question に本人の質問をそのまま入れるとすぐ答えが出る",
    input_schema: {
      type: "object",
      properties: { id: { type: "string" }, month: { type: "string" }, question: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "request_feature",
    description:
      "一覧に無い機能の要望を運営に送る。本人が「送って」と同意したときだけ使う。text はどんな機能が欲しいかを1〜2文（300字以内）にまとめる",
    input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
];

function systemPrompt(layout: LayoutItem[], isOwner: boolean, today: string | undefined): string {
  return [
    "あなたは家計簿アプリ「カレンダー家計簿」の案内係です。やりたいことを聞いて、できる画面へ案内し、メニューも整えます。日本語で短く、やさしく答えます。",
    "メニューは「標準機能」（手入力・レシート・今月の決算。全員共通で変えられない）、常設のチャットと設定、「拡張機能」（本人が選んで足した機能）に分かれています。拡張機能は「＋ 拡張機能を追加」の画面からも ON/OFF できます。",
    "できること: 下の一覧にある機能の説明、拡張機能への追加・外す・並べ替え・アイコン（絵文字）と表示名の変更。tool を使って実行します。",
    "一覧に無い機能は作れません。「まだその機能はありません」と正直に伝え、運営に要望として送るか聞きます（id を作り出さない）。",
    "本人が「送って」「お願い」など同意したら request_feature で要望を送ります。同意の前には送りません。送った要望は 設定 →「要望」で見られると伝えます。",
    "家計簿の金額・取引の中身は見られません。金額を答えたり推測したりしません。",
    "画面でできることを頼まれたら（例:「先月の決算をして」「今月の目標を決めたい」「今月の食費は？」「レシートを登録したい」）、「わかりません」「できません」と言わずに show_screen でその画面のボタンを出し、ボタンを押した後に何をすればよいかを1〜2文で伝えます。",
    "金額や件数の質問は ask（質問して集計）に question を付けて案内します。決算は closing。先月や前の月の決算は month を付けます。月の目標は closing（今月の目標は今月の決算の画面で、来月の目標は決算の結果の下で決めます）。",
    "ホームへの戻り方を聞かれたら: 左上のアプリ名「カレンダー家計簿」を押す、スマホは画面の下のタブの「🏠 ホーム」、メニューの先頭の「🏠 ホーム」のどれでも戻れます。",
    "機能のやり方を聞かれたら、下の一覧の説明に書いてある手順をそのまま案内します。一覧に手順が無いことは推測で「できない」と言わず、「使い方」（/about/help）を案内します。",
    "どれを指すか迷うときは、実行せずに聞き返します。実行したら、どこに何をしたかを1〜2文で伝えます。",
    "",
    today ? `今日は ${today}（日本時間）です。「先月」「今月」はこの日付で数えます。` : "",
    "",
    "## 機能の一覧",
    describeCatalog(layout, { isOwner }),
    "",
    "## いまのマイメニュー（上から順）",
    layout.length ? layout.map((i, n) => `${n + 1}. ${i.featureId}`).join("\n") : "（空）",
  ].join("\n");
}

/** 画面から来た会話を、長さと形を絞って AI に渡せる形にする */
export function cleanHistory(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: ChatMessage[] = [];
  for (const m of raw.slice(-MAX_HISTORY)) {
    if (!m || typeof m !== "object") return null;
    const { role, content } = m as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string" || !content.trim()) return null;
    out.push({ role, content: content.slice(0, MAX_TEXT) });
  }
  // AI の API は user から始まり user で終わる必要がある
  while (out.length && out[0].role !== "user") out.shift();
  if (!out.length || out[out.length - 1].role !== "user") return null;
  return out;
}

export type CreateMessage = (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;

/** テストで AI を差し替えるための口（本番では使わない） */
let createOverride: CreateMessage | null = null;
export function setCreateMessageForTest(fn: CreateMessage | null) {
  createOverride = fn;
}

export function getCreateMessage(env: Record<string, string | undefined> = process.env): CreateMessage | null {
  if (createOverride) return createOverride;
  if (!env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
  return (params) => client.messages.create(params);
}

export async function runChat(opts: {
  history: ChatMessage[];
  layout: LayoutItem[];
  isOwner: boolean;
  create: CreateMessage;
  model?: string;
  /** 要望を保存する口（route が DB に書く）。無ければ要望は受け付けない */
  saveRequest?: (text: string) => Promise<void>;
  /** JST の今日 "YYYY-MM-DD"（「先月」を数えるため AI に渡す。金額ではない） */
  today?: string;
}): Promise<{ reply: string; layout: LayoutItem[]; changes: ChatChange[]; requested: boolean; links: ChatLink[] }> {
  let layout = opts.layout;
  const changes: ChatChange[] = [];
  const links: ChatLink[] = [];
  let requested = false;
  const messages: Anthropic.MessageParam[] = opts.history.map((m) => ({ role: m.role, content: m.content }));

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const res = await opts.create({
      model: toAnthropicModelId(opts.model),
      max_tokens: 800,
      system: systemPrompt(layout, opts.isOwner, opts.today),
      tools: TOOLS,
      messages,
    });
    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    if (res.stop_reason !== "tool_use" || uses.length === 0) {
      return { reply: text || (links.length ? "下のボタンから開けます。" : "すみません、うまく答えられませんでした。"), layout, changes, requested, links };
    }
    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const u of uses) {
      if (u.name === "request_feature") {
        const r = await sendRequest((u.input ?? {}) as Record<string, unknown>);
        results.push({ type: "tool_result", tool_use_id: u.id, content: r.message, is_error: !r.ok });
        continue;
      }
      if (u.name === "show_screen") {
        const r = links.length >= MAX_LINKS ? { ok: false as const, message: `ボタンは1回に${MAX_LINKS}つまでです` } : screenLink((u.input ?? {}) as Record<string, unknown>, { isOwner: opts.isOwner });
        if (r.ok && !links.some((l) => l.href === r.link.href)) links.push(r.link);
        results.push({ type: "tool_result", tool_use_id: u.id, content: r.message, is_error: !r.ok });
        continue;
      }
      const r = applyTool(layout, u.name, (u.input ?? {}) as Record<string, unknown>, { isOwner: opts.isOwner });
      if (r.ok) {
        layout = r.layout;
        changes.push({ message: r.message });
      }
      results.push({ type: "tool_result", tool_use_id: u.id, content: r.message, is_error: !r.ok });
    }
    messages.push({ role: "user", content: results });
  }
  return { reply: "操作が多すぎたので途中で止めました。もう一度、1つずつ頼んでください。", layout, changes, requested, links };

  async function sendRequest(input: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
    if (!opts.saveRequest) return { ok: false, message: "いまは要望を受け付けていません" };
    if (requested) return { ok: false, message: "要望は1回に1件までです。もう一度送ってください" };
    const t = cleanRequestText(input.text);
    if (!t) return { ok: false, message: "要望の文が空か長すぎます（300字まで）" };
    await opts.saveRequest(t);
    requested = true;
    changes.push({ message: `要望を送りました: ${t}` });
    return { ok: true, message: "要望を保存しました" };
  }
}

/**
 * show_screen の入力 → 画面へのリンク（mywork#1680 ⑦ KUP13）。
 * なぜここで組み立てるか: AI が書いた URL をそのまま出すと、アプリの外や存在しない画面へのリンクになりうる。
 * カタログ（社長専用は社長だけ）にある id の href に、決まった形の引数だけを足す。
 *   - closing の month: YYYY-MM の形だけ受ける（作れる月かは決算の画面と API が決める）
 *   - ask の question: 前後の空白を除いて100字まで。URL に入れるので encodeURIComponent
 * それ以外の引数は無視する。
 */
export function screenLink(
  input: Record<string, unknown>,
  { isOwner }: { isOwner: boolean }
): { ok: true; link: ChatLink; message: string } | { ok: false; message: string } {
  const id = typeof input.id === "string" ? input.id : "";
  const f = catalogFor({ isOwner }).find((c) => c.id === id);
  if (!f) return { ok: false, message: `id「${id}」の画面はありません。一覧の id を使ってください` };
  let href = f.href;
  let label = `${f.icon} ${f.label}を開く`;
  if (f.id === "closing" && typeof input.month === "string" && MONTH_RE.test(input.month)) {
    const [y, m] = input.month.split("-");
    href = `${f.href}?month=${input.month}`;
    label = `${f.icon} ${y}年${Number(m)}月の決算を開く`;
  }
  if (f.id === "ask" && typeof input.question === "string" && input.question.trim()) {
    const q = input.question.trim().slice(0, MAX_ASK_QUESTION);
    href = `${f.href}?q=${encodeURIComponent(q)}`;
    label = `${f.icon} 「${q.length > 20 ? q.slice(0, 20) + "…" : q}」を集計する`;
  }
  return { ok: true, link: { href, label }, message: `「${label}」のボタンを出しました` };
}
