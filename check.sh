#!/usr/bin/env bash
# ตรวจหลังติดตั้ง MathScope ด้วย Docker (รันบนเซิร์ฟเวอร์ในโฟลเดอร์เดียวกับ docker-compose.yml)
# ใช้: ./check.sh      ทุกบรรทัดควรขึ้น [OK] · ถ้ามี [FAIL] ดูวิธีแก้ใน DEPLOY_TH.md หัวข้อ "แก้ปัญหา"
set -u
cd "$(dirname "$0")"
FAIL=0
ok()  { echo "[OK]   $*"; }
bad() { echo "[FAIL] $*"; FAIL=1; }

echo "== containers =="
docker compose ps || bad "docker compose ps"

echo "== checks =="
if docker compose exec -T mathscope python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=5).status==200 else 1)" 2>/dev/null; then
  ok "app answers /api/health"
else
  bad "app does not answer /api/health  ->  docker compose logs mathscope"
fi

OWNER="$(docker compose exec -T mathscope stat -c %u /app/data/mathscope.db 2>/dev/null | tr -d '\r')"
if [ "$OWNER" = "10001" ]; then ok "database is owned by the app user (not root)"; else bad "database owner is '${OWNER:-missing}' (expected 10001)"; fi

if docker compose exec -T -u 10001 mathscope python -c "
from weasyprint import HTML
pdf = HTML(string='<p style=\"font-family:Noto Sans Thai\">ทดสอบภาษาไทย สระและวรรณยุกต์ น้ำ ผู้ ที่</p>').write_pdf()
import sys; sys.exit(0 if pdf[:4] == b'%PDF' and len(pdf) > 1000 else 1)" 2>/dev/null; then
  ok "PDF engine works (still open one real report and check the Thai text by eye)"
else
  bad "PDF engine failed  ->  docker compose logs mathscope"
fi

if docker compose exec -T mathscope sh -c "ls /usr/share/fonts/truetype/noto/NotoSansThai-Regular.ttf >/dev/null 2>&1"; then
  ok "Thai font is installed"
else
  bad "Thai font (Noto Sans Thai) not found in the image"
fi

if docker compose exec -T -u 10001 backup backup-loop.sh once; then
  ok "backup works (files are in data/backups)"
else
  bad "backup failed  ->  docker compose logs backup"
fi

echo
if [ "$FAIL" = "0" ]; then
  echo "All checks passed. Now open the site in a web browser and follow the checklist in DEPLOY_TH.md."
else
  echo "Some checks failed. See DEPLOY_TH.md."
fi
exit "$FAIL"
