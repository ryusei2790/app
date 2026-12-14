/**
 * @file tests/helpers/fake-stripe.ts
 * @description テスト用の偽の Stripe（mywork#1729 K9）。本物の Stripe・鍵・Stripe CLI は使わない。
 *   アプリの STRIPE_API_BASE_URL をここに向けると、stripe（npm）がここへ HTTP で話す。
 *   API テスト（同じプロセスで起動）と E2E（tests/e2e/fake-stripe-server.ts で別プロセス）の両方で使う。
 *
 * 本物に合わせた所（2026-11-18.endive の形）:
 *   - 本文は form（line_items[0][price] のような括弧の書き方）。discounts="" で割引を全部外す
 *   - 割引は source.coupon と end（repeating のクーポンの終わり）を持つ。期間の終わりは品目の current_period_end
 * 本物と違う所（テストの都合）:
 *   - 決済画面の URL は success_url をそのまま返す（＝すぐ「払い終わって戻った」ことにする）
 *   - 申し込みを終わらせるのは complete（テストが呼ぶ）。そこで契約を作り、checkout.session.completed の中身を返す
 *   - はじめの3か月のクーポンは「申し込みから90日」で終わることにする（本物は3回の請求）
 *   - 契約の一覧（GET /v1/subscriptions）は customer だけで絞る。status を渡さなければ本物と同じく解約済みを除く
 *   - 解約（DELETE /v1/subscriptions/{id}）は status を canceled にする。failCancel が true の間は 500 を返す（stripe の npm は 500 を自動で1回やり直すので、1回だけの失敗では失敗にならない。mywork#1835 A5）
 */

import http from "node:http";
import Stripe from "stripe";

interface FakeDiscount { id: string; object: "discount"; end: number | null; start: number; source: { type: "coupon"; coupon: string }; subscription: string }
export interface FakeSub {
  id: string;
  object: "subscription";
  status: string;
  customer: string;
  metadata: Record<string, string>;
  cancel_at_period_end: boolean;
  cancel_at: number | null;
  discounts: FakeDiscount[];
  items: { object: "list"; data: { id: string; price: { id: string }; current_period_end: number }[] };
}
interface FakeSession { id: string; params: Record<string, string>; subscription: string | null }

export interface FakeStripe {
  url: string;
  /** 受けた要求（パスと form の中身）。テストで「何を Stripe に渡したか」を確かめる */
  requests: { method: string; path: string; body: Record<string, string> }[];
  sessions: Map<string, FakeSession>;
  subs: Map<string, FakeSub>;
  /** 次の価格の変更をカードの失敗（402）にする */
  failNextPayment: boolean;
  /** true の間、解約を Stripe の障害（500）にする（退会の「解約できなければ消さない」を確かめる） */
  failCancel: boolean;
  complete(sessionId: string): { event: object; sub: FakeSub };
  close(): Promise<void>;
}

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;

/** form の本文 → { "line_items[0][price]": "price_std", ... } */
function parseForm(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(raw)) out[k] = v;
  return out;
}

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export async function startFakeStripe(port = 0): Promise<FakeStripe> {
  // ID は起動ごとに違う印を付ける（E2E の利用者は DB に残るので、次の実行の ID と重ねて UNIQUE に当てない）
  const run = Math.random().toString(36).slice(2, 8);
  let n = 0;
  const next = (p: string) => `${p}_fake${run}${++n}`;
  const state = {
    requests: [] as FakeStripe["requests"],
    sessions: new Map<string, FakeSession>(),
    subs: new Map<string, FakeSub>(),
    failNextPayment: false,
    failCancel: false,
  };

  /** 申し込みを終わらせる（本物なら利用者がカードを入れて払ったところ） */
  function complete(sessionId: string) {
    const s = state.sessions.get(sessionId);
    if (!s) throw new Error(`知らない申し込み ${sessionId}`);
    const p = s.params;
    const subId = next("sub");
    const metadata: Record<string, string> = {};
    for (const [k, v] of Object.entries(p)) {
      const m = /^subscription_data\[metadata\]\[(.+)\]$/.exec(k);
      if (m) metadata[m[1]] = v;
    }
    const coupon = p["discounts[0][coupon]"];
    const sub: FakeSub = {
      id: subId,
      object: "subscription",
      status: "active",
      customer: p.customer ?? next("cus"),
      metadata,
      cancel_at_period_end: false,
      cancel_at: null,
      discounts: coupon ? [{ id: next("di"), object: "discount", end: now() + 90 * DAY, start: now(), source: { type: "coupon", coupon }, subscription: subId }] : [],
      items: { object: "list", data: [{ id: next("si"), price: { id: p["line_items[0][price]"] }, current_period_end: now() + 30 * DAY }] },
    };
    state.subs.set(subId, sub);
    s.subscription = subId;
    const sessionMeta: Record<string, string> = {};
    for (const [k, v] of Object.entries(p)) {
      const m = /^metadata\[(.+)\]$/.exec(k);
      if (m) sessionMeta[m[1]] = v;
    }
    const event = {
      id: next("evt"),
      object: "event",
      type: "checkout.session.completed",
      data: { object: { id: s.id, object: "checkout.session", subscription: subId, customer: sub.customer, metadata: sessionMeta } },
    };
    return { event, sub };
  }

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      // DELETE・GET の引数は本文ではなく URL に来ることがあるので、両方を合わせて残す
      const body = { ...Object.fromEntries(url.searchParams), ...parseForm(raw) };
      state.requests.push({ method: req.method ?? "", path: url.pathname, body });
      const path = url.pathname;

      // ─── 申し込み（決済画面） ───
      if (req.method === "POST" && path === "/v1/checkout/sessions") {
        const id = next("cs");
        state.sessions.set(id, { id, params: body, subscription: null });
        return send(res, 200, { id, object: "checkout.session", url: body.success_url });
      }
      // ─── お支払いの管理 ───
      if (req.method === "POST" && path === "/v1/billing_portal/sessions") {
        return send(res, 200, { id: next("bps"), object: "billing_portal.session", url: body.return_url, configuration: body.configuration });
      }
      // ─── 契約の一覧（客で絞る） ───
      if (req.method === "GET" && path === "/v1/subscriptions") {
        const customer = url.searchParams.get("customer");
        const status = url.searchParams.get("status");
        const data = [...state.subs.values()].filter(
          (x) => (!customer || x.customer === customer) && (status === "all" ? true : status ? x.status === status : x.status !== "canceled")
        );
        return send(res, 200, { object: "list", data, has_more: false, url: "/v1/subscriptions" });
      }
      // ─── 契約の取り出し・変更・解約 ───
      const m = /^\/v1\/subscriptions\/([^/]+)$/.exec(path);
      if (m) {
        const sub = state.subs.get(m[1]);
        if (!sub) return send(res, 404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such subscription" } });
        if (req.method === "GET") return send(res, 200, sub);
        if (req.method === "DELETE") {
          if (state.failCancel) {
            return send(res, 500, { error: { type: "api_error", message: "fake: Stripe is down" } });
          }
          sub.status = "canceled";
          return send(res, 200, sub);
        }
        if (req.method === "POST") {
          const newPrice = body["items[0][price]"];
          if (newPrice && state.failNextPayment) {
            state.failNextPayment = false;
            return send(res, 402, { error: { type: "card_error", code: "card_declined", message: "Your card was declined." } });
          }
          if (newPrice) sub.items.data[0].price = { id: newPrice };
          if (body.discounts === "") sub.discounts = [];
          return send(res, 200, sub);
        }
      }
      // ─── テストからの操作（E2E が別プロセスから使う） ───
      if (req.method === "POST" && path === "/__test/complete") {
        return send(res, 200, complete(body.session_id ?? [...state.sessions.keys()].pop()!));
      }
      if (req.method === "GET" && path === "/__test/requests") return send(res, 200, state.requests);
      send(res, 404, { error: { type: "invalid_request_error", message: `fake: ${req.method} ${path}` } });
    });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  const addr = server.address() as { port: number };
  return Object.assign(state, {
    url: `http://127.0.0.1:${addr.port}`,
    complete,
    close: () => new Promise<void>((r) => server.close(() => r())),
  });
}

/** Webhook の本文と署名の見出し（本物の Stripe と同じ署名の作り方。秘密はテストの値） */
export function signedWebhook(event: object, secret: string): { body: string; signature: string } {
  const body = JSON.stringify(event);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret });
  return { body, signature };
}

/** テストで使う Stripe の設定（本物の値ではない） */
export const FAKE_STRIPE_ENV = {
  STRIPE_SECRET_KEY: "sk_test_fake",
  STRIPE_WEBHOOK_SECRET: "whsec_fake",
  STRIPE_STANDARD_PRICE_ID: "price_fake_standard",
  STRIPE_LARGE_PRICE_ID: "price_fake_large",
  STRIPE_INTRO_COUPON_ID: "coupon_fake_intro",
  STRIPE_PORTAL_CONFIGURATION_ID: "bpc_fake_kakebo",
};
