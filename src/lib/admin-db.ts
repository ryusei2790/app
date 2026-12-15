/**
 * @file lib/admin-db.ts
 * @description RLS を通らない管理者接続（prisma）を使う処理だけを集めた窓口。
 *
 * なぜ分けるか:
 *   ふだんの DB 操作は lib/db.ts の withUserDb（RLS が効く）だけで行う。ただし
 *   「全員の中から定期の展開が必要な人を探す」「アプリ全体のレシート読み取り回数を数える」のように
 *   1人の権限では見えないものが要る処理がある。それをここに閉じ込め、
 *   - 引数は検証済みの値だけ（ユーザー ID は JWT 由来、日付は JST の今日）
 *   - 返すのは必要最小限（ID や件数）で、他人の取引の中身は返さない
 *   とする。eslint で、このファイル以外から prisma を直接 import することを禁止している。
 */

import { prisma } from "./prisma";
import { dateOnlyToDb } from "./date/jst";
import type { Utm } from "./lp/utm";

/** 今日まで展開が済んでいない有効な定期を持つ人の ID（定期実行 R5 用） */
export async function listUserIdsWithPendingFixedCosts(today: string): Promise<string[]> {
  const rows = await prisma.fixedCost.findMany({
    where: {
      isActive: true,
      startDate: { lte: dateOnlyToDb(today) },
      OR: [{ generatedThrough: null }, { generatedThrough: { lt: dateOnlyToDb(today) } }],
    },
    distinct: ["userId"],
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

// ─── レシート読み取りの回数（テスト一覧 E）。上限の判断そのものは lib/quota.ts ─────────────

export interface ReceiptUsageCounts {
  usedDay: number;
  usedMonth: number;
  usedGlobal: number;
}

/**
 * 上限内なら予約を1行入れて id を返す（DB 関数 reserve_receipt_parse。ロック→数える→入れる を1文で行う）。
 * 超えていれば logId=null と理由。userId は JWT 由来の検証済みの値だけを渡すこと。
 */
export async function reserveReceiptParseRow(args: {
  userId: string;
  userMonth: number;
  userDay: number;
  globalMonth: number;
  exemptGlobal: boolean;
  now: Date;
}): Promise<ReceiptUsageCounts & { logId: string | null; reason: string | null }> {
  const rows = await prisma.$queryRaw<
    { log_id: string | null; reason: string | null; used_day: number; used_month: number; used_global: number }[]
  >`SELECT * FROM public.reserve_receipt_parse(
      ${args.userId}::uuid, ${args.userMonth}::int, ${args.userDay}::int,
      ${args.globalMonth}::int, ${args.exemptGlobal}::boolean, ${args.now}::timestamptz)`;
  const r = rows[0];
  return { logId: r.log_id, reason: r.reason, usedDay: r.used_day, usedMonth: r.used_month, usedGlobal: r.used_global };
}

/** 予約を閉じる。本人の・まだ予約中の行だけを変える（他人の id を渡されても何もしない） */
export async function finishReceiptParseRow(
  logId: string,
  userId: string,
  status: "succeeded" | "failed" | "cancelled",
  usage: { model?: string; inputTokens?: number; outputTokens?: number; costUsd?: number } = {},
  outcome?: ReceiptParseOutcome
): Promise<void> {
  await prisma.receiptParseLog.updateMany({
    where: { id: logId, userId, status: "reserved" },
    data: {
      status,
      finishedAt: new Date(),
      model: usage.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costUsd: usage.costUsd,
    },
  });
  if (outcome) await recordReceiptParseOutcome(logId, userId, outcome);
}

/**
 * 読み取りの結果の種類（mywork#1680 KP3）。残すのは種類だけで、レシートの中身・写真は入れない（P5）。
 *   draftStatus   … 読めたときの下書きの状態（ok＝警告なし / needs_review＝警告あり / unsupported）
 *   warningCodes  … 警告の種類のコード（文面は入れない）
 *   failureReason … 失敗・取り消しの種類
 */
export interface ReceiptParseOutcome {
  draftStatus?: "ok" | "needs_review" | "unsupported";
  warningCodes?: string[];
  failureReason?: "provider_error" | "timeout" | "cancelled";
}

/**
 * 結果の種類を書く。予約を閉じる本体（finishReceiptParseRow の updateMany）とは分け、**失敗しても投げない**。
 * なぜ分けるか:
 *   列は migration 20261203100000 で足す。本番に当たる前（列が無い）でも、回数の記録と利用者への応答は今までどおり動かすため。
 *   列が無いときの Postgres のエラー（42703）を含め、ここで起きたことは種類だけを記録して読み取りを止めない
 * 本人の行だけを変える（他人の id を渡されても何もしない）のは本体と同じ。
 */
async function recordReceiptParseOutcome(logId: string, userId: string, outcome: ReceiptParseOutcome): Promise<void> {
  const codes = [...new Set(outcome.warningCodes ?? [])];
  try {
    await prisma.$executeRaw`
      UPDATE public.receipt_parse_logs
         SET draft_status = ${outcome.draftStatus ?? null},
             warning_codes = ${codes}::text[],
             failure_reason = ${outcome.failureReason ?? null}
       WHERE id = ${logId}::uuid AND user_id = ${userId}::uuid`;
  } catch (e) {
    const code = (e as { meta?: { code?: string } })?.meta?.code ?? (e as { code?: string })?.code ?? "unknown";
    console.warn("[receipts/parse] 結果の種類を記録できませんでした", code);
  }
}

// ─── プランの契約（mywork#1729 K8）。書くのは K9 の Webhook、ここは読むだけ ─────────────

/** 契約の表の1行（読むのに要る所だけ。Stripe の ID は返さない） */
export interface PlanContractRow {
  plan: string;
  status: string;
  currentPeriodEnd: Date | null;
}

/**
 * Postgres の「表が無い」（42P01）か。Prisma（driver adapter）はエラーの形が版で変わるので、
 * 入れ子の code・originalCode とメッセージのどこかに出ていれば当たりとする
 */
export function isUndefinedTableError(e: unknown, depth = 0): boolean {
  if (!e || typeof e !== "object" || depth > 4) return false;
  const o = e as Record<string, unknown>;
  for (const k of ["code", "originalCode"]) if (o[k] === "42P01") return true;
  if (typeof o.message === "string" && /42P01|relation "?(public\.)?plan_contracts"? does not exist/.test(o.message)) return true;
  for (const k of ["meta", "cause", "driverAdapterError"]) if (isUndefinedTableError(o[k], depth + 1)) return true;
  return false;
}

/**
 * 本人の契約を読む。無ければ null。
 * 表がまだ無い本番（migration 20261213000000 の前）でも読み取りを止めないよう、**表が無いときだけ** null を返す
 * （＝契約なし＝今の無料の上限のまま）。ほかのエラーは投げる（払っている人を黙って下げないため）
 */
export async function readPlanContractRow(userId: string): Promise<PlanContractRow | null> {
  try {
    const rows = await prisma.$queryRaw<{ plan: string; status: string; current_period_end: Date | null }[]>`
      SELECT plan, status, current_period_end FROM public.plan_contracts WHERE user_id = ${userId}::uuid`;
    const r = rows[0];
    return r ? { plan: r.plan, status: r.status, currentPeriodEnd: r.current_period_end } : null;
  } catch (e) {
    if (isUndefinedTableError(e)) return null;
    throw e;
  }
}

// ─── 外向き API の鍵（mywork#1863 段2）。鍵から持ち主を引くのは RLS の外でしかできない ─────────────

/** 鍵の照合の結果。返すのは id・持ち主・scope・画面の印だけ（ハッシュは返さない） */
export interface ActiveApiKey {
  id: string;
  userId: string;
  scope: string;
  prefix: string;
}

/**
 * ハッシュが一致する、失効していない鍵を1つ引く。無ければ null（でたらめ・失効を区別しない）。
 * hash は lib/api-key/key.ts の hashApiKey で作った値だけを渡すこと。
 * 表がまだ無い本番（migration 20261215100000 の前）では null＝どの鍵も通らない
 */
export async function findActiveApiKeyByHash(hash: string): Promise<ActiveApiKey | null> {
  try {
    const row = await prisma.apiKey.findFirst({
      where: { keyHash: hash, revokedAt: null },
      select: { id: true, userId: true, scope: true, keyPrefix: true },
    });
    return row ? { id: row.id, userId: row.userId, scope: row.scope, prefix: row.keyPrefix } : null;
  } catch (e) {
    if (isUndefinedTableError(e)) return null;
    throw e;
  }
}

/** 最後に使った時刻を更新する間隔（毎回書かない） */
const LAST_USED_INTERVAL_MS = 60_000;

/** 最後に使った時刻を入れる。null か 60秒より前のときだけ更新する（呼ぶたびの書き込みを避ける） */
export async function touchApiKeyLastUsed(id: string, now: Date): Promise<void> {
  await prisma.apiKey.updateMany({
    where: { id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(now.getTime() - LAST_USED_INTERVAL_MS) } }] },
    data: { lastUsedAt: now },
  });
}

// ─── プランの契約を Stripe から書く（mywork#1729 K9）。書くのはここだけ ─────────────

/** 申し込み・お支払いの管理・上げるときに要る、本人の契約（Stripe の ID つき）。サーバーの中だけで使い、画面には出さない */
export interface BillingContractRow {
  plan: string;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
}

/** 本人の契約（Stripe の ID つき）。課金を使うときは表がある前提なので、表が無いエラーもそのまま投げる */
export async function readBillingContract(userId: string): Promise<BillingContractRow | null> {
  const rows = await prisma.$queryRaw<
    {
      plan: string;
      status: string;
      current_period_end: Date | null;
      cancel_at_period_end: boolean;
      stripe_customer_id: string | null;
      stripe_subscription_id: string | null;
    }[]
  >`
    SELECT plan, status, current_period_end, cancel_at_period_end, stripe_customer_id, stripe_subscription_id
    FROM public.plan_contracts WHERE user_id = ${userId}::uuid`;
  const r = rows[0];
  return r
    ? {
        plan: r.plan,
        status: r.status,
        currentPeriodEnd: r.current_period_end,
        cancelAtPeriodEnd: r.cancel_at_period_end,
        stripeCustomerId: r.stripe_customer_id,
        stripeSubscriptionId: r.stripe_subscription_id,
      }
    : null;
}

/** 利用者がいるか（退会した人の契約の通知で、表に書けない行を書こうとしないため） */
export async function authUserExists(userId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM auth.users WHERE id = ${userId}::uuid`;
  return (rows[0]?.n ?? 0) > 0;
}

/**
 * Stripe の契約を契約の表に写す（1人1行）。started_at は最初の1回だけ（プランを変えても動かさない。K10 が使う）
 * 引数は lib/billing/stripe-sync.ts が Stripe から取り直した契約で作ったものだけ
 */
export async function upsertPlanContractFromStripe(row: {
  userId: string;
  plan: string;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
}): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO public.plan_contracts
      (user_id, plan, status, current_period_end, cancel_at_period_end, stripe_customer_id, stripe_subscription_id)
    VALUES (${row.userId}::uuid, ${row.plan}, ${row.status}, ${row.currentPeriodEnd}::timestamptz,
            ${row.cancelAtPeriodEnd}, ${row.stripeCustomerId}, ${row.stripeSubscriptionId})
    ON CONFLICT (user_id) DO UPDATE SET
      plan = EXCLUDED.plan,
      status = EXCLUDED.status,
      current_period_end = EXCLUDED.current_period_end,
      cancel_at_period_end = EXCLUDED.cancel_at_period_end,
      stripe_customer_id = EXCLUDED.stripe_customer_id,
      stripe_subscription_id = EXCLUDED.stripe_subscription_id,
      updated_at = now()`;
}

/** 使った枚数（本人の今日・今月、全体の今月） */
export async function countReceiptUsage(userId: string, now: Date): Promise<ReceiptUsageCounts> {
  const rows = await prisma.$queryRaw<{ used_day: number; used_month: number; used_global: number }[]>`
    SELECT * FROM public.receipt_usage(${userId}::uuid, ${now}::timestamptz)`;
  const r = rows[0];
  return { usedDay: r.used_day, usedMonth: r.used_month, usedGlobal: r.used_global };
}

// ─── 無い機能の要望（mywork#573 第2弾）。社長の一覧画面だけが使う（route 側で requireOwner） ─────────────

/** 全員の要望（新しい順）。返すのは要望文・状態・日時と、誰のものかを見分ける短い印だけ */
export async function listAllFeatureRequests() {
  const rows = await prisma.featureRequest.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
  return rows.map((r) => ({
    id: r.id,
    text: r.text,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    userTag: r.userId.slice(0, 8),
  }));
}

/** 要望の状態を変える。見つからなければ false */
export async function setFeatureRequestStatus(id: string, status: string): Promise<boolean> {
  const r = await prisma.featureRequest.updateMany({ where: { id }, data: { status, updatedAt: new Date() } });
  return r.count > 0;
}

// ─── 広告の着地ページ（mywork#878）。表は RLS 有効・ポリシー無しで、ここからしか読み書きしない ───


const utmCols = (u: Utm) => ({
  utmSource: u.utm_source ?? null,
  utmMedium: u.utm_medium ?? null,
  utmCampaign: u.utm_campaign ?? null,
  utmContent: u.utm_content ?? null,
});

/** 着地ページを開いた記録。同じ visitor の 30 分以内の重複は数えない。数えたら true */
export async function recordLpView(args: {
  visitorId: string;
  utm: Utm;
  referrerHost?: string;
  now: Date;
}): Promise<boolean> {
  const since = new Date(args.now.getTime() - 30 * 60 * 1000);
  const recent = await prisma.lpView.count({ where: { visitorId: args.visitorId, viewedAt: { gte: since } } });
  if (recent > 0) return false;
  await prisma.lpView.create({
    data: { visitorId: args.visitorId, viewedAt: args.now, referrerHost: args.referrerHost ?? null, ...utmCols(args.utm) },
  });
  return true;
}

/** 直近1分の事前登録の試行数（連打対策。visitor ごと） */
export async function countRecentWaitlistByVisitor(visitorId: string, now: Date): Promise<number> {
  return prisma.waitlistSignup.count({
    where: { visitorId, createdAt: { gte: new Date(now.getTime() - 60 * 1000) } },
  });
}

/** 事前登録。同じアドレスは2件目を作らない（既にあれば false）。email は normalizeEmail 済みのものだけ */
export async function insertWaitlistSignup(args: { email: string; visitorId: string | null; utm: Utm }): Promise<boolean> {
  const r = await prisma.waitlistSignup.createMany({
    data: [{ email: args.email, visitorId: args.visitorId, ...utmCols(args.utm) }],
    skipDuplicates: true,
  });
  return r.count > 0;
}

export interface WaitlistRow {
  createdAt: Date;
  email: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
}

/** 社長だけが見る事前登録の一覧と、utm_content 別の「開いた数（人）・登録数」 */
export async function getWaitlistReport(): Promise<{
  signups: WaitlistRow[];
  byContent: { utmContent: string | null; views: number; visitors: number; signups: number }[];
}> {
  const signups = await prisma.waitlistSignup.findMany({
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, email: true, utmSource: true, utmMedium: true, utmCampaign: true, utmContent: true },
  });
  const views = await prisma.$queryRaw<{ utm_content: string | null; views: bigint; visitors: bigint }[]>`
    SELECT utm_content, count(*) AS views, count(DISTINCT visitor_id) AS visitors FROM lp_views GROUP BY utm_content`;
  const map = new Map<string | null, { views: number; visitors: number; signups: number }>();
  for (const v of views) map.set(v.utm_content, { views: Number(v.views), visitors: Number(v.visitors), signups: 0 });
  for (const s of signups) {
    const cur = map.get(s.utmContent) ?? { views: 0, visitors: 0, signups: 0 };
    cur.signups += 1;
    map.set(s.utmContent, cur);
  }
  const byContent = [...map.entries()]
    .map(([utmContent, c]) => ({ utmContent, ...c }))
    .sort((a, b) => (a.utmContent ?? "~").localeCompare(b.utmContent ?? "~"));
  return { signups, byContent };
}

// ─── 全員分のバックアップ（mywork#1729 K3）────────────────────────────

/**
 * バックアップする人の一覧（auth.users の全員、作った順）。返すのは id・メール・作った日時だけ。
 * 1人ずつの中身は lib/backup/all-users-db.ts が withUserDb（RLS）で読む。メールは、作り直した DB で
 * 登録し直した人を見つけて戻すために要る（暗号化したファイルの中にだけ入る。ログには出さない）。
 */
export async function listAuthUsersForBackup(): Promise<{ id: string; email: string | null; created_at: string }[]> {
  const rows = await prisma.$queryRaw<{ id: string; email: string | null; created_at: Date }[]>`
    SELECT id::text AS id, email, created_at FROM auth.users ORDER BY created_at ASC, id ASC`;
  return rows.map((r) => ({ id: r.id, email: r.email, created_at: r.created_at.toISOString() }));
}
