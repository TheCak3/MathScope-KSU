#!/bin/sh
# คอนเทนเนอร์สำรองข้อมูลอัตโนมัติของ MathScope
# - สำรองฐานข้อมูลทุก BACKUP_EVERY_HOURS ชั่วโมง (ค่าเริ่มต้น 24) ไว้ที่ data/backups/auto-ปีเดือนวัน_เวลา.db
# - ลบไฟล์ auto-*.db ที่เก่ากว่า BACKUP_KEEP_DAYS วัน (ค่าเริ่มต้น 30)
# - ใช้ SQLite backup API (python manage.py backup) จึงไม่ต้องหยุดระบบ
# สั่งสำรองทันที 1 ครั้ง: docker compose exec -u 10001 backup backup-loop.sh once
DB="${MATHSCOPE_DB:-/app/data/mathscope.db}"
DIR="$(dirname "$DB")/backups"
KEEP="${BACKUP_KEEP_DAYS:-30}"
EVERY="${BACKUP_EVERY_HOURS:-24}"
FIRST="${BACKUP_FIRST_DELAY:-120}"

once() {
  if [ ! -f "$DB" ]; then
    echo "[backup] $(date '+%F %T') database not found yet: $DB"
    return 1
  fi
  mkdir -p "$DIR"
  OUT="$DIR/auto-$(date +%Y%m%d_%H%M%S).db"
  if python /app/manage.py backup "$OUT" >/dev/null; then
    find "$DIR" -name 'auto-*.db' -mtime "+$KEEP" -delete
    echo "[backup] $(date '+%F %T') ok: $OUT (auto backups older than $KEEP days are removed)"
  else
    echo "[backup] $(date '+%F %T') FAILED: $OUT"
    return 1
  fi
}

if [ "${1:-}" = "once" ]; then
  once
  exit $?
fi

echo "[backup] started: every $EVERY h, keep $KEEP days, folder $DIR"
sleep "$FIRST"
while true; do
  once || true
  sleep "$((EVERY * 3600))"
done
