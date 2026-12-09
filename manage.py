"""Operator-only management commands. Stop the web server before restore."""
import argparse
import json
import secrets
import sqlite3
import sys
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
import app


def backup(dest):
    app.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    Path(dest).parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(str(app.DB_PATH)) as source, sqlite3.connect(str(dest)) as target:
        source.backup(target)
    print('Created backup:',dest)


def restore(src):
    src=Path(src)
    if not src.is_file():raise SystemExit('File not found: '+str(src))
    with sqlite3.connect(str(src)) as c:
        try:result=c.execute('PRAGMA integrity_check').fetchone()[0]
        except Exception as e:raise SystemExit('Invalid SQLite database: '+str(e))
        if result!='ok':raise SystemExit('Source backup failed integrity check')
    print('WARNING: Stop running MathScope server before restoring.')
    if input('Type RESTORE to overwrite the database: ').strip()!='RESTORE':
        raise SystemExit('Cancelled')
    if app.DB_PATH.exists():
        dest=app.DB_PATH.with_suffix('.before-restore-'+datetime.now().strftime('%Y%m%d%H%M%S')+'.db')
        backup(dest)
    app.DB_PATH.parent.mkdir(parents=True,exist_ok=True)
    with sqlite3.connect(str(src)) as source, sqlite3.connect(str(app.DB_PATH)) as target:
        source.backup(target)
    print('Restored. Restart the MathScope server.')


def reset_admin():
    app.init_db()
    pwd=app.random_password()
    with app.db() as c:
        user=app.one(c,"SELECT id FROM users WHERE role='admin' AND username='admin'")
        if not user:raise SystemExit('Admin account not found')
        c.execute('UPDATE users SET password_hash=?,must_change=1,fails=0,locked_until=0 WHERE id=?',
                  (app.pw_hash(pwd),user['id']))
        c.execute('DELETE FROM sessions WHERE user_id=?',(user['id'],))
        app.audit(c,user['id'],'admin-password-recovery','admin')
    print('Temporary admin password (shown ONCE):',pwd)
    print('Sign in locally and change it immediately.')


def log_audit(days=7, top=10):
    """ตรวจล็อกความปลอดภัย (data/logs/access-*.jsonl) หา IP/User-Agent แปลกปลอม การยิงถี่ รหัสผิดซ้ำ และการสแกนหาช่องโหว่
    คืนค่า 0 = ปกติ, 1 = มีหัวข้อที่ควรตรวจ"""
    try:sys.stdout.reconfigure(encoding='utf-8',errors='replace')
    except (AttributeError,ValueError):pass
    folder=app.log_dir()
    since=f'{datetime.now()-timedelta(days=max(1,days)-1):%Y-%m-%d}'
    files=sorted(p for p in folder.glob('access-*.jsonl') if p.stem[7:]>=since)
    rows=[]
    for p in files:
        for line in p.read_text(encoding='utf-8',errors='replace').splitlines():
            try:rows.append(json.loads(line))
            except ValueError:pass
    print(f'รายงานตรวจล็อกความปลอดภัย MathScope · {days} วันล่าสุด · {len(rows):,} รายการ จาก {len(files)} ไฟล์ ({folder})')
    if not rows:
        print('ยังไม่มีล็อก (ระบบบันทึกเฉพาะคำขอที่ควรตรวจ ตั้งแต่ v4.12)')
        return 0
    ev=Counter(r.get('ev') for r in rows)
    print(f'IP ที่พบ {len({r.get("ip") for r in rows})} · เกราะทำงาน: ไม่ใช่เบราว์เซอร์ {ev["ua"]} · ยิงถี่ {ev["rate"]} · '
          f'รหัสผิดเกินกำหนด {ev["login"]} · ส่งข้อมูลใหญ่เกิน {ev["size"]} (นับสูงสุด 1 ครั้ง/นาที/ต้นเหตุ)')
    found=0

    def section(title, items, fmt):
        nonlocal found
        print('\n'+title)
        if not items:
            print('  - ไม่พบ')
            return
        found+=1
        for x in items[:top]:print('  '+fmt(x))

    guarded=Counter((r.get('ip'),r['ev']) for r in rows if r.get('ev') in ('ua','rate','login','size'))
    section('[1] IP ที่เกราะกันหรือระงับบ่อยที่สุด',guarded.most_common(),lambda x:f'{x[0][0]:<40} {x[0][1]:<6} {x[1]} ครั้ง')
    sus=Counter(r.get('ua') or '(ไม่มี User-Agent)' for r in rows if 'ua' in r and (not r['ua'] or app.BOT_UA.search(r['ua'])))
    section('[2] User-Agent ที่เป็นเครื่องมือ สคริปต์ หรือบอท',sus.most_common(),lambda x:f'{x[1]:>6} ครั้ง  {x[0][:110]}')
    probe=Counter(r.get('p') for r in rows if r.get('s')==404)
    section('[3] เส้นทางที่ไม่มีอยู่จริงแต่ถูกเรียก (ลักษณะสแกนหาช่องโหว่ เช่น /.env /wp-admin *.map)',probe.most_common(),lambda x:f'{x[1]:>6} ครั้ง  {x[0]}')
    fails=Counter(r.get('ip') for r in rows if r.get('p')=='/api/login' and r.get('s')==401)
    section('[4] ใส่รหัสผ่านผิดตั้งแต่ 10 ครั้งขึ้นไป แยกตาม IP',[x for x in fails.most_common() if x[1]>=10],lambda x:f'{x[0]:<40} {x[1]} ครั้ง')
    writes=Counter((r.get('ip'),r.get('t','')[:16]) for r in rows if r.get('m') not in (None,'GET','HEAD','OPTIONS'))
    section('[5] เขียนข้อมูลถี่ผิดปกติ (เกิน 60 ครั้งใน 1 นาทีจาก IP เดียว)',[x for x in writes.most_common() if x[1]>60],lambda x:f'{x[0][0]:<40} {x[0][1]} → {x[1]} ครั้ง')
    errors=Counter(r.get('ip') for r in rows if (r.get('s') or 0)>=400 and r.get('s')!=401)
    section('[6] IP ที่ได้ข้อผิดพลาด (4xx/5xx ยกเว้นยังไม่เข้าสู่ระบบ) ตั้งแต่ 30 ครั้งขึ้นไป',[x for x in errors.most_common() if x[1]>=30],lambda x:f'{x[0]:<40} {x[1]} ครั้ง')
    print('\nสรุป: '+('ปกติ ไม่พบสิ่งผิดปกติ' if not found else
                     f'พบ {found} หัวข้อที่ควรตรวจ · IP ที่กลับมาซ้ำให้ปิดกั้นที่ไฟร์วอลล์/ผู้ให้บริการโฮสต์ หรือแจ้งฝ่ายไอที '
                     '(หมายเหตุ: เครื่องในมหาวิทยาลัยหลายเครื่องอาจออกอินเทอร์เน็ตด้วย IP เดียวกัน)'))
    return 1 if found else 0


if __name__=='__main__':
    p=argparse.ArgumentParser(description='MathScope maintenance commands')
    p.add_argument('command',choices=['backup','restore','reset-admin','log-audit'])
    p.add_argument('path',nargs='?')
    p.add_argument('--days',type=int,default=7,help='log-audit: จำนวนวันย้อนหลัง (ค่าเริ่มต้น 7)')
    args=p.parse_args()
    if args.command=='backup':backup(Path(args.path or ('MathScope_backup_'+datetime.now().strftime('%Y%m%d_%H%M')+'.db')))
    elif args.command=='restore':
        if not args.path:raise SystemExit('Usage: python manage.py restore backup.db')
        restore(args.path)
    elif args.command=='log-audit':raise SystemExit(log_audit(args.days))
    else:reset_admin()
