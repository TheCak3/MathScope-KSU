# MathScope KSU v4 · อิมเมจสำหรับเซิร์ฟเวอร์ Linux
# ใช้คู่กับ docker-compose.yml (มี Caddy ทำ HTTPS) หรือ docker-compose.proxy.yml (อยู่หลัง reverse proxy ของมหาวิทยาลัย)
# วิธีติดตั้ง: DEPLOY_TH.md
FROM python:3.12-slim-bookworm

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app

# ไลบรารีที่ WeasyPrint ใช้สร้าง PDF + ฟอนต์ไทย (Noto Sans Thai อยู่ใน fonts-noto-core) + ข้อมูลเขตเวลา
RUN apt-get update && apt-get install -y --no-install-recommends \
      libpango-1.0-0 libpangoft2-1.0-0 libpangocairo-1.0-0 libharfbuzz0b libharfbuzz-subset0 \
      fonts-noto-core fonts-thai-tlwg tzdata \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install -r requirements.txt

COPY app.py run.py manage.py ./
COPY static ./static
COPY assets ./assets
COPY docker/entrypoint.sh docker/backup-loop.sh /usr/local/bin/

# - ตัด \r ออกเผื่อไฟล์ถูกคัดลอกผ่าน Windows และตั้งสิทธิ์รันในอิมเมจ (ไม่พึ่งสิทธิ์ไฟล์จากเครื่องต้นทาง)
# - โปรแกรมทำงานด้วยผู้ใช้ mathscope (uid 10001) ไม่ใช่ root · โค้ดเป็นของ root (แก้ไม่ได้จากตัวโปรแกรม)
#   เขียนได้เฉพาะ /app/data (ข้อมูล เมานต์จากเครื่องเซิร์ฟเวอร์) และ /app/.cache (แคชฟอนต์)
RUN sed -i 's/\r$//' /usr/local/bin/entrypoint.sh /usr/local/bin/backup-loop.sh \
    && chmod 755 /usr/local/bin/entrypoint.sh /usr/local/bin/backup-loop.sh \
    && groupadd --system --gid 10001 mathscope \
    && useradd --system --uid 10001 --gid 10001 --home-dir /app --no-create-home mathscope \
    && mkdir -p /app/data /app/.cache \
    && chown mathscope:mathscope /app/data /app/.cache

# เขตเวลาไทย: ชื่อไฟล์สำรองและล็อกความปลอดภัยใช้เวลาเดียวกับที่ผู้ดูแลเห็น
ENV HOME=/app TZ=Asia/Bangkok \
    MATHSCOPE_HOST=0.0.0.0 MATHSCOPE_PORT=8765 MATHSCOPE_DB=/app/data/mathscope.db
EXPOSE 8765

# /api/health ไม่ต้องเข้าสู่ระบบและผ่านด่านกันบอทเสมอ · docker-compose ต้องมี 127.0.0.1 ใน MATHSCOPE_ALLOWED_HOSTS
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=4).status==200 else 1)"

# entrypoint เริ่มด้วย root เพื่อทำให้โฟลเดอร์ข้อมูลเขียนได้ แล้วสลับเป็นผู้ใช้ mathscope ก่อนรันโปรแกรม
ENTRYPOINT ["entrypoint.sh"]
CMD ["python", "run.py"]
