#!/usr/bin/env bash
# สำรองฐานข้อมูล MathScope ขณะระบบทำงาน (ใช้ SQLite backup API จึงไม่ต้องหยุดระบบ)
# ใช้: ./backup.sh            เก็บไฟล์ใน ./backups และลบไฟล์ที่เก่ากว่า KEEP_DAYS วัน (ค่าเริ่มต้น 30)
# หมายเหตุ: คอนเทนเนอร์ backup สำรองอัตโนมัติทุกวันไว้ที่ data/backups อยู่แล้ว สคริปต์นี้ใช้เมื่อต้องการไฟล์บีบอัดแยกไว้นอกโฟลเดอร์ข้อมูล
# ตั้งให้ทำทุกคืนด้วย crontab -e :  15 2 * * * cd /opt/mathscope && ./backup.sh >> backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")"
KEEP_DAYS="${KEEP_DAYS:-30}"
NAME="mathscope_$(date +%Y%m%d_%H%M).db"
INSIDE="/app/data/backups/${NAME}"

mkdir -p backups
docker compose exec -T -u 10001 mathscope python manage.py backup "${INSIDE}"
docker compose cp "mathscope:${INSIDE}" "backups/${NAME}"
docker compose exec -T -u 10001 mathscope rm -f "${INSIDE}"
gzip -f "backups/${NAME}"
find backups -name 'mathscope_*.db.gz' -mtime "+${KEEP_DAYS}" -delete
echo "$(date '+%F %T') สำรองแล้ว: backups/${NAME}.gz"
# ควรคัดลอกโฟลเดอร์ backups ออกไปเก็บนอกเซิร์ฟเวอร์ด้วย เช่น ไดรฟ์ของคณะ
