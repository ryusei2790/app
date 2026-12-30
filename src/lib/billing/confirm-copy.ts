/**
 * @file lib/billing/confirm-copy.ts
 * @description 申し込みの最終確認の文言と日付の計算（mywork#1729 K11 / #1835 (d)。特商法 12条の6 の最終確認画面）。
 *   設定の「プラン」の確認の段（PlanPanel）と、Stripe Checkout の custom_text（stripe-config.ts）の両方が同じ文を使う。
 *   DB・環境変数・ネットワークに触らない純粋な関数と定数だけ。数字は PLANS から作り、手で書かない。全部税込。
 *
 *   注意: app#70 の price-copy.ts と同じ文を、ファイルが衝突しないよう先にここへ置いている。
 *   文面は 2026-12-14 に本人が確定（判断ページ 2026-12-13_1835-kakebo-lp-price ①「この文で OK」）。勝手に言い換えない。
 *   CONTRACT_TERM_TEXT だけは #70 の文の1文目まで（自動で移ることは確認の段の「4か月目から」の行で出すため、二重にしない）。
 *   #70 のマージ後に、ここから price-copy.ts を読むよう寄せる（後の作業）。
 */

import { PLANS, type PlanId } from "./plans";

/** 最初の価格が続く月数 */
export const INTRO_MONTHS = 3;

/** 暦の日付（時刻なし） */
export interface JaDate { y: number; m: number; d: number }

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 日本時間の暦の日付。UTC に 9 時間足して UTC の暦を読む（環境のタイムゾーンに依らないため） */
export function jstDate(now: Date): JaDate {
  const t = new Date(now.getTime() + JST_OFFSET_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/**
 * n か月後。その日が無い月は月の最後の日（Stripe の更新日の決まりと同じ。1/31 → 2/28）。
 * 月の通し番号に直して足し、翌月 0 日（＝当月末日）で上限をかける。
 */
export function addMonthsClamped(d: JaDate, n: number): JaDate {
  const idx = d.y * 12 + (d.m - 1) + n;
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { y, m, d: Math.min(d.d, last) };
}

/** "2027年3月13日" */
export function formatJa(d: JaDate): string {
  return `${d.y}年${d.m}月${d.d}日`;
}

const yen = (n: number) => `${n.toLocaleString("ja-JP")}円`;

// ─── #70 と同じ文（1字も変えない。CONTRACT_TERM_TEXT は1文目まで） ───────────────────────────────
const I = PLANS.intro;
const S = PLANS.standard;

export const PRICE_HEADLINE = `最初の${INTRO_MONTHS}か月は月${yen(I.priceYen)}（税込）、${INTRO_MONTHS + 1}か月目から自動で月${yen(S.priceYen)}（税込）`;
export const PRICE_SUBLINE = `はじめて申し込む方が対象です。レシートの写真の読み取りは、最初の${INTRO_MONTHS}か月は月${I.receiptMonth}枚まで、${INTRO_MONTHS + 1}か月目からは月${S.receiptMonth}枚まで。解約するまで毎月自動で更新されます。`;
export const PAYMENT_TEXT = "申し込みの時に1か月分、その後は毎月の更新日に、登録したクレジットカードから自動でお支払いいただきます。決済は Stripe が行います。";
export const CANCEL_TEXT = "設定の「プラン」→「お支払いの管理」から手続きできます。解約すると次の更新日からのお支払いが止まり、支払い済みの期間の終わりまで使えます。日割りの返金はありません。";
export const AFTER_CANCEL_TEXT = "手入力・CSV の取り込み・グラフ・データの書き出しは使えます。レシートの写真の読み取り・決算・案内のチャットは止まります。データは消えません。";
export const CONTRACT_TERM_TEXT = "1か月ごとの契約で、解約するまで毎月自動で更新されます（終わりの日はありません）。";

/** 日付の但し書き（画面の小さな字） */
export const DATE_NOTE = "日付は今日お申し込みの場合です。決済の画面で申し込みを確定した日が毎月の更新日になります（29〜31日のときは、その日が無い月はその月の最後の日）。";

/** 使わない言葉（テストで全文を検査する）。「0円」は「300円」の一部にも当たるので、検査側で数字の直後を除く */
export const AVOID_WORDS: readonly string[] = [
  "無料", "お試し", "0円", "通常価格", "定価", "オフ", "円引き", "割引", "今だけ", "期間限定", "キャンペーン", "300円から", "300円〜", "お得", "いつでも",
];

export interface ConfirmRow { key: string; label: string; text: string }

/** 1年の目安の文。intro は 3か月分＋残り9か月分、それ以外は12か月分。「目安」と必ず断る */
function yearText(choice: PlanId): string {
  if (choice === "intro") {
    const rest = 12 - INTRO_MONTHS;
    const total = I.priceYen * INTRO_MONTHS + S.priceYen * rest;
    return `${S.label}のまま1年使った場合、${I.priceYen}円×${INTRO_MONTHS}か月＋${S.priceYen}円×${rest}か月＝${yen(total)}（税込）。途中でプランを上げると変わります。あくまで目安です。`;
  }
  const p = PLANS[choice];
  return `${p.label}のまま1年使った場合、${yen(p.priceYen)}×12か月＝${yen(p.priceYen * 12)}（税込）。あくまで目安です。`;
}

/**
 * 確認の段に出す行。今日（申し込みの日）を起点に、次のお支払い・移る日を計算する。
 * 設計意図: 300円と500円で表現の大きさ・強さを変えない（文の形だけで違いを出す）。
 */
export function confirmRows(choice: PlanId, now: Date): ConfirmRow[] {
  const today = jstDate(now);
  const at = (n: number) => formatJa(addMonthsClamped(today, n));
  const common: ConfirmRow[] = [
    { key: "term", label: "契約の期間", text: CONTRACT_TERM_TEXT },
    { key: "payment", label: "お支払いの方法", text: PAYMENT_TEXT },
    { key: "cancel", label: "解約の方法と条件", text: CANCEL_TEXT },
    { key: "afterCancel", label: "解約したあと", text: AFTER_CANCEL_TEXT },
    { key: "year", label: "1年の目安", text: yearText(choice) },
  ];
  const [term, ...rest] = common;
  if (choice === "intro") {
    return [
      { key: "plan", label: "申し込む内容", text: PRICE_HEADLINE },
      { key: "today", label: "今日のお支払い", text: `${yen(I.priceYen)}（税込）。決済が終わるとすぐ使えます。レシートの写真の読み取りは月${I.receiptMonth}枚まで。` },
      { key: "intro", label: "2回目・3回目のお支払い", text: `${at(1)}・${at(2)}に、${yen(I.priceYen)}（税込）ずつ。` },
      { key: "switch", label: "4か月目から", text: `${at(3)}のお支払いから、何もしなければ自動で月${yen(S.priceYen)}（税込）の${S.receiptMonth}枚プラン（レシートの写真の読み取り 月${S.receiptMonth}枚まで）に移ります。` },
      term, ...rest,
    ];
  }
  const p = PLANS[choice];
  return [
    { key: "plan", label: "申し込む内容", text: `${p.label} 月${yen(p.priceYen)}（税込）` },
    { key: "today", label: "今日のお支払い", text: `${yen(p.priceYen)}（税込）。決済が終わるとすぐ使えます。レシートの写真の読み取りは月${p.receiptMonth}枚まで。` },
    { key: "next", label: "次のお支払い", text: `${at(1)}。その後も毎月の更新日に${yen(p.priceYen)}（税込）。` },
    term, ...rest,
  ];
}

const SUBMIT_TAIL = "決済が終わるとすぐ使えます。お支払いは申し込みの時に1か月分、その後は毎月の更新日に、このカードから自動で。解約は家計簿の設定の「プラン」→「お支払いの管理」から。解約すると次の更新日からのお支払いが止まり、支払い済みの期間の終わりまで使えます。日割りの返金はありません。";

/** Stripe Checkout の支払いボタンの上（custom_text.submit。1,200 字まで・平文） */
export function checkoutSubmitMessage(choice: PlanId, now: Date): string {
  if (choice === "intro") {
    const sw = formatJa(addMonthsClamped(jstDate(now), INTRO_MONTHS));
    return `${PRICE_HEADLINE}。レシートの写真の読み取りは、最初の${INTRO_MONTHS}か月は月${I.receiptMonth}枚まで。今日のお申し込みなら、${sw}のお支払いから月${yen(S.priceYen)}（${S.label}・レシートの写真の読み取り 月${S.receiptMonth}枚まで）になり、解約するまで毎月自動で更新されます。${SUBMIT_TAIL}`;
  }
  const p = PLANS[choice];
  return `${p.label} 月${yen(p.priceYen)}（税込）。レシートの写真の読み取りは月${p.receiptMonth}枚まで。解約するまで毎月自動で更新されます。${SUBMIT_TAIL}`;
}

/** Stripe Checkout の支払いボタンの下（custom_text.after_submit。1,200 字まで・平文） */
export function checkoutAfterSubmitMessage(choice: PlanId): string {
  return `1年の目安: ${yearText(choice)}解約したあとも、手入力・CSV の取り込み・グラフ・データの書き出しは使えます（レシートの写真の読み取り・決算・案内のチャットは止まります。データは消えません）。`;
}
