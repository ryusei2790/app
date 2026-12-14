/**
 * @file lib/billing/price-copy.ts
 * @description 値段まわりの画面の文を1か所で作る（mywork#1729 K11・#1835）。純粋な関数・定数だけ。
 *
 * なぜここに集めるか: 入口ページ・特定商取引法に基づく表記・使い方で同じ値段の言葉を別々に書くと、
 * 片方だけ直して食い違う（照合表 4-8節 11・K1-4）。数字は plans.ts の PLANS から作り、手で書かない。
 * 全部税込。文は本人の決定（12/13）と照合表の K3・G の番号に沿った確定の文で、勝手に言い換えない。
 */

import { PLANS } from "./plans";

/** はじめの価格が続く月数（K9 の契約の切り替えと同じ3か月） */
export const INTRO_MONTHS = 3;

const yen = (n: number) => n.toLocaleString("ja-JP");
const intro = PLANS.intro;
const standard = PLANS.standard;
const large = PLANS.large;

/** 入口のいちばん上の1行目。値段と条件を1つの文にして、同じ大きさ・色で出す（K3-7・G7） */
export const PRICE_HEADLINE = `最初の${INTRO_MONTHS}か月は月${yen(intro.priceYen)}円（税込）、${INTRO_MONTHS + 1}か月目から自動で月${yen(standard.priceYen)}円（税込）`;

/** 入口のいちばん上の2行目。対象・枚数・自動更新の条件 */
export const PRICE_SUBLINE = `はじめて申し込む方が対象です。レシートの写真の読み取りは、最初の${INTRO_MONTHS}か月は月${intro.receiptMonth}枚まで、${INTRO_MONTHS + 1}か月目からは月${standard.receiptMonth}枚まで。解約するまで毎月自動で更新されます。`;

/** 「料金」の3行 */
export const PRICE_LINES: readonly string[] = [
  `最初の${INTRO_MONTHS}か月: 月${yen(intro.priceYen)}円（レシートの写真の読み取り 月${intro.receiptMonth}枚まで）。はじめて申し込むときだけ選べます`,
  `${INTRO_MONTHS + 1}か月目から: 何もしなければ自動で月${yen(standard.priceYen)}円（${standard.label}・月${standard.receiptMonth}枚まで）`,
  `${large.label}: 月${yen(large.priceYen)}円（月${large.receiptMonth}枚まで）。最初から選ぶことも、途中で上げることもできます`,
];

/** 1年の目安。60枚プランのまま1年使った場合の合計を計算で作る */
export const YEAR_ESTIMATE_YEN = intro.priceYen * INTRO_MONTHS + standard.priceYen * (12 - INTRO_MONTHS);
export const YEAR_ESTIMATE = `${standard.label}のまま1年使った場合、${yen(intro.priceYen)}円×${INTRO_MONTHS}か月＋${yen(standard.priceYen)}円×${12 - INTRO_MONTHS}か月＝${yen(YEAR_ESTIMATE_YEN)}円（税込）。途中でプランを上げると変わります。あくまで目安です。`;

export const PAYMENT_TEXT =
  "申し込みの時に1か月分、その後は毎月の更新日に、登録したクレジットカードから自動でお支払いいただきます。決済は Stripe が行います。";

export const AUTO_SWITCH_TEXT = `最初の${INTRO_MONTHS}か月（${INTRO_MONTHS}回分のお支払い）が終わると、何もしなければ${INTRO_MONTHS + 1}か月目のお支払いから月${yen(standard.priceYen)}円の${standard.receiptMonth}枚プランに移ります。`;

export const CANCEL_TEXT =
  "設定の「プラン」→「お支払いの管理」から手続きできます。解約すると次の更新日からのお支払いが止まり、支払い済みの期間の終わりまで使えます。日割りの返金はありません。";

export const AFTER_CANCEL_TEXT =
  "手入力・CSV の取り込み・グラフ・データの書き出しは使えます。レシートの写真の読み取り・決算・案内のチャットは止まります。データは消えません。";

/** 特定商取引法の表の「契約の期間と自動更新」 */
export const CONTRACT_TERM_TEXT = `1か月ごとの契約で、解約するまで毎月自動で更新されます（終わりの日はありません）。最初の${INTRO_MONTHS}か月が終わると、何もしなければ${INTRO_MONTHS + 1}か月目のお支払いから月${yen(standard.priceYen)}円の${standard.receiptMonth}枚プランに自動で移ります。`;

/** 特定商取引法の表の「プランを上げるとき」 */
export const UPGRADE_TEXT = `${large.receiptMonth}枚プランへ上げると、今の期間の残りの差額をその場でお支払いいただき、次の更新日から月${yen(large.priceYen)}円になります。最初の${INTRO_MONTHS}か月から${standard.receiptMonth}枚プランへ上げると、次の更新日から月${yen(standard.priceYen)}円になります。`;

/** 特定商取引法の表の「解約（申込みの撤回・解除）」 */
export const REFUND_TEXT = `${CANCEL_TEXT}デジタルのサービスのため、お支払いのあとのお客様のご都合による返金はお受けしていません。`;
