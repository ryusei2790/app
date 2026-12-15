/**
 * @file app/about/privacy/page.tsx
 * @description プライバシー。ログイン前でも読める。
 *   - 事前登録と入口ページの計測（mywork#878）・AI に送るもの（mywork#1680 ⑨ KP4・KF5、app#56）は残した
 *   - 「家計簿に入れたデータ」の節を足した（mywork#1729 K5）: 何を・どこに・何のため・いつ消えるか・消し方
 *
 * 書いた事実の出所（変えたらここも直す）:
 *   - 保存する表: prisma/schema.prisma。写真・チャットの会話は保存しない（receipts・chat_usage の注記）
 *   - 1件ずつの削除は論理削除: api/v1/transactions/[id]/route.ts（deletedAt）
 *   - 全削除で消える／残るもの: lib/export/delete-all.ts
 *   - 退会で全部消える: K4 app#64（auth.users からの CASCADE）
 *   - 定期バックアップ: 週1・暗号化（age）・運営者の Google ドライブ・26本（約半年）・成功した回だけ一番古い1本を消す（mywork#1730、K3 app#63 で全員分）
 *   - 置き場: Supabase 東京・Vercel の関数は東京（hnd1）・AI は Anthropic に直接（2026-10-20〜）
 *   - Anthropic の保持: 同社のプライバシーセンター「How long do you store my organization's data?」（2026-12-06 に読んだ。API は受け取ってから30日以内に消す・利用方針の違反と判定されたものは最長2年）
 * 法務の確認はしていない（PR と mywork#1729 で本人に伝える）。名義・日付は lib/legal-info.ts。
 */

import type { Metadata } from "next";
import Link from "next/link";
import { LegalContact, LegalDates } from "@/components/legal/LegalParts";
import { LEGAL_INFO, hasBlankLegalInfo } from "@/lib/legal-info";

export const metadata: Metadata = {
  title: "プライバシー — カレンダー家計簿",
  // 本人が埋める欄（公開する日）が残っている間は検索に出さない
  robots: hasBlankLegalInfo() ? { index: false, follow: false } : undefined,
};

const h2 = "text-base font-bold pt-2";
const h3 = "font-bold pt-1";
const ul = "list-disc space-y-1 pl-5";
const a = "text-blue-600 underline";
const th = "border border-gray-200 bg-gray-50 px-2 py-1 text-left align-top font-medium";
const td = "border border-gray-200 px-2 py-1 align-top";

/** 保存先の表の行。会社の所在国まで書くのは、外国の事業者に渡る／預ける情報を利用者が判断できるようにするため */
const PLACES: { name: string; what: string; where: string }[] = [
  { name: "Supabase（Supabase Inc.）", what: "アカウントと家計簿のデータを保存するデータベース、ログインの仕組み", where: "データの置き場は日本（東京リージョン）。会社は米国" },
  { name: "Vercel（Vercel Inc.）", what: "画面を届け、サーバーの処理をする", where: "サーバーの処理は日本（東京）。会社は米国" },
  { name: "Anthropic（Anthropic PBC）", what: "レシートの読み取り・案内のチャット・決算の提案の AI（送るものは下の「AI に送るもの」）", where: "米国" },
  { name: "Google（Google LLC）", what: "週1回の定期バックアップ（暗号化したファイル）を、運営者の Google ドライブに保存", where: "会社は米国" },
];

/** 消し方の表の行 */
const DELETION: { how: string; what: string }[] = [
  { how: "取引を1件ずつ消す", what: "画面からは見えなくなります。データベースには「消した」印を付けた形で残り、全削除か退会で消えます。" },
  { how: "全削除（設定 →「データと書き出し」）", what: "口座・自分で作ったカテゴリー・取引・定期の収入と支出・取り込みの履歴・レシート・予算の費目と対応表・決算のまとめ・月の目標が消えます。アカウント・決算日の設定・メニューの並び・要望・使った回数の記録は残ります。" },
  { how: "退会（設定 →「データと書き出し」→「退会」）", what: "アカウントと、上のすべて（使った回数の記録・つないだ AI の記録・ログインの記録を含みます）が消えます。" },
  { how: "定期バックアップ", what: "週1回、全員分を暗号化して残し、約半年分（26回分）を保ちます。新しいバックアップが取れたときに一番古いものを消すので、全削除・退会のあとも最大で約半年残り、その後消えます。" },
];

export default function PrivacyPage() {
  return (
    <article className="max-w-none space-y-4 text-sm leading-6 text-gray-800">
      <h1 className="text-xl font-bold">プライバシー</h1>
      <LegalDates />
      <p>
        カレンダー家計簿（運営: {LEGAL_INFO.operator}・運営責任者 {LEGAL_INFO.representative}。以下「当方」）が集める情報と、その使い道・保存先・消し方です。
        使う条件は<Link href="/about/terms" className={a}>利用規約</Link>のとおりです。
      </p>

      <h2 className={h2}>1. 家計簿に入れたデータ</h2>
      <h3 className={h3}>集めるもの</h3>
      <ul className={ul}>
        <li>アカウント: メールアドレス、パスワード（元に戻せない形に変えて保存し、当方も読めません）、ログインを保つための記録</li>
        <li>家計簿のデータ: 口座、カテゴリー、取引（日付・金額・収支・種類・メモ）、定期の収入と支出、CSV の取り込みの履歴（ファイル名と件数）、レシートから読み取って保存した文字（店名・日付・合計・明細）、予算の費目と対応表、決算のまとめと決算日、月の目標、メニューの並び、送ってくれた機能の要望の文</li>
        <li>使った回数の記録: レシートの読み取り（日時・使った AI・費用・結果の種類）、チャットの1日の回数、つないだ AI エージェントや API キーでの呼び出し（日時・どの AI か・どの鍵か・使った機能の名前）。回数の記録には、金額・メモ・写真・読み取った中身は入れません</li>
      </ul>
      <p>レシートの写真と、案内のチャットの会話は保存しません。</p>

      <h3 className={h3}>使い道</h3>
      <ul className={ul}>
        <li>家計簿の機能（記録・集計・予算・決算・書き出し）を動かすため</li>
        <li>回数の上限を数え、AI の費用を把握するため</li>
        <li>障害の対応と、データの復旧のため</li>
        <li>問い合わせに答えるため</li>
      </ul>
      <p>
        家計簿のデータを広告に使ったり、第三者に売ったりしません。データは利用者ごとに分けて保存し、ほかの利用者からは見えないようにしています。
        当方が家計簿のデータを見るのは、障害の対応、利用者からの問い合わせへの対応、法令に基づく場合に限ります。
      </p>

      <h3 className={h3}>保存先</h3>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className={th}>事業者</th>
              <th className={th}>何に使うか</th>
              <th className={th}>場所</th>
            </tr>
          </thead>
          <tbody>
            {PLACES.map((p) => (
              <tr key={p.name}>
                <td className={td}>{p.name}</td>
                <td className={td}>{p.what}</td>
                <td className={td}>{p.where}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className={h3}>いつ消えるか・消し方</h3>
      <p>退会するか全削除するまで、家計簿のデータは保存し続けます。</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className={th}>操作</th>
              <th className={th}>消えるもの・残るもの</th>
            </tr>
          </thead>
          <tbody>
            {DELETION.map((d) => (
              <tr key={d.how}>
                <td className={td}>{d.how}</td>
                <td className={td}>{d.what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>退会と全削除の前には、画面の案内に沿ってバックアップのファイルを保存してください。消したデータは元に戻せません。</p>

      <h2 className={h2}>2. 家計簿アプリの中で AI に送るもの</h2>
      <p>
        レシートの写真（読み取りのためだけ。当方は保存しません）、案内チャットに書いた文、決算の提案に使うその月のカテゴリーごとの合計。
        送り先は Anthropic（米国）です。取引の明細・メモ・店名は送りません。
      </p>
      <p>
        Anthropic は、受け取った内容を同社の規約に従って扱います。同社の説明では、受け取ってから30日以内に消し、同社の利用方針に反すると判定されたものは最長2年残すことがあります。
      </p>

      <h2 className={h2}>3. 自分でつないだ・書き出した先</h2>
      <ul className={ul}>
        <li>
          自分の AI エージェント（Claude・ChatGPT など）をつなぐと、その AI が求めた範囲の家計簿のデータがその AI の事業者に渡り、その事業者の規約で扱われます。
          つないだ AI は、設定の「AI との接続」からいつでも解除できます。
        </li>
        <li>Google スプレッドシートに書き出すと、取引と月の集計が、あなたの Google アカウントのスプレッドシートに作られます。</li>
      </ul>

      <h2 className={h2}>4. 公開前のお知らせ登録と入口ページの計測</h2>
      <h3 className={h3}>集めるもの</h3>
      <ul className={ul}>
        <li>事前登録で送られたメールアドレスと、その日時</li>
        <li>どの広告から来たか（URL に付いた utm_source・utm_medium・utm_campaign・utm_content の値）</li>
        <li>入口ページを開いた数（ブラウザに置くランダムな番号で、同じ人の再訪を数え分けます）と、直前に見ていたサイトのドメイン名</li>
        <li>新規登録したときに、そのブラウザに残っていた来た広告（kb_utm）とランダムな番号（kb_vid）を、アカウントに記録します</li>
      </ul>
      <p>IP アドレスやブラウザの種類の全文は保存しません。家計簿アプリに入れたお金のデータは、広告や入口ページの計測には使いません。</p>
      <h3 className={h3}>使い道</h3>
      <ul className={ul}>
        <li>公開したときのお知らせ1回と、使い方の案内を送るため</li>
        <li>どの広告の説明が分かりやすかったかを比べるため（件数として集計します）</li>
      </ul>
      <p>メールアドレスを第三者に売ったり、広告目的で渡したりしません。保存先は上の Supabase（東京）で、運営者だけが見られます。</p>

      <h2 className={h2}>5. クッキーとブラウザに置くもの</h2>
      <ul className={ul}>
        <li>来た広告（kb_utm）とランダムな番号（kb_vid）を、ブラウザに30日間保存します。</li>
        <li>ログインを保つためのクッキーを置きます。ログアウトすると消えます。</li>
        <li>画面を動かすための小さな印（レシートの読み取りに同意した印・最後にバックアップした日・前回使った口座・消す途中の取引の番号など）を、その端末のブラウザに置きます。</li>
      </ul>
      <p>どれもブラウザの設定で消せます。</p>

      <h2 className={h2}>6. 開示・訂正・削除の求め</h2>
      <p>
        当方が持つあなたの情報の開示・訂正・削除・利用の停止を求めるときや、事前登録を削除したいときは、下の問い合わせ先に、登録したメールアドレスを添えて連絡してください。ご本人であることを確かめたうえで対応します。
      </p>

      <h2 className={h2}>7. このページの変更</h2>
      <p>内容を変えるときは、変更の内容と効力が生じる日を、前もって本サービス上で知らせます。</p>

      <h2 className={h2}>問い合わせ</h2>
      <LegalContact />
    </article>
  );
}
