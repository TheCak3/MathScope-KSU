#!/bin/sh
# เริ่มคอนเทนเนอร์ MathScope
# 1) ทำให้โฟลเดอร์ข้อมูล (เมานต์จากเครื่องเซิร์ฟเวอร์ มักเป็นของ root) เขียนได้โดยผู้ใช้ของโปรแกรม
# 2) สลับจาก root เป็นผู้ใช้ mathscope (uid 10001) แล้วจึงรันคำสั่ง
set -e
DB="${MATHSCOPE_DB:-/app/data/mathscope.db}"
DATA_DIR="$(dirname "$DB")"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  if ! chown -R 10001:10001 "$DATA_DIR" 2>/dev/null; then
    echo "[mathscope] WARNING: cannot change owner of $DATA_DIR - on the server run: chown -R 10001:10001 data"
  fi
  exec setpriv --reuid=10001 --regid=10001 --clear-groups "$@"
fi
exec "$@"
