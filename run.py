import os
import uvicorn
from app import APP

if __name__ == '__main__':
    # หลัง reverse proxy (เช่น Caddy) ให้เชื่อ X-Forwarded-* เฉพาะจาก IP ที่กำหนดใน MATHSCOPE_FORWARDED_IPS
    uvicorn.run(APP, host=os.getenv('MATHSCOPE_HOST', '127.0.0.1'), port=int(os.getenv('MATHSCOPE_PORT', '8765')),
                proxy_headers=True, forwarded_allow_ips=os.getenv('MATHSCOPE_FORWARDED_IPS', '127.0.0.1'))
