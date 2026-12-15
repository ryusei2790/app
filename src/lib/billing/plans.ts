/**
 * @file lib/billing/plans.ts
 * @description プランと、その人がいま何を使えるか（mywork#1729 K8）。DB・環境変数に触らない純粋な関数だけ。
 *
 * 本人の決定（12/06・12/12・12/13、#1729・#1835。資料 kakebo_next/docs/2026-12-05_家計簿の公開準備_残りと決めること.md 0章）:
 *   - はじめの3か月 月300円 … レシート月10枚（途中で上げれば、その月からそのプランの枚数）
 *   - 60枚プラン   月500円 … レシート月60枚（3か月のあと、何もしなければここへ自動で移る＝K9・K10）
 *   - 150枚プラン 月1,200円 … レシート月150枚
 *   - 本人（OWNER_USER_IDS）… 上限なし
 *   - レシートを読む AI はどれも「高い AI」（今の RECEIPT_MODEL）
 *   - 正規に進まなかった人（契約なし・解約・未払い）… レシートの画像入力・決算・案内チャットは止める。
 *     手入力・CSV・グラフ・データは残す。AI 接続（MCP）と外向き API は、12/15 ⑥B で上のプランだけに変更（mywork#1863。下の API_PLAN_IDS）
 *
 * K8 で作るのは「判定」まで。契約なしの人を実際に止めるのは K10（それまでは今の無料の上限のまま。
 * receiptQuotaFor の none の行）。契約の表を書くのは K9（Stripe の Webhook）。
 */

export type PlanId = "intro" | "standard" | "large";

export interface PlanDef {
  id: PlanId;
  /** 画面に出す名前（仮。本人が言っていない所） */
  label: string;
  /** 月額（円・税込） */
  priceYen: number;
  /** レシート読み取りの月の枚数（暦の月・日本時間） */
  receiptMonth: number;
}

export const PLANS: Record<PlanId, PlanDef> = {
  intro: { id: "intro", label: "はじめの3か月", priceYen: 300, receiptMonth: 10 },
  standard: { id: "standard", label: "60枚プラン", priceYen: 500, receiptMonth: 60 },
  large: { id: "large", label: "150枚プラン", priceYen: 1200, receiptMonth: 150 },
};

/**
 * AI 接続（MCP）と外向き API（API キー）を使えるプラン（12/15 本人の答え ⑥B「上のプランだけ」の AI の読み。mywork#1863）。
 * いまは 150枚プラン（large）だけ。60枚プラン（standard）も使えるようにするなら、ここに "standard" を足す1行でよい。
 * 本人（OWNER_USER_IDS）は契約に関係なく使える
 */
export const API_PLAN_IDS: readonly PlanId[] = ["large"];

/** API・MCP が使えないときの一言（403 と MCP のエラーで同じ文を使う）。プラン名は API_PLAN_IDS から作る */
export function apiPlanMessage(): string {
  const names = API_PLAN_IDS.map((id) => PLANS[id].label).join("・");
  return `API と AI 接続は${names}で使えます。設定のプランからお選びください。`;
}

export function isPlanId(v: unknown): v is PlanId {
  return v === "intro" || v === "standard" || v === "large";
}

/** Stripe の契約の状態（subscription.status）。DB の CHECK と同じ */
export type ContractStatus =
  | "active"
  | "trialing"
  | "past_due"
  | "canceled"
  | "unpaid"
  | "incomplete"
  | "incomplete_expired"
  | "paused";

/**
 * 使える状態。past_due（引き落とし失敗で Stripe が取り直している間）は使えるままにする。
 * 取り直しが尽きれば Stripe が unpaid・canceled に変え、そこで止まる（AI が置いた値）
 */
const ENTITLED_STATUSES: ReadonlySet<ContractStatus> = new Set(["active", "trialing", "past_due"]);

/**
 * Webhook が届かなかったときの守り: 期間の終わりからこれだけ過ぎても「使える状態」のままなら、契約なしと見る。
 * 毎月の更新の Webhook が少し遅れても止まらない長さにしてある
 */
export const PERIOD_END_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

/** 契約の表の1行（読み取りに要る所だけ） */
export interface PlanContract {
  plan: PlanId;
  status: ContractStatus;
  currentPeriodEnd: Date | null;
}

/** レシートを読む AI。どのプランも高い AI（12/13）。安い AI に分けるときはここに足す */
export type ReceiptAi = "high";

/** その人がいま使えるもの */
export interface Entitlement {
  /** owner＝本人／plan＝プランの契約が生きている／none＝契約なし・解約・未払い */
  kind: "owner" | "plan" | "none";
  plan: PlanDef | null;
  /** 本人の決定どおりにしたときの、AI を使う3つ（none は止める。実際に止めるのは K10） */
  receiptImage: boolean;
  closing: boolean;
  chat: boolean;
  /** どの人も残す（こちらの AI 代がかからない・預かったデータを人質にしない） */
  manualEntry: true;
  csv: true;
  /** AI 接続（MCP）と外向き API（API キー）。API_PLAN_IDS のプランと本人だけ */
  api: boolean;
  receiptAi: ReceiptAi | null;
}

const ALWAYS = { manualEntry: true, csv: true } as const;

/** 契約が「いま使える」か */
export function isContractLive(c: PlanContract, now: Date): boolean {
  if (!ENTITLED_STATUSES.has(c.status)) return false;
  if (c.currentPeriodEnd && now.getTime() > c.currentPeriodEnd.getTime() + PERIOD_END_GRACE_MS) return false;
  return true;
}

/**
 * その人がいま何を使えるかを決める。
 * @param owner 本人（OWNER_USER_IDS）か。本人は契約の表を見ない
 * @param contract 契約の表の行（無ければ null）
 */
export function resolveEntitlement(args: { owner: boolean; contract: PlanContract | null; now: Date }): Entitlement {
  if (args.owner) {
    return { kind: "owner", plan: null, receiptImage: true, closing: true, chat: true, receiptAi: "high", api: true, ...ALWAYS };
  }
  const c = args.contract;
  if (c && isPlanId(c.plan) && isContractLive(c, args.now)) {
    return { kind: "plan", plan: PLANS[c.plan], receiptImage: true, closing: true, chat: true, receiptAi: "high", api: API_PLAN_IDS.includes(c.plan), ...ALWAYS };
  }
  return { kind: "none", plan: null, receiptImage: false, closing: false, chat: false, receiptAi: null, api: false, ...ALWAYS };
}

/** DB 関数の integer に収まる最大値（＝上限なし） */
export const UNLIMITED = 2147483647;

/** レシート読み取りの上限（reserve_receipt_parse に渡す形） */
export interface ReceiptQuota {
  /** 1日の上限。UNLIMITED なら1日の上限なし */
  userDay: number;
  /** 月の上限。UNLIMITED なら上限なし */
  userMonth: number;
  /** アプリ全体の月の上限から外すか（外した人の分は全体の枚数にも数えない） */
  exemptGlobal: boolean;
}

/**
 * 人ごとのレシートの上限。
 * - owner: 上限なし・全体にも数えない（10/08・10/30 の本人決定のまま）
 * - plan : プランの月の枚数だけ。1日の上限なし。全体の上限から外す（1人ずつの上限で値段を超えないため）
 * - none : **K10 までは今の無料の上限（1日5・月30・全体に数える）のまま**。K10 で読み取りを止める
 */
export function receiptQuotaFor(ent: Entitlement, legacy: { userDay: number; userMonth: number }): ReceiptQuota {
  switch (ent.kind) {
    case "owner":
      return { userDay: UNLIMITED, userMonth: UNLIMITED, exemptGlobal: true };
    case "plan":
      return { userDay: UNLIMITED, userMonth: ent.plan!.receiptMonth, exemptGlobal: true };
    case "none":
      return { userDay: legacy.userDay, userMonth: legacy.userMonth, exemptGlobal: false };
  }
}

/** 月の上限に当たったときの一言。はじめの3か月の人には「上げればその枚数」を添える */
export function planMonthCapMessage(plan: PlanDef): string {
  const base = `今月のレシート読み取りは${plan.label}の上限（${plan.receiptMonth}枚）に達しました。来月1日に戻ります。手入力なら今すぐ登録できます。`;
  if (plan.id !== "intro") return base;
  return `${base}月${PLANS.standard.priceYen}円（月${PLANS.standard.receiptMonth}枚）・月${PLANS.large.priceYen.toLocaleString("ja-JP")}円（月${PLANS.large.receiptMonth}枚）のプランに上げると、今月からその枚数まで読めます。`;
}
