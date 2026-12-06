/**
 * @file app/(dashboard)/settings/page.tsx
 * @description 設定画面（Server Component）。
 * 本人（管理者、OWNER_USER_IDS）かどうかをサーバーで決めて渡す（退会のボタンを出さないため。mywork#1729 K4）。
 * 判定の値（ユーザー ID の一覧）はブラウザに渡さず、真偽値だけを渡す。
 */

import { SettingsView } from "@/components/settings/SettingsView";
import { getAuthUser } from "@/lib/api-helpers";
import { isOwner } from "@/lib/features";

export default async function SettingsPage() {
  const user = await getAuthUser();
  return <SettingsView isOwner={isOwner(user)} />;
}
