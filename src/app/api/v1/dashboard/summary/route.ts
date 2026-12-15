/**
 * @file api/v1/dashboard/summary/route.ts
 * @description GET /api/v1/dashboard/summary?year=YYYY&month=M — 互換のために残す古い入口。
 * 中身は /api/v1/summary と同じ（api/v1/summary/handler.ts）。数字の定義は lib/aggregate（mywork#425 第1弾）。
 * 以前はここで DB の RPC monthly_summary を呼んで月の全部を足していたが、「支出」の計算が画面ごとに違う原因だったので
 * 1か所（summarize）に寄せた。古い型（total_income・total_expense・balance・by_category・fixed・upcoming）も同じ数字で返す。
 * 画面専用（Cookie だけ）。handler は API キーも受けるが、外に出すのは /api/v1/summary だけなので、
 * Authorization 見出しが付いて来たらここで 401 にする（仕様書で external にしていない口を鍵で開けない。mywork#1863）。
 */

import type { NextRequest } from "next/server";
import { error } from "@/lib/api-helpers";
import { summaryGet } from "../../summary/handler";

export async function GET(request: NextRequest) {
  if (request.headers.get("authorization") !== null) return error("UNAUTHORIZED", "認証が必要です", 401);
  return summaryGet(request);
}
