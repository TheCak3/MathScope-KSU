/* MathScope · ตราสัญลักษณ์เว็บ (ชื่อ คำโปรย สี โลโก้) ที่ผู้ดูแลแก้ได้ในเมนูตั้งค่า
   โหลดก่อนไฟล์อื่น อ่านค่าจาก /api/branding (เปิดได้โดยไม่ต้องเข้าสู่ระบบ) และจำค่าล่าสุดไว้ในเบราว์เซอร์เพื่อไม่ให้หน้ากะพริบ */
'use strict';
const BRAND_DEF = {site_name: 'MathScope KSU', site_tagline: 'SUPERVISION INTELLIGENCE', brand_primary: '#3154e9', brand_dark: '#111c34', brand_accent: '#0b9a91', logo: null};
let BRAND = (() => {
  try { return {...BRAND_DEF, ...JSON.parse(localStorage.getItem('mathscope.brand') || '{}')}; } catch (e) { return {...BRAND_DEF}; }
})();
const brandEsc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
function brandPlain() { return BRAND.site_name || BRAND_DEF.site_name; }
function brandNameHTML() {
  const parts = brandPlain().trim().split(/\s+/);
  return parts.length > 1 ? `${brandEsc(parts.slice(0, -1).join(' '))} <span>${brandEsc(parts[parts.length - 1])}</span>` : brandEsc(parts[0]);
}
function brandMarkHTML(cls = '') {
  return BRAND.logo ? `<span class="mark has-logo ${cls}"><img src="${brandEsc(BRAND.logo)}" alt=""></span>` : `<span class="mark ${cls}" aria-hidden="true">∑</span>`;
}
function brandMix(a, b, t) {
  const h = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
  const p = h(a), q = h(b);
  return '#' + p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
function brandCSS(b) {
  const P = b.brand_primary, D = b.brand_dark, A = b.brand_accent;
  const D2 = brandMix(D, P, .2), Pd = brandMix(P, '#000000', .14), Pl = brandMix(P, '#ffffff', .2), Al = brandMix(A, '#ffffff', .4);
  return `:root{--blue:${P};--math-indigo:${P};--cyan:${A};--math-mint:${A};--navy:${D};--navy2:${D2}}
.btn.primary{background:${P};border-color:${P};box-shadow:0 5px 16px ${P}33}.btn.primary:hover{background:${Pd}}
.sidebar{background:linear-gradient(180deg,${D},${D2})}
.login-showcase{background:radial-gradient(circle at 75% 30%,${A}40 0%,transparent 35%),linear-gradient(130deg,${D},${D2})}
.pub-top{background:${D}f2}
.hero,.pub-hero{background:linear-gradient(108deg,${D},${brandMix(D, P, .5)} 58%,${brandMix(D, A, .45)})}
.kpi.featured{background:linear-gradient(125deg,${Pd},${Pl});border-color:${P}}
.mark{background:linear-gradient(135deg,${P},${A})}
.navbtn.active{box-shadow:inset 3px 0 ${Al}}.navbtn.active .n-icon{color:${Al}}
.login-brand b span,.side-brand strong span,.pub-brand b span{color:${Al}}`;
}
function applyBranding(b) {
  BRAND = {...BRAND_DEF, ...(b || {})};
  try { localStorage.setItem('mathscope.brand', JSON.stringify(BRAND)); } catch (e) { /* ไม่มีที่จำค่า: ใช้ค่าจากเซิร์ฟเวอร์ทุกครั้ง */ }
  document.title = brandPlain() + ' · ระบบนิเทศและประเมิน';
  document.querySelectorAll('[data-brand-name]').forEach(el => { el.innerHTML = brandNameHTML(); });
  document.querySelectorAll('[data-brand-plain]').forEach(el => { el.textContent = brandPlain(); });
  document.querySelectorAll('[data-brand-tag]').forEach(el => { el.textContent = BRAND.site_tagline || ''; });
  document.querySelectorAll('.mark').forEach(el => {
    el.classList.toggle('has-logo', !!BRAND.logo);
    el.innerHTML = BRAND.logo ? `<img src="${brandEsc(BRAND.logo)}" alt="">` : '∑';
  });
  let icon = document.querySelector('link[rel="icon"]');
  if (BRAND.logo) { if (!icon) { icon = document.createElement('link'); icon.rel = 'icon'; document.head.appendChild(icon); } icon.href = BRAND.logo; }
  else if (icon) icon.remove();
  const custom = ['brand_primary', 'brand_dark', 'brand_accent'].some(k => /^#[0-9a-f]{6}$/i.test(BRAND[k] || '') && BRAND[k].toLowerCase() !== BRAND_DEF[k]);
  let st = document.getElementById('brandStyle');
  if (custom) {
    if (!st) { st = document.createElement('style'); st.id = 'brandStyle'; document.head.appendChild(st); }
    st.textContent = brandCSS(BRAND);
  } else if (st) st.remove();
}
async function loadBranding() {
  try {
    const r = await fetch('/api/branding', {credentials: 'same-origin'});
    if (r.ok) applyBranding(await r.json());
  } catch (e) { /* ใช้ค่าที่จำไว้ */ }
}
document.addEventListener('DOMContentLoaded', () => { applyBranding(BRAND); loadBranding(); });
