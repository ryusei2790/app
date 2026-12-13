/**
 * @file tests/e2e/fake-stripe-server.ts
 * @description E2E 用に偽の Stripe（tests/helpers/fake-stripe.ts）を別プロセスで立てる（mywork#1729 K9）。
 *   playwright.config.ts の webServer から `npx tsx tests/e2e/fake-stripe-server.ts <port>` で起動する。
 *   127.0.0.1 だけで待ち受け、本物の Stripe には繋がない。
 */

import { startFakeStripe } from "../helpers/fake-stripe";

const port = Number(process.argv[2] ?? 3199);
void startFakeStripe(port).then((f) => console.log(`[fake-stripe] ${f.url}`));
