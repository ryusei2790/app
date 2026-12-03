/**
 * @file lib/categories/initial.ts
 * @description 登録したときに、その人のカテゴリとして最初から作られる2つ（mywork#1680 ⑨ KUP16）。
 * 作るのは DB のトリガー（supabase/migrations/20261203000000_seed_categories_housing_utilities.sql の handle_new_user）。
 * ここの一覧は、復元の「空の帳簿か」の判定で、この2つを数えないために使う（登録しただけの人が復元で 409 にならないように）。
 * 名前・種別を変えるときは migration と同時に変える。
 */

/** 最初から作られる、その人のカテゴリ（支出） */
export const INITIAL_OWN_CATEGORIES = [
  { name: "住居", type: "expense" },
  { name: "光熱", type: "expense" },
] as const;

/** Prisma の where で「最初から作られた2つ」を表す条件（名前と種別がそろうもの） */
export const INITIAL_OWN_CATEGORY_WHERE = {
  OR: INITIAL_OWN_CATEGORIES.map((c) => ({ name: c.name, type: c.type })),
};
