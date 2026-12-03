/**
 * @file lib/format/compact-yen.ts
 * @description カレンダーの日のマス用に、金額を短く書く（mywork#1680 ⑦ KUP9）。
 *
 * なぜ: 375px の幅だと日のマスに金額を書ける幅は約 37px（12px の文字で 5文字ほど）。
 *   「¥74,340」は 51px 要り「¥74…」と切れていた（KU07）。正確な額は日を押すと出る明細と、マスの読み上げ名（aria-label）で見る。
 *
 * 決まり（¥ は付けない。色と「+」で支出・収入を分ける）:
 *   1万円未満        → そのまま 3桁区切り  「980」「8,450」
 *   1万〜10万円未満  → 小数1桁の万       「7.4万」（四捨五入。「7.0万」は「7万」）
 *   10万円以上        → 整数の万           「12万」「125万」（四捨五入）
 */

/** マスに書く短い金額（符号は付けない。負の数は絶対値で書く） */
export function compactYen(amount: number): string {
  const v = Math.abs(Math.round(amount));
  if (v < 10_000) return v.toLocaleString("ja-JP");
  const man = v / 10_000;
  if (man < 10) {
    const r = Math.round(man * 10) / 10;
    // 9.96万 → 10.0万 になるときは下の整数の書き方にそろえる
    if (r < 10) return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)}万`;
  }
  return `${Math.round(man).toLocaleString("ja-JP")}万`;
}

/** 読み上げ・正確な額の表示用（「¥74,340」） */
export function fullYen(amount: number): string {
  return `¥${Math.round(amount).toLocaleString("ja-JP")}`;
}
