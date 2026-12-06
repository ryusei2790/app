#!/bin/bash
# 全員分のバックアップ（YYYY-MM-DD_kakebo-all.json.age）から戻す入口（mywork#1729 K3）。本人が端末で流す。
#   段取りだけ見る:  bash restore.sh <ファイル.age> --user <メールか id>        （--all で全員）
#   本当に戻す:      bash restore.sh <ファイル.age> --user <メールか id> --apply
#   戻す先を変える:  … --user <メールか id> --to <戻す先の id>
#   ローカルで試す:  KAKEBO_RESTORE_LOCAL=1 bash restore.sh …（supabase start 済みのローカル DB に入れる。年1回の復元テスト）
# 鍵（age の秘密鍵・DB のパスワード）は run.sh と同じくキーチェーンから、このプロセスの中でだけ読む。画面・ファイルに出さない。
# 戻すのは空の帳簿の人にだけ（先にその人に「書き出し→全削除」をしてもらう）。手順は docs/procedures.md「5.」
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")/../.."
REF=vqimpbelkydklhuhhdpg

if [ "${KAKEBO_RESTORE_LOCAL:-}" = "1" ]; then
  URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
else
  PW=$(security find-generic-password -s kakebo-supabase-db -a postgres -w)
  URL="postgresql://postgres.$REF:$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1],safe=""))' "$PW")@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres"
fi

AGE_IDENTITY="$(security find-generic-password -s kakebo-backup-age -a kakebo -w)" \
DATABASE_URL="$URL" \
RESTORE_TARGET_REF="$REF" \
  node_modules/.bin/tsx --tsconfig tsconfig.json scripts/backup/restore-all.ts "$@"
