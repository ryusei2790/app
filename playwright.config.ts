/**
 * @file playwright.config.ts
 * @description Playwright（E2E・画面テスト W1〜W6）の設定。
 * - 既定はスマホ幅（375px）。テスト一覧 W3 の「スマホ幅で導線が通る」に合わせる
 * - E2E 専用に本番ビルド（next build → next start）をポート 3100 で起動する
 *   （開発モードは初回のコンパイルが遅く時間切れになる。3000 で動いている別のアプリを誤って使わないためにも別ポート）
 * - 接続先は `supabase status` から読む（.env.local は不要）。127.0.0.1 / localhost 以外なら止める
 * - レシートの AI は必ずモック（RECEIPT_PARSER=mock）。お金のかかる API には繋がない
 * - Stripe は偽物（tests/helpers/fake-stripe.ts）を 127.0.0.1:3199 に立てて向ける（mywork#1729 K9）。本物の Stripe・鍵は使わない
 * 事前に `supabase start` が必要。実行は `npm run test:e2e`。
 */

import { defineConfig, devices } from "@playwright/test";
import { E2E_OWNER_ID, localSupabase } from "./tests/e2e/helpers";
import { FAKE_STRIPE_ENV } from "./tests/helpers/fake-stripe";

const PORT = 3100;
const FAKE_STRIPE_PORT = 3199;
const sb = localSupabase();

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  timeout: 60_000,
  use: {
    // 開発モードで回すときに localhost 以外からの開発用リソース取得が止められる（allowedDevOrigins）ので localhost に揃える
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "mobile-375",
      use: { ...devices["Desktop Chrome"], viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: [
    {
      command: `npx tsx tests/e2e/fake-stripe-server.ts ${FAKE_STRIPE_PORT}`,
      url: `http://127.0.0.1:${FAKE_STRIPE_PORT}/__test/requests`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx next build && npx next start -p ${PORT}`,
      url: `http://localhost:${PORT}/login`,
      reuseExistingServer: false,
      timeout: 300_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: sb.apiUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: sb.anonKey,
        DATABASE_URL: sb.dbUrl,
        RECEIPT_PARSER: "mock",
        OWNER_USER_IDS: E2E_OWNER_ID, // W8 の社長だけ。他のテストのユーザーは一般
        ...FAKE_STRIPE_ENV,
        STRIPE_API_BASE_URL: `http://127.0.0.1:${FAKE_STRIPE_PORT}`,
      },
    },
  ],
});
