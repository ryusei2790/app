/**
 * @file lib/plan.ts
 * @description 人ごとの区分（本人／有料／無料）を返す口（mywork#1729 K2）。
 *
 * 区分で変わるもの（今はレシートの AI だけ。上限は K8 でここにつなぐ）:
 *   owner … 本人（OWNER_USER_IDS）。高い AI・上限なし
 *   paid  … 有料の契約がある人。高い AI（K8 で契約の表ができるまで、誰もここに入らない）
 *   free  … それ以外。安い AI
 *
 * 有料かどうかの判定は引数で差し込めるようにしてある。K8 で契約の表（DB）ができたら、
 * 既定の hasPaidPlan をその表を読む関数に替えるだけで、呼ぶ側（API）は変えなくてよい。
 * そのため今は DB を読まないが、最初から async にしてある。
 */

import { isOwner } from "@/lib/features";

export type UserPlan = "owner" | "paid" | "free";

type Env = Record<string, string | undefined>;

export interface UserPlanDeps {
  env?: Env;
  /** 有料の契約があるか。K8 までは誰も有料でないので、既定は常に false */
  hasPaidPlan?: (userId: string) => Promise<boolean>;
}

const noPaidPlanYet = async () => false;

/**
 * その人の区分を返す。
 * 本人の判定を先にするのは、本人が試しに契約しても「上限なし」の扱いが崩れないようにするため。
 * 有料の判定が失敗したときは free に倒す（払っていない人に高い AI を出すより、払っている人が一時的に安い AI になる方が害が小さい）。
 */
export async function getUserPlan(user: { id: string; email?: string }, deps: UserPlanDeps = {}): Promise<UserPlan> {
  const env = deps.env ?? process.env;
  if (isOwner(user, env)) return "owner";
  try {
    if (await (deps.hasPaidPlan ?? noPaidPlanYet)(user.id)) return "paid";
  } catch (e) {
    console.error("[plan] 有料の判定に失敗（無料として扱う）", e instanceof Error ? e.message : "unknown");
  }
  return "free";
}

/** 高い AI（RECEIPT_MODEL_PAID）を使う区分か。本人も有料と同じ AI を使う（本人の決定 4、12/06） */
export function usesPaidAi(plan: UserPlan): boolean {
  return plan !== "free";
}
