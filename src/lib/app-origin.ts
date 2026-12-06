/**
 * @file lib/app-origin.ts
 * @description 本番の家計簿の URL（origin）を1か所で決める（mywork#1729 K1「すぐ移せる作り」）。
 *
 * なぜ環境変数にするか:
 *   本人の決定（#1729 の 6）は「Vercel は当面 Hobby（個人側）・すぐ移せるように」。
 *   個人側のまま Pro に上げるだけなら URL は変わらないが、frural のチームへ移す・独自ドメイン
 *   （例 kakebo.frural.jp）にすると URL が変わる。そのときコードを直さず、Vercel の環境変数
 *   `APP_ORIGIN` を1つ入れるだけで、再設定のメールのリンクなどが新しい URL になるようにする。
 *
 * 決め方:
 *   1. `APP_ORIGIN` が https の origin（例 https://kakebo.frural.jp）ならそれ。末尾の / は落とす
 *   2. 無い・空・形がおかしい（http・パスつき・URL でない）ときは今の URL（DEFAULT_PRODUCTION_ORIGIN）
 *      → 入れ間違いで本番のリンクが壊れたり、http のリンクを送ったりしないため。間違いはログに1行出す
 *
 * サーバーだけで読む（NEXT_PUBLIC_ を付けない）。ブラウザの画面は相対パスで動くので要らない。
 * Host ヘッダから作らないのは、偽の Host でよそのリンクを送らせないため（password-reset.ts の守り）。
 */

/** 今の本番の URL。`APP_ORIGIN` が無いときに使う（移したあとも、古い URL が残っている間の既定として残す） */
export const DEFAULT_PRODUCTION_ORIGIN = "https://kakebo-omega.vercel.app";

/** 本番の URL を入れる環境変数の名前 */
export const APP_ORIGIN_ENV = "APP_ORIGIN";

type Env = Record<string, string | undefined>;

/**
 * 本番の origin を返す。設計の意図はファイル冒頭の「決め方」。
 * @param env 環境変数（テストで差し替える。既定は process.env）
 */
export function productionOrigin(env: Env = process.env): string {
  const raw = String(env[APP_ORIGIN_ENV] ?? "").trim();
  if (!raw) return DEFAULT_PRODUCTION_ORIGIN;
  const parsed = parseHttpsOrigin(raw);
  if (!parsed) {
    // 値そのものは出さない（鍵ではないが、ログに設定の中身を残さない方針にそろえる）
    console.warn(`[app-origin] ${APP_ORIGIN_ENV} の形が https の origin ではないので、既定の URL を使います`);
    return DEFAULT_PRODUCTION_ORIGIN;
  }
  return parsed;
}

/**
 * https のスキーム＋ホスト（＋ポート）だけの形（パス・クエリ・# ・ユーザー名なし）なら origin を返す。違えば null。
 * 末尾の / だけは許す（例 https://kakebo.frural.jp/ → https://kakebo.frural.jp）。
 */
function parseHttpsOrigin(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/") return null;
  return url.origin;
}
