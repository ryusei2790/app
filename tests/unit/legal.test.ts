/**
 * @file tests/unit/legal.test.ts
 * @description 利用規約・プライバシー（mywork#1729 K5）。
 *   L1 規約にアプリを使う規約の節と、料金の節（K11）がそろう
 *   L2 プライバシーに「家計簿に入れたデータ」の節（何を・どこに・何のため・いつ消えるか・消し方）と、前からの記載が残っている
 *   L3 ページの中のリンク先（サイト内）が実在し、入口ページ・about の枠から規約とプライバシーに行ける
 *   L4 公開する日が決まるまで【本人記入】と noindex が出る／決まれば消える
 *   L5 レシートの同意文が、事業者側でも保存されないとは言っていない（Anthropic の説明と合わせた）
 * ページはサーバーコンポーネントの関数なので、react-dom/server で HTML にして文字を確かめる。
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage, { metadata as privacyMeta } from "@/app/about/privacy/page";
import TermsPage, { metadata as termsMeta } from "@/app/about/terms/page";
import { LEGAL_INFO, hasBlankLegalInfo } from "@/lib/legal-info";

const src = path.resolve(__dirname, "../../src");
const terms = renderToStaticMarkup(createElement(TermsPage));
const privacy = renderToStaticMarkup(createElement(PrivacyPage));
/** タグを外した本文（文言の確認用） */
const text = (html: string) => html.replace(/<[^>]+>/g, "");

describe("利用規約", () => {
  it("L1 アプリを使う規約の節（データの扱い・禁止事項・免責・退会・規約の変更）がある", () => {
    for (const h of ["利用者のデータ", "禁止事項", "保証しないこと", "責任の範囲", "退会とデータの削除", "規約の変更", "公開前のお知らせ登録"]) {
      expect(terms, h).toContain(h);
    }
  });

  it("L1 料金の節（第4条）に3つのプランの額・自動更新・解約・返金なしがあり、「いまは無料」は無い（K11）", () => {
    const t = text(terms);
    for (const w of ["月300円", "月500円", "月1,200円", "すべて税込", "自動でこのプランに移ります", "毎月の更新日", "日割りでの返金はしません", "お支払いの管理", "特定商取引法に基づく表記"]) {
      expect(t, w).toContain(w);
    }
    expect(t).not.toContain("いまは無料");
    expect(t).not.toContain("無料で利用");
    expect(terms).toContain('href="/about/tokushoho"');
  });

  it("L1 名義と問い合わせ先", () => {
    expect(text(terms)).toContain("frural");
    expect(text(terms)).toContain("上田琉聖");
    expect(terms).toContain("mailto:ryusei.ueda@frural.jp");
    expect(terms).toContain("https://frural.jp/contact");
  });
});

describe("プライバシー", () => {
  const t = text(privacy);

  it("L2 家計簿に入れたデータの節: 保存先（Supabase 東京・Vercel・Anthropic 米国・Google のバックアップ）", () => {
    expect(t).toContain("家計簿に入れたデータ");
    expect(t).toMatch(/Supabase[^]*東京リージョン/);
    expect(t).toContain("Vercel");
    expect(t).toMatch(/Anthropic[^]*米国/);
    expect(t).toContain("Google ドライブ");
  });

  it("L2 いつ消えるか・消し方: 1件ずつ・全削除・退会・バックアップに約半年", () => {
    for (const w of ["取引を1件ずつ消す", "全削除", "退会", "約半年", "26回分"]) expect(t, w).toContain(w);
  });

  it("L2 写真とチャットの会話は保存しない", () => {
    expect(t).toContain("レシートの写真と、案内のチャットの会話は保存しません");
  });

  it("L2 前からの記載（事前登録・入口の計測・クッキー・AI に送るもの）が残っている", () => {
    for (const w of ["事前登録で送られたメールアドレス", "utm_source", "kb_utm", "kb_vid", "30日間", "家計簿アプリの中で AI に送るもの", "取引の明細・メモ・店名は送りません"]) {
      expect(t, w).toContain(w);
    }
  });
});

describe("リンク", () => {
  /** サイト内のリンク先（/ で始まるもの）が app の下にページとして実在するか */
  const internalHrefs = (html: string) => [...html.matchAll(/href="(\/[^"#?]*)"/g)].map((m) => m[1]);
  const pageExists = (href: string) => existsSync(path.join(src, "app", href, "page.tsx"));

  it("L3 規約とプライバシーの中のサイト内リンクは全部実在する", () => {
    const hrefs = [...internalHrefs(terms), ...internalHrefs(privacy)];
    expect(hrefs).toContain("/about/privacy");
    expect(hrefs).toContain("/about/terms");
    // /about/tokushoho のページは K11 の PR で入る（規約の第4条 8 のリンク先）。この branch には無いので実在確認から外す
    for (const h of hrefs.filter((h) => h !== "/about/tokushoho")) expect(pageExists(h), h).toBe(true);
  });

  it("L3 入口ページと about の枠から規約・プライバシーへ行ける", () => {
    for (const f of ["components/lp/LandingPage.tsx", "app/about/layout.tsx"]) {
      const s = readFileSync(path.join(src, f), "utf8");
      expect(s, f).toContain('href="/about/terms"');
      expect(s, f).toContain('href="/about/privacy"');
    }
  });
});

describe("本人が決める欄", () => {
  it("L4 公開する日が未定の間は【本人記入】と noindex", () => {
    expect(LEGAL_INFO.revisedOn).toBeNull();
    expect(hasBlankLegalInfo()).toBe(true);
    expect(terms).toContain("【本人記入】公開する日");
    expect(privacy).toContain("【本人記入】公開する日");
    expect(termsMeta.robots).toEqual({ index: false, follow: false });
    expect(privacyMeta.robots).toEqual({ index: false, follow: false });
  });

  it("L4 日付が入れば空欄は無くなる", () => {
    expect(hasBlankLegalInfo({ ...LEGAL_INFO, revisedOn: "2026年12月20日" })).toBe(false);
  });
});

describe("レシートの同意文", () => {
  it("L5 事業者側でも保存されない、とは書かない", () => {
    const s = readFileSync(path.join(src, "components/receipts/ReceiptCapture.tsx"), "utf8");
    expect(s).not.toContain("<li>写真はこのアプリにも事業者にも保存されません");
    expect(s).toContain("受け取ってから30日以内に消します");
  });
});
