/* MathScope KSU · หน้าแรกก่อนเข้าสู่ระบบ
   โซนรับผิดชอบของอาจารย์นิเทศ แผนที่โรงเรียน สถานะการส่งงาน และเกณฑ์การให้คะแนน
   ข้อมูลจาก /api/public/overview — ไม่มีรหัสนักศึกษา เบอร์ติดต่อ คะแนน หรือเกรด
   ไฟล์นี้โหลดก่อน app.js และใช้ตัวช่วยของ app.js ($, E, N, S, showLogin, criteriaHTML) เฉพาะตอนเรียกใช้ */
'use strict';
// แต่ละหน้าที่มีแผนที่โซนมีสถานะของตนเอง (เลือกอาจารย์ ซูม หมุดที่เปิด) และใช้แผนที่ฐานร่วมกัน
const PUB_SHARED = {geo: null};
const PUB_INST = {};
function pubInstance(rootId, mode) {
  return PUB_INST[rootId] || (PUB_INST[rootId] = {rootId, mode, data: null, m: null, sel: null, pin: null, t: null, view: 'all', loading: false, w: 0, ctx: null, nodes: null,
    get geo() { return PUB_SHARED.geo; }, set geo(v) { PUB_SHARED.geo = v; }});
}
let PUB = pubInstance('publicHome', 'public');
const pubRootEl = () => document.getElementById(PUB.rootId) || document;
const P$ = id => pubRootEl().querySelector('#' + id);
const PUB_COLORS = ['#FF8FAB', '#78A3D4', '#92CA68', '#FCCF55', '#FFAB7A', '#B19CD8', '#FF6962'];
const PUB_STATES = [['none', 'ยังไม่ส่ง', '#d3dae5'], ['partial', 'ส่งบางส่วน', '#f2b45a'], ['submitted', 'ส่งครบ · รอตรวจ', '#5b8def'], ['reviewing', 'กำลังประเมิน', '#9a7bdc'], ['completed', 'ประเมินครบ', '#14a37f']];
const PUB_STATE = Object.fromEntries(PUB_STATES.map(([k, label, color]) => [k, {label, color}]));
const PUB_DIRS = ['เหนือ', 'ตะวันออกเฉียงเหนือ', 'ตะวันออก', 'ตะวันออกเฉียงใต้', 'ใต้', 'ตะวันตกเฉียงใต้', 'ตะวันตก', 'ตะวันตกเฉียงเหนือ'];
const PUB_NEAR_KM = 15;

/* ---------- เปิด/ปิดหน้า ---------- */
function showPublic() {
  PUB = pubInstance('publicHome', 'public');
  for (const id of ['login', 'shell', 'passwordGate']) $(id)?.classList.add('hidden');
  $('publicHome').classList.remove('hidden');
  pubBind();
  if (PUB.data) { pubRender(); pubLoad(PUB.data.offering?.id); } // แสดงข้อมูลเดิมก่อน แล้วโหลดใหม่ (เช่น หลังออกจากระบบ)
  else pubLoad();
}
function openLogin() {
  S.wantLogin = true;
  $('publicHome').classList.add('hidden');
  showLogin();
  scrollTo(0, 0);
  setTimeout(() => $('loginUser')?.focus(), 40);
}
function backToPublic() {
  S.wantLogin = false;
  if (location.hash === '#login') history.replaceState(null, '', location.pathname + location.search);
  showPublic();
  scrollTo(0, 0);
}

async function pubLoad(offeringId) {
  const inst = pubInstance('publicHome', 'public');
  if (inst.loading) return;
  inst.loading = true;
  if (!inst.data) $('publicHome').innerHTML = `<div class="pub-loading" role="status">กำลังโหลดภาพรวมการนิเทศ…</div>`;
  try {
    const q = offeringId ? '?offering_id=' + encodeURIComponent(offeringId) : '';
    const [d, g] = await Promise.all([
      fetch('/api/public/overview' + q, {credentials: 'same-origin'}).then(r => { if (!r.ok) throw Error('โหลดข้อมูลไม่สำเร็จ (' + r.status + ')'); return r.json(); }),
      PUB_SHARED.geo ? null : fetch('/static/basemap.json?v=1').then(r => (r.ok ? r.json() : null)).catch(() => null)
    ]);
    if (g) PUB_SHARED.geo = pubGeo(g);
    if (!d.enabled) { // ผู้ดูแลปิดหน้าแรกสาธารณะ: ไปหน้าเข้าสู่ระบบโดยตรง
      inst.data = null;
      $('loginBack')?.classList.add('hidden');
      openLogin();
      return;
    }
    $('loginBack')?.classList.remove('hidden');
    PUB = inst;
    inst.data = d; inst.sel = null; inst.pin = null; inst.t = null; inst.view = 'all';
    inst.m = pubModel(d);
    if (!$('publicHome').classList.contains('hidden')) pubRender();
  } catch (e) {
    $('publicHome').innerHTML = `<div class="pub-loading" role="alert"><p>${E(e.message || 'โหลดข้อมูลไม่สำเร็จ')}</p><div class="row-actions"><button class="btn primary" type="button" data-pub-retry>ลองอีกครั้ง</button><button class="btn" type="button" data-pub-login>เข้าสู่ระบบ</button></div></div>`;
  } finally {
    inst.loading = false;
  }
}

/* ---------- แผนที่ฐาน (พิกัดจำนวนเต็มแบบผลต่าง หารด้วย k) ---------- */
function pubGeo(doc) {
  const dec = r => r.g.map(poly => poly.map(ring => { const o = []; let x = 0, y = 0; for (let i = 0; i < ring.length; i += 2) { x += ring[i]; y += ring[i + 1]; o.push([x / r.k, y / r.k]); } return o; }));
  const center = polys => { let best = null, size = 0; for (const poly of polys) { const r = poly[0]; let a = 0, cx = 0, cy = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const f = r[j][0] * r[i][1] - r[i][0] * r[j][1]; a += f; cx += (r[j][0] + r[i][0]) * f; cy += (r[j][1] + r[i][1]) * f; } if (a && Math.abs(a) > size) { size = Math.abs(a); best = [cx / (3 * a), cy / (3 * a)]; } } return best; };
  const of = layer => (doc.rows || []).filter(r => r.layer === layer).map(r => { const g = dec(r); return {n: r.name, p: r.province, g, c: center(g)}; });
  return {prov: of('prov'), amp: of('amp'), th: of('th').flatMap(r => r.g), source: doc.source || ''};
}
const pubNorm = v => String(v || '').replace(/^(อำเภอ|อ\.|จังหวัด|จ\.)\s*/, '').replace(/\s+/g, '');
// ชื่อสถานที่สำหรับแสดงผล: ตัดคำนำหน้า ต./อ./จ. ที่ซ้ำ แต่คงช่องว่างภายในชื่อ
const pubPlaceName = v => String(v || '').replace(/^(ตำบล|ต\.|อำเภอ|อ\.|จังหวัด|จ\.)\s*/, '').replace(/\s+/g, ' ').trim();
const pubPlace = s => [s.subdistrict && 'ต.' + pubPlaceName(s.subdistrict), s.district && 'อ.' + pubPlaceName(s.district), s.province && 'จ.' + pubPlaceName(s.province)].filter(Boolean).join(' ');

/* ---------- เตรียมข้อมูล: เลขและสีอาจารย์ ตำแหน่งหมุด โซน ---------- */
function pubModel(d) {
  const st = d.settings || {};
  const campus = {lat: Number(st.campus_lat) || 16.6355, lon: Number(st.campus_lon) || 103.7683};
  const limit = Number(st.distance_limit_km) || 130;
  const advisors = (d.advisors || []).map((a, i) => ({...a, no: i + 1, color: PUB_COLORS[i % PUB_COLORS.length]}));
  const byId = new Map(advisors.map(a => [a.id, a]));
  const ampAt = new Map(), provAt = new Map();
  for (const a of PUB.geo?.amp || []) if (a.c) ampAt.set(pubNorm(a.p) + '|' + pubNorm(a.n), a.c);
  for (const p of PUB.geo?.prov || []) if (p.c) provAt.set(pubNorm(p.n), p.c);
  const schools = (d.schools || []).map(s => {
    let lat = s.latitude, lon = s.longitude, loc = s.coord_source === 'approx' ? 'approx' : 'pin';
    if (lat == null || lon == null) {
      const at = ampAt.get(pubNorm(s.province) + '|' + pubNorm(s.district)) || null;
      const pv = at ? null : provAt.get(pubNorm(s.province)) || null;
      const c = at || pv;
      loc = at ? 'amphoe' : pv ? 'province' : 'none';
      lon = c ? c[0] : null; lat = c ? c[1] : null;
    }
    const km = lat == null ? null : pubKm(campus, {lat, lon});
    return {...s, lat, lon, loc, straight: km, dist: s.road_km != null ? Number(s.road_km) : km};
  });
  const sById = new Map(schools.map(s => [s.id, s]));
  const provCount = new Map();
  for (const s of schools) if (s.province) provCount.set(s.province, (provCount.get(s.province) || 0) + 1);
  const home = [...provCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const tally = m => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'th')).map(([k, v]) => k + ' ' + v + ' แห่ง').join(' · ');
  for (const a of advisors) {
    const list = schools.filter(s => s.advisor_ids.includes(a.id));
    const roads = list.map(s => s.road_km).filter(v => v != null).map(Number);
    const dir = new Map(), area = new Map();
    for (const s of list) {
      const dkey = s.dist != null && s.dist <= PUB_NEAR_KM ? 'รอบมหาวิทยาลัย' : s.lat == null ? 'ไม่ทราบทิศ' : 'ทิศ' + pubDir(campus, s);
      dir.set(dkey, (dir.get(dkey) || 0) + 1);
      const akey = s.district ? 'อ.' + pubPlaceName(s.district) + (s.province && s.province !== home ? ' (จ.' + pubPlaceName(s.province) + ')' : '') : 'ไม่ระบุอำเภอ';
      area.set(akey, (area.get(akey) || 0) + 1);
    }
    Object.assign(a, {min_km: roads.length ? Math.min(...roads) : null, max_km: roads.length ? Math.max(...roads) : null, directions: tally(dir), areas: tally(area), schoolList: list});
  }
  const pins = [];
  for (const s of schools) if (s.lat != null) for (const id of s.advisor_ids) if (byId.has(id)) pins.push({s, a: byId.get(id), key: s.id + '|' + id});
  const roads = schools.map(s => s.road_km).filter(v => v != null).map(Number);
  return {
    campus, limit, advisors, byId, schools, sById, pins, home,
    districts: new Set(schools.filter(s => s.district).map(s => pubNorm(s.province) + '|' + pubNorm(s.district))).size,
    provinces: new Set(schools.filter(s => s.province).map(s => pubNorm(s.province))).size,
    maxRoad: roads.length ? Math.max(...roads) : null, roadKnown: roads.length,
    over: schools.filter(s => s.road_km != null && Number(s.road_km) > limit).length,
    approx: schools.filter(s => ['approx', 'amphoe', 'province'].includes(s.loc)).length,
    unpinned: schools.filter(s => s.loc === 'none').length
  };
}
function pubKm(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}
function pubDir(c, s) {
  const x = (s.lon - c.lon) * Math.cos(c.lat * Math.PI / 180);
  const deg = (Math.atan2(x, s.lat - c.lat) * 180 / Math.PI + 360) % 360;
  return PUB_DIRS[Math.round(deg / 45) % 8];
}
const pubBadge = (a, cls = '') => `<span class="pub-badge ${cls}" style="background:${a.color}">${a.no}</span>`;
const pubKmText = v => (v == null ? '—' : N(v, 1));

/* ---------- วาดทั้งหน้า ---------- */
function pubRender() {
  const d = PUB.data, m = PUB.m, root = $('publicHome');
  if (!d || !m) return;
  const off = d.offering;
  const st = d.settings || {};
  const total = d.total || 0;
  const optionLabel = o => `${o.term_title} · ${(o.course_code ? o.course_code + ' ' : '') + o.course_name} (${o.students} คน)`;
  const head = `<header class="pub-top"><div class="pub-brand">${typeof brandMarkHTML === 'function' ? brandMarkHTML() : '<span class="mark" aria-hidden="true">∑</span>'}<div><b data-brand-name>${typeof brandNameHTML === 'function' ? brandNameHTML() : 'MathScope <span>KSU</span>'}</b><small>${E(st.institution || 'SUPERVISION OVERVIEW')}</small></div></div>
    <label class="pub-pick"><span>ภาคเรียน · รายวิชา</span><select id="pubOffering" aria-label="เลือกภาคเรียนและรายวิชา">${(d.offerings || []).map(o => `<option value="${o.id}" ${off && o.id === off.id ? 'selected' : ''}>${E(optionLabel(o))}</option>`).join('') || '<option>ยังไม่มีรายวิชา</option>'}</select></label>
    <button type="button" class="btn primary pub-login" data-pub-login>เข้าสู่ระบบ <span aria-hidden="true">→</span></button></header>`;
  if (!off) {
    root.innerHTML = head + `<main class="pub-main"><section class="card pub-empty-card"><h2>ยังไม่มีรายวิชาในระบบ</h2><p class="muted">ผู้ดูแลระบบเปิดภาคเรียนและรายวิชาได้หลังเข้าสู่ระบบ</p></section></main>`;
    return;
  }
  const lede = total
    ? `นักศึกษา <b>${N(total)}</b> คน เลือกฝึกใน <b>${N(m.schools.length)}</b> โรงเรียน กระจายอยู่ <b>${N(m.districts)}</b> อำเภอ <b>${N(m.provinces)}</b> จังหวัด โดยมีอาจารย์นิเทศ <b>${N(m.advisors.length)}</b> ท่านแบ่งกันดูแล${m.maxRoad != null ? ` · โรงเรียนที่ไกลที่สุดตามระยะทางถนน <b>${N(m.maxRoad, 1)}</b> กม. จากเกณฑ์ไม่เกิน <b>${N(m.limit)}</b> กม.` : ''}`
    : 'ยังไม่มีรายชื่อนักศึกษาในรายวิชานี้ เมื่อผู้ดูแลนำเข้ารายชื่อแล้ว แผนที่ โซนอาจารย์ และสถานะการส่งงานจะแสดงที่นี่';
  const s = d.states || {};
  const kpi = (label, value, unit, hint, cls = '') => `<div class="kpi ${cls}"><div class="label">${label}</div><div class="value number">${value}<small class="unit">${unit}</small></div><div class="hint">${hint}</div></div>`;
  const kpis = `<section class="pub-kpis" aria-label="ตัวเลขสรุป">
    ${kpi('นักศึกษา', N(total), 'คน', 'ทั้งรายวิชา', 'featured')}
    ${kpi('โรงเรียน', N(m.schools.length), 'แห่ง', `ใน ${N(m.provinces)} จังหวัด · ${N(m.districts)} อำเภอ`)}
    ${kpi('อาจารย์นิเทศ', N(m.advisors.length), 'ท่าน', 'แบ่งโซนรับผิดชอบ')}
    ${kpi('ไกลสุด (ถนน)', m.maxRoad == null ? '—' : N(m.maxRoad, 1), m.maxRoad == null ? '' : 'กม.', m.maxRoad == null ? 'ยังไม่มีระยะทางถนน' : m.over ? `<span class="pub-bad">เกินเกณฑ์ ${N(m.limit)} กม. ${N(m.over)} โรงเรียน</span>` : `<span class="pub-ok">ทุกโรงเรียนไม่เกิน ${N(m.limit)} กม.</span>`)}
    ${kpi('ส่งหลักฐานครบ', N(d.evidence_complete || 0), '/' + N(total), `ครบ ${N(d.items_count)} เกณฑ์ย่อย`)}
    ${kpi('ประเมินครบ', N(s.completed || 0), '/' + N(total), `กำลังประเมิน ${N(s.reviewing || 0)} คน`)}
  </section>`;
  const hero = `<section class="pub-hero" id="pubIntro"><div class="pub-hero-copy"><p class="pub-eyebrow">หน้าแรก · ภาพรวมการนิเทศ · ${E(off.term_title)}</p><h1>โซนรับผิดชอบของอาจารย์นิเทศ</h1><p class="pub-course">${E((off.course_code ? off.course_code + ' ' : '') + off.course_name)}</p><p class="pub-lede">${lede}</p>
    <div class="pub-hero-actions"><a class="btn pub-glass" href="#criteria" data-pub-jump="criteria">◈ เกณฑ์การให้คะแนน</a><a class="btn pub-glass" href="#pubStatus" data-pub-jump="pubStatus">◷ สถานะการส่งงาน</a><button type="button" class="btn primary" data-pub-login>เข้าสู่ระบบเพื่อส่งงาน/ประเมิน →</button></div></div><div class="pub-hero-math" aria-hidden="true">∑</div></section>`;
  const body = total ? pubBodyHTML(d, m) : '';
  const cta = `<button type="button" class="btn primary" data-pub-login>เข้าสู่ระบบเพื่อส่งหลักฐาน/ประเมิน →</button>`;
  const notes = `<section class="pub-notes"><h3>หมายเหตุเกี่ยวกับข้อมูล</h3><ul>
    <li>หน้านี้ไม่แสดงรหัสนักศึกษา เบอร์ติดต่อ คะแนน หรือเกรด · คะแนนและเกรดเห็นได้เฉพาะอาจารย์นิเทศในสายและผู้ดูแลระบบหลังเข้าสู่ระบบ</li>
    <li>การเทียบเกณฑ์ ${N(m.limit)} กม. ใช้ระยะทางถนนที่บันทึกไว้ ส่วนวงประบนแผนที่เป็นระยะเส้นตรง จึงสั้นกว่าระยะถนนและไม่ได้ใช้ตัดสินเกณฑ์</li>
    <li>ตำแหน่งมหาวิทยาลัยและหมุดที่มีขอบประเป็นค่าประมาณ ทิศของโซนคำนวณจากตำแหน่งดังกล่าว โรงเรียนที่ห่างไม่เกิน ${PUB_NEAR_KM} กม. นับเป็น “รอบมหาวิทยาลัย”</li>
    ${PUB.geo?.source ? `<li>${E(PUB.geo.source)}</li>` : ''}
  </ul></section>`;
  root.innerHTML = head + `<main class="pub-main" id="pubMain">${hero}${kpis}${body}<section id="pubCriteria">${criteriaHTML(off, cta)}</section>${notes}</main><footer class="pub-foot">${E(typeof brandPlain === 'function' ? brandPlain() : 'MathScope KSU')} · ${E(st.institution || '')}</footer>`;
  const list = P$('pubList');
  if (list && root.clientWidth >= 760) list.open = true;
  pubRefreshSel();
}

/* ---------- ส่วนเนื้อหาโซน ใช้ทั้งหน้าแรกสาธารณะและหน้าแผนที่ในระบบ ---------- */
function pubBodyHTML(d, m, opt = {}) {
  const st = d.settings || {};
  return `
    <section id="pubAdvisors"><div class="pub-h"><h2>เลือกอาจารย์เพื่อดูโซน</h2><p>แต่ละท่านมีสีและหมายเลขประจำตัว ใช้ตรงกันทั้งแผนที่ การ์ด และตาราง แตะชื่อเพื่อเน้นเฉพาะโรงเรียนของท่านนั้น แตะซ้ำเพื่อกลับมาดูทั้งหมด</p></div><div class="pub-chips" id="pubChips"></div></section>
    <section id="pubMapSec" class="card pub-mapcard"><div class="pub-maphead"><div><h2>แผนที่โรงเรียนฝึกประสบการณ์</h2><p class="muted small" id="pubSelName"></p></div><div class="pub-tools" role="group" aria-label="ควบคุมแผนที่"><button type="button" class="btn small" data-pub-view="all">ทุกโรงเรียน</button><button type="button" class="btn small" data-pub-view="near">รอบมหาวิทยาลัย</button><button type="button" class="btn small" data-pub-zoom="1.6" aria-label="ซูมเข้า">+</button><button type="button" class="btn small" data-pub-zoom="0.625" aria-label="ซูมออก">−</button></div></div>
      <div class="pub-mapbox"><div class="pub-map" id="pubMap"></div></div>
      <ul class="pub-legend"><li><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="7.5" fill="#78A3D4" stroke="#0006"/></svg>หมุด = โรงเรียน (สีและเลขตามอาจารย์นิเทศ)</li><li><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="7" fill="#fff" stroke="#203550" stroke-width="1.6" stroke-dasharray="2.5 2"/></svg>ขอบประ = ตำแหน่งโดยประมาณ</li><li><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 1l2.4 5 5.4.7-4 3.8 1 5.5L9 13.3 4.2 16l1-5.5-4-3.8L6.6 6z" fill="#203550"/></svg>${E(st.institution || 'มหาวิทยาลัย')}</li><li><svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true"><path d="M1 14a10 10 0 0 1 20 0" fill="none" stroke="#7f8fa6" stroke-dasharray="3 3"/></svg>วงประ = ระยะเส้นตรงจากมหาวิทยาลัย (ไม่ใช่ระยะถนน)</li><li>แตะหมุดเพื่อดูรายละเอียด · ซูมด้วยปุ่ม + − ลากเพื่อเลื่อนเมื่อซูมแล้ว</li></ul>
      ${m.approx ? `<p class="muted small pub-mapnote">มี ${N(m.approx)} โรงเรียนที่ใช้ตำแหน่งโดยประมาณ (จุดกลางตำบล/อำเภอ/จังหวัด) แสดงเป็นหมุดขอบประ ตำแหน่งจริงเปิดได้จากลิงก์ในรายละเอียดหมุด</p>` : ''}
      ${m.unpinned ? `<p class="muted small pub-mapnote">มี ${N(m.unpinned)} โรงเรียนที่ยังไม่มีพิกัดและไม่พบอำเภอ/จังหวัดบนแผนที่ฐาน จึงไม่ได้ปักหมุด แต่ยังนับรวมในตัวเลขและตารางด้านล่าง</p>` : ''}</section>
    <section id="pubZones"><div class="pub-h"><h2>โซนของแต่ละท่าน</h2><p>จำนวนนักศึกษา โรงเรียน ช่วงระยะทางถนน ทิศจากมหาวิทยาลัย และอำเภอที่ดูแล แถบสีแสดงจำนวนนักศึกษาเทียบกับท่านที่ดูแลมากที่สุด</p></div><div class="pub-cards" id="pubCards"></div></section>
    <section id="pubStatus" class="card pub-status"><div class="pub-h"><h2>สถานะการส่งงาน</h2><p>นับจากลิงก์หลักฐานที่นักศึกษาส่งแยกตามเกณฑ์ย่อย (${N(d.items_count)} เกณฑ์) และการยืนยัน “ตรวจครบแล้ว” ของอาจารย์ · หน้านี้ไม่แสดงคะแนนหรือเกรด</p></div><div id="pubStatusBody"></div></section>
    <details class="card pub-fold" id="pubList"><summary><h2>รายชื่อโรงเรียนและนักศึกษา</h2><span class="muted small" id="pubListNote"></span></summary><div class="pub-tablewrap"><table class="pub-table"><thead><tr><th>เลข</th><th>อาจารย์นิเทศ</th><th>โรงเรียน</th><th>ที่ตั้ง</th><th class="r">ระยะทางถนน (กม.)</th><th class="r">นักศึกษา</th><th>สถานะการส่งงาน</th></tr></thead><tbody id="pubRows"></tbody></table></div></details>`;
}

/* ---------- ส่วนที่เปลี่ยนตามอาจารย์ที่เลือก ---------- */
function pubSelect(id) {
  PUB.sel = PUB.sel === id ? null : id;
  PUB.pin = null;
  pubRefreshSel();
}
function pubRefreshSel() {
  const m = PUB.m, d = PUB.data;
  if (!m || !P$('pubMap')) return;
  const sel = PUB.sel, A = m.advisors;
  const dim = a => (sel != null && sel !== a.id ? ' is-dim' : '') + (sel === a.id ? ' is-on' : '');
  const chipsBox = P$('pubChips');
  if (chipsBox) chipsBox.innerHTML = `<button type="button" class="pub-chip pub-all${sel == null ? ' is-on' : ''}" aria-pressed="${sel == null}" data-pub-sel="">ทั้งหมด</button>` +
    A.map(a => `<button type="button" class="pub-chip${dim(a)}" aria-pressed="${sel === a.id}" data-pub-sel="${a.id}" title="${E(a.name)}">${pubBadge(a)}<span>${E(a.name)}</span><span class="pub-chip-n">${N(a.students)} คน</span></button>`).join('');
  const max = Math.max(1, ...A.map(a => a.students));
  const cardsBox = P$('pubCards');
  if (cardsBox) cardsBox.innerHTML = A.map(a => `<button type="button" class="pub-card${dim(a)}" aria-pressed="${sel === a.id}" data-pub-sel="${a.id}">
    <span class="pub-card-head">${pubBadge(a)}<span>${E(a.name)}</span></span>
    <span class="pub-card-stat"><b>${N(a.students)}</b> คน · <b>${N(a.schools)}</b> โรงเรียน${a.min_km != null ? ` · <b>${N(a.min_km, 1)}–${N(a.max_km, 1)}</b> กม.` : ''}</span>
    <span class="pub-bar"><i style="width:${a.students / max * 100}%;background:${a.color}"></i></span>
    <span class="pub-card-line"><strong>ด้าน:</strong> ${E(a.directions || '—')}</span>
    <span class="pub-card-line"><strong>อำเภอ:</strong> ${E(a.areas || '—')}</span></button>`).join('');
  const selA = sel != null ? m.byId.get(sel) : null;
  const selBox = P$('pubSelName');
  if (selBox) selBox.textContent = selA ? 'กำลังเน้น: ' + selA.name + ' · ' + N(selA.schools) + ' โรงเรียน' : 'แสดงโรงเรียนของอาจารย์ทุกท่าน';
  // ปุ่มเลือกอาจารย์ที่อยู่นอกส่วนที่วาดใหม่ (เช่น รายชื่ออาจารย์ในหน้าแรกหลังเข้าสู่ระบบ)
  pubRootEl().querySelectorAll('[data-pub-sel]:not(.pub-chip):not(.pub-card):not(.pub-srow)').forEach(b => {
    const id = b.dataset.pubSel === '' ? null : Number(b.dataset.pubSel);
    b.classList.toggle('is-on', sel != null && id === sel); b.classList.toggle('is-dim', sel != null && id != null && id !== sel);
    b.setAttribute('aria-pressed', String(sel != null && id === sel));
  });
  pubRenderStatus();
  pubRenderRows();
  pubDrawMap();
}

function pubStack(states, total) {
  const n = total || PUB_STATES.reduce((v, [k]) => v + (states[k] || 0), 0);
  return `<span class="pub-stack" role="img" aria-label="${E(PUB_STATES.map(([k, l]) => l + ' ' + (states[k] || 0)).join(' · '))}">${n ? PUB_STATES.map(([k, , c]) => states[k] ? `<i style="width:${states[k] / n * 100}%;background:${c}"></i>` : '').join('') : ''}</span>`;
}
function pubRenderStatus() {
  const d = PUB.data, m = PUB.m, box = P$('pubStatusBody');
  if (!box) return;
  const all = d.states || {};
  box.innerHTML = `<div class="pub-status-all">${pubStack(all, d.total)}<ul class="pub-states">${PUB_STATES.map(([k, l, c]) => `<li><i style="background:${c}"></i>${l} <b class="number">${N(all[k] || 0)}</b></li>`).join('')}</ul></div>
    <div class="pub-status-adv">${m.advisors.map(a => `<button type="button" class="pub-srow${PUB.sel != null && PUB.sel !== a.id ? ' is-dim' : ''}${PUB.sel === a.id ? ' is-on' : ''}" data-pub-sel="${a.id}" aria-pressed="${PUB.sel === a.id}">${pubBadge(a)}<span class="pub-srow-name">${E(a.name)}</span>${pubStack(a.states, a.students)}<span class="pub-srow-n">ส่งครบ/ตรวจแล้ว <b>${N((a.states.submitted || 0) + (a.states.reviewing || 0) + (a.states.completed || 0))}</b>/${N(a.students)}</span></button>`).join('')}</div>`;
}
function pubStudentsOf(schoolId, advisorId) {
  return (PUB.data.students || []).filter(x => x.school_id === schoolId && x.advisor_id === advisorId).sort((a, b) => a.name.localeCompare(b.name, 'th'));
}
const pubStateChip = st => `<span class="pub-state" style="--c:${PUB_STATE[st].color}">${PUB_STATE[st].label}</span>`;
function pubRenderRows() {
  const d = PUB.data, m = PUB.m, tb = P$('pubRows');
  if (!tb) return;
  const n = d.items_count;
  const named = d.names !== 'none';
  const rowsOut = [];
  for (const a of m.advisors) {
    if (PUB.sel != null && PUB.sel !== a.id) continue;
    const list = [...a.schoolList].sort((x, y) => (x.dist ?? 1e9) - (y.dist ?? 1e9) || x.name.localeCompare(y.name, 'th'));
    for (const s of list) {
      const ss = named ? pubStudentsOf(s.id, a.id) : [];
      const status = named
        ? `<ul class="pub-names">${ss.map(x => `<li><span>${E(x.name)}</span>${pubStateChip(x.state)}<small class="muted">ส่ง ${N(x.evidence)}/${N(n)}</small></li>`).join('')}</ul>`
        : `<span class="pub-states-inline">${PUB_STATES.filter(([k]) => s.states[k]).map(([k]) => pubStateChip(k) + ' ' + N(s.states[k])).join(' ')}</span>`;
      rowsOut.push(`<tr><td>${pubBadge(a, 'sm')}</td><td>${E(a.name)}</td><td>${E(s.name)}</td><td>${E(pubPlace(s))}</td><td class="r">${pubKmText(s.road_km)}</td><td class="r">${N(named ? ss.length : s.students)}</td><td>${status}</td></tr>`);
    }
  }
  tb.innerHTML = rowsOut.join('') || `<tr><td colspan="7" class="muted">ไม่มีโรงเรียนในรายการที่เลือก</td></tr>`;
  const selA = PUB.sel != null ? m.byId.get(PUB.sel) : null;
  if (P$('pubListNote')) P$('pubListNote').textContent = (selA ? 'เฉพาะ ' + selA.name : 'อาจารย์ทุกท่าน') + ' · เรียงตามอาจารย์และระยะทาง' + (named ? '' : ' · ผู้ดูแลตั้งค่าไม่แสดงชื่อนักศึกษา');
}

/* ---------- แผนที่ (Mercator, SVG ล้วน) ---------- */
const pubMx = lon => lon * Math.PI / 180;
const pubMy = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
function pubFit(b, x, y, w, h) {
  const x0 = pubMx(b[0]), x1 = pubMx(b[2]), y0 = pubMy(b[1]), y1 = pubMy(b[3]);
  const s = Math.min(w / Math.max(1e-6, x1 - x0), h / Math.max(1e-6, y1 - y0));
  const ox = x + (w - (x1 - x0) * s) / 2, oy = y + (h - (y1 - y0) * s) / 2;
  const f = (lon, lat) => [(pubMx(lon) - x0) * s + ox, (y1 - pubMy(lat)) * s + oy];
  f.inv = (px, py) => [((px - ox) / s + x0) * 180 / Math.PI, (2 * Math.atan(Math.exp(y1 - (py - oy) / s)) - Math.PI / 2) * 180 / Math.PI];
  return f;
}
function pubPath(polys, P) {
  let d = '';
  for (const poly of polys) for (const r of poly) { for (let i = 0; i < r.length; i++) { const p = P(r[i][0], r[i][1]); d += (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1); } d += 'Z'; }
  return d;
}
function pubRing(c, km) {
  const pts = [], dLat = km / 110.574, dLon = km / (111.32 * Math.cos(c.lat * Math.PI / 180));
  for (let i = 0; i <= 72; i++) { const a = i / 72 * 2 * Math.PI; pts.push([c.lon + dLon * Math.sin(a), c.lat + dLat * Math.cos(a)]); }
  return pts;
}
function pubStar(r) {
  let d = '';
  for (let i = 0; i < 10; i++) { const a = i / 10 * 2 * Math.PI, q = i % 2 ? r * .45 : r; d += (i ? 'L' : 'M') + (q * Math.sin(a)).toFixed(1) + ',' + (-q * Math.cos(a)).toFixed(1); }
  return d + 'Z';
}

function pubDrawMap() {
  const box = P$('pubMap'), m = PUB.m;
  if (!box || !m) return;
  const pins = m.pins;
  if (!pins.length) {
    box.innerHTML = `<div class="pub-map-empty">ยังไม่มีโรงเรียนที่ปักหมุดได้ · ผู้ดูแลเพิ่มพิกัดหรือลิงก์แผนที่ของโรงเรียนได้หลังเข้าสู่ระบบ</div>`;
    return;
  }
  const w = Math.max(280, Math.round(box.clientWidth || 800));
  const small = w < 560;
  const h = Math.round(small ? Math.min(Math.max(w * 1.05, 340), 540) : Math.min(620, w * .58));
  if (PUB.w && Math.abs(PUB.w - w) > 2) PUB.t = null;
  PUB.w = w;
  const c = m.campus, G = PUB.geo;
  const lons = pins.map(p => p.s.lon).concat(c.lon), lats = pins.map(p => p.s.lat).concat(c.lat);
  const pad = small ? 22 : 36;
  const P0 = pubFit([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], pad, pad, w - 2 * pad, h - 2 * pad);
  const ring27 = pubRing(c, 27).map(p => P0(p[0], p[1]));
  const bx = [Math.min(...ring27.map(p => p[0])), Math.max(...ring27.map(p => p[0]))], by = [Math.min(...ring27.map(p => p[1])), Math.max(...ring27.map(p => p[1]))];
  const kn = Math.min(w / (bx[1] - bx[0]), h / (by[1] - by[0])) * .96;
  const views = {all: {k: 1, x: 0, y: 0}, near: {k: kn, x: w / 2 - kn * (bx[0] + bx[1]) / 2, y: h / 2 - kn * (by[0] + by[1]) / 2}};
  if (!PUB.t) PUB.t = {...(views[PUB.view] || views.all)};
  const zoneAmp = new Set(PUB.sel == null ? [] : (m.byId.get(PUB.sel)?.schoolList || []).map(s => pubNorm(s.province) + '|' + pubNorm(s.district)));
  const selColor = PUB.sel != null ? m.byId.get(PUB.sel)?.color : null;
  const RINGS = [25, 50, 100, m.limit].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
  const prov = G ? G.prov.map(p => `<path class="pub-prov" d="${pubPath(p.g, P0)}"/>`).join('') : '';
  const amp = G ? G.amp.map(a => { const z = zoneAmp.has(pubNorm(a.p) + '|' + pubNorm(a.n)); return `<path class="pub-amp${z ? ' is-zone' : ''}" d="${pubPath(a.g, P0)}"${z ? ` style="fill:${selColor};stroke:${selColor}"` : ''}/>`; }).join('') : '';
  const rings = RINGS.map(km => `<path class="pub-ring${km === m.limit ? ' is-limit' : ''}" d="M${pubRing(c, km).map(p => P0(p[0], p[1]).map(v => v.toFixed(1)).join(',')).join('L')}Z"/>`).join('');
  const iw = small ? 58 : 80, ih = Math.round(iw * 1.83);
  const PI = pubFit([97.3, 5.6, 105.7, 20.5], 4, 4, iw - 8, ih - 8);
  const inset = G && G.th.length ? `<g class="pub-inset" transform="translate(${w - iw - 8},8)"><rect class="pub-inset-bg" width="${iw}" height="${ih + 14}" rx="6"/><path class="pub-inset-th" d="${pubPath(G.th, PI)}"/><rect class="pub-inset-view" id="pubInsetView"/><text class="pub-inset-lab" x="${iw / 2}" y="${ih + 8}">ประเทศไทย</text></g>` : '';
  box.innerHTML = `<svg class="pub-svg" id="pubSvg" viewBox="0 0 ${w} ${h}" role="img" aria-label="แผนที่โรงเรียนฝึกประสบการณ์ แยกสีและหมายเลขตามอาจารย์นิเทศ"><rect class="pub-sea" width="${w}" height="${h}"/><g id="pubZ">${prov}${amp}${rings}</g><g id="pubOver"></g>${inset}</svg><div class="pub-tip" id="pubTip" hidden></div>`;
  const svg = P$('pubSvg');
  const ctx = {w, h, small, P0, PI, iw, ih, views, RINGS};
  PUB.ctx = ctx;
  pubPaint();
  // ซูม/เลื่อน
  const scale = () => w / (svg.clientWidth || w);
  let drag = null;
  svg.onpointerdown = e => {
    if (e.target.closest('.pub-pin')) return;
    if (e.pointerType !== 'mouse' && PUB.t.k <= 1.02) return;
    drag = {x: e.clientX, y: e.clientY, tx: PUB.t.x, ty: PUB.t.y, moved: false};
    svg.setPointerCapture(e.pointerId);
  };
  svg.onpointermove = e => {
    if (!drag) return;
    const f = scale(), dx = (e.clientX - drag.x) * f, dy = (e.clientY - drag.y) * f;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    PUB.t.x = drag.tx + dx; PUB.t.y = drag.ty + dy; PUB.view = 'custom';
    pubPaint();
  };
  svg.onpointerup = svg.onpointercancel = () => { drag = null; };
  svg.onwheel = e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const r = svg.getBoundingClientRect(), f = scale();
    pubZoomAt(e.deltaY < 0 ? 1.25 : 0.8, (e.clientX - r.left) * f, (e.clientY - r.top) * f);
  };
}
function pubZoomAt(f, cx, cy) {
  const t = PUB.t, k = Math.min(18, Math.max(.6, t.k * f)), g = k / t.k;
  PUB.t = {k, x: cx - (cx - t.x) * g, y: cy - (cy - t.y) * g};
  PUB.view = 'custom';
  pubPaint();
}
function pubPaint() {
  const m = PUB.m, ctx = PUB.ctx, t = PUB.t, svg = P$('pubSvg');
  if (!svg || !ctx) return;
  const {w, h, small, P0, PI, iw, ih, RINGS} = ctx, c = m.campus, k = t.k;
  const A = (lon, lat) => { const p = P0(lon, lat); return [p[0] * k + t.x, p[1] * k + t.y]; };
  P$('pubZ').setAttribute('transform', `translate(${t.x.toFixed(2)},${t.y.toFixed(2)}) scale(${k.toFixed(4)})`);
  svg.style.touchAction = k > 1.02 ? 'none' : 'pan-y';
  const ku = A(c.lon, c.lat);
  const r0 = (small ? 7.5 : 9.5) + Math.min(2.5, Math.max(0, k - 1) * .9);
  const sel = PUB.sel;
  const nodes = m.pins.map(p => { const a = A(p.s.lon, p.s.lat), on = sel == null || p.a.id === sel; return {p, ax: a[0], ay: a[1], x: a[0], y: a[1], on, r: on ? r0 : Math.max(3.5, r0 * .5)}; });
  // กระจายหมุดที่ซ้อนกันออกเล็กน้อย (ดึงกลับหาตำแหน่งจริง) — มหาวิทยาลัยเป็นจุดยึด
  const anchor = {x: ku[0], y: ku[1], r: small ? 9 : 11, fixed: true};
  const all = nodes.concat([anchor]);
  for (let it = 0; it < 70; it++) {
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      let dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
      const need = a.r + b.r + 1;
      if (dist >= need) continue;
      if (dist < .01) { dx = Math.cos(i + j); dy = Math.sin(i + j); dist = 1; }
      const push = (need - dist) / 2, ux = dx / dist, uy = dy / dist;
      if (a.fixed) { b.x += ux * push * 2; b.y += uy * push * 2; }
      else if (b.fixed) { a.x -= ux * push * 2; a.y -= uy * push * 2; }
      else { a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push; }
    }
    for (const n of nodes) { n.x += (n.ax - n.x) * .14; n.y += (n.ay - n.y) * .14; }
  }
  const on = nodes.filter(n => n.on);
  const inView = (x, y, mg = 0) => x > mg && x < w - mg && y > mg && y < h - mg;
  // ป้ายวงระยะทาง
  const ringLab = RINGS.map(km => {
    if (km === 25 && k < 1.6) return '';
    const pts = pubRing(c, km);
    const q = [0, 36, 18, 54, 9, 63, 27, 45].map(i => A(pts[i][0], pts[i][1])).find(p => p[0] > 34 && p[0] < w - 34 && p[1] > 16 && p[1] < h - 8 && !(p[0] > w - iw - 44 && p[1] < ih + 30));
    return q ? `<text class="pub-lab pub-rlab" x="${q[0].toFixed(1)}" y="${(q[1] - 4).toFixed(1)}">${N(km)} กม.${km === m.limit ? ' (เส้นตรง)' : ''}</text>` : '';
  }).join('');
  // ป้ายจังหวัด/อำเภอ — ข้ามป้ายที่ทับหมุด
  const avoid = nodes.map(n => [n.x, n.y, n.r + 3]).concat([[ku[0], ku[1], 14]]);
  const taken = [];
  const label = (text, at, cls) => {
    if (!at) return '';
    const p = A(at[0], at[1]), half = text.length * 3 + 6;
    if (!inView(p[0], p[1], 14) || (p[0] + half > w - iw - 12 && p[1] < ih + 30)) return '';
    if (avoid.some(a => Math.abs(a[0] - p[0]) < half + a[2] && Math.abs(a[1] - p[1]) < 8 + a[2])) return '';
    if (taken.some(q => Math.abs(q[0] - p[0]) < half + q[2] && Math.abs(q[1] - p[1]) < 14)) return '';
    taken.push([p[0], p[1], half]);
    return `<text class="pub-lab ${cls}" x="${p[0].toFixed(1)}" y="${(p[1] + 4).toFixed(1)}">${E(text)}</text>`;
  };
  const G = PUB.geo;
  const provLab = G ? G.prov.map(p => label(p.n, p.c, 'pub-plab')).join('') : '';
  const ampLab = G && k >= 2.4 ? G.amp.map(a => label('อ.' + a.n, a.c, 'pub-alab')).join('') : '';
  const spokes = sel == null ? '' : on.map(n => `<line class="pub-spoke" x1="${ku[0].toFixed(1)}" y1="${ku[1].toFixed(1)}" x2="${n.x.toFixed(1)}" y2="${n.y.toFixed(1)}" style="stroke:${n.p.a.color}"/>`).join('');
  const leads = k >= 2 ? on.filter(n => Math.hypot(n.x - n.ax, n.y - n.ay) > n.r + 2).map(n => `<line class="pub-lead" x1="${n.ax.toFixed(1)}" y1="${n.ay.toFixed(1)}" x2="${n.x.toFixed(1)}" y2="${n.y.toFixed(1)}" style="stroke:${n.p.a.color}"/>`).join('') : '';
  const order = nodes.slice().sort((a, b) => a.on - b.on || a.y - b.y);
  const pinsSvg = order.map(n => {
    const s = n.p.s, approx = s.loc !== 'pin';
    return `<g class="pub-pin${n.on ? '' : ' is-off'}${approx ? ' is-approx' : ''}${PUB.pin === n.p.key ? ' is-pinned' : ''}" data-pub-pin="${E(n.p.key)}" transform="translate(${n.x.toFixed(1)},${n.y.toFixed(1)})" tabindex="0" role="button" aria-label="${E(s.name + ' · ' + n.p.a.name)}"><circle class="pub-hit" r="${Math.max(n.r, 14)}"/><circle class="pub-dot" r="${n.r.toFixed(1)}" style="fill:${n.p.a.color}"/>${n.on ? `<text class="pub-pnum" style="font-size:${Math.round(r0 * 1.25)}px">${n.p.a.no}</text>` : ''}</g>`;
  }).join('');
  const named = on.filter(n => (sel != null && ((n.p.s.dist ?? 0) > 30 || k >= 3)) || k >= 6);
  const names = named.map(n => { const right = n.x > w * .62; return `<text class="pub-lab pub-slab" text-anchor="${right ? 'end' : 'start'}" x="${(n.x + (right ? -1 : 1) * (n.r + 4)).toFixed(1)}" y="${(n.y + 4).toFixed(1)}">${E(n.p.s.name)}</text>`; }).join('');
  P$('pubOver').innerHTML = ringLab + provLab + ampLab + spokes + leads + pinsSvg + names + `<path class="pub-star" transform="translate(${ku[0].toFixed(1)},${ku[1].toFixed(1)})" d="${pubStar(small ? 9 : 11)}"/>`;
  PUB.nodes = nodes;
  // กรอบมุมมองบนแผนที่ย่อ
  const view = P$('pubInsetView');
  if (view) {
    const c0 = P0.inv((0 - t.x) / k, (0 - t.y) / k), c1 = P0.inv((w - t.x) / k, (h - t.y) / k);
    const v0 = PI(c0[0], c0[1]), v1 = PI(c1[0], c1[1]);
    const vw = Math.max(5, v1[0] - v0[0]), vh = Math.max(5, v1[1] - v0[1]);
    view.setAttribute('x', ((v0[0] + v1[0]) / 2 - vw / 2).toFixed(1)); view.setAttribute('y', ((v0[1] + v1[1]) / 2 - vh / 2).toFixed(1));
    view.setAttribute('width', vw.toFixed(1)); view.setAttribute('height', vh.toFixed(1));
  }
  if (PUB.pin) { const n = nodes.find(x => x.p.key === PUB.pin); if (n) pubPlaceTip(n); else pubHideTip(); }
}
function pubHideTip() {
  PUB.pin = null;
  const tip = P$('pubTip');
  if (tip) tip.hidden = true;
  pubRootEl().querySelectorAll('#pubOver .pub-pin.is-pinned').forEach(g => g.classList.remove('is-pinned'));
}
function pubShowTip(key) {
  const n = (PUB.nodes || []).find(x => x.p.key === key), tip = P$('pubTip');
  if (!n || !tip) return;
  PUB.pin = key;
  pubRootEl().querySelectorAll('#pubOver .pub-pin').forEach(g => g.classList.toggle('is-pinned', g.dataset.pubPin === key));
  const s = n.p.s, a = n.p.a, d = PUB.data;
  const where = pubPlace(s);
  const studs = d.names !== 'none' ? pubStudentsOf(s.id, a.id) : [];
  const others = s.advisor_ids.filter(id => id !== a.id).map(id => PUB.m.byId.get(id)).filter(Boolean);
  const link = /^https:\/\//i.test(String(s.map_url || '')) ? `<a class="pub-tip-link" href="${E(s.map_url)}" target="_blank" rel="noopener noreferrer">เปิดตำแหน่งจริงในแผนที่ ↗</a>` : '';
  const approx = {approx: 'พิกัดโดยประมาณ (จุดกลางตำบล)', amphoe: 'ไม่มีพิกัด หมุดนี้วางไว้กลางอำเภอ', province: 'ไม่มีพิกัด หมุดนี้วางไว้กลางจังหวัด'}[s.loc];
  tip.innerHTML = `<button type="button" class="pub-tip-x" aria-label="ปิด" data-pub-tipx>×</button><p class="pub-tip-title">${E(s.name)}</p><p class="pub-tip-muted">${E(where || '—')}</p>
    <div class="pub-tip-row">${pubBadge(a, 'sm')}<span>${E(a.name)}</span></div>${others.map(o => `<div class="pub-tip-row">${pubBadge(o, 'sm')}<span>${E(o.name)}</span></div>`).join('')}
    <p class="pub-tip-muted">ระยะทางถนน ${s.road_km != null ? N(s.road_km, 1) + ' กม.' : 'ยังไม่บันทึก'}${s.straight != null ? ' · เส้นตรง ' + N(s.straight, 1) + ' กม.' : ''}</p>
    ${studs.length ? `<ul class="pub-tip-list">${studs.map(x => `<li><span>${E(x.name)}</span>${pubStateChip(x.state)}</li>`).join('')}</ul>` : `<p class="pub-tip-muted">นักศึกษา ${N(s.students)} คน</p>`}
    ${approx ? `<p class="pub-tip-muted">${approx}</p>` : ''}${link}`;
  tip.hidden = false;
  pubPlaceTip(n);
  tip.querySelector('[data-pub-tipx]').onclick = e => { e.stopPropagation(); pubHideTip(); };
}
function pubPlaceTip(n) {
  const tip = P$('pubTip'), box = P$('pubMap'), svg = P$('pubSvg');
  if (!tip || tip.hidden || !box || !svg) return;
  const f = svg.clientWidth / PUB.ctx.w, W = box.clientWidth, H = box.clientHeight, tw = tip.offsetWidth, th = tip.offsetHeight;
  const x = n.x * f, y = n.y * f, r = n.r * f + 6;
  tip.style.left = Math.max(8, Math.min(W - tw - 8, x - tw / 2)) + 'px';
  tip.style.top = (y + r + th < H - 4 || y - r - th < 4 ? Math.min(y + r, Math.max(4, H - th - 4)) : y - r - th) + 'px';
}

/* ---------- เหตุการณ์ (ผูกครั้งเดียวต่อหน้า) ---------- */
function pubBind() {
  pubBindRoot($('publicHome'));
  if (!PUB_SHARED.loginBound) { PUB_SHARED.loginBound = true; $('loginBack')?.addEventListener('click', backToPublic); }
}
function pubBindRoot(root) {
  if (!root || root.dataset.pubBound) return;
  root.dataset.pubBound = '1';
  const use = () => { const inst = PUB_INST[root.id]; if (inst) PUB = inst; return inst; };
  root.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('[data-pub-login]')) { e.preventDefault(); openLogin(); return; }
    if (t.closest('[data-pub-retry]')) { pubLoad(); return; }
    if (!t.closest('[data-pub-pin],#pubSvg,[data-pub-sel],[data-pub-view],[data-pub-zoom],[data-pub-jump]')) return;
    if (!use()?.m) return;
    const pin = t.closest('[data-pub-pin]');
    if (pin) { e.stopPropagation(); pubShowTip(pin.dataset.pubPin); return; }
    if (t.closest('#pubSvg')) { pubHideTip(); return; }
    const sel = t.closest('[data-pub-sel]');
    if (sel) {
      e.preventDefault();
      const v = sel.dataset.pubSel;
      if (v !== '') pubSelect(Number(v));
      else if (PUB.sel != null) { PUB.sel = null; PUB.pin = null; pubRefreshSel(); }
      return;
    }
    const view = t.closest('[data-pub-view]');
    if (view && PUB.ctx) { PUB.view = view.dataset.pubView; PUB.t = {...PUB.ctx.views[PUB.view]}; pubPaint(); return; }
    const zoom = t.closest('[data-pub-zoom]');
    if (zoom && PUB.ctx) { pubZoomAt(Number(zoom.dataset.pubZoom), PUB.ctx.w / 2, PUB.ctx.h / 2); return; }
    const jump = t.closest('[data-pub-jump]');
    if (jump) { e.preventDefault(); pubRootEl().querySelector('#' + jump.dataset.pubJump)?.scrollIntoView({behavior: 'smooth', block: 'start'}); return; }
  });
  root.addEventListener('keydown', e => {
    const pin = e.target.closest?.('[data-pub-pin]');
    if (pin && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (use()) pubShowTip(pin.dataset.pubPin); }
    if (e.key === 'Escape' && use()) pubHideTip();
  });
  root.addEventListener('change', e => {
    if (e.target.id === 'pubOffering') pubLoad(Number(e.target.value));
  });
  if (!PUB_SHARED.resizeBound) {
    PUB_SHARED.resizeBound = true;
    let rz = 0;
    addEventListener('resize', () => {
      clearTimeout(rz);
      rz = setTimeout(() => {
        const keep = PUB;
        for (const inst of Object.values(PUB_INST)) {
          const box = document.getElementById(inst.rootId)?.querySelector('#pubMap');
          if (!inst.m || !box || !box.offsetParent || Math.abs((box.clientWidth || 0) - inst.w) <= 2) continue;
          PUB = inst; pubDrawMap();
        }
        PUB = keep;
      }, 150);
    });
  }
}

/* ---------- ใช้ในระบบหลังเข้าสู่ระบบ: วาดโซนลงในหน้าใดก็ได้ ----------
   rootId = กล่องที่คงอยู่ตลอด (เช่น view-map) · html(m) คืนเนื้อหาที่มี #pubMap (และส่วนอื่นตามต้องการ) */
async function pubEnsureGeo() {
  if (PUB_SHARED.geo) return PUB_SHARED.geo;
  try {
    const r = await fetch('/static/basemap.json?v=1');
    if (r.ok) PUB_SHARED.geo = pubGeo(await r.json());
  } catch (e) { /* แผนที่ฐานโหลดไม่ได้: ยังปักหมุดจากพิกัดได้ */ }
  return PUB_SHARED.geo;
}
function pubMount(rootId, mode, data, html, target) {
  const root = document.getElementById(rootId);
  if (!root || !data) return null;
  const inst = pubInstance(rootId, mode);
  if (inst.data?.offering?.id !== data.offering?.id) { inst.sel = null; inst.t = null; inst.view = 'all'; }
  inst.pin = null; inst.data = data;
  PUB = inst;
  inst.m = pubModel(data);
  if (inst.sel != null && !inst.m.byId.has(inst.sel)) inst.sel = null;
  const box = target ? root.querySelector(target) : root;
  if (!box) return null;
  box.innerHTML = html(inst.m);
  pubBindRoot(root);
  pubRefreshSel();
  return inst;
}
