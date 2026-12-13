/**
 * @file lib/billing/entitlement.ts
 * @description ログイン中の人がいま何を使えるか（mywork#1729 K8）。判定は lib/billing/plans.ts、ここは読む所だけ。
 *
 * 本人（OWNER_USER_IDS）は DB を読まずに上限なし（契約の表に行を作らなくてよいように）。
 * ほかの人は契約の表（plan_contracts）を管理者接続で読む。user は JWT 由来の id だけを受ける（S7）。
 */

import { isOwner } from "@/lib/features";
import { readPlanContractRow } from "@/lib/admin-db";
import { resolveEntitlement, type ContractStatus, type Entitlement, type PlanContract, isPlanId } from "./plans";

type User = { id: string; email?: string };

/** DB の行 → 判定に渡す形。知らないプラン名・状態は「契約なし」に倒す（上限を緩める側に間違えない） */
function toContract(row: Awaited<ReturnType<typeof readPlanContractRow>>): PlanContract | null {
  if (!row || !isPlanId(row.plan)) return null;
  return { plan: row.plan, status: row.status as ContractStatus, currentPeriodEnd: row.currentPeriodEnd };
}

/** @param opts.now テストで期間の終わりを確かめるためだけに使う（本番は省略＝いま） */
export async function getEntitlement(user: User, opts: { now?: Date } = {}): Promise<Entitlement> {
  const now = opts.now ?? new Date();
  if (isOwner(user)) return resolveEntitlement({ owner: true, contract: null, now });
  const contract = toContract(await readPlanContractRow(user.id));
  return resolveEntitlement({ owner: false, contract, now });
}
