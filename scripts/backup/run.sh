#!/bin/bash
# 週1の定期バックアップを流す（launchd: com.ryusei.kakebo-backup、毎週日曜 10:00。mywork#764 ②）。
# 専用の作業ツリー（~/.local/share/kakebo-backup、origin/main を切り離して置く）を最新にしてから weekly-backup.ts を呼ぶ。
# DB のパスワードはキーチェーン kakebo-supabase-db、age の公開鍵は ~/.config/kakebo-backup/recipient.txt。
# 接続文字列はこのプロセスの中でだけ組み立て、画面・ファイルに出さない。手動: bash run.sh
# 全員分（kakebo-all）を置く（mywork#1729 K3）。
# 試し: bash run.sh --dry-run … 本番 DB を読んで暗号化するところまで。Drive に置かない・消さない。ログは別ファイル
#   （見張り check.sh は本ログの最後の回に ok:true が無いと「失敗」と数えるので、試しの行を混ぜない）
#   KAKEBO_BACKUP_WT=<作業ツリー> を付けると、その作業ツリーのコードをそのまま使う（fetch・checkout しない。マージ前の PR の確かめ用）
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
WT="${KAKEBO_BACKUP_WT:-$HOME/.local/share/kakebo-backup}"
LOG="$HOME/Library/Logs/kakebo-backup.log"
[ "${1:-}" = "--dry-run" ] && LOG="$HOME/Library/Logs/kakebo-backup-dryrun.log"
CONF="$HOME/.config/kakebo-backup"
# 手動実行（端末から）のときだけ、終わりにログの最後の1行を画面にも出す（mywork#764）。launchd ではログだけ
if [ -t 1 ]; then
  exec 3>&1
  trap 'echo "$(tail -1 "${LOG}")  （詳細: ${LOG}）" >&3' EXIT
fi
exec >>"$LOG" 2>&1
echo "== $(date '+%F %T')"

cd "$WT"
[ -n "${KAKEBO_BACKUP_WT:-}" ] || { git fetch -q origin main && git checkout -q --detach origin/main; }
# 依存（package-lock.json）か DB の形（prisma/schema.prisma）が変わったときだけ入れ直して Prisma client を作り直す。
# 前は lock だけを見ていたので、表を足しても古い client のままになり、新しい表を読む所で落ちた（mywork#1730: monthlyGoal が undefined）
H=$(cat package-lock.json prisma/schema.prisma | shasum | cut -c1-40)
if [ "$(cat node_modules/.lock-hash 2>/dev/null)" != "$H" ]; then
  npm ci --silent && npx prisma generate >/dev/null && echo "$H" > node_modules/.lock-hash
fi

# tsx は package.json に固定した版だけを使う。npx は無ければ取得するので、DATABASE_URL 入りの環境では使わない（mywork#1033）
DIR=$(ls -d "$HOME"/Library/CloudStorage/GoogleDrive-*/マイドライブ 2>/dev/null | head -1)
[ -n "$DIR" ] || { echo "Google Drive の同期フォルダがありません"; exit 1; }
PW=$(security find-generic-password -s kakebo-supabase-db -a postgres -w)
DATABASE_URL="postgresql://postgres.vqimpbelkydklhuhhdpg:$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1],safe=""))' "$PW")@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres" \
AGE_RECIPIENT="$(cat "$CONF/recipient.txt")" \
BACKUP_DIR="$DIR/家計簿バックアップ" \
BACKUP_LEDGER="$CONF/written.txt" \
  node_modules/.bin/tsx --tsconfig tsconfig.json scripts/backup/weekly-backup.ts "$@"
