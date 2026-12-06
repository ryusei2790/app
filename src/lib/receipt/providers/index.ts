/**
 * @file lib/receipt/providers/index.ts
 * @description 環境変数から使う提供元を選ぶ窓口（設計書 2-4）。
 *   RECEIPT_PARSER = mock（既定）| openrouter | anthropic
 *   RECEIPT_MODEL  = 例 anthropic/claude-sonnet-5.5（openrouter）、claude-sonnet-5-5（anthropic）
 *   RECEIPT_PROVIDER_ORDER = OpenRouter で固定する提供元（カンマ区切り。例 anthropic）
 *   RECEIPT_MODEL_FREE = 無料の人の AI（安い AI。例 claude-haiku-5-5）。未設定なら RECEIPT_MODEL
 *   RECEIPT_MODEL_PAID = 本人・有料の人の AI（高い AI。例 claude-sonnet-5-5）。未設定なら RECEIPT_MODEL
 *   （区分ごとの AI は mywork#1729 K2。区分は lib/plan.ts。どちらも入れなければ今までと同じ動き）
 * 鍵が無い・本番でモックのまま、のような設定ミスは、黙って失敗させずにここで止める。
 */

import { createAnthropicProvider } from "./anthropic";
import { createMockProvider } from "./mock";
import { createOpenRouterProvider } from "./openrouter";
import type { ReceiptProvider } from "./types";
import { usesPaidAi, type UserPlan } from "@/lib/plan";

type Env = Record<string, string | undefined>;

/**
 * RECEIPT_MODEL が OpenRouter 形式（anthropic/claude-sonnet-5.5）のまま anthropic に切り替えても動くよう、
 * Anthropic の ID（claude-sonnet-5-5）に直す。未設定なら Sonnet 5.5。
 */
export function toAnthropicModelId(model: string | undefined): string {
  if (!model) return "claude-sonnet-5-5";
  if (!model.startsWith("anthropic/")) return model;
  return model.slice("anthropic/".length).replace(/\./g, "-");
}

/** 空・空白だけの値は「入れていない」と同じに扱う（Vercel で値を消し忘れて空のまま残ったときに、空のモデル名で呼ばない） */
function setOrUndefined(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

/**
 * 区分ごとのモデル名（提供元の形のまま。Anthropic の ID への直しは getReceiptProvider で行う）。
 * 区分ごとの値が無ければ RECEIPT_MODEL に戻す。こうしておくと、本番に新しい環境変数を入れるまで動きが変わらない。
 */
export function receiptModelFor(plan: UserPlan, env: Env = process.env): string | undefined {
  const specific = usesPaidAi(plan) ? env.RECEIPT_MODEL_PAID : env.RECEIPT_MODEL_FREE;
  return setOrUndefined(specific) ?? setOrUndefined(env.RECEIPT_MODEL);
}

/**
 * @param opts.plan その人の区分（lib/plan.ts の getUserPlan）。渡さないと区分に関係なく RECEIPT_MODEL を使う
 *   （評価の道具など、人がいない呼び方のため）
 */
export function getReceiptProvider(env: Env = process.env, opts: { plan?: UserPlan } = {}): ReceiptProvider {
  const model = opts.plan ? receiptModelFor(opts.plan, env) : setOrUndefined(env.RECEIPT_MODEL);
  const kind = env.RECEIPT_PARSER ?? (env.NODE_ENV === "production" ? undefined : "mock");
  switch (kind) {
    case "mock":
      return createMockProvider();
    case "openrouter":
      if (!env.OPENROUTER_API_KEY) throw new Error("RECEIPT_PARSER=openrouter には OPENROUTER_API_KEY が必要です");
      return createOpenRouterProvider({
        apiKey: env.OPENROUTER_API_KEY,
        model: model ?? "anthropic/claude-sonnet-5.5",
        providerOrder: (env.RECEIPT_PROVIDER_ORDER ?? "anthropic").split(",").map((s) => s.trim()).filter(Boolean),
      });
    case "anthropic":
      if (!env.ANTHROPIC_API_KEY) throw new Error("RECEIPT_PARSER=anthropic には ANTHROPIC_API_KEY が必要です");
      return createAnthropicProvider({ apiKey: env.ANTHROPIC_API_KEY, model: toAnthropicModelId(model) });
    default:
      throw new Error("RECEIPT_PARSER を mock / openrouter / anthropic のどれかに設定してください");
  }
}
