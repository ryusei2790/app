/**
 * @file api/lp/attribution/route.ts
 * @description 登録の人に残す「来た広告」を、そのブラウザの cookie から返す（mywork#1729 K11・#1835 (f)）。
 * 入口ページ（/api/lp/view）が書いた kb_utm（最初の広告・httpOnly）と kb_vid は JS から読めないので、登録の直前にここで読む。
 * ログイン不要・DB に触らない・返すのはその人のブラウザにある値だけ。cookie が壊れていれば空で返す。
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { UTM_COOKIE, VISITOR_COOKIE, isVisitorId, parseUtmCookie } from "@/lib/lp/utm";

export async function GET() {
  const jar = await cookies();
  const utm = parseUtmCookie(jar.get(UTM_COOKIE)?.value);
  const vid = jar.get(VISITOR_COOKIE)?.value;
  return NextResponse.json(
    { data: { utm, visitorId: isVisitorId(vid) ? vid : null } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
