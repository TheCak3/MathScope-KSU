"""MathScope KSU v2 — role-scoped rubric and supervision dashboard.
Run locally with `python run.py`. Set MATHSCOPE_DB and MATHSCOPE_SECURE_COOKIE in production.
"""
from __future__ import annotations

import base64
import csv
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from html import escape as hesc
from pathlib import Path
from typing import Any
from urllib.parse import urlparse, urljoin, unquote, parse_qs

from fastapi import FastAPI, Request, HTTPException, UploadFile, File
from fastapi.responses import JSONResponse, FileResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get('MATHSCOPE_DB', str(ROOT / 'data' / 'mathscope.db')))
SECURE_COOKIE = os.environ.get('MATHSCOPE_SECURE_COOKIE', '0') == '1'
SESSION_HOURS = int(os.environ.get('MATHSCOPE_SESSION_HOURS', '10'))
PW_MIN, PW_MAX = 8, 128  # ความยาวรหัสผ่านที่ยอมรับ ใช้ทั้งตอนเปลี่ยนรหัส ตั้งรหัสให้ผู้ใช้ใหม่ และรีเซ็ต
# MATHSCOPE_ENV=production = ใช้งานจริงบนเซิร์ฟเวอร์: ระบบจะไม่ยอมเปิดถ้าค่าตั้งด้านความปลอดภัยยังไม่ครบ
PRODUCTION = os.environ.get('MATHSCOPE_ENV', '').strip().lower() == 'production'
ALLOWED_HOSTS = [x.strip() for x in os.environ.get('MATHSCOPE_ALLOWED_HOSTS','localhost,127.0.0.1,testserver').split(',') if x.strip()]
LOCAL_HOSTS = {'localhost', '127.0.0.1', 'testserver', '0.0.0.0'}
# ไม่เปิดหน้าเอกสาร API และแผนที่ API (openapi.json) ให้คนนอกเห็นรายการเส้นทางทั้งหมดของระบบ
APP = FastAPI(title='MathScope KSU • ระบบนิเทศและประเมิน', docs_url=None, redoc_url=None, openapi_url=None)
APP.mount('/static', StaticFiles(directory=str(ROOT/'static')), name='static')
APP.add_middleware(TrustedHostMiddleware,allowed_hosts=ALLOWED_HOSTS)


def production_problems():
    """ค่าตั้งที่ยังไม่ปลอดภัยพอสำหรับใช้งานจริง (คืนรายการว่างเมื่อพร้อม)"""
    problems=[]
    if not SECURE_COOKIE:
        problems.append('MATHSCOPE_SECURE_COOKIE ต้องเป็น 1 และให้บริการผ่าน HTTPS เท่านั้น')
    if '*' in ALLOWED_HOSTS or not [h for h in ALLOWED_HOSTS if h not in LOCAL_HOSTS]:
        problems.append('MATHSCOPE_ALLOWED_HOSTS ต้องระบุชื่อโดเมนจริงของระบบ และห้ามใช้ *')
    return problems


# ---------- เกราะกันบอท สคริปต์ดึงข้อมูล และการยิงคำขอถี่ (v4.12) ----------
# ทำงานในตัวแอป จึงใช้ได้ทุกแบบการติดตั้ง (หลัง Caddy, บน Render, ผ่าน Tailscale Funnel) โดยไม่ต้องพึ่ง Nginx/Cloudflare
# หลัง reverse proxy ต้องตั้ง MATHSCOPE_FORWARDED_IPS ให้ระบบเห็น IP จริงของผู้ใช้ (ดู run.py) ไม่เช่นนั้นทุกคนจะนับเป็น IP เดียวกัน
GUARD_ON = os.environ.get('MATHSCOPE_GUARD', '1') != '0'
BOT_FILTER = os.environ.get('MATHSCOPE_BOT_FILTER', '1') != '0'
# เครื่องมือบรรทัดคำสั่ง ไลบรารี HTTP เบราว์เซอร์ไร้หน้าจอ และบอทเก็บข้อมูล/AI ที่ประกาศตัว (ปลอม User-Agent ได้ จึงเป็นด่านแรก ไม่ใช่ด่านเดียว)
BOT_UA = re.compile(
    r'bot/|crawler|spider|scrapy|headless|phantomjs|selenium|puppeteer|playwright|webdriver'
    r'|^curl/|^wget/|python-requests|python-urllib|python-httpx|httpx/|aiohttp|go-http-client|okhttp|^java/|libwww-perl'
    r'|node-fetch|axios/|undici|postmanruntime|insomnia|httpie|powershell|winhttp|apache-httpclient'
    r'|anthropic-ai|claude-web|claude-user|claude-searchbot|chatgpt-user|oai-searchbot|gptbot|perplexity|cohere-ai'
    r'|google-extended|bytespider|ccbot|diffbot|omgili|youbot|ai2bot|meta-externalagent|imagesift|petalbot|dataforseo', re.I)
GUARD_OPEN = ('/api/health', '/robots.txt')   # ระบบตรวจสุขภาพของโฮสต์ (Docker/Render) เข้าได้เสมอ
# (จำนวนคำขอสูงสุด, ช่วงวินาที) · เผื่อห้องคอมพิวเตอร์ที่ทุกเครื่องออกอินเทอร์เน็ตด้วย IP เดียวกัน
GUARD_LIMITS = {
    'burst': (60, 5),     # ผู้ใช้ 1 คน (หรือ IP ที่ยังไม่เข้าสู่ระบบ) เกิน 60 คำขอ API ใน 5 วินาที = เร็วเกินมนุษย์
    'user': (600, 60),    # ผู้ใช้ที่เข้าสู่ระบบแล้ว 1 คน ต่อนาที
    'anon': (600, 60),    # คำขอ API ที่ไม่ได้เข้าสู่ระบบ ต่อ IP ต่อนาที
    'ip': (3000, 60),     # เพดานรวมทุกคำขอ (รวมไฟล์หน้าเว็บ) ต่อ IP ต่อนาที
    'login': (40, 900),   # ใส่รหัสผ่านผิดจาก IP เดียวกันใน 15 นาที → ระงับการเข้าสู่ระบบจาก IP นั้น 15 นาที
}
GUARD_BLOCK_STEPS = (60, 300, 900)   # ระงับ 1 → 5 → 15 นาที เมื่อทำซ้ำภายใน 30 นาที
# เครือข่ายที่หลายคนออกอินเทอร์เน็ตด้วย IP เดียว (Wi-Fi/ห้องคอมพิวเตอร์ของมหาวิทยาลัย): MATHSCOPE_GUARD_IP_FACTOR คูณเพดานที่นับตาม IP
# (ผู้ที่ยังไม่เข้าสู่ระบบ · เพดานรวมต่อ IP · รหัสผ่านผิดต่อ IP) ไม่คูณเพดานต่อบัญชีที่เข้าสู่ระบบแล้ว · ค่า 1–20 (เริ่มต้น 1)
try:
    GUARD_IP_FACTOR = max(1, min(20, int(os.environ.get('MATHSCOPE_GUARD_IP_FACTOR', '1') or 1)))
except ValueError:
    GUARD_IP_FACTOR = 1
BODY_MAX = {'/api/admin/import': 20*1024*1024}
BODY_MAX_DEFAULT = 2*1024*1024
LOG_DAYS = int(os.environ.get('MATHSCOPE_LOG_DAYS', '30'))
GUARD_MSG = {
    'ua': 'ระบบนี้เปิดให้ใช้ผ่านเว็บเบราว์เซอร์เท่านั้น',
    'rate': 'มีคำขอถี่ผิดปกติ ระบบระงับชั่วคราว กรุณารอสักครู่แล้วลองใหม่',
    'login': 'ใส่รหัสผ่านผิดหลายครั้งจากเครือข่ายนี้ ระบบระงับการเข้าสู่ระบบชั่วคราว กรุณารอ 15 นาที',
    'size': 'ข้อมูลที่ส่งมีขนาดใหญ่เกินกำหนด',
}
_G_HITS, _G_BLOCK, _G_SEEN, _G_LOGGED, _G_AUDIT = {}, {}, {}, {}, []


def log_dir() -> Path:
    return Path(os.environ.get('MATHSCOPE_LOG_DIR') or (DB_PATH.parent/'logs'))


def guard_log(entry):
    """ล็อกเฉพาะคำขอที่ควรตรวจ (ถูกกัน ผิดพลาด เขียนข้อมูล และอุปกรณ์ที่พบครั้งแรกในชั่วโมง) ไม่ล็อกการดึงข้อมูลปกติทุกครั้ง
    ไฟล์ data/logs/access-YYYY-MM-DD.jsonl (JSON 1 บรรทัดต่อรายการ) มี IP และ User-Agent จึงลบอัตโนมัติเมื่อเกิน LOG_DAYS วัน"""
    try:
        folder=log_dir();folder.mkdir(parents=True,exist_ok=True)
        path=folder/f'access-{datetime.now():%Y-%m-%d}.jsonl'
        if not path.exists():
            cutoff=f'{datetime.now()-timedelta(days=LOG_DAYS):%Y-%m-%d}'
            for old in folder.glob('access-*.jsonl'):
                if old.stem[7:]<cutoff:old.unlink(missing_ok=True)
        with path.open('a',encoding='utf-8') as f:
            f.write(json.dumps({'t':datetime.now().isoformat(timespec='seconds'),**entry},ensure_ascii=False)+'\n')
    except OSError:
        pass


def _g_lim(name, by_ip=True):
    """(เพดาน, ช่วงวินาที) ของด่าน name · ด่านที่นับตาม IP คูณด้วย GUARD_IP_FACTOR"""
    n,w=GUARD_LIMITS[name]
    return (n*GUARD_IP_FACTOR if by_ip else n, w)


def _g_over(key, limit, window, t):
    """นับคำขอแบบหน้าต่างเวลาคงที่ คืน True เมื่อเกินเพดาน"""
    w=_G_HITS.get(key)
    if not w or t-w[0]>=window:w=_G_HITS[key]=[t,0]
    w[1]+=1
    return w[1]>limit


def _g_block(key, t, fixed=None):
    b=_G_BLOCK.get(key)
    strikes=b[1]+1 if b and t-b[2]<1800 else 1
    dur=fixed or GUARD_BLOCK_STEPS[min(strikes,len(GUARD_BLOCK_STEPS))-1]
    _G_BLOCK[key]=[t+dur,strikes,t]
    return dur


def _g_tidy(t):
    if len(_G_HITS)>20000:
        for k in [k for k,w in _G_HITS.items() if t-w[0]>900]:_G_HITS.pop(k,None)
    if len(_G_BLOCK)>5000:
        for k in [k for k,b in _G_BLOCK.items() if b[0]<t-1800]:_G_BLOCK.pop(k,None)
    for d in (_G_SEEN,_G_LOGGED):
        if len(d)>20000:d.clear()


def _g_event(kind, ip, ua, path, key, t, dur=0):
    """เกราะทำงาน: ลงไฟล์ล็อกไม่เกิน 1 บรรทัดต่อนาทีต่อต้นเหตุ และเมื่อเริ่มระงับ แจ้งในประวัติการใช้งานที่ผู้ดูแลเห็น (ไม่เกิน 20 รายการ/ชั่วโมง)"""
    if t-_G_LOGGED.get((kind,key),0)<60:return
    _G_LOGGED[(kind,key)]=t
    guard_log({'ev':kind,'ip':ip,'p':path[:200],'ua':ua[:200],**({'block_s':dur} if dur else {})})
    if not dur:return
    _G_AUDIT[:]=[x for x in _G_AUDIT if t-x<3600]
    if len(_G_AUDIT)>=20:return
    _G_AUDIT.append(t)
    try:
        with db() as c:
            audit(c,None,'guard-block',ip,{'reason':kind,'minutes':round(dur/60,1),'ua':ua[:160],'path':path[:120]})
    except sqlite3.Error:
        pass


def _g_reply(kind, status, path, wait=0):
    headers={'Cache-Control':'no-store'}
    if wait:headers['Retry-After']=str(int(wait)+1)
    if path.startswith('/api/'):
        return JSONResponse({'detail':GUARD_MSG[kind]},status_code=status,headers=headers)
    return Response(GUARD_MSG[kind],status_code=status,media_type='text/plain; charset=utf-8',headers=headers)


@APP.middleware('http')
async def guard(request,call_next):
    path=request.url.path
    if not GUARD_ON or path in GUARD_OPEN:
        return await call_next(request)
    t=time.time();_g_tidy(t)
    ip=request.client.host if request.client else '-'
    ua=request.headers.get('user-agent','').strip()
    api=path.startswith('/api/')
    cookie=request.cookies.get('mathscope_session','')
    who=('u:'+hashlib.sha256(cookie.encode()).hexdigest()[:16]) if cookie else 'a:'+ip
    # 1) ต้นเหตุที่ถูกระงับอยู่
    for key in ('ip:'+ip,who)+(('login:'+ip,) if path=='/api/login' else ()):
        b=_G_BLOCK.get(key)
        if b and b[0]>t:
            return _g_reply('login' if key.startswith('login:') else 'rate',429,path,b[0]-t)
    # 2) ไม่ใช่เบราว์เซอร์ของคนจริง
    if BOT_FILTER and (not ua or BOT_UA.search(ua)):
        if _g_over('ip:'+ip,*_g_lim('ip'),t):_g_block('ip:'+ip,t)
        _g_event('ua',ip,ua,path,'ua:'+ip,t)
        return _g_reply('ua',403,path)
    # 3) ขนาดข้อมูลที่ส่งเข้ามา
    size=request.headers.get('content-length','')
    if size.isdigit() and int(size)>BODY_MAX.get(path,BODY_MAX_DEFAULT):
        _g_event('size',ip,ua,path,'size:'+ip,t)
        return _g_reply('size',413,path)
    # 4) ความถี่ (circuit breaker): เกินเพดาน → ระงับชั่วคราวและแจ้งผู้ดูแล
    over=None
    if _g_over('ip:'+ip,*_g_lim('ip'),t):over='ip:'+ip
    elif api and _g_over('b:'+who,*_g_lim('burst',not cookie),t):over=who
    elif api and _g_over('m:'+who,*_g_lim('user' if cookie else 'anon',not cookie),t):over=who
    if over:
        dur=_g_block(over,t)
        _g_event('rate',ip,ua,path,over,t,dur)
        return _g_reply('rate',429,path,dur)
    started=time.perf_counter()
    response=await call_next(request)
    status=response.status_code
    # 5) รหัสผ่านผิดซ้ำ ๆ จาก IP เดียว (นอกเหนือจากการล็อกรายบัญชี) และคุกกี้ปลอม/หมดอายุจำนวนมาก
    if path=='/api/login' and status==401 and _g_over('lf:'+ip,*_g_lim('login'),t):
        dur=_g_block('login:'+ip,t,fixed=GUARD_LIMITS['login'][1])
        _g_event('login',ip,ua,path,'login:'+ip,t,dur)
    if cookie and api and status==401 and _g_over('bad:'+ip,*_g_lim('anon'),t):
        dur=_g_block('ip:'+ip,t)
        _g_event('rate',ip,ua,path,'ip:'+ip,t,dur)
    # 6) ล็อกเฉพาะที่ควรตรวจ
    write=request.method not in ('GET','HEAD','OPTIONS')
    first=t-_G_SEEN.get((ip,ua[:120]),0)>3600
    if first:_G_SEEN[(ip,ua[:120])]=t
    if status>=400 or write or first:
        guard_log({'ip':ip,'m':request.method,'p':path[:200],'s':status,'ms':round((time.perf_counter()-started)*1000),
                   'ua':ua[:200],'u':who[2:10] if cookie else '-',**({} if status>=400 or write else {'ev':'seen'})})
    return response


@APP.middleware('http')
async def secure_headers(request,call_next):
    response=await call_next(request)
    response.headers['X-Robots-Tag']='noindex, nofollow, noarchive'
    response.headers['X-Content-Type-Options']='nosniff'
    response.headers['X-Frame-Options']='DENY'
    response.headers['Referrer-Policy']='strict-origin-when-cross-origin'
    response.headers['Permissions-Policy']='geolocation=(), camera=(), microphone=()'
    response.headers['Content-Security-Policy']="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"
    if SECURE_COOKIE:
        response.headers['Strict-Transport-Security']='max-age=31536000'
    if request.url.path.startswith('/api/'):
        response.headers['Cache-Control']='no-store'
    return response


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def j(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'))


def val_json(raw, default):
    try:
        return json.loads(raw) if raw else default
    except (TypeError, ValueError):
        return default


def random_password() -> str:
    alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#'
    return ''.join(secrets.choice(alphabet) for _ in range(14))


def pw_hash(password: str) -> str:
    salt = secrets.token_bytes(20)
    iterations = 600_000
    digest = hashlib.pbkdf2_hmac('sha256', password.encode('utf8'), salt, iterations)
    return f'pbkdf2_sha256${iterations}${salt.hex()}${digest.hex()}'


def pw_verify(password: str, saved: str) -> bool:
    try:
        scheme, cnt, salt, digest = saved.split('$')
        if scheme != 'pbkdf2_sha256': return False
        actual = hashlib.pbkdf2_hmac('sha256', password.encode('utf8'), bytes.fromhex(salt), int(cnt))
        return hmac.compare_digest(actual, bytes.fromhex(digest))
    except Exception:
        return False


@contextmanager
def db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    cx = sqlite3.connect(str(DB_PATH), timeout=10)
    cx.row_factory = sqlite3.Row
    cx.execute('PRAGMA foreign_keys=ON')
    cx.execute('PRAGMA busy_timeout=10000')
    try:
        yield cx
        cx.commit()
    except Exception:
        cx.rollback()
        raise
    finally:
        cx.close()


def one(c, sql, params=()):
    r = c.execute(sql, params).fetchone()
    return dict(r) if r else None


def rows(c, sql, params=()):
    return [dict(x) for x in c.execute(sql, params).fetchall()]


def audit(c, actor_id, action, target, detail=None):
    c.execute('INSERT INTO audit_logs(actor_id,action,target,detail,at) VALUES(?,?,?,?,?)',
              (actor_id, action, str(target), j(detail or {}), now()))


def defaults():
    rubric = json.loads((ROOT/'assets/default_rubric.json').read_text(encoding='utf8'))
    return rubric


def grade_scale():
    return defaults()['grades']


DEFAULT_COURSE_NAME='ความฉลาดรู้คณิตศาสตร์'
TRACK_PALETTE=['#2563EB','#EA580C','#059669','#7C3AED','#DB2777','#0891B2','#A16207','#DC2626','#4F46E5','#64748B']

SCHEMA='''
CREATE TABLE IF NOT EXISTS users(
    id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin','teacher','student')),
    password_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1, fails INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
    token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf TEXT NOT NULL, expires INTEGER NOT NULL, created_at TEXT NOT NULL);
-- ภาคเรียน = ช่วงเวลา (ปีการศึกษา/ภาคเรียน) ไม่ผูกกับรายวิชาใดรายวิชาหนึ่ง
CREATE TABLE IF NOT EXISTS terms(
    id INTEGER PRIMARY KEY, year TEXT NOT NULL, semester TEXT NOT NULL, title TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, locked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
    UNIQUE(year,semester));
-- ทะเบียนรายวิชา ใช้ซ้ำได้ทุกภาคเรียน
CREATE TABLE IF NOT EXISTS courses(
    id INTEGER PRIMARY KEY, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL,
    UNIQUE(code,name));
-- คลังแม่แบบ Rubric + เกณฑ์ตัดเกรด นำไปใช้กับรายวิชา/ภาคเรียนใดก็ได้
CREATE TABLE IF NOT EXISTS rubric_templates(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '',
    rubric_json TEXT NOT NULL, grades_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
-- รายวิชาที่เปิดประเมินในภาคเรียน: เก็บ Rubric/เกรดเป็นสำเนา (snapshot) ของตนเอง
CREATE TABLE IF NOT EXISTS offerings(
    id INTEGER PRIMARY KEY, term_id INTEGER NOT NULL REFERENCES terms(id),
    course_id INTEGER NOT NULL REFERENCES courses(id),
    locked INTEGER NOT NULL DEFAULT 0, rubric_json TEXT NOT NULL, grades_json TEXT NOT NULL,
    created_at TEXT NOT NULL, UNIQUE(term_id,course_id));
CREATE TABLE IF NOT EXISTS tracks(
    id INTEGER PRIMARY KEY, offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    name TEXT NOT NULL, color TEXT NOT NULL, UNIQUE(offering_id,name));
CREATE TABLE IF NOT EXISTS teacher_tracks(
    teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    PRIMARY KEY(teacher_id,track_id));
CREATE TABLE IF NOT EXISTS schools(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, province TEXT NOT NULL DEFAULT '',
    district TEXT NOT NULL DEFAULT '', latitude REAL, longitude REAL, road_km REAL,
    subdistrict TEXT NOT NULL DEFAULT '', affiliation TEXT NOT NULL DEFAULT '',
    school_code TEXT NOT NULL DEFAULT '', map_url TEXT NOT NULL DEFAULT '',
    coord_source TEXT NOT NULL DEFAULT '',
    UNIQUE(name,province,district));
CREATE TABLE IF NOT EXISTS enrollments(
    id INTEGER PRIMARY KEY, offering_id INTEGER NOT NULL REFERENCES offerings(id),
    student_id INTEGER NOT NULL REFERENCES users(id),
    track_id INTEGER NOT NULL REFERENCES tracks(id),
    advisor_id INTEGER NOT NULL REFERENCES users(id),
    school_id INTEGER REFERENCES schools(id), created_at TEXT NOT NULL,
    UNIQUE(offering_id,student_id));
CREATE TABLE IF NOT EXISTS evidence(
    id INTEGER PRIMARY KEY, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
    rubric_id TEXT NOT NULL, url TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL, no_evidence INTEGER NOT NULL DEFAULT 0, UNIQUE(enrollment_id,rubric_id));
CREATE TABLE IF NOT EXISTS reviews(
    id INTEGER PRIMARY KEY, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
    rubric_id TEXT NOT NULL, checks_json TEXT NOT NULL, reviewed INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '', assessor_id INTEGER NOT NULL REFERENCES users(id),
    updated_at TEXT NOT NULL, UNIQUE(enrollment_id,rubric_id));
CREATE TABLE IF NOT EXISTS settings(
    key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_logs(
    id INTEGER PRIMARY KEY, actor_id INTEGER REFERENCES users(id), action TEXT NOT NULL,
    target TEXT NOT NULL, detail TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reset_requests(
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    contact TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL, handled_by INTEGER REFERENCES users(id) ON DELETE SET NULL, handled_at TEXT);
CREATE INDEX IF NOT EXISTS reset_requests_status_idx ON reset_requests(status,user_id);
CREATE TABLE IF NOT EXISTS line_signoffs(
    offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    advisor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    submitted_at TEXT, submitted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    unlock_reason TEXT NOT NULL DEFAULT '', unlock_requested_at TEXT,
    PRIMARY KEY(offering_id,advisor_id));
CREATE INDEX IF NOT EXISTS offerings_term_idx ON offerings(term_id);
CREATE INDEX IF NOT EXISTS enrollments_offering_idx ON enrollments(offering_id);
CREATE INDEX IF NOT EXISTS enrollments_student_idx ON enrollments(student_id);
CREATE INDEX IF NOT EXISTS enrollment_teacher_idx ON enrollments(advisor_id);
CREATE INDEX IF NOT EXISTS audit_at_idx ON audit_logs(at);
'''


def migrate_v3_to_v4():
    """ฐานข้อมูล v2/v3 (1 ภาคเรียน = 1 Rubric) -> v4 (ภาคเรียนมีได้หลายรายวิชา)
    ทุกภาคเรียนเดิมกลายเป็นรายวิชา 'ความฉลาดรู้คณิตศาสตร์' 1 รายการ โดยรหัสอ้างอิงเดิมไม่เปลี่ยน
    จึงไม่กระทบหลักฐานและผลประเมินที่บันทึกไว้ สำรองไฟล์เดิมไว้ก่อนเสมอ"""
    if not DB_PATH.exists():return False
    cx=sqlite3.connect(str(DB_PATH),timeout=20,isolation_level=None)
    try:
        cols={r[1] for r in cx.execute('PRAGMA table_info(enrollments)')}
        if not cols or 'offering_id' in cols:return False
        backup_to=DB_PATH.with_name(DB_PATH.stem+'.before-v4-'+datetime.now().strftime('%Y%m%d%H%M%S')+'.db')
        target=sqlite3.connect(str(backup_to))
        try:cx.backup(target)
        finally:target.close()
        cx.execute('PRAGMA foreign_keys=OFF')
        cx.execute('BEGIN IMMEDIATE')
        try:
            stamp=now()
            cx.execute("CREATE TABLE courses(id INTEGER PRIMARY KEY, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, UNIQUE(code,name))")
            cx.execute('INSERT INTO courses(id,code,name,description,created_at) VALUES(1,?,?,?,?)',('',DEFAULT_COURSE_NAME,'ย้ายจากระบบรุ่นก่อน (1 ภาคเรียน = 1 รายวิชา)',stamp))
            cx.execute('''CREATE TABLE offerings(id INTEGER PRIMARY KEY, term_id INTEGER NOT NULL REFERENCES terms(id),
                course_id INTEGER NOT NULL REFERENCES courses(id), locked INTEGER NOT NULL DEFAULT 0,
                rubric_json TEXT NOT NULL, grades_json TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(term_id,course_id))''')
            # offering.id = term.id เดิม ทำให้ tracks/enrollments ชี้ถูกต้องโดยไม่ต้องแปลงรหัส
            cx.execute('INSERT INTO offerings(id,term_id,course_id,locked,rubric_json,grades_json,created_at) SELECT id,id,1,0,rubric_json,grades_json,created_at FROM terms')
            cx.execute('''CREATE TABLE terms_new(id INTEGER PRIMARY KEY, year TEXT NOT NULL, semester TEXT NOT NULL, title TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1, locked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(year,semester))''')
            cx.execute('INSERT INTO terms_new SELECT id,year,semester,title,active,locked,created_at FROM terms')
            cx.execute('DROP TABLE terms');cx.execute('ALTER TABLE terms_new RENAME TO terms')
            cx.execute('''CREATE TABLE tracks_new(id INTEGER PRIMARY KEY, offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
                name TEXT NOT NULL, color TEXT NOT NULL, UNIQUE(offering_id,name))''')
            cx.execute('INSERT INTO tracks_new SELECT id,term_id,name,color FROM tracks')
            cx.execute('DROP TABLE tracks');cx.execute('ALTER TABLE tracks_new RENAME TO tracks')
            cx.execute('''CREATE TABLE enrollments_new(id INTEGER PRIMARY KEY, offering_id INTEGER NOT NULL REFERENCES offerings(id),
                student_id INTEGER NOT NULL REFERENCES users(id), track_id INTEGER NOT NULL REFERENCES tracks(id),
                advisor_id INTEGER NOT NULL REFERENCES users(id), school_id INTEGER REFERENCES schools(id),
                created_at TEXT NOT NULL, UNIQUE(offering_id,student_id))''')
            cx.execute('INSERT INTO enrollments_new SELECT id,term_id,student_id,track_id,advisor_id,school_id,created_at FROM enrollments')
            cx.execute('DROP TABLE enrollments');cx.execute('ALTER TABLE enrollments_new RENAME TO enrollments')
            bad=cx.execute('PRAGMA foreign_key_check').fetchall()
            if bad:raise RuntimeError('foreign key check failed after migration: '+str(bad[:3]))
            cx.execute('INSERT INTO audit_logs(actor_id,action,target,detail,at) VALUES(NULL,?,?,?,?)',('migrate-v4','database',j({'backup':backup_to.name}),stamp))
            cx.execute('COMMIT')
        except Exception:
            cx.execute('ROLLBACK');raise
        return True
    finally:
        cx.close()


# คอลัมน์โรงเรียนที่เพิ่มภายหลัง (v4.2) ฐานข้อมูลเดิมจะได้คอลัมน์เหล่านี้ตอนเปิดระบบ ข้อมูลเดิมไม่เปลี่ยน
SCHOOL_EXTRA_COLUMNS={'subdistrict':"TEXT NOT NULL DEFAULT ''",'affiliation':"TEXT NOT NULL DEFAULT ''",
                      'school_code':"TEXT NOT NULL DEFAULT ''",'map_url':"TEXT NOT NULL DEFAULT ''",
                      'coord_source':"TEXT NOT NULL DEFAULT ''"}


def ensure_school_columns(c):
    have={r[1] for r in c.execute('PRAGMA table_info(schools)')}
    for col,decl in SCHOOL_EXTRA_COLUMNS.items():
        if col not in have:c.execute(f'ALTER TABLE schools ADD COLUMN {col} {decl}')
    # v4.11: นักศึกษาแจ้งว่า “ไม่มีหลักฐาน” ในเกณฑ์ที่ไม่มีงานให้แนบ (แถว url ว่าง + no_evidence=1)
    if 'no_evidence' not in {r[1] for r in c.execute('PRAGMA table_info(evidence)')}:
        c.execute('ALTER TABLE evidence ADD COLUMN no_evidence INTEGER NOT NULL DEFAULT 0')


def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    migrate_v3_to_v4()
    with db() as c:
        c.execute('PRAGMA journal_mode=WAL')
        c.executescript(SCHEMA)
        ensure_school_columns(c)
        if not one(c,'SELECT id FROM users WHERE role=? LIMIT 1',('admin',)):
            # รหัสตั้งต้นกำหนดผ่าน MATHSCOPE_ADMIN_PASSWORD และบังคับเปลี่ยนเมื่อเข้าครั้งแรกเสมอ
            # 1234 ใช้ได้เฉพาะเครื่องทดสอบ โหมดใช้งานจริงจะไม่ยอมสร้างบัญชีผู้ดูแลด้วยรหัสนี้หรือรหัสที่สั้นเกินไป
            first=os.environ.get('MATHSCOPE_ADMIN_PASSWORD') or ''
            if PRODUCTION and (len(first)<PW_MIN or len(first)>PW_MAX or first=='1234'):
                raise RuntimeError(f'โหมดใช้งานจริง: ตั้ง MATHSCOPE_ADMIN_PASSWORD ยาว {PW_MIN}–{PW_MAX} ตัวอักษร (ห้ามใช้ 1234) ก่อนเปิดระบบครั้งแรก')
            c.execute('INSERT INTO users(username,display_name,role,password_hash,must_change,created_at) VALUES(?,?,?,?,1,?)',
                      ('admin','ผู้ดูแลระบบ','admin',pw_hash(first or '1234'),now()))
        if not one(c,'SELECT id FROM rubric_templates LIMIT 1'):
            c.execute('INSERT INTO rubric_templates(name,description,rubric_json,grades_json,created_at,updated_at) VALUES(?,?,?,?,?,?)',
                      ('ความฉลาดรู้คณิตศาสตร์ · 5 องค์ประกอบ 100 คะแนน','แม่แบบตั้งต้นของระบบ (นักศึกษาชั้นปีที่ 3)',j(defaults()),j(grade_scale()),now(),now()))
        if not one(c,'SELECT id FROM terms LIMIT 1'):
            c.execute('INSERT INTO terms(year,semester,title,created_at) VALUES(?,?,?,?)',
                      ('2569','1','ปีการศึกษา 2569 · ภาคเรียน 1 (ตั้งค่าเริ่มต้น)',now()))
            term_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
            course=one(c,'SELECT id FROM courses ORDER BY id LIMIT 1')
            if not course:
                c.execute('INSERT INTO courses(code,name,description,created_at) VALUES(?,?,?,?)',('',DEFAULT_COURSE_NAME,'รายวิชาตั้งต้นของระบบ แก้ไขรหัสและชื่อได้',now()))
                course={'id':c.execute('SELECT last_insert_rowid()').fetchone()[0]}
            c.execute('INSERT INTO offerings(term_id,course_id,rubric_json,grades_json,created_at) VALUES(?,?,?,?,?)',
                      (term_id,course['id'],j(defaults()),j(grade_scale()),now()))
        base_settings={'institution':'มหาวิทยาลัยกาฬสินธุ์ · พื้นที่นามน',
                       'campus_lat':'16.635492624', 'campus_lon':'103.7682844755',
                       'distance_limit_km':'130','notice':'กรุณาตรวจสอบพิกัดมหาวิทยาลัยและระยะทางถนนก่อนใช้ตัดสินพื้นที่',
                       # หน้าแรกก่อนเข้าสู่ระบบ (1=เปิด) · ชื่อนักศึกษาบนหน้านั้น (full/short/none)
                       # · นักศึกษาเห็นคะแนน/เกรดของตนเอง (0=ไม่เห็น เห็นได้เฉพาะอาจารย์ในสายนิเทศและผู้ดูแล)
                       'public_home':'1','public_names':'full','student_results':'0',
                       # ตราสัญลักษณ์เว็บ: ชื่อ คำโปรย สีหลัก/สีพื้นแถบเมนู/สีเน้น (โลโก้เก็บแยกใน brand_logo)
                       **BRAND_DEFAULTS}
        for key,value in base_settings.items():
            c.execute('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)',(key,value))


@APP.on_event('startup')
def startup():
    if PRODUCTION and production_problems():
        raise RuntimeError('ค่าตั้งยังไม่พร้อมสำหรับใช้งานจริง: '+' · '.join(production_problems()))
    init_db()
    if PRODUCTION:
        with db() as c:
            weak=[u['username'] for u in rows(c,"SELECT username,password_hash FROM users WHERE role='admin'") if pw_verify('1234',u['password_hash'])]
        if weak:
            raise RuntimeError('โหมดใช้งานจริง: บัญชีผู้ดูแล '+', '.join(weak)+' ยังใช้รหัส 1234 '
                               'ให้เริ่มด้วยโฟลเดอร์ data ว่าง หรือรัน python manage.py reset-admin ก่อนเปิดระบบ')


@APP.get('/api/health')
def health():
    """ใช้ตรวจว่าระบบและฐานข้อมูลยังทำงาน (ไม่ต้องเข้าสู่ระบบ และไม่คืนข้อมูลใด ๆ)"""
    with db() as c:
        c.execute('SELECT 1')
    return {'ok':True}


@APP.get('/')
def index():
    return FileResponse(ROOT/'static/index.html')


@APP.get('/favicon.ico')
def favicon():
    """เบราว์เซอร์ขอไฟล์นี้เองทุกครั้ง ตอบว่างไว้ เพื่อไม่ให้ล็อกความปลอดภัยนับเป็นการสแกนหาไฟล์ (404)"""
    return Response(status_code=204)


@APP.get('/robots.txt')
def robots():
    """ระบบภายในของคณะ: ขอให้เครื่องมือค้นหาและบอท AI ไม่เก็บหน้าใด ๆ (บอทที่ไม่เคารพไฟล์นี้จะเจอด่าน User-Agent และความถี่)"""
    return Response('User-agent: *\nDisallow: /\n',media_type='text/plain')


class LoginReq(BaseModel):
    username: str
    password: str


class ChangePasswordReq(BaseModel):
    old: str
    new: str


# --- Session authorization --------------------------------------------------
def actor_from_request(request: Request, allow_must_change=False, roles=None):
    token = request.cookies.get('mathscope_session','')
    if not token:
        raise HTTPException(401,'กรุณาเข้าสู่ระบบ')
    with db() as c:
        s=one(c,'''SELECT s.csrf,s.expires,u.id,u.role,u.username,u.display_name,u.must_change,u.active
                  FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?''',
              (hashlib.sha256(token.encode()).hexdigest(),))
    if not s or s['expires'] <= int(time.time()) or not s['active']:
        raise HTTPException(401,'เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง')
    if not allow_must_change and s['must_change']:
        raise HTTPException(403,'ต้องเปลี่ยนรหัสผ่านก่อนใช้งาน')
    if roles and s['role'] not in roles:
        raise HTTPException(403,'ไม่มีสิทธิ์เข้าถึงข้อมูล')
    if request.method not in ('GET','HEAD','OPTIONS'):
        if not hmac.compare_digest(request.headers.get('X-CSRF-Token',''), s['csrf']):
            raise HTTPException(403,'คำขอไม่ผ่านการตรวจสอบ CSRF')
    return s


@APP.post('/api/login')
def login(body: LoginReq):
    username=body.username.strip()
    if not username or len(username)>100 or len(body.password)>500:
        raise HTTPException(400,'ข้อมูลเข้าสู่ระบบไม่ถูกต้อง')
    with db() as c:
        u=one(c,'SELECT * FROM users WHERE username=?',(username,))
        if not u or not u['active']:
            raise HTTPException(401,'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง')
        if u['locked_until']>int(time.time()):
            raise HTTPException(429,'ระงับการเข้าสู่ระบบชั่วคราว กรุณาลองใหม่ภายหลัง')
        if not pw_verify(body.password,u['password_hash']):
            fails=u['fails']+1
            c.execute('UPDATE users SET fails=?,locked_until=? WHERE id=?',
                      (fails, int(time.time())+15*60 if fails>=5 else 0, u['id']))
            raise_err=True
        else:
            raise_err=False
            c.execute('UPDATE users SET fails=0,locked_until=0 WHERE id=?',(u['id'],))
            token=secrets.token_urlsafe(48)
            csrf=secrets.token_urlsafe(32)
            cutoff=int(time.time())+SESSION_HOURS*3600
            c.execute('DELETE FROM sessions WHERE expires<?',(int(time.time()),))
            c.execute('INSERT INTO sessions(token_hash,user_id,csrf,expires,created_at) VALUES(?,?,?,?,?)',
                      (hashlib.sha256(token.encode()).hexdigest(),u['id'],csrf,cutoff,now()))
            audit(c,u['id'],'login','session')
    if raise_err: raise HTTPException(401,'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง')
    response=JSONResponse({'ok':True,'csrf':csrf,'role':u['role'],'must_change':bool(u['must_change'])})
    response.set_cookie('mathscope_session',token,max_age=SESSION_HOURS*3600,
                        httponly=True,secure=SECURE_COOKIE,samesite='lax',path='/')
    return response


@APP.get('/api/me')
def me(request:Request):
    a=actor_from_request(request,allow_must_change=True)
    with db() as c:
        track_ids=[x['track_id'] for x in rows(c,'SELECT track_id FROM teacher_tracks WHERE teacher_id=?',(a['id'],))] if a['role']=='teacher' else []
    return {'user':{k:a[k] for k in ('id','username','display_name','role','must_change')},'csrf':a['csrf'], 'teacher_track_ids':track_ids}


@APP.post('/api/logout')
def logout(request:Request):
    a=actor_from_request(request,allow_must_change=True)
    token=request.cookies.get('mathscope_session','')
    with db() as c:
        c.execute('DELETE FROM sessions WHERE token_hash=?',(hashlib.sha256(token.encode()).hexdigest(),))
        audit(c,a['id'],'logout','session')
    r=JSONResponse({'ok':True})
    r.delete_cookie('mathscope_session',path='/')
    return r


@APP.post('/api/change-password')
def change_password(request:Request, body: ChangePasswordReq):
    a=actor_from_request(request,allow_must_change=True)
    if len(body.new)<PW_MIN or len(body.new)>PW_MAX or body.new==body.old:
        raise HTTPException(400,f'รหัสใหม่ต้องมีอย่างน้อย {PW_MIN} ตัวอักษร และไม่ซ้ำกับรหัสเดิม')
    with db() as c:
        u=one(c,'SELECT * FROM users WHERE id=?',(a['id'],))
        if not pw_verify(body.old,u['password_hash']):
            raise HTTPException(400,'รหัสผ่านเดิมไม่ถูกต้อง')
        c.execute('UPDATE users SET password_hash=?,must_change=0,fails=0,locked_until=0 WHERE id=?',
                  (pw_hash(body.new),a['id']))
        c.execute('DELETE FROM sessions WHERE user_id=? AND token_hash<>?',(a['id'],hashlib.sha256(request.cookies.get('mathscope_session','').encode()).hexdigest()))
        audit(c,a['id'],'password-change',f'user:{a["id"]}')
    return {'ok':True}


def get_term(c, term_id):
    t=one(c,'SELECT * FROM terms WHERE id=?',(term_id,))
    if not t: raise HTTPException(404,'ไม่พบภาคเรียน')
    return t


def get_offering(c, offering_id):
    """รายวิชาที่เปิดในภาคเรียน พร้อม Rubric/เกรดของตนเอง; locked = ล็อกรายวิชา หรือ ล็อกทั้งภาคเรียน"""
    o=one(c,'''SELECT o.id,o.term_id,o.course_id,o.locked AS own_locked,o.rubric_json,o.grades_json,o.created_at,
                      co.code AS course_code,co.name AS course_name,
                      t.year,t.semester,t.title AS term_title,t.locked AS term_locked
               FROM offerings o JOIN courses co ON co.id=o.course_id JOIN terms t ON t.id=o.term_id
               WHERE o.id=?''',(offering_id,))
    if not o: raise HTTPException(404,'ไม่พบรายวิชาในภาคเรียน')
    o['rubric']=val_json(o.pop('rubric_json'),defaults())
    o['grades']=val_json(o.pop('grades_json'),grade_scale())
    o['locked']=int(bool(o['own_locked'] or o['term_locked']))
    o['title']=(o['course_code']+' ' if o['course_code'] else '')+o['course_name']+' · '+o['term_title']
    return o


def visible_offering_ids(c, a):
    """None = เห็นทั้งหมด (ผู้ดูแล); อาจารย์/นักศึกษาเห็นเฉพาะรายวิชาที่ตนเกี่ยวข้อง"""
    if a['role']=='admin':return None
    if a['role']=='student':
        return {x['offering_id'] for x in rows(c,'SELECT offering_id FROM enrollments WHERE student_id=?',(a['id'],))}
    ids={x['offering_id'] for x in rows(c,'SELECT offering_id FROM enrollments WHERE advisor_id=?',(a['id'],))}
    ids|={x['offering_id'] for x in rows(c,'SELECT t.offering_id FROM teacher_tracks tt JOIN tracks t ON t.id=tt.track_id WHERE tt.teacher_id=?',(a['id'],))}
    return ids


def need_offering_access(c, a, offering_id):
    vis=visible_offering_ids(c,a)
    if vis is not None and offering_id not in vis:
        raise HTTPException(403,'ไม่มีสิทธิ์เข้าถึงรายวิชานี้')


def get_enrollment(c, eid, actor, write=False):
    e=one(c,'''SELECT e.*, s.username AS sid,s.display_name AS student_name,
        t.display_name AS teacher_name,t.username AS teacher_username,
        tr.name AS track_name,tr.color AS track_color,
        sc.name AS school_name, sc.province, sc.district,
        sc.latitude,sc.longitude,sc.road_km,
        term.title AS term_name,(term.locked OR o.locked) AS term_locked,
        o.term_id AS term_id,co.name AS course_name,co.code AS course_code
        FROM enrollments e
        JOIN users s ON s.id=e.student_id
        JOIN users t ON t.id=e.advisor_id
        JOIN tracks tr ON tr.id=e.track_id
        JOIN offerings o ON o.id=e.offering_id
        JOIN terms term ON term.id=o.term_id
        JOIN courses co ON co.id=o.course_id
        LEFT JOIN schools sc ON sc.id=e.school_id
        WHERE e.id=?''',(eid,))
    if not e: raise HTTPException(404,'ไม่พบนักศึกษาในรายวิชา')
    if actor['role']=='student' and e['student_id'] != actor['id']:
        raise HTTPException(403,'เข้าถึงได้เฉพาะข้อมูลของตนเอง')
    if actor['role']=='teacher':
        permitted=one(c,'''SELECT 1 AS ok FROM teacher_tracks WHERE teacher_id=? AND track_id=?''',
                      (actor['id'],e['track_id']))
        if e['advisor_id']!=actor['id'] or not permitted:
            raise HTTPException(403,'เข้าถึงได้เฉพาะนักศึกษาในสายนิเทศที่รับผิดชอบ')
    if write and e['term_locked']:
        raise HTTPException(409,'รายวิชา/ภาคเรียนนี้ปิดการแก้ไขแล้ว')
    if write and line_signoff(c,e['offering_id'],e['advisor_id']):
        raise HTTPException(409,'อาจารย์นิเทศส่งผลการประเมินของสายนี้แล้ว จึงแก้ไขไม่ได้ — หากต้องการแก้ไขหรือส่งงานเพิ่ม ให้อาจารย์นิเทศกดขอปลดล็อก แล้วผู้ดูแลระบบปลดล็อกสายให้')
    return e


def line_signoff(c, offering_id, advisor_id):
    r=one(c,'SELECT submitted_at,submitted_by FROM line_signoffs WHERE offering_id=? AND advisor_id=? AND submitted_at IS NOT NULL',(offering_id,advisor_id))
    if not r:return None
    by=one(c,'SELECT display_name FROM users WHERE id=?',(r['submitted_by'],)) if r['submitted_by'] else None
    return {'submitted_at':r['submitted_at'],'submitted_by':by['display_name'] if by else ''}


def evaluate(c, enrollment_id, term):
    rr={r['rubric_id']:r for r in rows(c,'SELECT * FROM reviews WHERE enrollment_id=?',(enrollment_id,))}
    ev={r['rubric_id']:r for r in rows(c,'SELECT * FROM evidence WHERE enrollment_id=?',(enrollment_id,))}
    result=[];total=0;reviewed=0;passed=0;last_updated=''
    for item in term['rubric']['items']:
        r=rr.get(str(item['id']))
        checks=val_json(r['checks_json'],[]) if r else []
        n=len(item.get('checks') or []) or 1
        checks=[bool(x) for x in checks[:n]]+[False]*max(0,n-len(checks))
        count=sum(checks)
        level=None
        if item.get('mode')=='levels':
            lv=item.get('levels') or [];top=max([float(x['score']) for x in lv] or [1]) or 1
            k=next((i for i,x in enumerate(checks) if x),None)
            level={'score':lv[k]['score'],'label':lv[k]['label']} if k is not None and k<len(lv) else None
            score=round(float(item['max'])*float(level['score'])/top,4) if level else 0.0
        else:
            score=round(float(item['max'])*(1 if count==n else 0) if item.get('mode')=='binary' else float(item['max'])*count/n,4)
        total+=score
        reviewed+=1 if r and r['reviewed'] else 0
        passed+=count
        if r and r['updated_at']>last_updated: last_updated=r['updated_at']
        result.append({'id':str(item['id']), 'checks':checks,'level':level,'reviewed':bool(r['reviewed']) if r else False,
                       'score':score,'note':r['note'] if r else '', 'assessor_id':r['assessor_id'] if r else None,
                       'updated_at':r['updated_at'] if r else None,
                       'evidence':{'url':ev[str(item['id'])]['url'],'note':ev[str(item['id'])]['note'],
                                   'updated_at':ev[str(item['id'])]['updated_at'],
                                   'none':bool(ev[str(item['id'])].get('no_evidence'))} if str(item['id']) in ev else None})
    total=round(total,2); complete=reviewed==len(term['rubric']['items'])
    grade=next((g['grade'] for g in sorted(term['grades'],key=lambda x:float(x['min']),reverse=True) if total>=float(g['min'])), 'F')
    return {'score':total,'grade':grade,'complete':complete,'reviewed':reviewed,
            'items_count':len(term['rubric']['items']),'status':('completed' if complete else 'in_progress' if reviewed or passed else 'not_started'),
            'last_updated':last_updated or None,'items':result}


BRAND_DEFAULTS={'site_name':'MathScope KSU','site_tagline':'SUPERVISION INTELLIGENCE',
                'brand_primary':'#3154e9','brand_dark':'#111c34','brand_accent':'#0b9a91'}
SETTING_CHOICES={'public_home':('0','1'),'public_names':('full','short','none'),'student_results':('0','1')}


def setting(c, key, default=''):
    r=one(c,'SELECT value FROM settings WHERE key=?',(key,))
    return r['value'] if r else default


def results_hidden(c):
    """คะแนน/เกรดเห็นได้เฉพาะอาจารย์ในสายนิเทศและผู้ดูแล เว้นแต่ผู้ดูแลเปิดให้นักศึกษาเห็นผลของตนเอง"""
    return setting(c,'student_results','0')!='1'


def for_student(ev, hidden):
    """ตัดคะแนนและเกรดออกจากผลประเมินที่ส่งให้นักศึกษา (คงสถานะการส่ง/การตรวจ และข้อเสนอแนะไว้)"""
    if hidden:
        ev['score']=None;ev['grade']=None;ev['results_hidden']=True
        for it in ev.get('items') or []:
            it['score']=None;it['checks']=None;it['level']=None
    elif not ev.get('complete'):
        ev['score']=None;ev['grade']=None
    return ev


def overview_for(c, a, offering_id):
    term=get_offering(c,offering_id)
    rs=rows(c,'''SELECT e.id,e.student_id,e.offering_id,e.track_id,e.advisor_id,e.school_id,
             s.username AS sid,s.display_name AS student_name,
             t.display_name AS teacher_name, t.username AS teacher_username,
             tr.name AS track_name, tr.color AS track_color,
             sc.name AS school_name,sc.province,sc.district,sc.latitude,sc.longitude,sc.road_km,
             sc.subdistrict,sc.affiliation,sc.school_code,sc.map_url,sc.coord_source
             FROM enrollments e JOIN users s ON e.student_id=s.id
             JOIN users t ON e.advisor_id=t.id JOIN tracks tr ON e.track_id=tr.id
             LEFT JOIN schools sc ON e.school_id=sc.id WHERE e.offering_id=? ORDER BY tr.name,t.display_name,s.display_name''',(offering_id,))
    if a['role']=='student': rs=[e for e in rs if e['student_id']==a['id']]
    elif a['role']=='teacher':
        allowed={x['track_id'] for x in rows(c,'SELECT track_id FROM teacher_tracks WHERE teacher_id=?',(a['id'],))}
        rs=[e for e in rs if e['advisor_id']==a['id'] and e['track_id'] in allowed]
    hidden=results_hidden(c) if a['role']=='student' else False
    for e in rs:
        ev=evaluate(c,e['id'],term)
        e['evaluation']={k:ev[k] for k in ('score','grade','complete','reviewed','items_count','status','last_updated')}
        e['evaluation']['evidence']=sum(1 for it in ev['items'] if it['evidence'] and str(it['evidence']['url']).strip())
        e['evaluation']['none']=sum(1 for it in ev['items'] if it['evidence'] and it['evidence'].get('none'))
        if a['role']=='student': for_student(e['evaluation'],hidden)
    return term,rs


def offering_summary(c,offering,a,known=None):
    """ภาพรวมทั้งรายวิชาสำหรับหน้าแรกของทุกบทบาท: มีแต่ตัวเลขรวม ชื่ออาจารย์ และโรงเรียน
    ไม่มีชื่อ รหัส หรือคะแนนรายบุคคลของนักศึกษา · ความคืบหน้ารายอาจารย์ส่งให้เฉพาะอาจารย์และผู้ดูแล"""
    staff=a['role'] in ('admin','teacher')
    known=known or {}
    ee=rows(c,'''SELECT e.id,e.advisor_id,e.school_id,e.track_id,t.display_name AS teacher_name,
                 sc.name AS school_name,sc.subdistrict,sc.district,sc.province,sc.latitude,sc.longitude,
                 sc.road_km,sc.coord_source,sc.map_url
                 FROM enrollments e JOIN users t ON t.id=e.advisor_id LEFT JOIN schools sc ON sc.id=e.school_id
                 WHERE e.offering_id=?''',(offering['id'],))
    status={'completed':0,'in_progress':0,'not_started':0};adv={};sch={}
    for e in ee:
        st=known.get(e['id']) or evaluate(c,e['id'],offering)['status']
        status[st]+=1
        x=adv.setdefault(e['advisor_id'],{'id':e['advisor_id'],'name':e['teacher_name'],'students':0,'schools':set(),
                                          'completed':0,'in_progress':0})
        x['students']+=1
        if st!='not_started':x[st]+=1
        if e['school_id']:
            x['schools'].add(e['school_id'])
            s=sch.setdefault(e['school_id'],{k:e[k] for k in ('school_name','subdistrict','district','province','latitude',
                                                                'longitude','road_km','coord_source','map_url')})
            s['id']=e['school_id'];s['students']=s.get('students',0)+1
            s.setdefault('advisor_ids',set()).add(e['advisor_id'])
    advisors=[]
    for x in sorted(adv.values(),key=lambda v:v['name']):
        x['schools']=len(x['schools'])
        if not staff:x.pop('completed');x.pop('in_progress')
        advisors.append(x)
    schools=[]
    for s in sorted(sch.values(),key=lambda v:(v['province'] or '',v['school_name'] or '')):
        s['name']=s.pop('school_name');s['advisor_ids']=sorted(s['advisor_ids']);schools.append(s)
    roads=[s['road_km'] for s in schools if s['road_km'] is not None]
    return {'students':len(ee),'status':status,'advisors':advisors,'schools':schools,
            'tracks':len({e['track_id'] for e in ee}),'no_school':sum(1 for e in ee if not e['school_id']),
            'provinces':len({s['province'] for s in schools if s['province']}),
            'districts':len({(s['province'],s['district']) for s in schools if s['district']}),
            'max_road_km':max(roads) if roads else None,'road_known':len(roads)}


@APP.get('/api/catalog')
def catalog(request: Request, term_id: int | None = None, offering_id: int | None = None):
    a=actor_from_request(request)
    admin=a['role']=='admin'
    with db() as c:
        vis=visible_offering_ids(c,a)
        all_off=rows(c,'''SELECT o.id,o.term_id,o.course_id,o.locked,co.code AS course_code,co.name AS course_name,
                          t.title AS term_title,
                          (SELECT COUNT(*) FROM enrollments e WHERE e.offering_id=o.id) AS students
                          FROM offerings o JOIN courses co ON co.id=o.course_id JOIN terms t ON t.id=o.term_id
                          ORDER BY co.code,co.name,o.id''')
        if vis is not None:
            all_off=[{k:v for k,v in o.items() if k!='students'} for o in all_off if o['id'] in vis]
        terms=rows(c,'SELECT id,year,semester,title,active,locked,created_at FROM terms ORDER BY CAST(year AS INTEGER) DESC,semester DESC,id DESC')
        if vis is not None:
            keep={o['term_id'] for o in all_off}
            terms=[t for t in terms if t['id'] in keep] or terms
        sett={x['key']:x['value'] for x in rows(c,'SELECT * FROM settings') if not x['key'].startswith('brand_logo')}
        if not admin:
            sett={k:v for k,v in sett.items() if k in ('institution','campus_lat','campus_lon','distance_limit_km','notice','student_results','guide_faq',*BRAND_DEFAULTS)}
            if 'guide_faq' in sett:sett['guide_faq']=faq_for_role(sett['guide_faq'],a['role'])
        if not terms:
            return {'terms':[],'term':None,'offerings':[],'offering':None,'enrollments':[],'tracks':[],'schools':[],
                    'teachers':[],'students':[],'teacher_tracks':[],'courses':[],'templates':[],'all_offerings':[],'settings':sett,'summary':None}
        term_ids={t['id'] for t in terms}
        picked=next((o for o in all_off if o['id']==offering_id),None) if offering_id else None
        if picked: chosen=picked['term_id']
        elif term_id in term_ids: chosen=term_id
        else: chosen=next((t['id'] for t in terms if t['active']),terms[0]['id'])
        term=get_term(c,chosen)
        term_offerings=[o for o in all_off if o['term_id']==chosen]
        if not picked: picked=term_offerings[0] if term_offerings else None
        if picked:
            offering,ee=overview_for(c,a,picked['id'])
            summary=offering_summary(c,offering,a,{e['id']:e['evaluation']['status'] for e in ee} if admin else None)
            tt=rows(c,'SELECT * FROM tracks WHERE offering_id=? ORDER BY name',(picked['id'],))
            if a['role']=='teacher':
                permitted={x['track_id'] for x in rows(c,'SELECT track_id FROM teacher_tracks WHERE teacher_id=?',(a['id'],))}
                tt=[x for x in tt if x['id'] in permitted]
            elif a['role']=='student':
                track_ids={e['track_id'] for e in ee}
                tt=[x for x in tt if x['id'] in track_ids]
        else:
            offering=None;ee=[];tt=[];summary=None
        schools=rows(c,'SELECT * FROM schools ORDER BY province,name') if admin else []
        teachers=rows(c,"SELECT id,username,display_name,active,must_change FROM users WHERE role='teacher' ORDER BY display_name") if admin else []
        students=rows(c,"SELECT id,username,display_name,active,must_change FROM users WHERE role='student' ORDER BY display_name") if admin else []
        teacher_tracks=rows(c,'SELECT teacher_id,track_id FROM teacher_tracks') if admin else []
        courses=rows(c,'''SELECT co.*,(SELECT COUNT(*) FROM offerings o WHERE o.course_id=co.id) AS offerings
                          FROM courses co ORDER BY co.code,co.name''') if admin else []
        templates=[]
        if admin:
            for t in rows(c,'SELECT * FROM rubric_templates ORDER BY name'):
                r=val_json(t['rubric_json'],{})
                templates.append({'id':t['id'],'name':t['name'],'description':t['description'],'updated_at':t['updated_at'],
                                  'groups':len(r.get('groups',[])),'items':len(r.get('items',[])),
                                  'indicators':sum(len(i.get('checks',[])) for i in r.get('items',[]))})
    return {'terms':terms,'term':term,'offerings':term_offerings,'offering':offering,'tracks':tt,'enrollments':ee,
            'schools':schools,'teachers':teachers,'students':students,'teacher_tracks':teacher_tracks,
            'courses':courses,'templates':templates,'all_offerings':all_off if admin else [],'settings':sett,'summary':summary}


PUBLIC_HEADERS={'X-Robots-Tag':'noindex, nofollow','Cache-Control':'no-store'}
NAME_TITLES=('นางสาว','นาง','นาย','น.ส.','ว่าที่ร้อยตรี','ว่าที่ ร.ต.','ดร.')


def public_name(name, mode):
    """ชื่อนักศึกษาบนหน้าแรกสาธารณะ: full = ชื่อ-สกุล, short = ชื่อ + อักษรแรกของนามสกุล"""
    name=' '.join(str(name or '').split())
    if mode=='full':return name
    for t in NAME_TITLES:
        if name.startswith(t):name=name[len(t):].strip();break
    parts=name.split(' ')
    if len(parts)<2:return parts[0]
    last=parts[-1];k=2 if last[:1] in 'เแโใไ' else 1
    return parts[0]+' '+last[:k]+'.'


def submission_state(evidence, reviewed, n):
    if n and reviewed>=n:return 'completed'
    if reviewed:return 'reviewing'
    if n and evidence>=n:return 'submitted'
    if evidence:return 'partial'
    return 'none'


def offering_choices(c, vis=None):
    """รายวิชาทุกภาคเรียน (ใหม่สุดก่อน) พร้อมจำนวนนักศึกษา · vis = รายวิชาที่ผู้ใช้เห็นได้ (None = ทั้งหมด)"""
    offs=rows(c,'''SELECT o.id,o.term_id,co.code AS course_code,co.name AS course_name,t.title AS term_title,t.active,
                   (SELECT COUNT(*) FROM enrollments e WHERE e.offering_id=o.id) AS students
                   FROM offerings o JOIN courses co ON co.id=o.course_id JOIN terms t ON t.id=o.term_id
                   ORDER BY CAST(t.year AS INTEGER) DESC,t.semester DESC,t.id DESC,co.code,co.name,o.id''')
    return offs if vis is None else [o for o in offs if o['id'] in vis]


def pick_offering(offs, offering_id):
    pick=next((o for o in offs if o['id']==offering_id),None)
    if not pick:
        pool=[o for o in offs if o['active']] or offs
        pick=next((o for o in pool if o['students']),None) or (pool[0] if pool else None)
    return pick


def zone_payload(c, pick, names):
    """โซนอาจารย์นิเทศ โรงเรียน และสถานะการส่งงานของรายวิชา — ไม่มีรหัสนักศึกษา เบอร์ติดต่อ คะแนน หรือเกรด
    names: full = ชื่อ-สกุล, short = ชื่อ + อักษรแรกของนามสกุล, none = ไม่ส่งรายชื่อ"""
    out={'offering':None,'advisors':[],'schools':[],'students':[],
         'states':{s:0 for s in ('none','partial','submitted','reviewing','completed')},
         'total':0,'items_count':0,'evidence_complete':0}
    if not pick:return out
    off=get_offering(c,pick['id'])
    ids=[str(i['id']) for i in off['rubric']['items']];n=len(ids)
    out['offering']={k:off[k] for k in ('id','term_id','course_code','course_name','term_title','title','rubric','grades','locked')}
    out['items_count']=n
    ee=rows(c,'''SELECT e.id,e.advisor_id,e.school_id,s.display_name AS student_name,t.display_name AS teacher_name,tr.name AS track_name
                 FROM enrollments e JOIN users s ON s.id=e.student_id JOIN users t ON t.id=e.advisor_id JOIN tracks tr ON tr.id=e.track_id
                 WHERE e.offering_id=? ORDER BY t.display_name,s.display_name''',(pick['id'],))
    ph=','.join('?'*len(ids)) or "''"
    evc={r['enrollment_id']:r['n'] for r in rows(c,f'''SELECT ev.enrollment_id,COUNT(*) AS n FROM evidence ev JOIN enrollments e ON e.id=ev.enrollment_id
             WHERE e.offering_id=? AND (TRIM(ev.url)<>'' OR ev.no_evidence=1) AND ev.rubric_id IN ({ph}) GROUP BY ev.enrollment_id''',(pick['id'],*ids))}
    rvc={r['enrollment_id']:r['n'] for r in rows(c,f'''SELECT rv.enrollment_id,COUNT(*) AS n FROM reviews rv JOIN enrollments e ON e.id=rv.enrollment_id
             WHERE e.offering_id=? AND rv.reviewed=1 AND rv.rubric_id IN ({ph}) GROUP BY rv.enrollment_id''',(pick['id'],*ids))}
    schools={s['id']:{'id':s['id'],'name':s['name'],'subdistrict':s['subdistrict'],'district':s['district'],'province':s['province'],
                      'latitude':s['latitude'],'longitude':s['longitude'],'road_km':s['road_km'],'coord_source':s['coord_source'],
                      'map_url':s['map_url'],'students':0,'advisor_ids':[],'states':{}}
             for s in rows(c,'SELECT DISTINCT sc.* FROM schools sc JOIN enrollments e ON e.school_id=sc.id WHERE e.offering_id=?',(pick['id'],))}
    adv={}
    for e in ee:
        k=evc.get(e['id'],0);r=rvc.get(e['id'],0);st=submission_state(k,r,n)
        out['states'][st]+=1
        if n and k>=n:out['evidence_complete']+=1
        a=adv.setdefault(e['advisor_id'],{'id':e['advisor_id'],'name':e['teacher_name'],'students':0,'school_ids':set(),
                                          'states':{s:0 for s in out['states']}})
        a['students']+=1;a['states'][st]+=1
        s=schools.get(e['school_id'])
        if s:
            a['school_ids'].add(s['id']);s['students']+=1;s['states'][st]=s['states'].get(st,0)+1
            if e['advisor_id'] not in s['advisor_ids']:s['advisor_ids'].append(e['advisor_id'])
        if names!='none':
            out['students'].append({'name':public_name(e['student_name'],names),'advisor_id':e['advisor_id'],'school_id':e['school_id'],
                                    'track':e['track_name'],'evidence':k,'reviewed':r,'state':st})
    out['total']=len(ee)
    out['advisors']=[{**{k:v for k,v in a.items() if k!='school_ids'},'schools':len(a['school_ids'])}
                     for a in sorted(adv.values(),key=lambda v:v['name'])]
    out['schools']=sorted(schools.values(),key=lambda v:(v['province'] or '',v['district'] or '',v['name'] or ''))
    return out


ZONE_SETTINGS=('institution','campus_lat','campus_lon','distance_limit_km')


@APP.get('/api/public/overview')
def public_overview(offering_id: int | None = None):
    """หน้าแรกก่อนเข้าสู่ระบบ: โซนอาจารย์นิเทศ โรงเรียน เกณฑ์ และสถานะการส่งงาน
    ไม่มีรหัสนักศึกษา เบอร์ติดต่อ คะแนน หรือเกรด · ผู้ดูแลปิดหน้านี้หรือซ่อนชื่อได้ในการตั้งค่า"""
    with db() as c:
        sett={x['key']:x['value'] for x in rows(c,'SELECT key,value FROM settings')}
        base={k:sett.get(k) for k in ZONE_SETTINGS}
        names=sett.get('public_names','full')
        if sett.get('public_home','1')!='1':
            return JSONResponse({'enabled':False,'settings':base},headers=PUBLIC_HEADERS)
        offs=offering_choices(c)
        out={'enabled':True,'settings':base,'names':names,'offerings':offs,**zone_payload(c,pick_offering(offs,offering_id),names)}
    return JSONResponse(out,headers=PUBLIC_HEADERS)


@APP.get('/api/zone')
def zone_overview(request: Request, offering_id: int | None = None):
    """แผนที่และโซนนิเทศหลังเข้าสู่ระบบ — ข้อมูลชุดเดียวกับหน้าแรก แต่ไม่ขึ้นกับการเปิด/ปิดหน้าแรกสาธารณะ
    อาจารย์และผู้ดูแลเห็นชื่อเต็ม · นักศึกษาเห็นชื่อตามการตั้งค่าหน้าแรก · ไม่มีคะแนนหรือเกรด"""
    a=actor_from_request(request)
    with db() as c:
        sett={x['key']:x['value'] for x in rows(c,'SELECT key,value FROM settings')}
        names='full' if a['role'] in ('admin','teacher') else sett.get('public_names','full')
        offs=offering_choices(c,visible_offering_ids(c,a))
        out={'enabled':True,'settings':{k:sett.get(k) for k in ZONE_SETTINGS},'names':names,'offerings':offs,
             **zone_payload(c,pick_offering(offs,offering_id),names)}
    return out


@APP.get('/api/admin/template/{tid}')
def template_get(request:Request,tid:int):
    need_admin(request)
    with db() as c:
        t=one(c,'SELECT * FROM rubric_templates WHERE id=?',(tid,))
        if not t:raise HTTPException(404,'ไม่พบแม่แบบ')
    rubric=val_json(t['rubric_json'],{})
    rubric['grades']=val_json(t['grades_json'],grade_scale())
    return {'id':t['id'],'name':t['name'],'description':t['description'],'rubric':rubric}


@APP.get('/api/assessment/{eid}')
def assessment(request:Request,eid:int):
    a=actor_from_request(request)
    with db() as c:
        e=get_enrollment(c,eid,a)
        term=get_offering(c,e['offering_id'])
        ev=evaluate(c,eid,term)
        line=line_signoff(c,e['offering_id'],e['advisor_id'])
        if a['role']=='student':
            for_student(ev,results_hidden(c))
            return {'student':e,'offering':term,'evaluation':ev,'line':line}
        ids=sorted({it['assessor_id'] for it in ev['items'] if it['assessor_id']})
        names={str(x['id']):x['display_name'] for x in rows(c,f"SELECT id,display_name FROM users WHERE id IN ({','.join('?'*len(ids))})",ids)} if ids else {}
        return {'student':e,'offering':term,'evaluation':ev,'assessors':names,'line':line}


class EvidenceReq(BaseModel):
    url: str = ''
    note: str = ''
    none: bool = False      # True = แจ้งว่าเกณฑ์นี้ไม่มีหลักฐานให้แนบ (ต้องไม่ส่ง url)


@APP.put('/api/evidence/{eid}/{rubric_id}')
def evidence_save(request:Request,eid:int,rubric_id:str,body:EvidenceReq):
    a=actor_from_request(request,roles=['student','admin'])
    with db() as c:
        e=get_enrollment(c,eid,a,write=True)
        term=get_offering(c,e['offering_id'])
        if rubric_id not in {str(it['id']) for it in term['rubric']['items']}:
            raise HTTPException(404,'ไม่พบเกณฑ์ย่อย')
        url=body.url.strip()
        if url and (len(url)>2048 or urlparse(url).scheme not in ('http','https') or not urlparse(url).netloc):
            raise HTTPException(400,'ลิงก์หลักฐานต้องขึ้นต้นด้วย https:// หรือ http:// และเป็น URL ที่ถูกต้อง')
        if len(body.note)>2000:raise HTTPException(400,'หมายเหตุยาวเกินไป')
        if body.none and url:raise HTTPException(400,'เลือกได้อย่างใดอย่างหนึ่ง: ส่งลิงก์หลักฐาน หรือแจ้งว่าไม่มีหลักฐาน')
        if not url and not body.none:
            c.execute('DELETE FROM evidence WHERE enrollment_id=? AND rubric_id=?',(eid,rubric_id))
        else:
            c.execute('''INSERT INTO evidence(enrollment_id,rubric_id,url,note,updated_at,no_evidence) VALUES(?,?,?,?,?,?)
                        ON CONFLICT(enrollment_id,rubric_id) DO UPDATE SET url=excluded.url,note=excluded.note,
                        updated_at=excluded.updated_at,no_evidence=excluded.no_evidence''',
                      (eid,rubric_id,url,body.note.strip(),now(),int(body.none)))
        # Evidence changed after review must be checked again; prevent stale final grades.
        c.execute('UPDATE reviews SET reviewed=0 WHERE enrollment_id=? AND rubric_id=?',(eid,rubric_id))
        audit(c,a['id'],'evidence-save',f'enrollment:{eid};rubric:{rubric_id}',{'has_url':bool(url),'no_evidence':body.none,'review_reset':True})
    return {'ok':True}


class ReviewReq(BaseModel):
    checks: list[bool]
    reviewed: bool
    note: str = ''
    base: str | None = None   # updated_at ที่หน้าจอเห็นตอนเปิด ('' = ยังไม่มีผล) · None = ไม่ตรวจการชนกัน


@APP.put('/api/review/{eid}/{rubric_id}')
def review_save(request:Request,eid:int,rubric_id:str,body:ReviewReq):
    a=actor_from_request(request,roles=['teacher','admin'])
    if len(body.checks)>20 or len(body.note)>4000:
        raise HTTPException(400,'ข้อมูลผลตัวบ่งชี้ไม่ถูกต้อง หรือหมายเหตุยาวเกิน 4,000 ตัวอักษร')
    with db() as c:
        e=get_enrollment(c,eid,a,write=True)
        term=get_offering(c,e['offering_id'])
        item=next((it for it in term['rubric']['items'] if str(it['id'])==rubric_id),None)
        if not item:
            raise HTTPException(404,'ไม่พบเกณฑ์ย่อย')
        if len(body.checks)!=len(item['checks']):
            raise HTTPException(400,f'เกณฑ์นี้ต้องมีผลตัวบ่งชี้จำนวน {len(item["checks"])} ข้อ')
        if item.get('mode')=='levels' and sum(1 for x in body.checks if x)>1:
            raise HTTPException(400,'เกณฑ์แบบระดับคุณภาพเลือกได้เพียง 1 ระดับ')
        old=one(c,'SELECT checks_json,reviewed,note,assessor_id,updated_at FROM reviews WHERE enrollment_id=? AND rubric_id=?',(eid,rubric_id))
        if body.base is not None and old and (old['updated_at'] or '')!=body.base and old['assessor_id']!=a['id']:
            who=one(c,'SELECT display_name FROM users WHERE id=?',(old['assessor_id'],))
            raise HTTPException(409,f'ผู้ใช้อื่น ({who["display_name"] if who else "-"}) แก้ผลเกณฑ์ {rubric_id} หลังจากที่คุณเปิดหน้านี้ '
                                    'ระบบไม่บันทึกทับ และโหลดผลล่าสุดให้แล้ว ตรวจดูอีกครั้งแล้วจึงบันทึก')
        old={k:old[k] for k in ('checks_json','reviewed','note')} if old else None
        c.execute('''INSERT INTO reviews(enrollment_id,rubric_id,checks_json,reviewed,note,assessor_id,updated_at)
                     VALUES(?,?,?,?,?,?,?) ON CONFLICT(enrollment_id,rubric_id)
                     DO UPDATE SET checks_json=excluded.checks_json, reviewed=excluded.reviewed,
                     note=excluded.note,assessor_id=excluded.assessor_id,updated_at=excluded.updated_at''',
                  (eid,rubric_id,j(body.checks),int(body.reviewed),body.note.strip(),a['id'],now()))
        audit(c,a['id'],'review-save',f'enrollment:{eid};rubric:{rubric_id}',
              {'old':old,'new':{'checks':body.checks,'reviewed':body.reviewed}})
        ev=evaluate(c,eid,term)
    return {'ok':True,'evaluation':{k:ev[k] for k in ('score','grade','complete','reviewed','status')}}


@APP.post('/api/review-all/{eid}')
def review_confirm_all(request:Request,eid:int):
    a=actor_from_request(request,roles=['teacher','admin'])
    with db() as c:
        e=get_enrollment(c,eid,a,write=True)
        term=get_offering(c,e['offering_id'])
        old={r['rubric_id']:r for r in rows(c,'SELECT * FROM reviews WHERE enrollment_id=?',(eid,))}
        done=[];zero=[]
        for it in term['rubric']['items']:
            rid=str(it['id']);r=old.get(rid)
            if r and r['reviewed']:continue
            n=len(it.get('checks') or [])
            checks=[bool(x) for x in (val_json(r['checks_json'],[]) if r else [])][:n]
            checks+= [False]*(n-len(checks))
            if not any(checks):zero.append(rid)
            c.execute('''INSERT INTO reviews(enrollment_id,rubric_id,checks_json,reviewed,note,assessor_id,updated_at)
                         VALUES(?,?,?,1,?,?,?) ON CONFLICT(enrollment_id,rubric_id)
                         DO UPDATE SET checks_json=excluded.checks_json,reviewed=1,assessor_id=excluded.assessor_id,updated_at=excluded.updated_at''',
                      (eid,rid,j(checks),r['note'] if r else '',a['id'],now()))
            done.append(rid)
        if done:
            audit(c,a['id'],'review-confirm-all',f'enrollment:{eid}',{'items':done,'zero':zero})
        ev=evaluate(c,eid,term)
    return {'ok':True,'confirmed':done,'zero':zero,'evaluation':{k:ev[k] for k in ('score','grade','complete','reviewed','status')}}


# ---- Administrative management -------------------------------------------
def need_admin(request:Request):
    return actor_from_request(request,roles=['admin'])


def text_req(v,max_len=250,required=False):
    x=str(v or '').strip()
    if len(x)>max_len or required and not x:
        raise HTTPException(400,'กรุณากรอกข้อความให้ครบและถูกต้อง')
    return x


def check_latlon(lat,lon):
    if lat in ('',None) and lon in ('',None):return None,None
    try:
        la=float(lat);lo=float(lon)
        if 5<=la<=22 and 96<=lo<=107:return la,lo
    except (TypeError,ValueError):pass
    raise HTTPException(400,'พิกัดโรงเรียนต้องเป็นละติจูด/ลองจิจูดที่อยู่ในประเทศไทย')


def check_road_km(v):
    if v in ('',None):return None
    try:
        z=float(v)
        if 0<=z<=5000:return z
    except (TypeError,ValueError):pass
    raise HTTPException(400,'ระยะทางต้องเป็นจำนวนกิโลเมตรที่ไม่ติดลบ')


def ensure_term_edit(c,term_id):
    t=get_term(c,term_id)
    if t['locked']:raise HTTPException(409,'ภาคเรียนนี้ถูกล็อก')
    return t


def ensure_offering_edit(c,offering_id):
    o=get_offering(c,offering_id)
    if o['locked']:raise HTTPException(409,'รายวิชา/ภาคเรียนนี้ถูกล็อก')
    return o


def has_reviews(c,offering_id):
    return bool(one(c,'SELECT 1 AS x FROM reviews JOIN enrollments e ON e.id=reviews.enrollment_id WHERE e.offering_id=? LIMIT 1',(offering_id,)))


def copy_tracks(c,src_offering,dst_offering,with_teachers=True):
    """คัดลอกโครงสร้างสายนิเทศ (ชื่อ/สี และสิทธิ์อาจารย์ประจำสาย) ไม่คัดลอกนักศึกษาหรือคะแนน"""
    for t in rows(c,'SELECT * FROM tracks WHERE offering_id=?',(src_offering,)):
        c.execute('INSERT OR IGNORE INTO tracks(offering_id,name,color) VALUES(?,?,?)',(dst_offering,t['name'],t['color']))
        new=one(c,'SELECT id FROM tracks WHERE offering_id=? AND name=?',(dst_offering,t['name']))
        if with_teachers:
            c.execute('INSERT OR IGNORE INTO teacher_tracks(teacher_id,track_id) SELECT teacher_id,? FROM teacher_tracks WHERE track_id=?',(new['id'],t['id']))


def ensure_teacher(c,uid):
    x=one(c,'SELECT * FROM users WHERE id=? AND role=?',(uid,'teacher'))
    if not x: raise HTTPException(400,'ไม่พบอาจารย์นิเทศ')
    return x


def ensure_student(c,uid):
    x=one(c,'SELECT * FROM users WHERE id=? AND role=?',(uid,'student'))
    if not x: raise HTTPException(400,'ไม่พบนักศึกษา')
    return x


def ensure_track(c,tid,offering_id):
    x=one(c,'SELECT * FROM tracks WHERE id=? AND offering_id=?',(tid,offering_id))
    if not x:raise HTTPException(400,'ไม่พบสายนิเทศในรายวิชานี้')
    return x


class RecordReq(BaseModel):
    entity: str
    action: str = 'save'
    id: int | None = None
    data: dict[str,Any] = Field(default_factory=dict)


@APP.post('/api/admin/record')
def manage_record(request: Request, body:RecordReq):
    a=need_admin(request)
    typ=body.entity
    act=body.action
    d=body.data
    credentials=[]
    with db() as c:
        if typ=='term':
            if act=='delete':
                t=one(c,'SELECT * FROM terms WHERE id=?',(body.id,))
                if not t:raise HTTPException(404,'ไม่พบภาคเรียน')
                if one(c,'SELECT 1 AS x FROM enrollments e JOIN offerings o ON o.id=e.offering_id WHERE o.term_id=?',(body.id,)):
                    raise HTTPException(409,'ภาคเรียนมีรายชื่อ/ผลการประเมินแล้ว ต้องเก็บเป็นข้อมูลย้อนหลังแทนการลบ')
                c.execute('DELETE FROM offerings WHERE term_id=?',(body.id,))
                c.execute('DELETE FROM terms WHERE id=?',(body.id,))
            elif act=='save':
                if body.id:
                    t=get_term(c,body.id)
                    c.execute('UPDATE terms SET year=?,semester=?,title=?,active=?,locked=? WHERE id=?',
                              (text_req(d.get('year',t['year']),10,True),text_req(d.get('semester',t['semester']),25,True),text_req(d.get('title'),200,True),
                               int(bool(d.get('active',True))),int(bool(d.get('locked',False))),body.id))
                else:
                    base_id=int(d.get('base_term_id') or 0)
                    if base_id:get_term(c,base_id)
                    year=text_req(d.get('year'),10,True);sem=text_req(d.get('semester'),25,True)
                    c.execute('INSERT INTO terms(year,semester,title,created_at) VALUES(?,?,?,?)',
                              (year,sem,text_req(d.get('title'),200,True),now()))
                    body.id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                    # คัดลอกรายวิชา + Rubric + ช่วงเกรดจากภาคเรียนต้นทาง (ไม่คัดลอกนักศึกษา หลักฐาน หรือคะแนน)
                    for o in rows(c,'SELECT * FROM offerings WHERE term_id=?',(base_id,)) if base_id else []:
                        c.execute('INSERT INTO offerings(term_id,course_id,rubric_json,grades_json,created_at) VALUES(?,?,?,?,?)',
                                  (body.id,o['course_id'],o['rubric_json'],o['grades_json'],now()))
                        new_off=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                        if d.get('copy_tracks'):copy_tracks(c,o['id'],new_off)
        elif typ=='course':
            if act=='delete':
                if one(c,'SELECT 1 AS x FROM offerings WHERE course_id=?',(body.id,)):
                    raise HTTPException(409,'รายวิชานี้เคยเปิดในภาคเรียนแล้ว ให้ปิดการใช้งานแทนการลบ')
                c.execute('DELETE FROM courses WHERE id=?',(body.id,))
            else:
                fields=(text_req(d.get('code'),40),text_req(d.get('name'),200,True),text_req(d.get('description'),1000))
                if body.id:
                    if not one(c,'SELECT 1 AS x FROM courses WHERE id=?',(body.id,)):raise HTTPException(404,'ไม่พบรายวิชา')
                    c.execute('UPDATE courses SET code=?,name=?,description=?,active=? WHERE id=?',(*fields,int(bool(d.get('active',True))),body.id))
                else:
                    c.execute('INSERT INTO courses(code,name,description,created_at) VALUES(?,?,?,?)',(*fields,now()))
                    body.id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
        elif typ=='offering':
            if act=='delete':
                if one(c,'SELECT 1 AS x FROM enrollments WHERE offering_id=?',(body.id,)):
                    raise HTTPException(409,'รายวิชานี้มีรายชื่อนักศึกษาแล้ว ให้ล็อกเก็บเป็นข้อมูลย้อนหลังแทนการลบ')
                c.execute('DELETE FROM offerings WHERE id=?',(body.id,))
            elif body.id:
                o=get_offering(c,body.id)
                if 'locked' in d:
                    c.execute('UPDATE offerings SET locked=? WHERE id=?',(int(bool(d['locked'])),body.id))
                if d.get('template_id'):
                    # เปลี่ยนไปใช้แม่แบบอื่นได้เฉพาะก่อนเริ่มให้คะแนน
                    if o['locked'] and not ('locked' in d and not d['locked']):raise HTTPException(409,'รายวิชา/ภาคเรียนนี้ถูกล็อก')
                    if has_reviews(c,body.id):raise HTTPException(409,'มีการให้คะแนนแล้ว ไม่อนุญาตเปลี่ยนแม่แบบของรายวิชานี้')
                    t=one(c,'SELECT * FROM rubric_templates WHERE id=?',(int(d['template_id']),))
                    if not t:raise HTTPException(404,'ไม่พบแม่แบบ')
                    c.execute('UPDATE offerings SET rubric_json=?,grades_json=? WHERE id=?',(t['rubric_json'],t['grades_json'],body.id))
            else:
                term_id=int(d.get('term_id') or 0)
                ensure_term_edit(c,term_id)
                course_id=int(d.get('course_id') or 0)
                if not course_id:
                    code=text_req(d.get('course_code'),40);name=text_req(d.get('course_name'),200,True)
                    ex=one(c,'SELECT id FROM courses WHERE code=? AND name=?',(code,name))
                    if ex:course_id=ex['id']
                    else:
                        c.execute('INSERT INTO courses(code,name,description,created_at) VALUES(?,?,?,?)',(code,name,'',now()))
                        course_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                elif not one(c,'SELECT 1 AS x FROM courses WHERE id=?',(course_id,)):
                    raise HTTPException(400,'ไม่พบรายวิชา')
                if one(c,'SELECT 1 AS x FROM offerings WHERE term_id=? AND course_id=?',(term_id,course_id)):
                    raise HTTPException(409,'รายวิชานี้เปิดในภาคเรียนนี้อยู่แล้ว')
                src_id=int(d.get('source_offering_id') or 0)
                if d.get('template_id'):
                    t=one(c,'SELECT * FROM rubric_templates WHERE id=?',(int(d['template_id']),))
                    if not t:raise HTTPException(404,'ไม่พบแม่แบบ')
                    rj,gj=t['rubric_json'],t['grades_json']
                elif src_id:
                    src=one(c,'SELECT * FROM offerings WHERE id=?',(src_id,))
                    if not src:raise HTTPException(404,'ไม่พบรายวิชาต้นทาง')
                    rj,gj=src['rubric_json'],src['grades_json']
                else:
                    rj,gj=j(defaults()),j(grade_scale())
                c.execute('INSERT INTO offerings(term_id,course_id,rubric_json,grades_json,created_at) VALUES(?,?,?,?,?)',
                          (term_id,course_id,rj,gj,now()))
                body.id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                if src_id and d.get('copy_tracks'):copy_tracks(c,src_id,body.id)
        elif typ=='template':
            if act=='delete':
                c.execute('DELETE FROM rubric_templates WHERE id=?',(body.id,))
            else:
                name=text_req(d.get('name'),200,True);desc=text_req(d.get('description'),1000)
                if body.id:
                    if not one(c,'SELECT 1 AS x FROM rubric_templates WHERE id=?',(body.id,)):raise HTTPException(404,'ไม่พบแม่แบบ')
                    c.execute('UPDATE rubric_templates SET name=?,description=?,updated_at=? WHERE id=?',(name,desc,now(),body.id))
                else:
                    # บันทึก Rubric + ช่วงเกรดของรายวิชาที่ระบุเป็นแม่แบบใช้ซ้ำ
                    src=one(c,'SELECT * FROM offerings WHERE id=?',(int(d.get('offering_id') or 0),))
                    if not src:raise HTTPException(400,'ต้องระบุรายวิชาต้นทางของแม่แบบ')
                    c.execute('INSERT INTO rubric_templates(name,description,rubric_json,grades_json,created_at,updated_at) VALUES(?,?,?,?,?,?)',
                              (name,desc,src['rubric_json'],src['grades_json'],now(),now()))
                    body.id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
        elif typ in ('teacher','student'):
            if act=='delete':
                if not body.id:raise HTTPException(400,'ไม่มีรหัสผู้ใช้')
                if one(c,'SELECT 1 AS x FROM enrollments WHERE advisor_id=? OR student_id=?',(body.id,body.id)):
                    raise HTTPException(409,'ผู้ใช้นี้มีประวัติการนิเทศ ให้ปิดการใช้งานแทนการลบ')
                c.execute('DELETE FROM users WHERE id=? AND role=?',(body.id,typ))
            else:
                username=text_req(d.get('username'),80,True)
                if not re.fullmatch(r'[A-Za-z0-9_@.\-]+',username):
                    raise HTTPException(400,'ชื่อผู้ใช้ต้องเป็นอังกฤษ ตัวเลข หรือ _ @ . -')
                name=text_req(d.get('display_name'),250,True)
                if body.id:
                    if not one(c,'SELECT 1 AS x FROM users WHERE id=? AND role=?',(body.id,typ)):
                        raise HTTPException(404,'ไม่พบผู้ใช้')
                    c.execute('UPDATE users SET username=?,display_name=?,active=? WHERE id=? AND role=?',
                              (username,name,int(bool(d.get('active',True))),body.id,typ))
                else:
                    password=str(d.get('password') or random_password())
                    if len(password)<PW_MIN or len(password)>PW_MAX:raise HTTPException(400,f'รหัสผ่านที่ตั้งให้ผู้ใช้ต้องมี {PW_MIN}–{PW_MAX} ตัวอักษร')
                    c.execute('INSERT INTO users(username,display_name,role,password_hash,must_change,created_at) VALUES(?,?,?,?,1,?)',
                              (username,name,typ,pw_hash(password),now()))
                    body.id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                    credentials.append({'username':username,'display_name':name,'password':password,'role':typ})
        elif typ=='track':
            if act=='delete':
                if one(c,'SELECT 1 AS x FROM enrollments WHERE track_id=?',(body.id,)):
                    raise HTTPException(409,'สายนิเทศนี้มีนักศึกษาแล้ว ไม่สามารถลบได้')
                c.execute('DELETE FROM tracks WHERE id=?',(body.id,))
            else:
                term_id=int(d.get('offering_id') or 0)
                ensure_offering_edit(c,term_id)
                name=text_req(d.get('name'),120,True)
                color=text_req(d.get('color') or '#3D73E7',20)
                if not re.fullmatch(r'#[0-9a-fA-F]{6}',color):raise HTTPException(400,'สีต้องเป็นรูปแบบ #RRGGBB')
                if body.id:
                    c.execute('UPDATE tracks SET name=?,color=? WHERE id=? AND offering_id=?',
                              (name,color,body.id,term_id))
                else:
                    c.execute('INSERT INTO tracks(offering_id,name,color) VALUES(?,?,?)',(term_id,name,color))
                    body.id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
        elif typ=='school':
            if act=='delete':
                if one(c,'SELECT 1 AS x FROM enrollments WHERE school_id=?',(body.id,)):
                    raise HTTPException(409,'โรงเรียนนี้ถูกใช้ในรายการนักศึกษาแล้ว')
                c.execute('DELETE FROM schools WHERE id=?',(body.id,))
            else:
                lat,lon=check_latlon(d.get('latitude'),d.get('longitude'))
                road=check_road_km(d.get('road_km'))
                map_url=clean_map_url(d.get('map_url'))
                if str(d.get('map_url') or '').strip() and not map_url:
                    raise HTTPException(400,'ลิงก์แผนที่ต้องขึ้นต้นด้วย https:// หรือ http://')
                old=one(c,'SELECT latitude,longitude,coord_source FROM schools WHERE id=?',(body.id,)) if body.id else None
                if lat is None and map_url:
                    got=coords_from_url(map_url)
                    if got:lat,lon,source=got
                    else:source=''
                elif lat is None:source=''
                elif old and old['latitude'] is not None and abs(old['latitude']-lat)<1e-7 and abs(old['longitude']-lon)<1e-7:
                    source=old['coord_source']
                else:source='manual'
                fields=[text_req(d.get('name'),250,True),text_req(d.get('province'),120),
                        text_req(d.get('district'),120),lat,lon,road,
                        text_req(d.get('subdistrict'),120),text_req(d.get('affiliation'),200),
                        text_req(d.get('school_code'),40),map_url,source]
                if body.id:
                    c.execute('''UPDATE schools SET name=?,province=?,district=?,latitude=?,longitude=?,road_km=?,
                                 subdistrict=?,affiliation=?,school_code=?,map_url=?,coord_source=? WHERE id=?''',
                              (*fields,body.id))
                else:
                    c.execute('''INSERT INTO schools(name,province,district,latitude,longitude,road_km,
                                 subdistrict,affiliation,school_code,map_url,coord_source) VALUES(?,?,?,?,?,?,?,?,?,?,?)''',fields)
                    body.id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
        elif typ=='enrollment':
            if act=='delete':
                e=one(c,'SELECT * FROM enrollments WHERE id=?',(body.id,))
                if not e:raise HTTPException(404,'ไม่พบรายการ')
                ensure_offering_edit(c,e['offering_id'])
                if one(c,'SELECT 1 AS x FROM reviews WHERE enrollment_id=?',(body.id,)):
                    raise HTTPException(409,'มีผลการประเมินแล้ว ไม่สามารถลบได้')
                c.execute('DELETE FROM enrollments WHERE id=?',(body.id,))
            else:
                term_id=int(d.get('offering_id') or 0)
                ensure_offering_edit(c,term_id)
                sid=int(d.get('student_id') or 0)
                aid=int(d.get('advisor_id') or 0)
                tid=int(d.get('track_id') or 0)
                school=int(d['school_id']) if d.get('school_id') else None
                ensure_student(c,sid);ensure_teacher(c,aid);ensure_track(c,tid,term_id)
                if school and not one(c,'SELECT 1 AS x FROM schools WHERE id=?',(school,)):
                    raise HTTPException(400,'ไม่พบโรงเรียน')
                if not one(c,'SELECT 1 AS ok FROM teacher_tracks WHERE teacher_id=? AND track_id=?',(aid,tid)):
                    raise HTTPException(400,'ต้องเพิ่มสายนิเทศนี้ให้อาจารย์ก่อนมอบหมาย')
                if body.id:
                    old=one(c,'SELECT * FROM enrollments WHERE id=?',(body.id,))
                    if not old:raise HTTPException(404,'ไม่พบรายการ')
                    ensure_offering_edit(c,old['offering_id'])
                    if old['offering_id']!=term_id or old['student_id']!=sid:
                        raise HTTPException(400,'ห้ามเปลี่ยนรายวิชา/นักศึกษาในรายการเดิม ให้สร้างรายการใหม่')
                    c.execute('UPDATE enrollments SET advisor_id=?,track_id=?,school_id=? WHERE id=?',(aid,tid,school,body.id))
                    moved_in=old['advisor_id']!=aid
                else:
                    c.execute('INSERT INTO enrollments(offering_id,student_id,track_id,advisor_id,school_id,created_at) VALUES(?,?,?,?,?,?)',
                              (term_id,sid,tid,aid,school,now()))
                    body.id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                    moved_in=True
                # v4.11: นักศึกษาใหม่/ย้ายเข้าสายที่ส่งผลแล้ว → เปิดสายนั้นให้อาจารย์ประเมินและยืนยันใหม่
                if moved_in and line_signoff(c,term_id,aid):
                    c.execute('DELETE FROM line_signoffs WHERE offering_id=? AND advisor_id=?',(term_id,aid))
        elif typ=='teacher_tracks':
            teacher_id=int(d.get('teacher_id') or 0)
            ensure_teacher(c,teacher_id)
            track_ids=[int(x) for x in d.get('track_ids',[])]
            # v4.11: ระบุ offering_id = แก้เฉพาะสายของรายวิชานั้น (สายในรายวิชาอื่นของอาจารย์คงเดิม)
            scope=int(d.get('offering_id') or 0)
            for tid in track_ids:
                if not one(c,'SELECT 1 AS x FROM tracks WHERE id=?'+(' AND offering_id=?' if scope else ''),(tid,scope) if scope else (tid,)):
                    raise HTTPException(400,'ไม่พบสายนิเทศ')
            if scope:
                c.execute('DELETE FROM teacher_tracks WHERE teacher_id=? AND track_id IN (SELECT id FROM tracks WHERE offering_id=?)',(teacher_id,scope))
            else:
                c.execute('DELETE FROM teacher_tracks WHERE teacher_id=?',(teacher_id,))
            for tid in set(track_ids):
                c.execute('INSERT INTO teacher_tracks(teacher_id,track_id) VALUES(?,?)',(teacher_id,tid))
            body.id=teacher_id
        elif typ=='settings':
            allowed={'institution','campus_lat','campus_lon','distance_limit_km','notice'}|set(SETTING_CHOICES)
            if set(d)-allowed:raise HTTPException(400,'ฟิลด์การตั้งค่าไม่รองรับ')
            for key,choices in SETTING_CHOICES.items():
                if key in d and str(d[key]) not in choices:raise HTTPException(400,'ค่าการตั้งค่าไม่รองรับ')
            lat=float(d.get('campus_lat',16.635492624))
            lon=float(d.get('campus_lon',103.7682844755))
            if not (5<lat<22 and 96<lon<107): raise HTTPException(400,'พิกัดมหาวิทยาลัยไม่ถูกต้อง')
            km=float(d.get('distance_limit_km',130))
            if km<1 or km>1000: raise HTTPException(400,'ระยะทางเกินช่วงที่กำหนด')
            for key,value in d.items():
                c.execute('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
                          (key,text_req(value,1000)))
        else:
            raise HTTPException(400,'ประเภทการจัดการไม่รองรับ')
        audit(c,a['id'],f'{typ}-{act}',body.id or typ,{'fields':list(d)})
    return {'ok':True,'id':body.id,'credentials':credentials}


class ResetReq(BaseModel):
    user_id: int
    password: str | None = None


@APP.post('/api/admin/reset-password')
def reset_password(request:Request,body:ResetReq):
    a=need_admin(request)
    if body.user_id==a['id']:raise HTTPException(400,'เปลี่ยนรหัสผู้ดูแลของตนเองผ่านเมนูเปลี่ยนรหัสผ่าน')
    pwd=body.password or random_password()
    if len(pwd)<PW_MIN or len(pwd)>PW_MAX:raise HTTPException(400,f'รหัสผ่านต้องมี {PW_MIN}–{PW_MAX} ตัวอักษร')
    with db() as c:
        u=one(c,'SELECT id,username,role FROM users WHERE id=?',(body.user_id,))
        if not u or u['role']=='admin':raise HTTPException(403,'ไม่อนุญาตรีเซ็ตบัญชีนี้')
        c.execute('UPDATE users SET password_hash=?,must_change=1,fails=0,locked_until=0 WHERE id=?',
                  (pw_hash(pwd),body.user_id))
        c.execute('DELETE FROM sessions WHERE user_id=?',(body.user_id,))
        audit(c,a['id'],'password-reset',f'user:{body.user_id}')
    return {'ok':True,'username':u['username'],'password':pwd}


def validate_rubric(r):
    if not isinstance(r,dict) or not isinstance(r.get('items'),list) or not r.get('items'):
        raise HTTPException(400,'Rubric ต้องมี items อย่างน้อย 1 เกณฑ์ย่อย')
    seen=set();summax=0;group_ids=set()
    for it in r['items']:
        if not isinstance(it,dict):raise HTTPException(400,'รูปแบบรายการ Rubric ไม่ถูกต้อง')
        rid=text_req(it.get('id'),40,True)
        if rid in seen:raise HTTPException(400,f'รหัสเกณฑ์ซ้ำ: {rid}')
        seen.add(rid)
        text_req(it.get('name'),200,True)
        if it.get('mode','analytic') not in ('analytic','binary','levels'):raise HTTPException(400,'รูปแบบการประเมินไม่ถูกต้อง')
        if it.get('mode')=='levels':it['levels'],it['checks']=clean_levels(rid,it.get('levels'))
        else:it.pop('levels',None)
        ch=it.get('checks')
        if not isinstance(ch,list) or not 1<=len(ch)<=10 or any(not isinstance(x,str) or not x.strip() or len(x)>1100 for x in ch) or (it.get('mode')!='levels' and len(ch)>8):
            raise HTTPException(400,f'เกณฑ์ {rid} ต้องมีตัวบ่งชี้ 1–8 ข้อ และไม่เว้นว่าง')
        try:m=float(it.get('max'))
        except (TypeError,ValueError):raise HTTPException(400,'คะแนนเต็มต้องเป็นตัวเลข')
        if m<=0 or m>100:raise HTTPException(400,'คะแนนเกณฑ์ย่อยไม่ถูกต้อง')
        summax+=m
        group_ids.add(it.get('group'))
    if abs(summax-100)>0.00001:raise HTTPException(400,f'คะแนนรวมต้องเป็น 100 คะแนน (ปัจจุบัน {summax:g})')
    groups=r.get('groups',[])
    if not isinstance(groups,list) or {x.get('id') for x in groups}!=group_ids:
        raise HTTPException(400,'กลุ่ม Rubric ต้องตรงกับกลุ่มที่ใช้ในเกณฑ์ย่อย')
    for g in groups:
        text_req(g.get('title'),200,True)
        weight=sum(float(it['max']) for it in r['items'] if it['group']==g['id'])
        if abs(weight-float(g.get('max',0)))>0.001:
            raise HTTPException(400,f'คะแนนกลุ่ม {g.get("title")} ไม่เท่าผลรวมเกณฑ์ย่อย')
    r['max']=100
    return r


def level_text(x):
    return f"ระดับ {x['score']:g} {x['label']}"+(f" — {x['desc']}" if x['desc'] else '')


def clean_levels(rid, levels):
    """ระดับคุณภาพ เช่น 5 ดีมาก / 4 ดี / 3 พอใช้ / 2 ควรปรับปรุง / 1 ต้องปรับปรุง (ผู้ดูแลกำหนดคำอธิบายเอง)"""
    if not isinstance(levels,list) or not 2<=len(levels)<=10:raise HTTPException(400,f'เกณฑ์ {rid} แบบระดับคุณภาพต้องมี 2–10 ระดับ')
    out=[]
    for x in levels:
        if not isinstance(x,dict):raise HTTPException(400,f'ระดับของเกณฑ์ {rid} ไม่ถูกต้อง')
        try:sc=float(x.get('score'))
        except (TypeError,ValueError):raise HTTPException(400,f'คะแนนระดับของเกณฑ์ {rid} ต้องเป็นตัวเลข')
        if sc<0 or sc>100:raise HTTPException(400,f'คะแนนระดับของเกณฑ์ {rid} ต้องอยู่ระหว่าง 0–100')
        label=' '.join(str(x.get('label') or '').split())
        if not 1<=len(label)<=60:raise HTTPException(400,f'ชื่อระดับของเกณฑ์ {rid} ต้องมี 1–60 ตัวอักษร')
        desc=' '.join(str(x.get('desc') or '').split())
        if len(desc)>1000:raise HTTPException(400,f'คำอธิบายระดับของเกณฑ์ {rid} ยาวเกินไป')
        out.append({'score':int(sc) if sc==int(sc) else sc,'label':label,'desc':desc})
    out.sort(key=lambda x:-float(x['score']))
    if len({float(x['score']) for x in out})!=len(out):raise HTTPException(400,f'คะแนนระดับของเกณฑ์ {rid} ต้องไม่ซ้ำกัน')
    if float(out[0]['score'])<=0:raise HTTPException(400,f'ระดับสูงสุดของเกณฑ์ {rid} ต้องมีคะแนนมากกว่า 0')
    return out,[level_text(x) for x in out]


class RubricReq(BaseModel):
    offering_id: int
    rubric: dict[str,Any]


@APP.post('/api/admin/rubric')
def save_rubric(request:Request,body:RubricReq):
    a=need_admin(request)
    r=validate_rubric(body.rubric)
    r.pop('grades',None)
    with db() as c:
        ensure_offering_edit(c,body.offering_id)
        if has_reviews(c,body.offering_id):
            raise HTTPException(409,'มีการให้คะแนนแล้ว ไม่อนุญาตเปลี่ยนเกณฑ์ของรายวิชาในภาคเรียนเดิม กรุณาเปิดรายวิชานี้ในภาคเรียนใหม่เพื่อรักษาประวัติ')
        c.execute('UPDATE offerings SET rubric_json=? WHERE id=?',(j(r),body.offering_id))
        audit(c,a['id'],'rubric-update',f'offering:{body.offering_id}',{'items':len(r['items'])})
    return {'ok':True}


def validate_grades(raw):
    grades=[];prev=101
    if not isinstance(raw,list) or len(raw)>20:raise HTTPException(400,'เกณฑ์ตัดเกรดไม่ถูกต้อง')
    for x in raw:
        if not isinstance(x,dict):raise HTTPException(400,'เกณฑ์ตัดเกรดไม่ถูกต้อง')
        name=text_req(x.get('grade'),10,True)
        try:m=float(x.get('min'))
        except (TypeError,ValueError):raise HTTPException(400,'คะแนนตัดเกรดไม่ถูกต้อง')
        if not 0<=m<=100 or m>=prev:raise HTTPException(400,'เกณฑ์ต้องเรียงจากมากไปน้อย ไม่ซ้ำกัน')
        if name in {g['grade'] for g in grades}:raise HTTPException(400,'ชื่อระดับเกรดซ้ำกัน')
        grades.append({'grade':name,'min':m});prev=m
    if len(grades)<2 or grades[-1]['min']!=0:
        raise HTTPException(400,'ต้องมีอย่างน้อย 2 ระดับ และระดับสุดท้ายต้องเริ่มที่ 0 คะแนน')
    return grades


class GradesReq(BaseModel):
    offering_id: int
    grades: list[dict[str,Any]]


@APP.post('/api/admin/grades')
def save_grades(request:Request,body:GradesReq):
    a=need_admin(request)
    grades=validate_grades(body.grades)
    with db() as c:
        ensure_offering_edit(c,body.offering_id)
        if has_reviews(c,body.offering_id):
            raise HTTPException(409,'มีการให้คะแนนแล้ว ไม่อนุญาตเปลี่ยนเกณฑ์ตัดเกรดของรายวิชาในภาคเรียนเดิม')
        c.execute('UPDATE offerings SET grades_json=? WHERE id=?',(j(grades),body.offering_id))
        audit(c,a['id'],'grade-policy',f'offering:{body.offering_id}',{'grades':grades})
    return {'ok':True}


# ---- CSV/XLSX imports -----------------------------------------------------
HEADERS={
 'username':['username','user','login','บัญชี','ชื่อผู้ใช้','รหัสนักศึกษา','รหัสประจำตัวนักศึกษา','student_id','studentid','รหัส','เลขประจำตัว'],
 'student':['ชื่อ-สกุล','ชื่อ–สกุล','ชื่อและนามสกุล','ชื่อนักศึกษา','ชื่อ นามสกุล','ชื่อสกุล','student','student name','ชื่อผู้เรียน'],
 'teacher':['อาจารย์นิเทศ','ชื่ออาจารย์นิเทศ','อาจารย์ที่ปรึกษา','ชื่ออาจารย์ที่ปรึกษา','ผู้รับผิดชอบ','supervisor','advisor','teacher','ชื่ออาจารย์'],
 'track':['สายนิเทศ','สาย','กลุ่มนิเทศ','track','zone','สายที่','โซน'],
 'school':['ชื่อโรงเรียน','โรงเรียน','สถานศึกษา','school','school name'],
 'province':['จังหวัด','province','จ.'],
 'district':['อำเภอ','district','เขต','อ.'],
 'subdistrict':['ตำบล','แขวง','subdistrict','tambon','ต.'],
 'affiliation':['สังกัด','affiliation','หน่วยงานต้นสังกัด','เขตพื้นที่การศึกษา'],
 'school_code':['รหัสโรงเรียน 10 หลัก','รหัสโรงเรียน','รหัสสถานศึกษา','school_code','school code'],
 'map':['แนบ google map','google map','ลิงก์ google map','ลิงค์ google map','ลิงก์แผนที่','ลิงค์แผนที่','แผนที่','map','map_url','map link'],
 'lat':['lat','latitude','ละติจูด'],
 'lon':['lon','long','lng','longitude','ลองจิจูด'],
 'coords':['พิกัด','พิกัด gps','พิกัดโรงเรียน','latlon','latlng','lat,lon','coordinates','gps'],
 'coord_source':['แหล่งพิกัด','ที่มาพิกัด','coord_source'],
 'road':['ระยะทางถนน','road_km','distance','ระยะทาง','ระยะทางกม','ระยะทาง (กม.)'],
 'display_name':['display_name','name','ชื่อ','ชื่อ-สกุล','ชื่อ–สกุล','ชื่อนามสกุล','ชื่อและนามสกุล'],
 'password':['password','รหัสผ่าน'],
}
SHEET_ROW='\x00row'   # เลขแถวจริงในไฟล์ ใช้รายงานแถวที่มีปัญหา


def normhead(x):return re.sub(r'[\s_\-().:]+','',str(x or '').strip().lower())


def known_heads():return {normhead(x) for opts in HEADERS.values() for x in opts}


class SheetRows(list):
    """แถวข้อมูลจากไฟล์ พร้อมชื่อแท็บที่อ่านและหัวตาราง"""
    sheet=''
    headers=()


def cell_text(v):
    if v is None:return ''
    if isinstance(v,float) and v.is_integer():v=int(v)   # รหัสนักศึกษาที่ Excel เก็บเป็นตัวเลข
    return str(v).strip()


def header_rank(values,known):return len({normhead(x) for x in values if x is not None and normhead(x) in known})


def rows_from_table(lines,sheet=''):
    """หาแถวหัวตารางใน 12 แถวแรก (ชีตจริงมักมีชื่อเรื่องอยู่ด้านบน) แล้วอ่านแถวข้อมูลที่อยู่ถัดลงมา"""
    lines=iter(lines);first=[]
    for _ in range(12):
        line=next(lines,None)
        if line is None:break
        first.append(list(line))
    out=SheetRows();out.sheet=sheet
    if not first:return out
    known=known_heads()
    best=max(range(len(first)),key=lambda i:header_rank(first[i],known))
    if header_rank(first[best],known)<2:
        best=next((i for i,r in enumerate(first) if any(cell_text(x) for x in r)),0)
    heads=[cell_text(x) for x in first[best]]
    out.headers=tuple(h for h in heads if h)
    from itertools import chain
    for n,rv in enumerate(chain(first[best+1:],lines),best+2):
        vals=[cell_text(x) for x in rv]
        if not any(vals):continue
        d={}
        for k,v in zip(heads,vals):
            if k and (v or k not in d):d[k]=v
        d[SHEET_ROW]=n
        out.append(d)
        if len(out)>=20000:break
    return out


def read_sheet_bytes(filename,body):
    if len(body)>5*1024*1024:raise HTTPException(413,'ไฟล์ต้องไม่เกิน 5 MB')
    lower=filename.lower()
    if lower.endswith('.csv'):
        ss=body.decode('utf-8-sig',errors='replace')
        return rows_from_table(csv.reader(io.StringIO(ss)))
    if lower.endswith('.xlsx'):
        try:
            from openpyxl import load_workbook
            wb=load_workbook(io.BytesIO(body),read_only=True,data_only=True)
        except Exception:
            raise HTTPException(400,'อ่าน XLSX ไม่สำเร็จ กรุณาตรวจสอบไฟล์และแถวหัวตาราง')
        try:
            # ไฟล์จาก Google Sheets มักมีหลายแท็บ เลือกแท็บที่หัวตารางตรงกับชื่อคอลัมน์ที่รู้จักมากที่สุด
            known=known_heads();best=None
            for ws in wb.worksheets:
                it=ws.iter_rows(values_only=True);head=[]
                for _ in range(12):
                    r=next(it,None)
                    if r is None:break
                    head.append(r)
                score=(max((header_rank(r,known) for r in head),default=0),len(head)>=2)
                if best is None or score>best[0]:best=(score,ws)
            if best is None:return SheetRows()
            return rows_from_table(best[1].iter_rows(values_only=True),best[1].title)
        except HTTPException:raise
        except Exception:
            raise HTTPException(400,'อ่าน XLSX ไม่สำเร็จ กรุณาตรวจสอบไฟล์และแถวหัวตาราง')
        finally:wb.close()
    if lower.endswith('.json'):
        try:return json.loads(body.decode('utf-8-sig'))
        except Exception:raise HTTPException(400,'ไฟล์ JSON ไม่ถูกต้อง')
    raise HTTPException(400,'รองรับเฉพาะ CSV, XLSX หรือ JSON')


def field(row,name):
    options={normhead(x) for x in HEADERS.get(name,[name])}
    for k,v in row.items():
        if k!=SHEET_ROW and normhead(k) in options and v is not None and str(v).strip():
            return re.sub(r'\s+',' ',str(v)).strip()
    return ''


def num_text(v):
    """อ่านตัวเลขจากข้อความ เช่น '70 กม.' -> 70.0 ค่าว่างคืน None"""
    s=str(v or '').replace(',','').strip()
    if not s:return None
    m=re.search(r'\d+(?:\.\d+)?',s)
    if not m:raise ValueError('ไม่ใช่ตัวเลข')
    return float(m.group())


# ---- พิกัดจากลิงก์แผนที่และ Plus Code ---------------------------------------
OLC_ALPHABET='23456789CFGHJMPQRVWX'
OLC_PAIR_RES=(20.0,1.0,0.05,0.0025,0.000125)
PLUS_CODE_RE=re.compile(r'(?<![0-9A-Za-z])([23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{2,7})(?![0-9A-Za-z])')
COORD_URL_PATTERNS=(
    re.compile(r'!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)'),
    re.compile(r'[?&](?:q|ll|sll|query|coordinate|center|destination|daddr|saddr)=(?:loc:)?(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)'),
    re.compile(r'/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)'),
    re.compile(r'/(?:search|dir|place)/(-?\d{1,2}\.\d+),\s*\+?(-?\d{1,3}\.\d+)'),
)
# ระบบตามลิงก์ย่อให้เฉพาะโดเมนแผนที่เหล่านี้ ผ่าน https เท่านั้น
MAP_HOSTS={'maps.app.goo.gl','goo.gl','maps.google.com','www.google.com','google.com','maps.google.co.th',
           'www.google.co.th','google.co.th','maps.apple','maps.apple.com'}
COORD_SOURCE_RANK={'approx':0,'link':1,'pluscode':1}   # ค่าอื่น (file, manual, ค่าเดิม) = 2


def in_thailand(lat,lon):return 5<=lat<=22 and 96<=lon<=107


def olc_valid(code):
    pre,_,post=code.partition('+')
    if len(pre) not in (2,4,6,8) or not 2<=len(post)<=7:return False
    if any(ch not in OLC_ALPHABET for ch in pre+post):return False
    return len(pre)<8 or (OLC_ALPHABET.index(pre[0])<=8 and OLC_ALPHABET.index(pre[1])<=17)


def olc_decode(code):
    """ถอด Plus Code แบบเต็ม (8 ตัว + 2 ตัวขึ้นไป) เป็นจุดกึ่งกลางของช่อง"""
    pre,_,post=code.partition('+');digits=pre+post
    lat,lon=-90.0,-180.0
    for i in range(0,10,2):
        r=OLC_PAIR_RES[i//2]
        lat+=OLC_ALPHABET.index(digits[i])*r;lon+=OLC_ALPHABET.index(digits[i+1])*r
    lat_size=lon_size=OLC_PAIR_RES[-1]
    for ch in digits[10:]:
        d=OLC_ALPHABET.index(ch);lat_size/=5;lon_size/=4
        lat+=(d//4)*lat_size;lon+=(d%4)*lon_size
    return lat+lat_size/2,lon+lon_size/2


def olc_recover(code,ref_lat,ref_lon):
    """กู้ Plus Code แบบย่อ (เช่น 85PW+VXM) ด้วยจุดอ้างอิงที่อยู่ไม่เกินครึ่งช่อง (1 องศา -> 0.5 องศา) ตามมาตรฐาน Open Location Code"""
    pre=code.partition('+')[0]
    if len(pre)==8:return olc_decode(code)
    pad=8-len(pre);res=20.0**(2-pad/2);half=res/2
    la=min(max(ref_lat,-90.0),89.9999)+90;lo=(ref_lon+180)%360;prefix=''
    for i in range(pad//2):
        r=OLC_PAIR_RES[i];a=int(la//r);b=int(lo//r)
        prefix+=OLC_ALPHABET[min(a,19)]+OLC_ALPHABET[min(b,19)];la-=a*r;lo-=b*r
    lat,lon=olc_decode(prefix+code)
    if ref_lat+half<lat and lat-res>=-90:lat-=res
    elif ref_lat-half>lat and lat+res<=90:lat+=res
    if ref_lon+half<lon:lon-=res
    elif ref_lon-half>lon:lon+=res
    return lat,lon


def plus_code_in(url):
    s=unquote(str(url or ''))
    for m in PLUS_CODE_RE.finditer(s):
        if olc_valid(m.group(1)):return m.group(1)
    return ''


def coords_from_url(url):
    """พิกัดที่อยู่ในตัวลิงก์ (ไม่เปิดอินเทอร์เน็ต) คืน (lat, lon, แหล่ง) หรือ None"""
    s=unquote(str(url or ''))
    for p in COORD_URL_PATTERNS:
        m=p.search(s)
        if m:
            la,lo=float(m.group(1)),float(m.group(2))
            if in_thailand(la,lo):return la,lo,'link'
    code=plus_code_in(s)
    if code and len(code.partition('+')[0])==8:
        la,lo=olc_decode(code)
        if in_thailand(la,lo):return la,lo,'pluscode'
    return None


def coords_from_text(v):
    """อ่านพิกัดที่คัดลอกมาเป็นข้อความ เช่น '16.6232, 103.7861'"""
    m=re.fullmatch(r'\s*\(?\s*(-?\d{1,3}\.\d+)\s*[,\s]\s*(-?\d{1,3}\.\d+)\s*\)?\s*',str(v or ''))
    if not m:return None
    a,b=float(m.group(1)),float(m.group(2))
    if in_thailand(a,b):return a,b
    if in_thailand(b,a):return b,a
    return None


def clean_map_url(v):
    """เก็บเฉพาะลิงก์ http(s) แรกในช่อง และแกะลิงก์ที่ห่อด้วย l.instagram.com / l.facebook.com"""
    m=re.search(r'https?://\S+',str(v or ''))
    u=m.group(0) if m else ''
    for _ in range(3):
        if not u or len(u)>2048:return ''
        try:p=urlparse(u)
        except ValueError:return ''
        if p.scheme not in ('http','https') or not p.netloc:return ''
        if (p.hostname or '').lower() in ('l.instagram.com','l.facebook.com','lm.facebook.com'):
            u=(parse_qs(p.query).get('u') or [''])[0].strip();continue
        return u
    return ''


def follow_map_link(url,max_hops=6,timeout=8):
    """ตามการเปลี่ยนเส้นทางของลิงก์ย่อทีละขั้น ยอมเฉพาะ https ไปยังโดเมนแผนที่ใน MAP_HOSTS
    อ่านเฉพาะส่วนหัว Location ไม่อ่านเนื้อหน้า (เนื้อหน้า Google มีพิกัดของผู้เปิด ไม่ใช่ของสถานที่)"""
    import http.client
    from urllib.parse import quote
    cur=url
    for _ in range(max_hops):
        p=urlparse(cur);host=(p.hostname or '').lower()
        if p.scheme!='https' or host not in MAP_HOSTS or p.port not in (None,443):
            raise ValueError('ลิงก์ไม่ใช่ Google Maps หรือ Apple Maps ระบบจึงไม่เปิดลิงก์นี้')
        if coords_from_url(cur) or plus_code_in(cur):return cur
        path=quote((p.path or '/')+('?'+p.query if p.query else ''),safe=''.join(chr(i) for i in range(33,127)))
        conn=http.client.HTTPSConnection(host,timeout=timeout)
        try:
            conn.request('GET',path,headers={'User-Agent':'Mozilla/5.0 (MathScope school locator)','Accept-Language':'th,en;q=0.8'})
            r=conn.getresponse()
            loc=r.getheader('Location') if r.status in (301,302,303,307,308) else None
        finally:conn.close()
        if not loc:return cur
        cur=urljoin(cur,loc)
    return cur


def straight_km(a,b):
    import math
    p1,p2=math.radians(a[0]),math.radians(b[0]);dl=math.radians(b[1]-a[1])
    h=math.sin((p2-p1)/2)**2+math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 2*6371.0088*math.asin(math.sqrt(min(1.0,h)))


def locate_school(s,campus,resolve=None):
    """หาพิกัดโรงเรียนจากลิงก์แผนที่ คืน status: found / ambiguous / conflict / no-coords / error"""
    resolve=resolve or follow_map_link
    url=s.get('map_url') or ''
    if not url:return {'status':'no-link','message':'ไม่มีลิงก์แผนที่'}
    got=coords_from_url(url);code=plus_code_in(url)
    if not got and not code:
        try:target=resolve(url)
        except ValueError as exc:return {'status':'error','message':str(exc)}
        except Exception:return {'status':'error','message':'เปิดลิงก์ไม่สำเร็จ (อินเทอร์เน็ตหรือปลายทางขัดข้อง) ลองใหม่ภายหลัง'}
        got=coords_from_url(target);code=plus_code_in(target)
    road=s.get('road_km')
    if got:
        lat,lon,source=got
    elif code:
        source='pluscode'
        if s.get('latitude') is not None and s.get('longitude') is not None:
            lat,lon=olc_recover(code,s['latitude'],s['longitude'])
        else:
            # รหัสย่อบอกตำแหน่งได้เป็นช่อง 1 องศา ต้องมีจุดอ้างอิง ใช้มหาวิทยาลัยแล้วลองช่องข้างเคียง
            # ยอมรับเมื่อมีตำแหน่งเดียวที่ระยะเส้นตรงไม่เกินระยะทางถนนในข้อมูล
            base=olc_recover(code,*campus);res=20.0**(2-(8-len(code.partition('+')[0]))/2)
            cands=[(base[0]+i*res,base[1]+j*res) for i in (-1,0,1) for j in (-1,0,1)] if res==1.0 else []
            ok=[p for p in cands if in_thailand(*p) and road is not None and straight_km(campus,p)<=road*1.05+2]
            if len(ok)!=1:
                return {'status':'ambiguous','message':'ลิงก์มี Plus Code แบบย่อซึ่งชี้ได้หลายตำแหน่ง ใส่พิกัดโดยประมาณ (เช่น จุดกลางตำบล) หรือระยะทางถนนก่อน แล้วกดหาพิกัดอีกครั้ง'}
            lat,lon=ok[0]
    else:
        return {'status':'no-coords','message':'ลิงก์นี้ไม่มีพิกัดในตัว เปิดลิงก์แล้วคัดลอกพิกัดมาวางในช่องแก้ไขโรงเรียน'}
    if not in_thailand(lat,lon):
        return {'status':'conflict','message':'พิกัดจากลิงก์อยู่นอกประเทศไทย ตรวจลิงก์อีกครั้ง'}
    if road is not None and straight_km(campus,(lat,lon))>road*1.05+2:
        return {'status':'conflict','message':f'พิกัดจากลิงก์ห่างมหาวิทยาลัยเป็นเส้นตรง {straight_km(campus,(lat,lon)):.0f} กม. มากกว่าระยะทางถนนในข้อมูล ({road:g} กม.) ตรวจลิงก์หรือระยะทางอีกครั้ง'}
    return {'status':'found','latitude':round(lat,6),'longitude':round(lon,6),'source':source}


def create_or_get_user(c,username,name,role,credentials):
    username=text_req(username,80,True)
    if not re.fullmatch(r'[A-Za-z0-9_@.\-]+',username):
        raise ValueError(f'ชื่อผู้ใช้ไม่รองรับ: {username}')
    existing=one(c,'SELECT * FROM users WHERE username=?',(username,))
    if existing:
        if existing['role']!=role:raise ValueError(f'ชื่อบัญชีซ้ำข้ามบทบาท: {username}')
        if name and existing['display_name']!=name:
            c.execute('UPDATE users SET display_name=? WHERE id=?',(name,existing['id']))
        return existing['id']
    pwd=random_password()
    c.execute('INSERT INTO users(username,display_name,role,password_hash,must_change,created_at) VALUES(?,?,?,?,1,?)',
              (username,name or username,role,pw_hash(pwd),now()))
    uid=c.execute('SELECT last_insert_rowid()').fetchone()[0]
    credentials.append({'username':username,'display_name':name or username,'password':pwd,'role':role})
    return uid


def get_or_create_track(c,term_id,name):
    t=one(c,'SELECT * FROM tracks WHERE offering_id=? AND name=?',(term_id,name))
    if t:return t['id']
    palette=TRACK_PALETTE
    count=one(c,'SELECT COUNT(*) AS n FROM tracks WHERE offering_id=?',(term_id,))['n']
    c.execute('INSERT INTO tracks(offering_id,name,color) VALUES(?,?,?)',(term_id,name,palette[count%len(palette)]))
    return c.execute('SELECT last_insert_rowid()').fetchone()[0]


def get_or_create_school(c,name,province='',district='',lat=None,lon=None,road=None,extra=None,source='file',match_name=False):
    """พิกัดใหม่จะทับพิกัดเดิมเมื่อแหล่งน่าเชื่อถือไม่น้อยกว่า: โดยประมาณ < จากลิงก์ < จากไฟล์/กรอกเอง"""
    extra={k:v for k,v in (extra or {}).items() if k in ('subdistrict','affiliation','school_code','map_url') and v}
    s=one(c,'SELECT * FROM schools WHERE name=? AND province=? AND district=?',(name,province,district))
    if not s and match_name:
        same=rows(c,'SELECT * FROM schools WHERE name=?',(name,))
        if len(same)==1:s=same[0]
    if s:
        sets=[];vals=[]
        if lat is not None and lon is not None and (s['latitude'] is None or
                COORD_SOURCE_RANK.get(source,2)>=COORD_SOURCE_RANK.get(s['coord_source'] or '',2)):
            sets+=['latitude=?','longitude=?','coord_source=?'];vals+=[lat,lon,source]
        if road is not None:sets.append('road_km=?');vals.append(road)
        for k,v in extra.items():sets.append(f'{k}=?');vals.append(v)
        if sets:c.execute(f'UPDATE schools SET {",".join(sets)} WHERE id=?',(*vals,s['id']))
        return s['id']
    c.execute('''INSERT INTO schools(name,province,district,latitude,longitude,road_km,subdistrict,affiliation,school_code,map_url,coord_source)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?)''',
              (name,province,district,lat,lon,road,extra.get('subdistrict',''),extra.get('affiliation',''),
               extra.get('school_code',''),extra.get('map_url',''),source if lat is not None else ''))
    return c.execute('SELECT last_insert_rowid()').fetchone()[0]


def row_coords(row,approx_ok=False):
    """พิกัดจากคอลัมน์ lat/lon หรือคอลัมน์พิกัดรวม คืน (lat, lon, แหล่ง) หรือ (None, None, '')"""
    lat_s,lon_s=field(row,'lat'),field(row,'lon')
    if lat_s or lon_s:
        la,lo=check_latlon(lat_s,lon_s)
    elif field(row,'coords'):
        got=coords_from_text(field(row,'coords'))
        if not got:raise ValueError('อ่านพิกัดไม่ได้')
        la,lo=got
    else:return None,None,''
    cs=field(row,'coord_source').lower()
    return la,lo,('approx' if approx_ok and ('ประมาณ' in cs or 'approx' in cs) else 'file')


def short_list(nums,n=12):
    nums=list(nums);return ', '.join(str(x) for x in nums[:n])+(f' และอีก {len(nums)-n} แถว' if len(nums)>n else '')


@APP.post('/api/admin/import')
async def import_data(request:Request, kind:str, offering_id:int=0, name:str='', file:UploadFile=File(...)):
    a=need_admin(request)
    term_id=offering_id
    if kind not in ('roster','teachers','schools','rubric','template'):
        raise HTTPException(400,'ชนิดไฟล์นำเข้าไม่ถูกต้อง')
    data=await file.read()
    incoming=read_sheet_bytes(file.filename or '',data)
    if kind in ('rubric','template'):
        if isinstance(incoming,dict):
            rubric=incoming
        else:
            if not isinstance(incoming,list) or not incoming:
                raise HTTPException(400,'ไม่มีข้อมูลเกณฑ์ Rubric')
            groups={};items=[]
            for row in incoming:
                gid=int(row.get('group') or 1)
                groups.setdefault(gid,{'id':gid,'title':row.get('group_title') or f'องค์ประกอบ {gid}','max':0})
                m=float(row.get('max') or 0);groups[gid]['max']+=m
                mode=str(row.get('mode') or 'analytic').strip()
                item={'id':str(row.get('id') or '').strip(),'group':gid,'name':row.get('name') or '','max':m,'mode':mode,
                      'checks':[str(row.get(f'check{i}') or '').strip() for i in range(1,9) if str(row.get(f'check{i}') or '').strip()]}
                if mode=='levels':
                    lv=[]
                    for k,v in row.items():
                        mk=re.fullmatch(r'level_?(\d+(?:\.\d+)?)',str(k).strip().lower())
                        if mk and str(v or '').strip():
                            text=str(v).strip();label,_,desc=text.partition(':')
                            lv.append({'score':float(mk.group(1)),'label':label.strip() if desc else LEVEL_NAMES.get(float(mk.group(1)),f'ระดับ {mk.group(1)}'),'desc':(desc if desc else text).strip()})
                    item['levels']=lv
                items.append(item)
            rubric={'title':'เกณฑ์ประเมินที่นำเข้า','version':'นำเข้าจากไฟล์','max':100,
                    'groups':list(groups.values()),'items':items}
        if kind=='template':
            grades=validate_grades(rubric.get('grades')) if rubric.get('grades') else grade_scale()
            r=validate_rubric(rubric);r.pop('grades',None)
            tname=text_req(name or r.get('title') or (file.filename or '').rsplit('.',1)[0],200,True)
            with db() as c:
                if one(c,'SELECT 1 AS x FROM rubric_templates WHERE name=?',(tname,)):
                    raise HTTPException(409,'มีแม่แบบชื่อนี้อยู่แล้ว กรุณาตั้งชื่อใหม่')
                c.execute('INSERT INTO rubric_templates(name,description,rubric_json,grades_json,created_at,updated_at) VALUES(?,?,?,?,?,?)',
                          (tname,'นำเข้าจากไฟล์ '+text_req(file.filename,150),j(r),j(grades),now(),now()))
                audit(c,a['id'],'template-import',tname,{'items':len(r['items'])})
            return {'ok':True,'processed':len(r['items']),'created':1,'updated':0,'warnings':[],'credentials':[]}
        return save_rubric(request,RubricReq(offering_id=term_id,rubric=rubric))
    if not isinstance(incoming,list) or not incoming:
        raise HTTPException(400,'ไฟล์ไม่มีรายการข้อมูล')
    if not all(isinstance(r,dict) for r in incoming):
        raise HTTPException(400,'ไฟล์ JSON ต้องเป็นรายการของแถวข้อมูล')
    created=0;updated=0;skipped=0;warnings=[];credentials=[];notes=[]
    auto_tracks=[];bad_coords=[];bad_road=[];linked=set();touched=set()
    with db() as c:
        if kind in ('roster','teachers'):
            ensure_offering_edit(c,term_id)
        for i,row in enumerate(incoming,2):
            rown=row.get(SHEET_ROW,i)
            if not any(str(v).strip() for k,v in row.items() if k!=SHEET_ROW and v is not None):
                continue
            creds_before=len(credentials)
            c.execute('SAVEPOINT import_row')
            try:
                if kind=='teachers':
                    username=field(row,'username')
                    name=field(row,'display_name') or field(row,'teacher')
                    if not username or not name:raise ValueError('ขาดชื่อผู้ใช้หรือชื่ออาจารย์')
                    uid=create_or_get_user(c,username,name,'teacher',credentials)
                    trackname=field(row,'track')
                    if trackname:
                        tid=get_or_create_track(c,term_id,trackname)
                        c.execute('INSERT OR IGNORE INTO teacher_tracks(teacher_id,track_id) VALUES(?,?)',(uid,tid))
                    created+=1
                elif kind=='schools':
                    name=field(row,'school')
                    if not name:raise ValueError('ไม่พบชื่อโรงเรียน')
                    la,lo,src=row_coords(row,approx_ok=True)
                    map_url=clean_map_url(field(row,'map'))
                    if la is None and map_url:
                        got=coords_from_url(map_url)
                        if got:la,lo,src=got
                    sid=get_or_create_school(c,name,field(row,'province'),field(row,'district'),la,lo,
                                             check_road_km(num_text(field(row,'road'))),
                                             {'subdistrict':field(row,'subdistrict'),'affiliation':field(row,'affiliation'),
                                              'school_code':field(row,'school_code'),'map_url':map_url},src,match_name=True)
                    touched.add(sid)
                    created+=1
                else:
                    username=field(row,'username')
                    name=field(row,'student') or field(row,'display_name')
                    teacher=field(row,'teacher')
                    track=field(row,'track')
                    school=field(row,'school')
                    if not (username or name or teacher):
                        # แถวที่ไม่มีรหัส ชื่อ และอาจารย์ เช่น แถวสรุปท้ายตาราง หรือแถวที่มีแต่เลขลำดับ
                        skipped+=1
                        c.execute('RELEASE SAVEPOINT import_row')
                        continue
                    missing=[label for label,v in (('รหัสนักศึกษา',username),('ชื่อนักศึกษา',name),('อาจารย์นิเทศ',teacher)) if not v]
                    if missing:raise ValueError('ขาด'+' '.join(missing))
                    sid=create_or_get_user(c,username,name,'student',credentials)
                    teacher_user=one(c,'SELECT id,username FROM users WHERE role=? AND (username=? OR display_name=?)',('teacher',teacher,teacher))
                    if not teacher_user:
                        # ชื่อบัญชีสุ่มที่ไม่ซ้ำ: ป้องกันการไปทับ/เปลี่ยนชื่อบัญชีอาจารย์ท่านอื่นที่สร้างจากการนำเข้าครั้งก่อน
                        unique_name='tch_'+secrets.token_hex(4)
                        while one(c,'SELECT 1 AS x FROM users WHERE username=?',(unique_name,)):unique_name='tch_'+secrets.token_hex(4)
                        aid=create_or_get_user(c,unique_name,teacher,'teacher',credentials)
                    else:aid=teacher_user['id']
                    if not track:
                        # ไม่มีคอลัมน์สายนิเทศ: ใช้สายเดิมของอาจารย์ในรายวิชานี้ถ้ามีสายเดียว มิฉะนั้นตั้ง 1 สายต่ออาจารย์ 1 ท่าน
                        own=rows(c,'''SELECT tr.name FROM teacher_tracks tt JOIN tracks tr ON tr.id=tt.track_id
                                      WHERE tt.teacher_id=? AND tr.offering_id=?''',(aid,term_id))
                        track=own[0]['name'] if len(own)==1 else ('สาย '+teacher)[:120]
                        if track not in auto_tracks:auto_tracks.append(track)
                    tid=get_or_create_track(c,term_id,track)
                    c.execute('INSERT OR IGNORE INTO teacher_tracks(teacher_id,track_id) VALUES(?,?)',(aid,tid))
                    school_id=None
                    if school:
                        try:la,lo,src=row_coords(row)
                        except (ValueError,HTTPException):
                            la,lo,src=None,None,'';bad_coords.append(rown)
                        try:road=check_road_km(num_text(field(row,'road')))
                        except (ValueError,HTTPException):
                            road=None;bad_road.append(rown)
                        school_id=get_or_create_school(c,school,field(row,'province'),field(row,'district'),la,lo,road,
                                                       {'subdistrict':field(row,'subdistrict'),'affiliation':field(row,'affiliation'),
                                                        'school_code':field(row,'school_code')},src)
                        touched.add(school_id)
                        map_url=clean_map_url(field(row,'map'))
                        if map_url and school_id not in linked:
                            # หลายแถวของโรงเรียนเดียวกันอาจแนบลิงก์ต่างกัน ใช้ลิงก์แรกที่พบในไฟล์นี้
                            linked.add(school_id)
                            c.execute('UPDATE schools SET map_url=? WHERE id=?',(map_url,school_id))
                            got=coords_from_url(map_url)
                            if got and la is None:
                                get_or_create_school(c,school,field(row,'province'),field(row,'district'),got[0],got[1],None,None,got[2])
                    exists=one(c,'SELECT id FROM enrollments WHERE offering_id=? AND student_id=?',(term_id,sid))
                    if exists:
                        c.execute('UPDATE enrollments SET advisor_id=?,track_id=?,school_id=COALESCE(?,school_id) WHERE id=?',
                                  (aid,tid,school_id,exists['id']))
                        updated+=1
                    else:
                        c.execute('INSERT INTO enrollments(offering_id,student_id,track_id,advisor_id,school_id,created_at) VALUES(?,?,?,?,?,?)',
                                  (term_id,sid,tid,aid,school_id,now()))
                        created+=1
                c.execute('RELEASE SAVEPOINT import_row')
            except (ValueError,sqlite3.IntegrityError,HTTPException) as exc:
                c.execute('ROLLBACK TO SAVEPOINT import_row')
                c.execute('RELEASE SAVEPOINT import_row')
                del credentials[creds_before:]
                warnings.append({'row':rown,'error':str(exc.detail if isinstance(exc,HTTPException) else exc)})
        # ---- สรุปสิ่งที่ผู้ดูแลควรรู้หลังนำเข้า
        if getattr(incoming,'sheet',''):notes.append(f'อ่านแท็บ “{incoming.sheet}”')
        if auto_tracks:
            notes.append(f'ไฟล์ไม่มีค่าสายนิเทศ ระบบจึงจัดสายตามอาจารย์นิเทศ 1 ท่านต่อ 1 สาย ({len(auto_tracks)} สาย เช่น “{auto_tracks[0]}”) '
                         'เปลี่ยนชื่อหรือสีของสายได้ที่หน้าผู้ดูแลระบบ')
        known=known_heads()
        unused=[h for h in getattr(incoming,'headers',()) if normhead(h) not in known]
        if unused:notes.append('ไม่ได้นำเข้าคอลัมน์: '+', '.join(unused))
        if skipped:notes.append(f'ข้าม {skipped} แถวที่ไม่มีรหัส ชื่อ และอาจารย์')
        if bad_coords:notes.append(f'อ่านพิกัดไม่ได้ จึงเว้นพิกัดไว้: แถว {short_list(bad_coords)}')
        if bad_road:notes.append(f'อ่านระยะทางไม่ได้ จึงเว้นระยะทางไว้: แถว {short_list(bad_road)}')
        if touched:
            marks=','.join('?'*len(touched))
            ss=rows(c,f'SELECT id,name,latitude,map_url,coord_source FROM schools WHERE id IN ({marks})',tuple(touched))
            have=sum(1 for s in ss if s['latitude'] is not None)
            waiting=sum(1 for s in ss if s['latitude'] is None or s['coord_source']=='approx')
            msg=f'โรงเรียนในไฟล์นี้ {len(ss)} แห่ง มีพิกัดแล้ว {have} แห่ง'
            if waiting and any(s['map_url'] for s in ss if s['latitude'] is None or s['coord_source']=='approx'):
                msg+=' · กด “หาพิกัดจากลิงก์แผนที่” ในหน้าฐานข้อมูลโรงเรียนเพื่อเติมพิกัดที่เหลือ'
            notes.append(msg)
            shared=rows(c,f'''SELECT map_url,GROUP_CONCAT(name,' / ') AS names,COUNT(*) AS n FROM schools
                              WHERE id IN ({marks}) AND map_url<>'' GROUP BY map_url HAVING COUNT(*)>1''',tuple(touched))
            for sh in shared[:5]:
                notes.append(f'ลิงก์แผนที่เดียวกันถูกใช้กับ {sh["n"]} โรงเรียน ({sh["names"]}) ตรวจว่าลิงก์ถูกโรงเรียนหรือไม่')
        audit(c,a['id'],f'import-{kind}',f'offering:{term_id}',{'processed':len(incoming),'created':created,'updated':updated,
                                                             'skipped':skipped,'warnings':len(warnings),'sheet':getattr(incoming,'sheet','')})
    return {'ok':True,'processed':len(incoming),'created':created,'updated':updated,'skipped':skipped,
            'warnings':warnings[:200],'notes':notes,'credentials':credentials,
            'warning':'รหัสผ่านใหม่แสดงเพียงครั้งเดียว กรุณาจัดส่งแยกเป็นรายบุคคลอย่างปลอดภัย'}


class LocateReq(BaseModel):
    limit:int=Field(150,ge=1,le=300)
    school_ids:list[int]=[]


@APP.post('/api/admin/schools/locate')
def locate_schools(request:Request,body:LocateReq):
    """หาพิกัดโรงเรียนที่ยังไม่มีพิกัด (หรือมีแค่พิกัดโดยประมาณ) จากลิงก์แผนที่ที่แนบไว้"""
    a=need_admin(request)
    with db() as c:
        sett={x['key']:x['value'] for x in rows(c,'SELECT * FROM settings')}
        todo=rows(c,"""SELECT * FROM schools WHERE map_url<>'' AND (latitude IS NULL OR longitude IS NULL OR coord_source='approx')
                       ORDER BY name""")
    if body.school_ids:
        want=set(body.school_ids);todo=[s for s in todo if s['id'] in want]
    try:campus=(float(sett.get('campus_lat')),float(sett.get('campus_lon')))
    except (TypeError,ValueError):campus=(16.635492624,103.7682844755)
    batch=todo[:body.limit]
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=4) as pool:
        results=list(pool.map(lambda s:{**locate_school(s,campus),'id':s['id'],'name':s['name'],'map_url':s['map_url']},batch))
    found=[r for r in results if r['status']=='found']
    with db() as c:
        for r in found:
            c.execute("""UPDATE schools SET latitude=?,longitude=?,coord_source=? WHERE id=?
                         AND (latitude IS NULL OR longitude IS NULL OR coord_source='approx')""",
                      (r['latitude'],r['longitude'],r['source'],r['id']))
        counts={}
        for r in results:counts[r['status']]=counts.get(r['status'],0)+1
        audit(c,a['id'],'school-locate','schools',{'checked':len(batch),'counts':counts})
    return {'ok':True,'checked':len(batch),'found':len(found),'remaining':max(0,len(todo)-len(batch)),
            'counts':counts,'results':results}


@APP.get('/api/admin/backup')
def download_backup(request:Request):
    a=need_admin(request)
    # SQLite's online backup API gives a consistent snapshot even when editors are active.
    with sqlite3.connect(str(DB_PATH),timeout=20) as source:
        target=sqlite3.connect(':memory:')
        try:
            source.backup(target)
            data=target.serialize()
        finally:
            target.close()
    return Response(data,media_type='application/octet-stream',headers={
        'Content-Disposition':f'attachment; filename="MathScope_backup_{datetime.now().strftime("%Y%m%d_%H%M")}.db"',
        'Cache-Control':'no-store'})


@APP.get('/api/admin/audit')
def audit_list(request:Request,limit:int=80):
    need_admin(request)
    with db() as c:
        result=rows(c,'''SELECT a.id,a.action,a.target,a.detail,a.at,u.display_name AS actor_name
                         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id
                         ORDER BY a.id DESC LIMIT ?''',(min(200,max(1,limit)),))
    return result


# ---- สถานะการส่งงาน (ผู้ดูแล: ทุกคน · อาจารย์: เฉพาะนักศึกษาในสายของตนเอง) ----------------
STATE_TH={'none':'ยังไม่ส่ง','partial':'ส่งบางส่วน','submitted':'ส่งครบ · รอตรวจ','reviewing':'กำลังประเมิน','completed':'ประเมินครบ'}
TH_TZ=timezone(timedelta(hours=7))


def th_time(iso):
    """เวลา UTC ในฐานข้อมูล → เวลาประเทศไทยสำหรับไฟล์ CSV"""
    if not iso:return ''
    try:return datetime.fromisoformat(str(iso)).astimezone(TH_TZ).strftime('%Y-%m-%d %H:%M')
    except ValueError:return str(iso)


def submissions_for(c, a, offering_id):
    """สถานะการส่งหลักฐานรายนักศึกษา/รายเกณฑ์ และรายการงานที่ส่งแล้วแต่ยังไม่ได้ตรวจ (ไม่มีคะแนนหรือเกรด)"""
    if a['role'] not in ('admin','teacher'):raise HTTPException(403,'เฉพาะอาจารย์นิเทศและผู้ดูแลระบบ')
    need_offering_access(c,a,offering_id)
    off=get_offering(c,offering_id)
    items=[{'id':str(i['id']),'name':i.get('name') or ('เกณฑ์ '+str(i['id'])),'group':i.get('group')} for i in off['rubric']['items']]
    ids={i['id'] for i in items};n=len(items)
    ee=rows(c,'''SELECT e.id,e.advisor_id,e.track_id,e.student_id,s.username AS sid,s.display_name AS student_name,s.must_change,
                 t.display_name AS teacher_name,tr.name AS track_name,sc.name AS school_name,sc.district,sc.province
                 FROM enrollments e JOIN users s ON s.id=e.student_id JOIN users t ON t.id=e.advisor_id
                 JOIN tracks tr ON tr.id=e.track_id LEFT JOIN schools sc ON sc.id=e.school_id
                 WHERE e.offering_id=? ORDER BY t.display_name,s.display_name''',(offering_id,))
    if a['role']=='teacher':
        allowed={x['track_id'] for x in rows(c,'SELECT track_id FROM teacher_tracks WHERE teacher_id=?',(a['id'],))}
        ee=[e for e in ee if e['advisor_id']==a['id'] and e['track_id'] in allowed]
    keep={e['id'] for e in ee}
    ev={};rv={}
    for r in rows(c,'''SELECT ev.enrollment_id,ev.rubric_id,ev.url,ev.note,ev.updated_at,ev.no_evidence FROM evidence ev JOIN enrollments e ON e.id=ev.enrollment_id
                       WHERE e.offering_id=? AND (TRIM(ev.url)<>'' OR ev.no_evidence=1) ORDER BY ev.id''',(offering_id,)):
        if r['enrollment_id'] in keep and r['rubric_id'] in ids:ev[(r['enrollment_id'],r['rubric_id'])]=r
    draft=set()
    for r in rows(c,'''SELECT rv.enrollment_id,rv.rubric_id,rv.reviewed,rv.updated_at FROM reviews rv JOIN enrollments e ON e.id=rv.enrollment_id
                       WHERE e.offering_id=?''',(offering_id,)):
        if r['enrollment_id'] not in keep or r['rubric_id'] not in ids:continue
        if r['reviewed']:rv[(r['enrollment_id'],r['rubric_id'])]=r
        else:draft.add((r['enrollment_id'],r['rubric_id']))
    out_rows=[];pending=[];states={k:0 for k in STATE_TH}
    for e in ee:
        cells=[];k=0;r=0;none=0;last_sub='';last_rev=''
        for it in items:
            x=ev.get((e['id'],it['id']));y=rv.get((e['id'],it['id']))
            if x:
                if x['no_evidence']:none+=1
                else:k+=1
                last_sub=max(last_sub,x['updated_at'] or '')
            if y:
                r+=1;last_rev=max(last_rev,y['updated_at'] or '')
            cells.append({'id':it['id'],'url':x['url'] if x else '','submitted_at':x['updated_at'] if x else None,
                          'none':bool(x and x['no_evidence']),'none_note':(x['note'] if x and x['no_evidence'] else ''),
                          'reviewed':bool(y),'reviewed_at':y['updated_at'] if y else None,'draft':(e['id'],it['id']) in draft})
            if x and x['url'] and not y:
                pending.append({'eid':e['id'],'sid':e['sid'],'student_name':e['student_name'],'teacher_name':e['teacher_name'],
                                'track_name':e['track_name'],'school_name':e['school_name'],'item_id':it['id'],'item_name':it['name'],
                                'url':x['url'],'submitted_at':x['updated_at']})
        st=submission_state(k+none,r,n);states[st]+=1
        out_rows.append({'eid':e['id'],'student_id':e['student_id'],'sid':e['sid'],'student_name':e['student_name'],'teacher_name':e['teacher_name'],
                         'advisor_id':e['advisor_id'],'track_name':e['track_name'],'school_name':e['school_name'],
                         'district':e['district'],'province':e['province'],'evidence':k,'none':none,'reviewed':r,
                         'pending':sum(1 for x in cells if x['url'] and not x['reviewed']),
                         'draft':sum(1 for x in cells if x['draft']),
                         'state':st,'last_submitted':last_sub or None,'last_reviewed':last_rev or None,
                         'account_ready':not e['must_change'],'items':cells})
    pending.sort(key=lambda x:x['submitted_at'] or '',reverse=True)
    return off,{'offering':{k:off[k] for k in ('id','course_code','course_name','term_title','locked')},'items':items,'items_count':n,
                'rows':out_rows,'pending':pending,'states':states,'total':len(out_rows)}


@APP.get('/api/submissions')
def submissions(request:Request,offering_id:int):
    a=actor_from_request(request,roles=['teacher','admin'])
    with db() as c:
        _,out=submissions_for(c,a,offering_id)
    return out


def submissions_csv_text(off,d):
    course=(off['course_code']+' ' if off['course_code'] else '')+off['course_name']
    head=['ภาคเรียน','รายวิชา','รหัสนักศึกษา','ชื่อนักศึกษา','สายนิเทศ','อาจารย์นิเทศ','โรงเรียน','อำเภอ','จังหวัด',
          'สถานะการส่งงาน','ส่งลิงก์หลักฐานแล้ว (เกณฑ์)','แจ้งว่าไม่มีหลักฐาน (เกณฑ์)','อาจารย์ตรวจแล้ว (เกณฑ์)','จำนวนเกณฑ์ทั้งหมด','ส่งล่าสุด','ตรวจล่าสุด']
    for it in d['items']:
        head+=[f'เกณฑ์ {it["id"]} ส่งเมื่อ',f'เกณฑ์ {it["id"]} ลิงก์หลักฐาน',f'เกณฑ์ {it["id"]} ผลตรวจ']
    out=io.StringIO();w=csv.writer(out);w.writerow(head)
    for r in d['rows']:
        line=[off['term_title'],course,r['sid'],r['student_name'],r['track_name'],r['teacher_name'],r['school_name'] or '',
              r['district'] or '',r['province'] or '',STATE_TH[r['state']],r['evidence'],r.get('none',0),r['reviewed'],d['items_count'],
              th_time(r['last_submitted']),th_time(r['last_reviewed'])]
        for x in r['items']:
            link=x['url'] or (('ไม่มีหลักฐาน (นักศึกษาแจ้ง)'+(': '+x['none_note'] if x.get('none_note') else '')) if x.get('none') else '')
            line+=[th_time(x['submitted_at']),link,'ตรวจแล้ว '+th_time(x['reviewed_at']) if x['reviewed'] else
                   ('รอตรวจ' if x['url'] else 'แจ้งว่าไม่มีหลักฐาน' if x.get('none') else 'ยังไม่ส่ง')]
        w.writerow([safe_csv(v) for v in line])
    return out.getvalue()


@APP.get('/api/export/submissions/{offering_id}')
def submissions_csv(request:Request,offering_id:int):
    """CSV หลักฐานสถานะการส่งงาน: รายนักศึกษา + วันเวลาส่ง/ลิงก์/ผลตรวจรายเกณฑ์ (เวลาประเทศไทย) — ไม่มีคะแนนหรือเกรด"""
    a=actor_from_request(request,roles=['teacher','admin'])
    with db() as c:
        off,d=submissions_for(c,a,offering_id)
        audit(c,a['id'],'export-submissions',f'offering:{offering_id}',{'rows':d['total']})
    stamp=datetime.now(TH_TZ).strftime('%Y%m%d_%H%M')
    return Response('﻿'+submissions_csv_text(off,d),media_type='text/csv; charset=utf-8',
                    headers={'Content-Disposition':f'attachment; filename="MathScope_submission_status_{offering_id}_{stamp}.csv"'})


# ---- รหัสเข้าใช้งาน: สร้างรหัสชั่วคราวเป็นชุดเพื่อแจกนักศึกษา/อาจารย์ (แสดงครั้งเดียว ไม่เก็บรหัสจริง) ----
class CredentialsReq(BaseModel):
    offering_id: int
    role: str = 'student'
    scope: str = 'unused'      # unused = ยังไม่เคยตั้งรหัสเอง · all = ทุกบัญชีในรายวิชา · ids = เลือกเอง
    ids: list[int] = []


def offering_accounts(c, offering_id, role):
    if role=='student':
        return rows(c,'''SELECT u.id,u.username,u.display_name,u.must_change,u.active,tr.name AS track_name,
                         t.display_name AS teacher_name,sc.name AS school_name
                         FROM enrollments e JOIN users u ON u.id=e.student_id JOIN tracks tr ON tr.id=e.track_id
                         JOIN users t ON t.id=e.advisor_id LEFT JOIN schools sc ON sc.id=e.school_id
                         WHERE e.offering_id=? ORDER BY u.display_name''',(offering_id,))
    return rows(c,'''SELECT DISTINCT u.id,u.username,u.display_name,u.must_change,u.active,'' AS track_name,'' AS teacher_name,'' AS school_name
                     FROM users u WHERE u.role='teacher' AND (u.id IN (SELECT advisor_id FROM enrollments WHERE offering_id=?)
                       OR u.id IN (SELECT tt.teacher_id FROM teacher_tracks tt JOIN tracks t ON t.id=tt.track_id WHERE t.offering_id=?))
                     ORDER BY u.display_name''',(offering_id,offering_id))


@APP.post('/api/admin/credentials')
def issue_credentials(request:Request,body:CredentialsReq):
    a=need_admin(request)
    if body.role not in ('student','teacher'):raise HTTPException(400,'บทบาทไม่รองรับ')
    if body.scope not in ('unused','all','ids'):raise HTTPException(400,'ขอบเขตไม่รองรับ')
    with db() as c:
        get_offering(c,body.offering_id)
        users=[u for u in offering_accounts(c,body.offering_id,body.role) if u['active']]
    if body.scope=='unused':users=[u for u in users if u['must_change']]
    elif body.scope=='ids':
        want=set(body.ids);users=[u for u in users if u['id'] in want]
    if not users:raise HTTPException(400,'ไม่มีบัญชีที่ต้องสร้างรหัส (ทุกคนตั้งรหัสของตนเองแล้ว หรือยังไม่ได้เลือก)')
    if len(users)>3000:raise HTTPException(400,'สร้างได้ครั้งละไม่เกิน 3000 บัญชี')
    pwds=[random_password() for _ in users]
    # PBKDF2 ใช้เวลาต่อรหัสค่อนข้างมาก จึงแฮชพร้อมกันหลายเธรดนอกธุรกรรมฐานข้อมูล
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=min(8,(os.cpu_count() or 2))) as pool:
        hashes=list(pool.map(pw_hash,pwds))
    creds=[]
    with db() as c:
        for u,pwd,h in zip(users,pwds,hashes):
            c.execute('UPDATE users SET password_hash=?,must_change=1,fails=0,locked_until=0 WHERE id=?',(h,u['id']))
            c.execute('DELETE FROM sessions WHERE user_id=?',(u['id'],))
            creds.append({'username':u['username'],'display_name':u['display_name'],'password':pwd,'role':body.role,
                          'track':u['track_name'],'teacher':u['teacher_name'],'school':u['school_name']})
        audit(c,a['id'],'credentials-issue',f'offering:{body.offering_id}',{'role':body.role,'scope':body.scope,'count':len(creds)})
    return {'ok':True,'credentials':creds}


# ---- ล้างประวัติการใช้งาน (สำรองฐานข้อมูลอัตโนมัติก่อนลบ) ------------------------------------
class ClearAuditReq(BaseModel):
    confirm: str


def snapshot_backup(label):
    """สำรองฐานข้อมูลทั้งไฟล์ไว้ใน data/backups ก่อนการลบที่ย้อนกลับไม่ได้"""
    folder=DB_PATH.parent/'backups';folder.mkdir(parents=True,exist_ok=True)
    dest=folder/f'{label}-{datetime.now().strftime("%Y%m%d_%H%M%S")}.db'
    with sqlite3.connect(str(DB_PATH),timeout=20) as src, sqlite3.connect(str(dest)) as dst:
        src.backup(dst)
    return dest


@APP.post('/api/admin/audit/clear')
def audit_clear(request:Request,body:ClearAuditReq):
    a=need_admin(request)
    if body.confirm.strip()!='ลบทั้งหมด':raise HTTPException(400,'พิมพ์คำว่า “ลบทั้งหมด” เพื่อยืนยันการลบประวัติ')
    dest=snapshot_backup('before-clear-history')
    with db() as c:
        n=one(c,'SELECT COUNT(*) AS n FROM audit_logs')['n']
        c.execute('DELETE FROM audit_logs')
        audit(c,a['id'],'audit-cleared','audit_logs',{'deleted':n,'backup':dest.name})
    return {'ok':True,'deleted':n,'backup':dest.name}


# ---- ตราสัญลักษณ์เว็บ: ชื่อ คำโปรย สี และโลโก้ ------------------------------------------------
LOGO_TYPES={'image/png':b'\x89PNG','image/jpeg':b'\xff\xd8\xff','image/webp':b'RIFF','image/gif':b'GIF8'}
LOGO_MAX=300*1024


class BrandingReq(BaseModel):
    site_name: str
    site_tagline: str = ''
    brand_primary: str
    brand_dark: str
    brand_accent: str
    logo: str | None = None          # data:image/...;base64,... (ไม่ส่ง = คงโลโก้เดิม)
    remove_logo: bool = False
    institution: str | None = None   # ชื่อหน่วยงาน (ไม่ส่ง = คงเดิม)


def branding_out(c):
    sett={x['key']:x['value'] for x in rows(c,"SELECT key,value FROM settings WHERE key IN ('site_name','site_tagline','brand_primary','brand_dark','brand_accent','brand_logo_ver')")}
    out={k:sett.get(k) or v for k,v in BRAND_DEFAULTS.items()}
    out['logo']=f'/api/branding/logo?v={sett["brand_logo_ver"]}' if sett.get('brand_logo_ver') else None
    out['help_contact']=setting(c,'help_contact','')
    return out


@APP.get('/api/branding')
def branding():
    with db() as c:
        return branding_out(c)


@APP.get('/api/branding/logo')
def branding_logo():
    with db() as c:
        d=one(c,"SELECT value FROM settings WHERE key='brand_logo'");t=one(c,"SELECT value FROM settings WHERE key='brand_logo_type'")
    if not d or not d['value']:raise HTTPException(404,'ยังไม่มีโลโก้')
    return Response(base64.b64decode(d['value']),media_type=t['value'] if t and t['value'] in LOGO_TYPES else 'application/octet-stream')


@APP.post('/api/admin/branding')
def save_branding(request:Request,body:BrandingReq):
    a=need_admin(request)
    name=' '.join(body.site_name.split());tag=' '.join(body.site_tagline.split())
    if not 1<=len(name)<=60:raise HTTPException(400,'ชื่อเว็บต้องมี 1–60 ตัวอักษร')
    if len(tag)>80:raise HTTPException(400,'คำโปรยยาวได้ไม่เกิน 80 ตัวอักษร')
    colors={k:getattr(body,k).strip().lower() for k in ('brand_primary','brand_dark','brand_accent')}
    for v in colors.values():
        if not re.fullmatch(r'#[0-9a-f]{6}',v):raise HTTPException(400,'สีต้องอยู่ในรูปแบบ #RRGGBB')
    logo=None
    if body.logo:
        m=re.fullmatch(r'data:(image/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)',body.logo.strip())
        if not m:raise HTTPException(400,'โลโก้ต้องเป็นไฟล์ PNG, JPG, WEBP หรือ GIF')
        try:raw=base64.b64decode(m.group(2),validate=False)
        except ValueError:raise HTTPException(400,'อ่านไฟล์โลโก้ไม่ได้')
        if len(raw)>LOGO_MAX:raise HTTPException(400,'ไฟล์โลโก้ใหญ่เกิน 300 KB')
        if not raw.startswith(LOGO_TYPES[m.group(1)]):raise HTTPException(400,'เนื้อไฟล์ไม่ตรงกับชนิดรูปภาพ')
        logo=(m.group(1),base64.b64encode(raw).decode())
    with db() as c:
        put=lambda k,v:c.execute('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',(k,v))
        put('site_name',name);put('site_tagline',tag)
        if body.institution is not None:
            inst=' '.join(body.institution.split())
            if not 1<=len(inst)<=200:raise HTTPException(400,'ชื่อหน่วยงานต้องมี 1–200 ตัวอักษร')
            put('institution',inst)
        for k,v in colors.items():put(k,v)
        if logo:
            put('brand_logo_type',logo[0]);put('brand_logo',logo[1]);put('brand_logo_ver',str(int(time.time())))
        elif body.remove_logo:
            c.execute("DELETE FROM settings WHERE key IN ('brand_logo','brand_logo_type','brand_logo_ver')")
        audit(c,a['id'],'branding-save','settings',{'logo':'new' if logo else ('removed' if body.remove_logo else 'kept')})
        return branding_out(c)


# ---- ส่งผลการประเมินทั้งสาย (อาจารย์) · ปลดล็อก (ผู้ดูแล) ------------------------------------
def lines_for(c, a, offering_id):
    """สถานะรายสาย = รายวิชา × อาจารย์นิเทศ (นับเฉพาะนักศึกษาที่อาจารย์เป็นผู้นิเทศ)"""
    need_offering_access(c,a,offering_id)
    term,ee=overview_for(c,{'role':'admin','id':0},offering_id)   # นับทุกคนที่อาจารย์เป็นผู้นิเทศ ไม่ขึ้นกับสิทธิ์รายสาย
    if a['role']=='teacher':ee=[e for e in ee if e['advisor_id']==a['id']]
    sign={r['advisor_id']:r for r in rows(c,'SELECT * FROM line_signoffs WHERE offering_id=?',(offering_id,))}
    names={u['id']:u['display_name'] for u in rows(c,"SELECT id,display_name FROM users WHERE role IN ('teacher','admin')")}
    by={}
    for e in ee:
        v=e['evaluation']
        x=by.setdefault(e['advisor_id'],{'advisor_id':e['advisor_id'],'teacher_name':e['teacher_name'],'students':0,'complete':0,'tracks':set(),
                                         'started':0,'reviewed_items':0,'items_total':0,'evidence':0,'none':0,'last_updated':None})
        x['students']+=1;x['complete']+=1 if v['complete'] else 0;x['tracks'].add(e['track_name'])
        x['started']+=1 if v['status']!='not_started' else 0
        x['reviewed_items']+=v['reviewed'];x['items_total']+=v['items_count'];x['evidence']+=v['evidence'];x['none']+=v.get('none',0)
        if v['last_updated'] and (not x['last_updated'] or v['last_updated']>x['last_updated']):x['last_updated']=v['last_updated']
    out=[]
    for x in sorted(by.values(),key=lambda v:v['teacher_name']):
        r=sign.get(x['advisor_id'])
        out.append({**x,'tracks':sorted(x['tracks']),'submitted_at':r['submitted_at'] if r else None,
                    'submitted_by':names.get(r['submitted_by'],'') if r and r['submitted_by'] else '',
                    'unlock_reason':r['unlock_reason'] if r else '','unlock_requested_at':r['unlock_requested_at'] if r else None})
    return term,out


@APP.get('/api/lines')
def lines(request:Request,offering_id:int):
    a=actor_from_request(request,roles=['teacher','admin'])
    with db() as c:
        term,out=lines_for(c,a,offering_id)
    return {'offering_locked':bool(term['locked']),'lines':out}


class LineReq(BaseModel):
    offering_id: int
    advisor_id: int | None = None
    reason: str = ''


def line_target(c,a,body):
    adv=a['id'] if a['role']=='teacher' else body.advisor_id
    if not adv:raise HTTPException(400,'ต้องระบุอาจารย์นิเทศ')
    term,out=lines_for(c,a,body.offering_id)
    x=next((l for l in out if l['advisor_id']==adv),None)
    if not x:raise HTTPException(404,'ไม่พบสายนิเทศของอาจารย์ท่านนี้ในรายวิชา')
    return term,x


@APP.post('/api/lines/submit')
def line_submit(request:Request,body:LineReq):
    """ส่งผลทั้งสาย: ต้องยืนยันผลครบทุกคน แล้วสายจะถูกล็อก (อาจารย์และนักศึกษาแก้ไม่ได้) จนกว่าผู้ดูแลจะปลดล็อก"""
    a=actor_from_request(request,roles=['teacher','admin'])
    with db() as c:
        term,x=line_target(c,a,body)
        if term['locked']:raise HTTPException(409,'รายวิชา/ภาคเรียนนี้ปิดการแก้ไขแล้ว')
        if x['submitted_at']:raise HTTPException(409,'สายนี้ส่งผลแล้ว')
        if x['complete']<x['students']:
            raise HTTPException(400,f'ยังยืนยันผลไม่ครบ {x["students"]-x["complete"]} คน — ยืนยันผลให้ครบทุกเกณฑ์ของทุกคนก่อนส่งผลทั้งสาย')
        c.execute('''INSERT INTO line_signoffs(offering_id,advisor_id,submitted_at,submitted_by,unlock_reason,unlock_requested_at) VALUES(?,?,?,?,'',NULL)
                     ON CONFLICT(offering_id,advisor_id) DO UPDATE SET submitted_at=excluded.submitted_at,submitted_by=excluded.submitted_by,unlock_reason='',unlock_requested_at=NULL''',
                  (body.offering_id,x['advisor_id'],now(),a['id']))
        audit(c,a['id'],'line-submit',f'offering:{body.offering_id};advisor:{x["advisor_id"]}',{'students':x['students']})
    return {'ok':True}


@APP.post('/api/lines/unlock')
def line_unlock(request:Request,body:LineReq):
    a=need_admin(request)
    with db() as c:
        _,x=line_target(c,a,body)
        if not x['submitted_at']:raise HTTPException(409,'สายนี้ยังไม่ได้ส่งผล')
        c.execute('DELETE FROM line_signoffs WHERE offering_id=? AND advisor_id=?',(body.offering_id,x['advisor_id']))
        audit(c,a['id'],'line-unlock',f'offering:{body.offering_id};advisor:{x["advisor_id"]}',{'request':x['unlock_reason'],'note':' '.join(body.reason.split())[:300]})
    return {'ok':True}


@APP.post('/api/lines/request-unlock')
def line_request_unlock(request:Request,body:LineReq):
    a=actor_from_request(request,roles=['teacher'])
    reason=' '.join(body.reason.split())
    if not 3<=len(reason)<=300:raise HTTPException(400,'ระบุเหตุผลที่ขอปลดล็อก 3–300 ตัวอักษร เช่น นักศึกษาขอส่งงานเพิ่มเกณฑ์ 3.2')
    with db() as c:
        _,x=line_target(c,a,body)
        if not x['submitted_at']:raise HTTPException(409,'สายนี้ยังไม่ได้ส่งผล แก้ไขได้ตามปกติ')
        c.execute('UPDATE line_signoffs SET unlock_reason=?,unlock_requested_at=? WHERE offering_id=? AND advisor_id=?',(reason,now(),body.offering_id,a['id']))
        audit(c,a['id'],'line-unlock-request',f'offering:{body.offering_id};advisor:{a["id"]}',{'reason':reason})
    return {'ok':True}


# ---- ลืมรหัสผ่าน: คำขอช่วยเหลือ + ออกรหัสชั่วคราวรายบุคคล -----------------------------------
LEVEL_NAMES={5.0:'ดีมาก',4.0:'ดี',3.0:'พอใช้',2.0:'ควรปรับปรุง',1.0:'ต้องปรับปรุง',0.0:'ไม่ผ่าน'}
HELP_HITS={}
HELP_REPLY='รับคำขอแล้ว หากชื่อผู้ใช้ถูกต้อง ผู้ดูแลระบบจะออกรหัสชั่วคราวใหม่ให้ และติดต่อกลับตามช่องทางที่ระบุ'


class PasswordHelpReq(BaseModel):
    username: str
    contact: str = ''
    message: str = ''


@APP.post('/api/password-help')
def password_help(request:Request,body:PasswordHelpReq):
    """เปิดได้โดยไม่ต้องเข้าสู่ระบบ · ตอบเหมือนกันทุกกรณีเพื่อไม่บอกว่ามีชื่อผู้ใช้นี้หรือไม่ · จำกัดความถี่ต่อเครื่อง
    บัญชีผู้ดูแลไม่รับคำขอทางนี้ (กู้ด้วย manage.py reset-admin บนเซิร์ฟเวอร์)"""
    ip=request.client.host if request.client else '-'
    t=time.time()
    if len(HELP_HITS)>5000:HELP_HITS.clear()
    hits=[x for x in HELP_HITS.get(ip,[]) if t-x<900]
    if len(hits)>=5:raise HTTPException(429,'ส่งคำขอบ่อยเกินไป กรุณารอ 15 นาที หรือติดต่อผู้ดูแลระบบโดยตรง')
    HELP_HITS[ip]=hits+[t]
    username=body.username.strip()
    if not username or len(username)>100:raise HTTPException(400,'กรุณากรอกชื่อผู้ใช้ (รหัสนักศึกษา/รหัสอาจารย์)')
    contact=' '.join(body.contact.split())[:120];message=' '.join(body.message.split())[:300]
    with db() as c:
        u=one(c,'SELECT id,role,active FROM users WHERE username=?',(username,))
        if u and u['active'] and u['role'] in ('student','teacher'):
            old=one(c,"SELECT id FROM reset_requests WHERE user_id=? AND status='open'",(u['id'],))
            if old:c.execute('UPDATE reset_requests SET contact=?,message=?,created_at=? WHERE id=?',(contact,message,now(),old['id']))
            else:c.execute("INSERT INTO reset_requests(user_id,contact,message,status,created_at) VALUES(?,?,?,'open',?)",(u['id'],contact,message,now()))
            audit(c,None,'password-help-request',f'user:{username}',{'repeat':bool(old)})
    return {'ok':True,'message':HELP_REPLY}


def teacher_student_ids(c,teacher_id):
    return {x['student_id'] for x in rows(c,'''SELECT DISTINCT e.student_id FROM enrollments e
               JOIN teacher_tracks tt ON tt.track_id=e.track_id AND tt.teacher_id=e.advisor_id WHERE e.advisor_id=?''',(teacher_id,))}


def reset_target(c,a,user_id):
    """v4.11: ผู้ดูแลระบบเท่านั้นที่ออกรหัสชั่วคราวได้ (ทุกบัญชีนักศึกษา/อาจารย์) · บัญชีผู้ดูแลกู้ทางเซิร์ฟเวอร์เท่านั้น"""
    u=one(c,'SELECT id,username,display_name,role,active FROM users WHERE id=?',(user_id,))
    if not u or not u['active']:raise HTTPException(404,'ไม่พบบัญชีที่ใช้งานอยู่')
    if u['role']=='admin':raise HTTPException(400,'บัญชีผู้ดูแลกู้ได้ด้วยคำสั่ง python manage.py reset-admin บนเครื่องเซิร์ฟเวอร์เท่านั้น')
    if a['role']!='admin':raise HTTPException(403,'การออกรหัสผ่านใหม่ทำได้เฉพาะผู้ดูแลระบบ')
    return u


def reset_rows(c,a):
    rs=rows(c,'''SELECT r.id,r.user_id,r.contact,r.message,r.created_at,u.username,u.display_name,u.role
                 FROM reset_requests r JOIN users u ON u.id=r.user_id WHERE r.status='open' AND u.active=1 ORDER BY r.created_at DESC''')
    if a['role']=='teacher':
        mine=teacher_student_ids(c,a['id']);rs=[r for r in rs if r['role']=='student' and r['user_id'] in mine]
    for r in rs:
        e=one(c,'''SELECT tr.name AS track_name,t.display_name AS teacher_name FROM enrollments e JOIN tracks tr ON tr.id=e.track_id
                   JOIN users t ON t.id=e.advisor_id WHERE e.student_id=? ORDER BY e.id DESC LIMIT 1''',(r['user_id'],)) if r['role']=='student' else None
        r['track_name']=e['track_name'] if e else '';r['teacher_name']=e['teacher_name'] if e else ''
    return rs


@APP.get('/api/password-requests')
def password_requests(request:Request):
    a=need_admin(request)
    with db() as c:
        return {'requests':reset_rows(c,a),'help_contact':setting(c,'help_contact','')}


class ResetReq(BaseModel):
    user_id: int


@APP.post('/api/password-reset')
def password_reset(request:Request,body:ResetReq):
    """ออกรหัสชั่วคราวใหม่ให้ 1 บัญชี (แทนรหัสเดิม · บังคับเปลี่ยนเมื่อเข้าครั้งแรก · ออกจากระบบทุกอุปกรณ์ · ปิดคำขอที่ค้าง)"""
    a=need_admin(request)
    with db() as c:
        u=reset_target(c,a,body.user_id)
    pwd=random_password();h=pw_hash(pwd)
    with db() as c:
        u=reset_target(c,a,body.user_id)
        c.execute('UPDATE users SET password_hash=?,must_change=1,fails=0,locked_until=0 WHERE id=?',(h,u['id']))
        c.execute('DELETE FROM sessions WHERE user_id=?',(u['id'],))
        c.execute("UPDATE reset_requests SET status='done',contact='',message='',handled_by=?,handled_at=? WHERE user_id=? AND status='open'",(a['id'],now(),u['id']))
        e=one(c,'''SELECT tr.name AS track_name,t.display_name AS teacher_name,sc.name AS school_name FROM enrollments e JOIN tracks tr ON tr.id=e.track_id
                   JOIN users t ON t.id=e.advisor_id LEFT JOIN schools sc ON sc.id=e.school_id WHERE e.student_id=? ORDER BY e.id DESC LIMIT 1''',(u['id'],)) if u['role']=='student' else None
        audit(c,a['id'],'password-reset',f'user:{u["username"]}',{'by':a['role']})
    return {'ok':True,'credentials':[{'username':u['username'],'display_name':u['display_name'],'password':pwd,'role':u['role'],
            'track':e['track_name'] if e else '','teacher':e['teacher_name'] if e else '','school':(e['school_name'] or '') if e else ''}]}


@APP.post('/api/password-requests/{rid}/dismiss')
def password_request_dismiss(request:Request,rid:int):
    a=need_admin(request)
    with db() as c:
        r=one(c,"SELECT id,user_id FROM reset_requests WHERE id=? AND status='open'",(rid,))
        if not r:raise HTTPException(404,'ไม่พบคำขอที่ยังเปิดอยู่')
        u=reset_target(c,a,r['user_id'])
        c.execute("UPDATE reset_requests SET status='dismissed',contact='',message='',handled_by=?,handled_at=? WHERE id=?",(a['id'],now(),rid))
        audit(c,a['id'],'password-help-dismiss',f'user:{u["username"]}')
    return {'ok':True}


class HelpContactReq(BaseModel):
    text: str = ''


@APP.put('/api/admin/help-contact')
def help_contact_save(request:Request,body:HelpContactReq):
    a=need_admin(request)
    text=' '.join(body.text.split())
    if len(text)>300:raise HTTPException(400,'ข้อความติดต่อยาวได้ไม่เกิน 300 ตัวอักษร')
    with db() as c:
        c.execute('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',('help_contact',text))
        audit(c,a['id'],'help-contact-save','settings')
    return {'ok':True,'help_contact':text}


# ---- คำถามที่พบบ่อยในหน้าคู่มือ (ผู้ดูแลเพิ่ม แก้ ลบ เรียงลำดับ และเลือกผู้เห็นได้) ----
FAQ_ROLES=('student','teacher','admin')
FAQ_MAX_ITEMS=60


class FaqItem(BaseModel):
    q: str = ''
    a: str = ''
    roles: list[str] = []


class FaqReq(BaseModel):
    items: list[FaqItem] | None = None   # None = กลับไปใช้ชุดเริ่มต้นของระบบ


def faq_for_role(value, role):
    """ค่าที่ส่งให้ผู้ที่ไม่ใช่ผู้ดูแล: เฉพาะข้อที่เลือกให้บทบาทนั้นเห็น"""
    try:
        d=json.loads(value or '')
        items=[{'q':x['q'],'a':x['a'],'roles':[role]} for x in d.get('items',[]) if role in x.get('roles',[])]
    except (ValueError,TypeError,KeyError,AttributeError):
        return None
    return j({'items':items})


@APP.put('/api/admin/faq')
def faq_save(request:Request,body:FaqReq):
    a=need_admin(request)
    with db() as c:
        if body.items is None:
            c.execute("DELETE FROM settings WHERE key='guide_faq'")
            audit(c,a['id'],'faq-reset','settings')
            return {'ok':True,'guide_faq':None}
        if len(body.items)>FAQ_MAX_ITEMS:raise HTTPException(400,f'คำถามที่พบบ่อยมีได้ไม่เกิน {FAQ_MAX_ITEMS} ข้อ')
        out=[]
        for n,x in enumerate(body.items,1):
            q=' '.join(x.q.split())
            ans='\n'.join(line.rstrip() for line in x.a.replace('\r\n','\n').replace('\r','\n').strip().split('\n'))
            ans=re.sub(r'\n{3,}','\n\n',ans)
            if not q or not ans:raise HTTPException(400,f'ข้อ {n}: ต้องมีทั้งคำถามและคำตอบ')
            if len(q)>200:raise HTTPException(400,f'ข้อ {n}: คำถามยาวได้ไม่เกิน 200 ตัวอักษร')
            if len(ans)>3000:raise HTTPException(400,f'ข้อ {n}: คำตอบยาวได้ไม่เกิน 3,000 ตัวอักษร')
            roles=[r for r in FAQ_ROLES if r in set(x.roles)]
            if not roles:raise HTTPException(400,f'ข้อ {n}: เลือกผู้ที่เห็นคำถามนี้อย่างน้อย 1 กลุ่ม')
            out.append({'q':q,'a':ans,'roles':roles})
        value=j({'items':out,'updated_at':now(),'updated_by':a['display_name']})
        c.execute('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',('guide_faq',value))
        audit(c,a['id'],'faq-save','settings',{'items':len(out)})
    return {'ok':True,'guide_faq':value}


# ---- Reports --------------------------------------------------------------
def report_table(c, offering_id, actor):
    need_offering_access(c,actor,offering_id)
    term,ee=overview_for(c,actor,offering_id)
    return term,ee


def pdf_from_html(html):
    from weasyprint import HTML
    return HTML(string=html,base_url=str(ROOT)).write_pdf()


def report_response(html,filename):
    """ส่ง PDF เมื่อเครื่องมี WeasyPrint พร้อมใช้ (Docker/Linux); หากไม่มีไลบรารีระบบ (เช่น Windows ที่ไม่ได้ติดตั้ง GTK)
    จะส่งรายงานฉบับพิมพ์เป็น HTML ให้สั่งพิมพ์/บันทึกเป็น PDF จากเบราว์เซอร์แทน และระบุไว้ชัดเจนในหน้ารายงาน"""
    try:
        p=pdf_from_html(html)
    except (ImportError,OSError):
        note='<div class="printnote">เครื่องนี้ยังสร้างไฟล์ PDF โดยตรงไม่ได้ (ไม่มีไลบรารี WeasyPrint/Pango) — กด Ctrl+P แล้วเลือก “บันทึกเป็น PDF” เพื่อพิมพ์รายงานฉบับนี้</div>'
        return Response(html.replace('<body>','<body>'+note,1),media_type='text/html; charset=utf-8',headers={'X-Report-Fallback':'html'})
    return Response(p,media_type='application/pdf',headers={'Content-Disposition':f'attachment; filename="{filename}"'})


def report_css():
    return '''@page{size:A4;margin:19mm 16mm 17mm}body{font-family:"Noto Sans Thai","Sarabun","Leelawadee UI","Tahoma",sans-serif;color:#18314c;font-size:10px;line-height:1.5}h1{font-size:21px;margin:0}h2{font-size:15px;color:#154b9f;margin:18px 0 8px}.meta{color:#66788e;font-size:9px;margin-bottom:15px}.head{border-bottom:3px solid #1e65b2;padding-bottom:12px;margin-bottom:14px}.tag{color:#087f71;font-weight:bold}.kpi{display:inline-block;margin-right:20px;font-size:11px;padding:6px 0}table{width:100%;border-collapse:collapse}th{background:#edf3fb;color:#254a75;text-align:left}td,th{border:1px solid #dce6f0;padding:6px 7px;vertical-align:top}tr{break-inside:avoid}small{color:#66788e} .stamp{margin-top:22px;color:#5d7187} .n{white-space:nowrap;text-align:right} .ok{color:#047857} .warn{color:#bd6b10} .printnote{background:#fff7e6;border:1px solid #f0c36d;padding:8px 10px;margin-bottom:12px;font-size:11px} @media print{.printnote{display:none}}'''


def html_doc(title,body):
    return f'<!doctype html><html lang="th"><head><meta charset="utf-8"><style>{report_css()}</style></head><body><div class="head"><h1>∑ MathScope · {hesc(title)}</h1><div class="meta">รายงานจากระบบนิเทศและประเมินนักศึกษา · วันที่จัดทำ {hesc(datetime.now().strftime("%d/%m/%Y %H:%M"))}</div></div>{body}<div class="stamp">หมายเหตุ: ระดับคะแนนและผลประเมินเป็นไปตามเกณฑ์ของรายวิชาและภาคเรียนที่ระบุในรายงาน</div></body></html>'


@APP.get('/api/pdf/student/{eid}')
def pdf_student(request:Request,eid:int):
    a=actor_from_request(request)
    with db() as c:
        e=get_enrollment(c,eid,a)
        term=get_offering(c,e['offering_id'])
        ev=evaluate(c,eid,term)
        if a['role']=='student' and results_hidden(c):
            raise HTTPException(403,'ผลคะแนนและเกรดเปิดให้เฉพาะอาจารย์นิเทศในสายและผู้ดูแลระบบ')
        if a['role']=='student' and not ev['complete']:
            raise HTTPException(403,'นักศึกษาดาวน์โหลดผลคะแนนได้หลังประเมินครบแล้ว')
        rubric={str(it['id']):it for it in term['rubric']['items']}
        table=''.join(f'<tr><td>{hesc(it["id"])} · {hesc(rubric[it["id"]]["name"])}</td><td class="n">{it["score"]:g}</td><td class="n">{rubric[it["id"]]["max"]:g}</td><td>{"ตรวจครบ" if it["reviewed"] else "รอตรวจ"}{(" · ระดับ "+hesc(str(it["level"]["score"]))+" "+hesc(it["level"]["label"])) if it.get("level") else ""}</td></tr>' for it in ev['items'])
        proof=''.join(f'<tr><td>{hesc(it["id"])}</td><td>{"<a href='"+hesc(it["evidence"]["url"],quote=True)+"'>"+hesc(it["evidence"]["url"][:95])+"</a>" if it["evidence"] and it["evidence"]["url"] else "นักศึกษาแจ้งว่าไม่มีหลักฐาน" if it["evidence"] else "—"}</td><td>{hesc(it["note"] or "—")}</td></tr>' for it in ev['items'] if it['evidence'] or it['note'])
        body=f'''<div><strong>นักศึกษา:</strong> {hesc(e['student_name'])} ({hesc(e['sid'])})<br>
           <strong>สายนิเทศ:</strong> {hesc(e['track_name'])} · <strong>อาจารย์:</strong> {hesc(e['teacher_name'])}<br>
           <strong>โรงเรียน:</strong> {hesc(e['school_name'] or 'ยังไม่กำหนด')}<br>
           <strong>รายวิชา:</strong> {hesc((term['course_code']+' ' if term['course_code'] else '')+term['course_name'])}<br>
           <strong>ภาคเรียน:</strong> {hesc(term['term_title'])}</div>
           <div class="kpi">คะแนนรวม <strong>{ev['score']:g}/100</strong></div>
           <div class="kpi">เกรด <strong>{hesc(ev['grade']) if ev['complete'] else 'ยังไม่สรุป'}</strong></div>
           <div class="kpi">สถานะ <strong>{'ประเมินครบ' if ev['complete'] else 'อยู่ระหว่างประเมิน'}</strong></div>
           <h2>สรุปคะแนนรายเกณฑ์</h2><table><thead><tr><th>เกณฑ์ย่อย</th><th>ได้</th><th>เต็ม</th><th>สถานะ</th></tr></thead><tbody>{table}</tbody></table>
           {f'<h2>หลักฐานและความเห็นผู้ประเมิน</h2><table><thead><tr><th>เกณฑ์</th><th>ลิงก์</th><th>ข้อเสนอแนะ</th></tr></thead><tbody>{proof}</tbody></table>' if proof else ''}''' 
    return report_response(html_doc('รายงานผลการประเมินรายบุคคล',body),f'MathScope_student_{eid}.pdf')


@APP.get('/api/pdf/summary/{offering_id}')
def pdf_summary(request:Request,offering_id:int):
    term_id=offering_id
    a=actor_from_request(request,roles=['teacher','admin'])
    with db() as c:
        term,ee=report_table(c,term_id,a)
        n=len(ee)
        done=sum(1 for e in ee if e['evaluation']['complete'])
        avg=round(sum(e['evaluation']['score'] for e in ee if e['evaluation']['complete'])/done,2) if done else None
        table=''.join(f'<tr><td>{hesc(e["sid"])}</td><td>{hesc(e["student_name"])}</td><td>{hesc(e["track_name"])}</td><td>{hesc(e["teacher_name"])}</td><td class="n">{e["evaluation"]["score"]:g}</td><td>{hesc(e["evaluation"]["grade"]) if e["evaluation"]["complete"] else "—"}</td><td>{"ครบ" if e["evaluation"]["complete"] else "กำลังตรวจ" if e["evaluation"]["status"]=="in_progress" else "ยังไม่ตรวจ"}</td></tr>' for e in ee)
        body=f'''<div><strong>รายวิชา:</strong> {hesc((term['course_code']+' ' if term['course_code'] else '')+term['course_name'])} · <strong>ภาคเรียน:</strong> {hesc(term['term_title'])} · <strong>ขอบเขต:</strong> {"ข้อมูลทั้งหมด" if a['role']=='admin' else 'เฉพาะนักศึกษาที่รับผิดชอบ'}</div>
        <div class="kpi">นักศึกษา <strong>{n}</strong></div><div class="kpi">ประเมินครบ <strong>{done}</strong></div><div class="kpi">รอตรวจ/กำลังตรวจ <strong>{n-done}</strong></div><div class="kpi">คะแนนเฉลี่ยผู้ประเมินครบ <strong>{avg if avg is not None else '—'}</strong></div>
        <h2>สรุปผลการประเมิน</h2><table><thead><tr><th>รหัส</th><th>ชื่อ-สกุล</th><th>สายนิเทศ</th><th>อาจารย์</th><th>คะแนน*</th><th>เกรด</th><th>สถานะ</th></tr></thead><tbody>{table or '<tr><td colspan="7">ไม่มีข้อมูล</td></tr>'}</tbody></table><p><small>* คะแนนของรายการยังไม่ประเมินเป็นคะแนนชั่วคราว และไม่ถือเป็นผลตัดเกรด</small></p>'''
    return report_response(html_doc('รายงานภาพรวมการประเมิน',body),f'MathScope_summary_{term_id}.pdf')


EXPORT_HEAD=['ภาคเรียน','รายวิชา','รหัสนักศึกษา','ชื่อนักศึกษา','สายนิเทศ','อาจารย์นิเทศ','โรงเรียน','จังหวัด','สถานะ','ตรวจแล้ว','คะแนน','เกรด','วันที่ปรับปรุง']


def safe_csv(v):
    s=str(v if v is not None else '')
    return "'"+s if s.lstrip().startswith(('=','+','-','@')) else s


def export_rows(term,ee):
    course=(term['course_code']+' ' if term['course_code'] else '')+term['course_name']
    for e in ee:
        ev=e['evaluation']
        yield [safe_csv(x) for x in [term['term_title'],course,e['sid'],e['student_name'],e['track_name'],e['teacher_name'],e['school_name'],e['province'],ev['status'],f'{ev["reviewed"]}/{ev["items_count"]}',ev['score'],ev['grade'] if ev['complete'] else '',ev['last_updated']]]


def csv_response(lines,filename):
    out=io.StringIO()
    writer=csv.writer(out)
    writer.writerow(EXPORT_HEAD)
    for line in lines:writer.writerow(line)
    return Response('﻿'+out.getvalue(),media_type='text/csv; charset=utf-8',headers={'Content-Disposition':f'attachment; filename="{filename}"'})


@APP.get('/api/export/term/{term_id}')
def csv_export_term(request:Request,term_id:int):
    """ผู้ดูแล: ส่งออกทุกรายวิชาของภาคเรียนในไฟล์เดียว"""
    a=need_admin(request)
    lines=[]
    with db() as c:
        get_term(c,term_id)
        for o in rows(c,'SELECT id FROM offerings WHERE term_id=? ORDER BY id',(term_id,)):
            term,ee=overview_for(c,a,o['id'])
            lines.extend(export_rows(term,ee))
    return csv_response(lines,f'MathScope_term_{term_id}_all_courses.csv')


@APP.get('/api/export/{offering_id}')
def csv_export(request:Request,offering_id:int):
    a=actor_from_request(request,roles=['teacher','admin'])
    with db() as c:
        term,ee=report_table(c,offering_id,a)
    return csv_response(list(export_rows(term,ee)),f'MathScope_scores_{offering_id}.csv')


# ---- v4.11 ปรับรายชื่อระหว่างภาคเรียน (ผู้ดูแล) ----------------------------------------------
class TransferReq(BaseModel):
    offering_id: int
    enrollment_ids: list[int]
    advisor_id: int
    track_id: int | None = None     # None = คงสายเดิมของนักศึกษาแต่ละคน


@APP.post('/api/admin/transfer')
def transfer_students(request:Request,body:TransferReq):
    """ย้ายนักศึกษาไปอาจารย์นิเทศ/สายอื่นในรายวิชาเดียวกัน โดยคงหลักฐานและผลประเมินเดิมไว้ทั้งหมด
    · เพิ่มสิทธิ์สายให้อาจารย์ปลายทางอัตโนมัติ · ถ้าสายของอาจารย์ปลายทางส่งผลแล้ว ระบบเปิดสายนั้นให้ยืนยันใหม่"""
    a=need_admin(request)
    ids=sorted(set(int(x) for x in body.enrollment_ids))
    if not ids or len(ids)>1000:raise HTTPException(400,'เลือกนักศึกษาที่จะย้ายอย่างน้อย 1 คน')
    with db() as c:
        ensure_offering_edit(c,body.offering_id)
        t=ensure_teacher(c,body.advisor_id)
        if not t['active']:raise HTTPException(400,'อาจารย์ปลายทางถูกปิดบัญชีอยู่ เปิดใช้งานก่อนย้ายนักศึกษา')
        if body.track_id:ensure_track(c,body.track_id,body.offering_id)
        ph=','.join('?'*len(ids))
        ee=rows(c,f'SELECT * FROM enrollments WHERE offering_id=? AND id IN ({ph})',(body.offering_id,*ids))
        if len(ee)!=len(ids):raise HTTPException(404,'ไม่พบนักศึกษาบางคนในรายวิชานี้ (อาจถูกย้ายหรือถอนไปแล้ว) กรุณาโหลดหน้าใหม่')
        moved=[];added=set();sources=set()
        for e in ee:
            tid=body.track_id or e['track_id']
            if not one(c,'SELECT 1 AS x FROM teacher_tracks WHERE teacher_id=? AND track_id=?',(body.advisor_id,tid)):
                c.execute('INSERT INTO teacher_tracks(teacher_id,track_id) VALUES(?,?)',(body.advisor_id,tid));added.add(tid)
            if e['advisor_id']==body.advisor_id and e['track_id']==tid:continue
            c.execute('UPDATE enrollments SET advisor_id=?,track_id=? WHERE id=?',(body.advisor_id,tid,e['id']))
            moved.append({'eid':e['id'],'from_advisor':e['advisor_id'],'from_track':e['track_id']});sources.add(e['advisor_id'])
        reopened=False
        if moved and line_signoff(c,body.offering_id,body.advisor_id):
            c.execute('DELETE FROM line_signoffs WHERE offering_id=? AND advisor_id=?',(body.offering_id,body.advisor_id));reopened=True
        for adv in sources:   # สายต้นทางที่ไม่เหลือนักศึกษา ไม่ต้องค้างสถานะ “ส่งผลแล้ว”
            if not one(c,'SELECT 1 AS x FROM enrollments WHERE offering_id=? AND advisor_id=?',(body.offering_id,adv)):
                c.execute('DELETE FROM line_signoffs WHERE offering_id=? AND advisor_id=?',(body.offering_id,adv))
        audit(c,a['id'],'enrollment-transfer',f'offering:{body.offering_id}',
              {'to_advisor':body.advisor_id,'track':body.track_id,'moved':moved,'tracks_added':sorted(added),'line_reopened':reopened})
    return {'ok':True,'moved':len(moved),'tracks_added':len(added),'line_reopened':reopened,'teacher':t['display_name']}


class WithdrawReq(BaseModel):
    enrollment_id: int
    confirm: str = ''
    close_account: bool = False     # ปิดบัญชีนักศึกษาด้วย (เฉพาะเมื่อไม่มีรายวิชาอื่นที่ยังลงไว้)


@APP.post('/api/admin/withdraw')
def withdraw_student(request:Request,body:WithdrawReq):
    """ถอนนักศึกษาออกจากรายวิชา (เช่น ถอนรายวิชาระหว่างภาค) พร้อมลบหลักฐาน/ผลประเมินของรายวิชานี้
    · สำรองฐานข้อมูลทั้งไฟล์ก่อนลบ และเก็บสำเนาข้อมูลที่ลบไว้ในประวัติการใช้งาน"""
    a=need_admin(request)
    if body.confirm.strip()!='ถอนรายชื่อ':raise HTTPException(400,'พิมพ์คำว่า “ถอนรายชื่อ” เพื่อยืนยัน')
    with db() as c:
        e=one(c,'''SELECT e.*,s.username,s.display_name FROM enrollments e JOIN users s ON s.id=e.student_id WHERE e.id=?''',(body.enrollment_id,))
        if not e:raise HTTPException(404,'ไม่พบรายชื่อนี้ในรายวิชา (อาจถูกถอนไปแล้ว)')
        ensure_offering_edit(c,e['offering_id'])
    dest=snapshot_backup('before-withdraw')
    with db() as c:
        rv=rows(c,'SELECT rubric_id,checks_json,reviewed,note,assessor_id,updated_at FROM reviews WHERE enrollment_id=?',(body.enrollment_id,))
        ev=rows(c,'SELECT rubric_id,url,note,updated_at,no_evidence FROM evidence WHERE enrollment_id=?',(body.enrollment_id,))
        c.execute('DELETE FROM reviews WHERE enrollment_id=?',(body.enrollment_id,))
        c.execute('DELETE FROM evidence WHERE enrollment_id=?',(body.enrollment_id,))
        c.execute('DELETE FROM enrollments WHERE id=?',(body.enrollment_id,))
        closed=False
        if body.close_account and not one(c,'SELECT 1 AS x FROM enrollments WHERE student_id=?',(e['student_id'],)):
            c.execute('UPDATE users SET active=0 WHERE id=?',(e['student_id'],))
            c.execute('DELETE FROM sessions WHERE user_id=?',(e['student_id'],));closed=True
        audit(c,a['id'],'enrollment-withdraw',f'user:{e["username"]}',
              {'offering':e['offering_id'],'student':e['display_name'],'advisor':e['advisor_id'],'track':e['track_id'],
               'school':e['school_id'],'backup':dest.name,'account_closed':closed,'reviews':rv,'evidence':ev})
    return {'ok':True,'backup':dest.name,'reviews':len(rv),'evidence':len(ev),'account_closed':closed}


# ---- v4.11 ดาวน์โหลดข้อมูลทั้งหมด (ผู้ดูแล) — กันไว้เผื่อระบบมีปัญหา -------------------------------
def db_snapshot_bytes():
    with sqlite3.connect(str(DB_PATH),timeout=20) as source:
        target=sqlite3.connect(':memory:')
        try:
            source.backup(target)
            return target.serialize()
        finally:
            target.close()


def table_csv(head,lines):
    out=io.StringIO();w=csv.writer(out);w.writerow(head)
    for line in lines:w.writerow([safe_csv(v) for v in line])
    return '﻿'+out.getvalue()


@APP.get('/api/admin/export-all')
def export_all(request:Request):
    """ZIP เดียว: ไฟล์ฐานข้อมูล (กู้คืนระบบได้ทั้งหมด) + CSV ทุกรายวิชาทุกภาคเรียน + รายชื่อผู้ใช้ (ไม่มีรหัสผ่าน)
    + โรงเรียน + สถานะรายสาย + ประวัติการใช้งาน + เกณฑ์ (JSON) และไฟล์อธิบาย"""
    import zipfile
    a=need_admin(request)
    stamp=datetime.now(TH_TZ).strftime('%Y%m%d_%H%M')
    buf=io.BytesIO();index=[]
    with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr(f'database/MathScope_backup_{stamp}.db',db_snapshot_bytes())
        with db() as c:
            offs=rows(c,'''SELECT o.id,o.locked,t.title AS term_title,t.year,t.semester,co.code,co.name
                           FROM offerings o JOIN terms t ON t.id=o.term_id JOIN courses co ON co.id=o.course_id
                           ORDER BY t.year DESC,t.semester DESC,co.code,co.name''')
            for o in offs:
                folder=f'courses/offering_{o["id"]:03d}'
                term,ee=overview_for(c,a,o['id'])
                z.writestr(f'{folder}/1_scores_grades.csv',table_csv(EXPORT_HEAD,export_rows(term,ee)))
                off,d=submissions_for(c,a,o['id'])
                z.writestr(f'{folder}/2_submissions_evidence_links.csv','﻿'+submissions_csv_text(off,d))
                _,ls=lines_for(c,a,o['id'])
                z.writestr(f'{folder}/3_line_signoff.csv',table_csv(
                    ['อาจารย์นิเทศ','สายนิเทศ','นักศึกษา (คน)','ยืนยันผลครบ (คน)','เริ่มประเมินแล้ว (คน)','ยืนยันแล้ว (เกณฑ์)','เกณฑ์ทั้งหมด','ส่งผลทั้งสายเมื่อ','ส่งโดย','คำขอปลดล็อก'],
                    [[l['teacher_name'],', '.join(l['tracks']),l['students'],l['complete'],l['started'],l['reviewed_items'],l['items_total'],
                      th_time(l['submitted_at']),l['submitted_by'],l['unlock_reason'] if l['unlock_requested_at'] else ''] for l in ls]))
                z.writestr(f'{folder}/4_rubric_grades.json',json.dumps({'rubric':term['rubric'],'grades':term['grades']},ensure_ascii=False,indent=1))
                index.append(f'{folder}  =  {o["term_title"]} · {(o["code"]+" ") if o["code"] else ""}{o["name"]}  (นักศึกษา {len(ee)} คน{" · ล็อกแล้ว" if o["locked"] else ""})')
            z.writestr('people/users_no_passwords.csv',table_csv(['ชื่อผู้ใช้','ชื่อ-สกุล','บทบาท','สถานะบัญชี','ตั้งรหัสเองแล้ว','สร้างเมื่อ'],
                [[u['username'],u['display_name'],{'admin':'ผู้ดูแลระบบ','teacher':'อาจารย์นิเทศ','student':'นักศึกษา'}.get(u['role'],u['role']),
                  'ใช้งาน' if u['active'] else 'ปิดบัญชี','ใช่' if not u['must_change'] else 'ยังไม่ตั้ง',th_time(u['created_at'])]
                 for u in rows(c,'SELECT username,display_name,role,active,must_change,created_at FROM users ORDER BY role,display_name')]))
            z.writestr('people/schools.csv',table_csv(['รหัสโรงเรียน','ชื่อโรงเรียน','ตำบล','อำเภอ','จังหวัด','สังกัด','ละติจูด','ลองจิจูด','ระยะทางถนน (กม.)','ลิงก์แผนที่'],
                [[s['school_code'],s['name'],s['subdistrict'],s['district'],s['province'],s['affiliation'],s['latitude'],s['longitude'],s['road_km'],s['map_url']]
                 for s in rows(c,'SELECT * FROM schools ORDER BY province,name')]))
            z.writestr('history/audit_log.csv',table_csv(['เวลา (ไทย)','ผู้กระทำ','รายการ','เป้าหมาย','รายละเอียด'],
                [[th_time(x['at']),x['actor'] or 'ระบบ',x['action'],x['target'],x['detail']] for x in rows(c,
                 'SELECT a.at,a.action,a.target,a.detail,u.display_name AS actor FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id')]))
            audit(c,a['id'],'export-all','system',{'offerings':len(offs)})
        z.writestr('README_TH.txt','﻿'+'\r\n'.join([
            'MathScope · ข้อมูลทั้งหมด ณ '+datetime.now(TH_TZ).strftime('%d/%m/%Y %H:%M')+' (เวลาประเทศไทย)','',
            'database/  ไฟล์ฐานข้อมูลทั้งระบบ ใช้กู้คืนได้ทุกอย่าง (ผู้ใช้ รหัสผ่านแบบเข้ารหัส หลักฐาน ผลประเมิน การตั้งค่า โลโก้)',
            '           กู้คืน: ปิดโปรแกรม MathScope แล้วรัน  python manage.py restore database/<ชื่อไฟล์>.db  แล้วเปิดโปรแกรมใหม่',
            'courses/   แยกโฟลเดอร์ต่อ “รายวิชาในภาคเรียน” (เปิดด้วย Excel ได้)',
            '           1_scores_grades.csv            คะแนนและเกรดรายบุคคล',
            '           2_submissions_evidence_links.csv  วันเวลาส่ง ลิงก์หลักฐาน และผลตรวจรายเกณฑ์',
            '           3_line_signoff.csv             สถานะการส่งผลรายสายนิเทศ',
            '           4_rubric_grades.json           เกณฑ์การประเมินและช่วงเกรดที่ใช้',
            'people/    รายชื่อผู้ใช้ (ไม่มีรหัสผ่าน) และโรงเรียน',
            'history/   ประวัติการใช้งานทั้งหมด','',
            'รายวิชาในไฟล์นี้:',*index,'',
            'ไฟล์นี้มีข้อมูลส่วนบุคคลของนักศึกษา เก็บในที่ปลอดภัย ไม่ส่งต่อหรือโพสต์ในกลุ่ม']))
    return Response(buf.getvalue(),media_type='application/zip',headers={
        'Content-Disposition':f'attachment; filename="MathScope_all_data_{stamp}.zip"','Cache-Control':'no-store'})


@APP.exception_handler(sqlite3.IntegrityError)
async def sql_error(request:Request,exc):
    return JSONResponse({'detail':'ข้อมูลซ้ำ หรือมีข้อมูลที่อ้างอิงอยู่ กรุณาตรวจสอบก่อนบันทึก'},status_code=409)


if __name__=='__main__':
    import uvicorn
    uvicorn.run(APP,host='127.0.0.1',port=8765)
