/* MathScope v4.8
   - แผนที่และโซนนิเทศในระบบใช้แผนที่ชุดเดียวกับหน้าแรก (โรงเรียนที่ยังไม่มีพิกัดวางกลางอำเภอ/จังหวัดแบบหมุดขอบประ)
   - เมนู “สถานะการส่งงาน” ของนักศึกษาทุกคน + ดาวน์โหลด CSV เป็นหลักฐาน
   - อาจารย์เห็นงานที่นักศึกษาในสายส่งเข้ามาและรอตรวจ (หน้าแรก + ตัวเลขบนเมนู)
   - เมนู “รหัสเข้าใช้งาน” สร้างรหัสชั่วคราวเป็นชุด ดาวน์โหลด CSV และพิมพ์ใบแจกรหัส
   - ปุ่มลบประวัติทั้งหมด (สำรองฐานข้อมูลอัตโนมัติก่อนลบ)
   - ผู้ดูแลเปลี่ยนชื่อ คำโปรย สี และโลโก้ของเว็บ */
'use strict';

/* ---------- เมนูใหม่ ---------- */
NAV.splice(NAV.findIndex(n => n[0] === 'students') + 1, 0, ['status', '◷', 'สถานะการส่งงาน']);
NAV.splice(NAV.findIndex(n => n[0] === 'people') + 1, 0, ['accounts', '⚿', 'รหัสเข้าใช้งาน']);
NAVROLE.status = ['admin', 'teacher'];
NAVROLE.accounts = ['admin'];
titles.status = 'สถานะการส่งงานของนักศึกษา';
titles.accounts = 'รหัสเข้าใช้งาน';
titles.map = 'แผนที่และโซนนิเทศ';

const V48 = {
  zone: {key: null, at: 0, data: null, p: null},
  subs: {key: null, at: 0, data: null, p: null},
  st: '*', q: '', adv: '*',
  acctRole: 'student', acctFilter: 'unused', acctQ: '', acctSel: new Set()
};
function v48Cached(slot, key, url, force) {
  const c = V48[slot];
  if (!force && c.data && c.key === key && Date.now() - c.at < 15000) return Promise.resolve(c.data);
  if (c.p && c.key === key) return c.p;
  c.key = key;
  c.p = api(url).then(d => { if (c.key === key) { c.data = d; c.at = Date.now(); } return d; }).finally(() => { if (c.key === key) c.p = null; });
  return c.p;
}
const zoneData = force => v48Cached('zone', S.offeringId, '/api/zone?offering_id=' + encodeURIComponent(S.offeringId), force);
const subsData = force => v48Cached('subs', S.offeringId, '/api/submissions?offering_id=' + encodeURIComponent(S.offeringId), force);
const fmtTH = iso => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleString('th-TH', {day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit'}); };
function v48Ago(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return 'เมื่อสักครู่';
  if (s < 3600) return Math.round(s / 60) + ' นาทีที่แล้ว';
  if (s < 86400) return Math.round(s / 3600) + ' ชั่วโมงที่แล้ว';
  return Math.round(s / 86400) + ' วันที่แล้ว';
}
const v48State = st => `<span class="pub-state" style="--c:${PUB_STATE[st].color}">${PUB_STATE[st].label}</span>`;
const v48AdvColor = i => PUB_COLORS[i % PUB_COLORS.length];

/* ---------- เส้นทางมุมมองใหม่ ---------- */
const v48BaseRenderView = renderView;
renderView = function () {
  if (S.view === 'status') return renderStatusView();
  if (S.view === 'accounts') return renderAccountsView();
  return v48BaseRenderView();
};

/* ---------- หน้าแผนที่และโซนนิเทศ ---------- */
renderMapPage = async function () {
  const box = $('view-map');
  const head = sectionHeading('SUPERVISION ZONES', 'แผนที่และโซนรับผิดชอบของอาจารย์นิเทศ', `${E(S.catalog.term.title)} · ${E(courseLabel(OFF()))} · แตะชื่ออาจารย์เพื่อเน้นโซน แตะหมุดเพื่อดูโรงเรียนและสถานะการส่งงาน`);
  if (!box.querySelector('#pubMap')) box.innerHTML = head + `<div class="card"><div class="pub-map-empty">กำลังโหลดแผนที่…</div></div>`;
  let d;
  try { [d] = await Promise.all([zoneData(), pubEnsureGeo()]); } catch (e) { box.innerHTML = head + empty('โหลดแผนที่ไม่สำเร็จ', e.message); return; }
  if (S.view !== 'map') return;
  pubMount('view-map', 'app', d, m => {
    const tools = isAdmin() ? `<div class="row-actions v48-maptools"><button class="btn small" data-v48-go="schools">⌖ เพิ่มพิกัด/ลิงก์แผนที่โรงเรียน</button><button class="btn small soft" data-v48-go="status">◷ สถานะการส่งงาน</button></div>` : (isTeacher() ? `<div class="row-actions v48-maptools"><button class="btn small soft" data-v48-go="status">◷ สถานะการส่งงานในสายของฉัน</button></div>` : '');
    const kpi = (label, value, hint) => `<div class="kpi"><div class="label">${label}</div><div class="value number">${value}</div><div class="hint">${hint}</div></div>`;
    const kpis = `<div class="grid g4 v48-kpis">${kpi('โรงเรียน', N(m.schools.length), `${N(m.districts)} อำเภอ · ${N(m.provinces)} จังหวัด`)}${kpi('ปักหมุดได้', `${N(m.schools.length - m.unpinned)}/${N(m.schools.length)}`, m.approx ? `ตำแหน่งโดยประมาณ ${N(m.approx)} แห่ง` : 'ทุกแห่งมีพิกัด')}${kpi('อาจารย์นิเทศ', N(m.advisors.length), `นักศึกษา ${N(d.total)} คน`)}${kpi('ไกลสุด (ถนน)', m.maxRoad == null ? '—' : N(m.maxRoad, 1) + ' กม.', m.maxRoad == null ? 'ยังไม่มีระยะทางถนน' : m.over ? `เกิน ${N(m.limit)} กม. ${N(m.over)} แห่ง` : `ไม่เกินเกณฑ์ ${N(m.limit)} กม.`)}</div>`;
    return head + tools + kpis + `<div class="v48-zone">${d.total ? pubBodyHTML(d, m) : empty('ยังไม่มีรายชื่อนักศึกษาในรายวิชานี้', 'นำเข้ารายชื่อที่เมนูนำเข้าข้อมูล แล้วแผนที่และโซนจะแสดงที่นี่')}</div>`;
  });
  box.querySelectorAll('[data-v48-go]').forEach(b => { b.onclick = () => showView(b.dataset.v48Go); });
  const list = box.querySelector('#pubList');
  if (list && box.clientWidth >= 760) list.open = true;
};

/* ---------- หน้าแรกหลังเข้าสู่ระบบ: แผนที่โซนย่อ + งานรอตรวจ ---------- */
const v48BaseOverview = renderOverview;
renderOverview = function () {
  v48BaseOverview();
  if (!OFF()) return;
  v48HomeAdvisors();
  v48HomeMap();
  if (!isStudent()) v48Pending();
};
function v48HomeAdvisors() {
  const card = $('view-overview').querySelector('.home-main > .card:nth-child(2)');
  if (!card) return;
  card.querySelectorAll('.advisor-row').forEach((row, i) => {
    const dot = row.querySelector('.dot');
    if (dot) { dot.outerHTML = `<span class="pub-badge" style="background:${v48AdvColor(i)}">${i + 1}</span>`; }
    const a = advisorList()[i];
    if (!a) return;
    row.dataset.pubSel = a.id;
    row.classList.add('v48-sel');
    row.setAttribute('role', 'button'); row.setAttribute('tabindex', '0'); row.setAttribute('aria-pressed', 'false');
    row.title = 'แตะเพื่อเน้นโซนของ ' + a.name + ' บนแผนที่';
    row.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); row.click(); } };
  });
  card.querySelectorAll('.advisor-row .progressbar > div').forEach((bar, i) => { bar.style.background = v48AdvColor(i); });
  const head = card.querySelector('.card-head p');
  if (head) head.textContent += ' · แตะชื่อเพื่อเน้นโซนบนแผนที่';
}
async function v48HomeMap() {
  const card = $('view-overview').querySelector('.home-main > .card:first-child');
  if (!card) return;
  card.innerHTML = `<div class="card-head"><div><h3>แผนที่โรงเรียนทั้งรายวิชา</h3><p>หมุดสีและเลขตามอาจารย์นิเทศ · หมุดขอบประ = ตำแหน่งโดยประมาณ (กลางอำเภอ/จังหวัด)</p></div><span class="chip blue" id="homeZoneChip">…</span></div>
    <div class="v48-mini-tools" role="group" aria-label="ควบคุมแผนที่"><button type="button" class="btn small" data-pub-view="all">ทั้งหมด</button><button type="button" class="btn small" data-pub-view="near">รอบมหาวิทยาลัย</button><button type="button" class="btn small" data-pub-zoom="1.6" aria-label="ซูมเข้า">+</button><button type="button" class="btn small" data-pub-zoom="0.625" aria-label="ซูมออก">−</button></div>
    <div id="homeZone"><div class="pub-map-empty">กำลังโหลดแผนที่…</div></div>
    <p class="map-note" id="homeZoneNote">แตะหมุดเพื่อดูรายละเอียด · <a href="#" data-jump="map">เปิดแผนที่และโซนเต็ม →</a></p>`;
  card.classList.add('v48-homecard');
  card.querySelectorAll('[data-jump]').forEach(b => { b.onclick = e => { e.preventDefault(); showView(b.dataset.jump); }; });
  let d;
  try { [d] = await Promise.all([zoneData(), pubEnsureGeo()]); } catch (e) { const z = $('homeZone'); if (z) z.innerHTML = `<div class="pub-map-empty">${E(e.message)}</div>`; return; }
  if (S.view !== 'overview' || !$('homeZone')) return;
  pubMount('view-overview', 'mini', d, () => `<div class="pub-mapbox"><div class="pub-map" id="pubMap"></div></div><p class="muted small" id="pubSelName"></p>`, '#homeZone');
  const m = PUB_INST['view-overview']?.m;
  if (m) {
    $('homeZoneChip').textContent = `${N(m.schools.length - m.unpinned)}/${N(m.schools.length)} โรงเรียนบนแผนที่`;
    if (m.approx) $('homeZoneNote').insertAdjacentHTML('afterbegin', `ตำแหน่งโดยประมาณ ${N(m.approx)} แห่ง (ยังไม่มีพิกัดโรงเรียน) · `);
  }
}
async function v48Pending() {
  const host = $('view-overview').querySelector('.home-main');
  if (!host) return;
  host.insertAdjacentHTML('beforebegin', `<div class="card v48-pending" id="pendingCard"><div class="card-head"><div><h3>งานที่นักศึกษาส่งเข้ามา · รอตรวจ</h3><p>${isTeacher() ? 'นักศึกษาในสายนิเทศของคุณ' : 'ทุกสายนิเทศในรายวิชานี้'} · เรียงจากส่งล่าสุด</p></div><span class="chip" id="pendingChip">…</span></div><div id="pendingBody"><p class="muted small">กำลังโหลด…</p></div></div>`);
  let d;
  try { d = await subsData(); } catch (e) { const b = $('pendingBody'); if (b) b.innerHTML = `<p class="muted small">${E(e.message)}</p>`; return; }
  v48Badges(d);
  const body = $('pendingBody');
  if (!body || S.view !== 'overview') return;
  const by = new Map();
  for (const p of d.pending) { let g = by.get(p.eid); if (!g) { g = {...p, items: []}; by.set(p.eid, g); } g.items.push(p); }
  const groups = [...by.values()];
  $('pendingChip').className = 'chip ' + (groups.length ? 'warn' : 'good');
  $('pendingChip').textContent = groups.length ? `${N(groups.length)} คน · ${N(d.pending.length)} เกณฑ์` : 'ไม่มีงานค้างตรวจ';
  const st = d.states;
  const summary = `<div class="v48-pend-sum">${pubStack(st, d.total)}<span class="small muted">${PUB_STATES.map(([k, l]) => `${l} <b>${N(st[k] || 0)}</b>`).join(' · ')}</span></div>`;
  body.innerHTML = summary + (groups.length ? `<ul class="v48-pend-list">${groups.slice(0, 8).map(g => `<li><div><b>${E(g.student_name)}</b> <span class="muted small">${E(g.sid)}${isAdmin() ? ' · ' + E(g.teacher_name) : ''}${g.school_name ? ' · ' + E(g.school_name) : ''}</span><div class="small">ส่งรอตรวจ <b>${N(g.items.length)}</b> เกณฑ์: ${g.items.slice(0, 3).map(x => E(x.item_id + '. ' + x.item_name)).join(' · ')}${g.items.length > 3 ? ` และอีก ${N(g.items.length - 3)}` : ''}</div><div class="muted small">ส่งล่าสุด ${E(fmtTH(g.submitted_at))} (${E(v48Ago(g.submitted_at))})</div></div><button class="btn small primary" data-open-eid="${g.eid}">ตรวจงาน →</button></li>`).join('')}</ul>${groups.length > 8 ? `<p class="muted small">แสดง 8 จาก ${N(groups.length)} คน</p>` : ''}` : `<p class="muted small v48-pend-empty">ยังไม่มีงานที่ส่งแล้วรอตรวจ เมื่อนักศึกษาส่งลิงก์หลักฐาน รายการจะขึ้นที่นี่ทันทีที่หน้ารีเฟรช (ทุก 20 วินาที)</p>`) + `<div class="row-actions"><button class="btn small" data-jump="status">ดูสถานะการส่งงานทั้งหมด →</button></div>`;
  body.querySelectorAll('[data-open-eid]').forEach(b => { b.onclick = () => openAssessment(Number(b.dataset.openEid)); });
  body.querySelectorAll('[data-jump]').forEach(b => { b.onclick = () => showView(b.dataset.jump); });
}
function v48Badges(d) {
  const n = new Set(d.pending.map(p => p.eid)).size;
  for (const view of ['status', 'assessment']) {
    const btn = document.querySelector(`.navbtn[data-view="${view}"]`);
    if (!btn) continue;
    let b = btn.querySelector('.nav-badge');
    if (!n) { b?.remove(); continue; }
    if (!b) { b = document.createElement('span'); b.className = 'nav-badge'; btn.appendChild(b); }
    b.textContent = n > 99 ? '99+' : String(n);
    b.title = `นักศึกษา ${n} คนส่งงานรอตรวจ`;
  }
}
// ตัวเลขงานรอตรวจบนเมนูหลังเข้าสู่ระบบ (อาจารย์/ผู้ดูแล)
const v48BaseShowApp = showApp;
showApp = function () {
  v48BaseShowApp();
  $('publicHome').innerHTML = ''; // ไม่ให้ข้อมูลหน้าสาธารณะค้างใน DOM ระหว่างใช้งานระบบ
  if (!isStudent() && OFF()) subsData().then(v48Badges).catch(() => {});
};

/* ---------- สถานะการส่งงาน ---------- */
async function renderStatusView() {
  const box = $('view-status');
  const head = sectionHeading('SUBMISSION STATUS', 'สถานะการส่งงานของนักศึกษา', OFF() ? `${E(S.catalog.term.title)} · ${E(courseLabel(OFF()))} · ${isTeacher() ? 'เฉพาะนักศึกษาในสายนิเทศของคุณ' : 'นักศึกษาทุกคนในรายวิชา'}` : '');
  if (!OFF()) { box.innerHTML = head + empty('ยังไม่มีรายวิชาในภาคเรียนนี้', 'เลือกภาคเรียน/รายวิชาที่มุมขวาบน'); return; }
  if (!box.querySelector('#v48Rows') || V48.subs.key !== S.offeringId) box.innerHTML = head + `<div class="card"><p class="muted">กำลังโหลด…</p></div>`;
  let d;
  try { d = await subsData(); } catch (e) { box.innerHTML = head + empty('โหลดสถานะไม่สำเร็จ', e.message); return; }
  if (S.view !== 'status') return;
  v48Badges(d);
  const advs = [...new Map(d.rows.map(r => [r.advisor_id, r.teacher_name])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'th'));
  const st = d.states, pend = d.rows.filter(r => r.pending || r.draft).length;
  const filt = [['*', 'ทั้งหมด', d.total], ['pending', 'มีงานรอตรวจ/รอยืนยัน', pend], ...PUB_STATES.map(([k, l]) => [k, l, st[k] || 0])];
  box.innerHTML = head + `<div class="card v48-status-top">
      <div class="v48-status-sum">${pubStack(st, d.total)}<div class="v48-filters" role="group" aria-label="กรองตามสถานะ">${filt.map(([k, l, n]) => `<button type="button" class="pub-chip${V48.st === k ? ' is-on' : ''}" data-v48-st="${k}" aria-pressed="${V48.st === k}">${k !== '*' && k !== 'pending' ? `<i class="v48-swatch" style="background:${PUB_STATE[k].color}"></i>` : ''}${l} <b>${N(n)}</b></button>`).join('')}</div></div>
      <div class="toolbar v48-toolbar"><input id="v48Search" type="search" placeholder="ค้นหาชื่อ รหัส หรือโรงเรียน" value="${E(V48.q)}" aria-label="ค้นหานักศึกษา">${isAdmin() ? `<select id="v48Adv" aria-label="กรองตามอาจารย์นิเทศ"><option value="*">อาจารย์ทุกท่าน</option>${advs.map(([id, n]) => `<option value="${id}" ${String(id) === V48.adv ? 'selected' : ''}>${E(n)}</option>`).join('')}</select>` : ''}
        <a class="btn primary" href="/api/export/submissions/${S.offeringId}" download>⇩ ดาวน์โหลด CSV (หลักฐานสถานะการส่งงาน)</a><button class="btn soft" id="v48Reload" type="button">↻ รีเฟรช</button></div>
      <p class="muted small">ไฟล์ CSV มีวันเวลาที่ส่ง ลิงก์หลักฐาน และผลตรวจของทุกเกณฑ์ย่อย (เวลาประเทศไทย) พร้อมเวลาที่ดาวน์โหลดในชื่อไฟล์ ใช้เป็นหลักฐานการส่งงานได้ · ไม่มีคะแนนหรือเกรด · การดาวน์โหลดถูกบันทึกในประวัติการใช้งาน</p></div>
    <div class="card v48-tablecard"><div class="scroll-table"><table class="v48-table"><thead><tr><th>#</th><th>นักศึกษา</th><th>อาจารย์นิเทศ · โรงเรียน</th><th>การส่งรายเกณฑ์ (${N(d.items_count)} เกณฑ์)</th><th class="r">ส่งแล้ว</th><th class="r">ตรวจแล้ว</th><th>สถานะ</th><th>ส่งล่าสุด</th><th></th></tr></thead><tbody id="v48Rows"></tbody></table></div>
      <p class="muted small v48-legend"><span><i class="v48-dot none"></i>ยังไม่ส่ง</span><span><i class="v48-dot sub"></i>ส่งแล้ว · รอตรวจ</span><span><i class="v48-dot nil"></i>แจ้งว่าไม่มีหลักฐาน</span><span><i class="v48-dot rev"></i>อาจารย์ตรวจแล้ว</span><span>แตะ “เปิด” เพื่อดูลิงก์หลักฐานและตรวจ</span></p></div>`;
  const draw = () => {
    const q = V48.q.trim().toLowerCase();
    const list = d.rows.filter(r => (V48.st === '*' || (V48.st === 'pending' ? r.pending > 0 || r.draft > 0 : r.state === V48.st)) && (V48.adv === '*' || String(r.advisor_id) === V48.adv) &&
      (!q || [r.student_name, r.sid, r.school_name, r.teacher_name].some(v => String(v || '').toLowerCase().includes(q))));
    const items = new Map(d.items.map(i => [i.id, i]));
    $('v48Rows').innerHTML = list.map((r, i) => `<tr><td class="muted">${i + 1}</td><td><b>${E(r.student_name)}</b><div class="muted small">${E(r.sid)}${r.account_ready ? '' : ' · <span class="v48-warn">ยังไม่ตั้งรหัส</span>'}</div></td><td>${E(r.teacher_name)}<div class="muted small">${E(r.school_name || 'ยังไม่ระบุโรงเรียน')}</div></td>
      <td><span class="v48-dots">${r.items.map(x => `<i class="v48-dot ${x.reviewed ? 'rev' : x.url ? 'sub' : x.none ? 'nil' : 'none'}" title="${E('เกณฑ์ ' + x.id + ' ' + (items.get(x.id)?.name || '') + ' · ' + (x.reviewed ? 'ตรวจแล้ว ' + fmtTH(x.reviewed_at) : x.url ? 'ส่งเมื่อ ' + fmtTH(x.submitted_at) + ' · รอตรวจ' : x.none ? 'นักศึกษาแจ้งว่าไม่มีหลักฐาน' + (x.none_note ? ': ' + x.none_note : '') : 'ยังไม่ส่ง'))}"></i>`).join('')}</span></td>
      <td class="r number">${N(r.evidence)}/${N(d.items_count)}${r.none ? `<div class="muted small">ไม่มีหลักฐาน ${N(r.none)}</div>` : ''}</td><td class="r number">${N(r.reviewed)}/${N(d.items_count)}${r.pending ? `<div class="v48-warn small">รอตรวจ ${N(r.pending)}</div>` : ''}${r.draft ? `<div class="v48-warn small">รอกดยืนยัน ${N(r.draft)}</div>` : ''}</td><td>${v48State(r.state)}</td><td class="small">${E(fmtTH(r.last_submitted))}</td><td><div class="row-actions v49-rowbtns"><button class="btn small ${r.pending || r.draft ? 'primary' : ''}" data-open-eid="${r.eid}">${r.pending ? 'ตรวจ' : r.draft ? 'ยืนยันผล' : 'เปิด'}</button>${isAdmin() ? `<button class="btn small ghost" data-v49-reset="${r.student_id}" data-name="${E(r.student_name)}" title="ออกรหัสชั่วคราวใหม่ (กรณีลืมรหัสผ่าน · ผู้ดูแลระบบเท่านั้น)">รหัสใหม่</button>` : ''}</div></td></tr>`).join('') ||
      `<tr><td colspan="9" class="muted">ไม่พบนักศึกษาตามเงื่อนไขที่เลือก</td></tr>`;
    $('v48Rows').querySelectorAll('[data-open-eid]').forEach(b => { b.onclick = () => openAssessment(Number(b.dataset.openEid)); });
  };
  draw();
  box.querySelectorAll('[data-v48-st]').forEach(b => { b.onclick = () => { V48.st = b.dataset.v48St; renderStatusView(); }; });
  $('v48Search').oninput = e => { V48.q = e.target.value; draw(); };
  if ($('v48Adv')) $('v48Adv').onchange = e => { V48.adv = e.target.value; draw(); };
  $('v48Reload').onclick = async () => { await subsData(true); renderStatusView(); };
}

/* ---------- รหัสเข้าใช้งาน (ผู้ดูแล) ---------- */
function v48Accounts(role) {
  const ee = S.catalog.enrollments || [];
  if (role === 'student') {
    const users = new Map((S.catalog.students || []).map(u => [u.id, u]));
    return ee.map(e => ({...(users.get(e.student_id) || {id: e.student_id, username: e.sid, display_name: e.student_name, must_change: 1, active: 1}), track: e.track_name, teacher: e.teacher_name, school: e.school_name || ''}))
      .sort((a, b) => a.display_name.localeCompare(b.display_name, 'th'));
  }
  const trackIds = new Set((S.catalog.tracks || []).map(t => t.id));
  const ids = new Set(ee.map(e => e.advisor_id));
  for (const x of S.catalog.teacher_tracks || []) if (trackIds.has(x.track_id)) ids.add(x.teacher_id);
  const count = new Map();
  for (const e of ee) count.set(e.advisor_id, (count.get(e.advisor_id) || 0) + 1);
  return (S.catalog.teachers || []).filter(u => ids.has(u.id)).map(u => ({...u, track: '', teacher: `นักศึกษา ${N(count.get(u.id) || 0)} คน`, school: ''}))
    .sort((a, b) => a.display_name.localeCompare(b.display_name, 'th'));
}
function renderAccountsView() {
  const box = $('view-accounts');
  if (!isAdmin()) return;
  const head = sectionHeading('ACCESS CODES', 'รหัสเข้าใช้งานสำหรับแจกนักศึกษาและอาจารย์', OFF() ? `${E(S.catalog.term.title)} · ${E(courseLabel(OFF()))}` : '');
  if (!OFF()) { box.innerHTML = head + empty('ยังไม่มีรายวิชาในภาคเรียนนี้', 'เปิดรายวิชาและนำเข้ารายชื่อก่อน'); return; }
  const role = V48.acctRole, all = v48Accounts(role).filter(u => u.active !== 0);
  const unused = all.filter(u => u.must_change), ready = all.length - unused.length;
  const q = V48.acctQ.trim().toLowerCase();
  const list = all.filter(u => (V48.acctFilter === '*' || (V48.acctFilter === 'unused' ? u.must_change : !u.must_change)) && (!q || [u.display_name, u.username, u.school, u.teacher].some(v => String(v || '').toLowerCase().includes(q))));
  for (const id of [...V48.acctSel]) if (!all.some(u => u.id === id)) V48.acctSel.delete(id);
  const sel = all.filter(u => V48.acctSel.has(u.id));
  const counts = {student: v48Accounts('student').length, teacher: v48Accounts('teacher').length};
  box.innerHTML = head + `<div class="card v48-acct-top">
      <div class="tabstrip" role="tablist">${[['student', 'นักศึกษา'], ['teacher', 'อาจารย์นิเทศ']].map(([k, l]) => `<button class="tab ${role === k ? 'active' : ''}" role="tab" aria-selected="${role === k}" data-v48-role="${k}">${l} (${N(counts[k])})</button>`).join('')}</div>
      <div class="grid g3 v48-acct-kpis"><div class="kpi"><div class="label">บัญชีในรายวิชานี้</div><div class="value number">${N(all.length)}</div><div class="hint">${role === 'student' ? 'นักศึกษาที่มีรายชื่อในรายวิชา' : 'อาจารย์ที่ดูแลสายในรายวิชา'}</div></div><div class="kpi"><div class="label">ยังไม่ได้ตั้งรหัสเอง</div><div class="value number">${N(unused.length)}</div><div class="hint">ยังใช้รหัสชั่วคราว/ยังไม่เคยเข้าใช้</div></div><div class="kpi"><div class="label">ตั้งรหัสของตนเองแล้ว</div><div class="value number">${N(ready)}</div><div class="hint">เข้าใช้งานแล้วอย่างน้อย 1 ครั้ง</div></div></div>
      <div class="panel-note v48-acct-note">ระบบเก็บรหัสผ่านแบบเข้ารหัสทางเดียว จึงเปิดดูรหัสเดิมย้อนหลังไม่ได้ ปุ่มด้านล่างจะ<b>สร้างรหัสชั่วคราวชุดใหม่แทนรหัสเดิม</b> แล้วให้ดาวน์โหลด CSV หรือพิมพ์ใบแจกรหัสได้ทันที (แสดงครั้งเดียว) ผู้ใช้ต้องเปลี่ยนรหัสเองเมื่อเข้าสู่ระบบครั้งแรก · ส่งให้เป็นรายบุคคล ไม่ควรโพสต์ไฟล์รวมในกลุ่ม</div>
      <div class="row-actions"><button class="btn primary" id="v48GenUnused" ${unused.length ? '' : 'disabled'}>⚿ สร้างรหัสให้ผู้ที่ยังไม่ตั้งรหัสเอง (${N(unused.length)} คน)</button><button class="btn" id="v48GenSel" ${sel.length ? '' : 'disabled'}>สร้างรหัสใหม่ให้ที่เลือก (${N(sel.length)} คน)</button></div></div>
    <div class="card"><div class="toolbar v48-toolbar"><div class="v48-filters" role="group" aria-label="กรองบัญชี">${[['unused', 'ยังไม่ตั้งรหัสเอง', unused.length], ['ready', 'ตั้งรหัสแล้ว', ready], ['*', 'ทั้งหมด', all.length]].map(([k, l, n]) => `<button type="button" class="pub-chip${V48.acctFilter === k ? ' is-on' : ''}" data-v48-af="${k}" aria-pressed="${V48.acctFilter === k}">${l} <b>${N(n)}</b></button>`).join('')}</div><input id="v48AcctQ" type="search" placeholder="ค้นหาชื่อ ชื่อผู้ใช้ หรือโรงเรียน" value="${E(V48.acctQ)}" aria-label="ค้นหาบัญชี"></div>
      <div class="scroll-table"><table class="v48-table"><thead><tr><th><input type="checkbox" id="v48All" aria-label="เลือกทั้งหมดในรายการ" ${list.length && list.every(u => V48.acctSel.has(u.id)) ? 'checked' : ''}></th><th>ชื่อ</th><th>ชื่อผู้ใช้</th><th>${role === 'student' ? 'สายนิเทศ · อาจารย์ · โรงเรียน' : 'ภาระงาน'}</th><th>สถานะบัญชี</th></tr></thead>
      <tbody>${list.map(u => `<tr><td><input type="checkbox" data-v48-pick="${u.id}" aria-label="เลือก ${E(u.display_name)}" ${V48.acctSel.has(u.id) ? 'checked' : ''}></td><td><b>${E(u.display_name)}</b></td><td><code>${E(u.username)}</code></td><td class="small">${role === 'student' ? `${E(u.track)} · ${E(u.teacher)}<div class="muted">${E(u.school || 'ยังไม่ระบุโรงเรียน')}</div>` : E(u.teacher)}</td><td>${u.must_change ? '<span class="chip warn">ยังไม่ตั้งรหัสเอง</span>' : '<span class="chip good">ตั้งรหัสแล้ว</span>'}</td></tr>`).join('') || `<tr><td colspan="5" class="muted">ไม่มีบัญชีตามเงื่อนไขที่เลือก</td></tr>`}</tbody></table></div></div>`;
  box.querySelectorAll('[data-v48-role]').forEach(b => { b.onclick = () => { V48.acctRole = b.dataset.v48Role; V48.acctSel.clear(); renderAccountsView(); }; });
  box.querySelectorAll('[data-v48-af]').forEach(b => { b.onclick = () => { V48.acctFilter = b.dataset.v48Af; renderAccountsView(); }; });
  box.querySelectorAll('[data-v48-pick]').forEach(c => { c.onchange = () => { const id = Number(c.dataset.v48Pick); c.checked ? V48.acctSel.add(id) : V48.acctSel.delete(id); renderAccountsView(); }; });
  $('v48All').onchange = e => { for (const u of list) e.target.checked ? V48.acctSel.add(u.id) : V48.acctSel.delete(u.id); renderAccountsView(); };
  $('v48AcctQ').onchange = e => { V48.acctQ = e.target.value; renderAccountsView(); };
  $('v48GenUnused').onclick = () => v48Generate('unused', unused);
  $('v48GenSel').onclick = () => v48Generate('ids', sel);
}
function v48Generate(scope, users) {
  if (!users.length) return;
  const own = users.filter(u => !u.must_change).length;
  const who = V48.acctRole === 'student' ? 'นักศึกษา' : 'อาจารย์';
  modal(`<p class="eyebrow">CONFIRM</p><h2>สร้างรหัสชั่วคราวใหม่ ${N(users.length)} บัญชี</h2>
    <p>รหัสชุดใหม่จะ<b>แทนรหัสเดิม</b>ของ${who}ที่เลือก ระบบจะแสดงรหัสให้ดาวน์โหลดได้ครั้งเดียว</p>
    ${own ? `<p class="panel-note danger-note">มี ${N(own)} คนที่ตั้งรหัสของตนเองแล้ว รหัสนั้นจะใช้ไม่ได้ทันที และต้องเข้าด้วยรหัสใหม่ที่แจก</p>` : ''}
    <div class="row-actions" style="margin-top:16px"><button class="btn primary" id="v48GenGo">ยืนยันสร้างรหัส</button><button class="btn" id="v48GenCancel">ยกเลิก</button></div><p class="muted small" id="v48GenMsg"></p>`);
  $('v48GenCancel').onclick = closeModal;
  $('v48GenGo').onclick = async () => {
    const btn = $('v48GenGo');
    btn.disabled = true; $('v48GenCancel').disabled = true;
    $('v48GenMsg').textContent = `กำลังสร้างรหัส ${N(users.length)} บัญชี… อาจใช้เวลาประมาณ ${Math.max(2, Math.ceil(users.length * .08))} วินาที`;
    try {
      const r = await api('/api/admin/credentials', 'POST', {offering_id: S.offeringId, role: V48.acctRole, scope, ids: users.map(u => u.id)});
      V48.acctSel.clear();
      v48ShowCredentials(r.credentials);
      loadCatalog(S.termId, S.offeringId).then(() => { if (S.view === 'accounts') renderAccountsView(); }).catch(() => {});
    } catch (e) { $('v48GenMsg').textContent = e.message; btn.disabled = false; $('v48GenCancel').disabled = false; }
  };
}
function v48ShowCredentials(creds) {
  const url = location.origin + '/#login';
  const course = courseLabel(OFF()), term = S.catalog.term?.title || '';
  modal(`<p class="eyebrow">CONFIDENTIAL · ONE TIME</p><h2>รหัสชั่วคราวชุดใหม่ ${N(creds.length)} บัญชี</h2>
    <p class="panel-note danger-note">แสดงได้ครั้งนี้ครั้งเดียว — ดาวน์โหลดหรือพิมพ์ก่อนปิดหน้าต่าง ระบบไม่เก็บรหัสจริง ผู้ใช้ต้องเปลี่ยนรหัสเมื่อเข้าครั้งแรก · เข้าสู่ระบบที่ <code>${E(url)}</code></p>
    <div class="row-actions" style="margin:12px 0"><button class="btn primary" id="v48CredCsv">⇩ ดาวน์โหลด CSV</button><button class="btn" id="v48CredPrint">🖨 พิมพ์ใบแจกรหัส (ตัดแจกรายคน)</button></div>
    <div class="creds-table scroll-table"><table><thead><tr><th>ชื่อ</th><th>ชื่อผู้ใช้</th><th>รหัสชั่วคราว</th>${creds[0]?.role === 'student' ? '<th>อาจารย์นิเทศ</th>' : ''}</tr></thead><tbody>${creds.map(c => `<tr><td>${E(c.display_name)}</td><td>${E(c.username)}</td><td><code>${E(c.password)}</code></td>${c.role === 'student' ? `<td class="small">${E(c.teacher || '')}</td>` : ''}</tr>`).join('')}</tbody></table></div>`);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  $('v48CredCsv').onclick = () => downloadText(`MathScope_รหัสเข้าใช้งาน_${creds[0]?.role || ''}_${stamp}.csv`,
    ['ชื่อ-สกุล,ชื่อผู้ใช้,รหัสผ่านชั่วคราว,บทบาท,สายนิเทศ,อาจารย์นิเทศ,โรงเรียน,รายวิชา,ภาคเรียน,เข้าสู่ระบบที่']
      .concat(creds.map(c => [c.display_name, c.username, c.password, roleName[c.role] || c.role, c.track, c.teacher, c.school, course, term, url].map(x => '"' + String(x ?? '').replace(/"/g, '""') + '"').join(','))).join('\n'));
  $('v48CredPrint').onclick = () => v48PrintSlips(creds, url, course, term);
}
function v48PrintSlips(creds, url, course, term) {
  const box = $('printSlips');
  box.innerHTML = creds.map(c => `<div class="slip"><div class="slip-head">${typeof brandMarkHTML === 'function' ? brandMarkHTML('slip-mark') : ''}<b>${E(typeof brandPlain === 'function' ? brandPlain() : 'MathScope KSU')}</b><span>${E(course)} · ${E(term)}</span></div>
    <div class="slip-name">${E(c.display_name)}</div>${c.teacher && c.role === 'student' ? `<div class="slip-sub">อาจารย์นิเทศ: ${E(c.teacher)}${c.school ? ' · ' + E(c.school) : ''}</div>` : ''}
    <table><tr><th>ชื่อผู้ใช้</th><td>${E(c.username)}</td></tr><tr><th>รหัสชั่วคราว</th><td><code>${E(c.password)}</code></td></tr><tr><th>เข้าสู่ระบบที่</th><td>${E(url)}</td></tr></table>
    <p>เข้าสู่ระบบแล้วระบบจะให้ตั้งรหัสใหม่อย่างน้อย 8 ตัวอักษร · เก็บใบนี้เป็นความลับ</p></div>`).join('');
  document.body.classList.add('printing-slips');
  const done = () => { document.body.classList.remove('printing-slips'); box.innerHTML = ''; removeEventListener('afterprint', done); };
  addEventListener('afterprint', done);
  setTimeout(() => { window.print(); setTimeout(() => { if (document.body.classList.contains('printing-slips')) done(); }, 60000); }, 50);
}

/* ---------- ประวัติการใช้งาน + ลบทั้งหมด ---------- */
const V48_ACTIONS = {
  'login': 'เข้าสู่ระบบ', 'password-change': 'เปลี่ยนรหัสผ่าน', 'password-reset': 'รีเซ็ตรหัสผ่าน', 'admin-password-recovery': 'กู้รหัสผู้ดูแล',
  'import-roster': 'นำเข้ารายชื่อ', 'credentials-issue': 'สร้างรหัสเข้าใช้งาน', 'export-submissions': 'ดาวน์โหลด CSV สถานะการส่งงาน',
  'audit-cleared': 'ลบประวัติทั้งหมด', 'branding-save': 'แก้ตราสัญลักษณ์เว็บ', 'evidence-save': 'ส่งหลักฐาน', 'review-save': 'บันทึกผลตรวจ'
};
renderAudit = function () {
  api('/api/admin/audit?limit=200').then(data => {
    $('view-audit').innerHTML = sectionHeading('AUDIT TRAIL', 'ประวัติการเข้าใช้และเปลี่ยนแปลงข้อมูล', 'บันทึกผู้กระทำ วันเวลา (เวลาประเทศไทย) และประเภทการเปลี่ยนแปลง ช่วยตรวจสอบความโปร่งใส') +
      `<div class="toolbar v48-toolbar"><span class="muted small">แสดงล่าสุด ${N(data.length)} รายการ</span><button class="btn danger" id="v48ClearAudit" type="button">🗑 ลบประวัติทั้งหมด</button></div>
      <div class="card"><div class="audit-list">${data.map(x => `<div class="audit-entry"><span class="chip blue" title="${E(x.action)}">${E(V48_ACTIONS[x.action] || x.action)}</span> <b>${E(x.actor_name || 'ระบบ')}</b> · ${E(x.target)}<span class="v48-audit-time">${E(fmtTH(x.at))}</span></div>`).join('') || empty('ยังไม่มีบันทึก', 'จะปรากฏเมื่อมีการใช้งาน')}</div></div>`;
    $('v48ClearAudit').onclick = v48ClearAudit;
  }).catch(e => toast(e.message, true));
};
function v48ClearAudit() {
  modal(`<p class="eyebrow">DELETE HISTORY</p><h2>ลบประวัติการใช้งานทั้งหมด</h2>
    <p>ลบบันทึกการเข้าใช้และการเปลี่ยนแปลงทุกรายการออกจากหน้านี้ <b>ไม่ลบ</b>รายชื่อ หลักฐาน ผลตรวจ หรือการตั้งค่า</p>
    <p class="panel-note">ก่อนลบ ระบบจะสำรองฐานข้อมูลทั้งไฟล์ไว้ในโฟลเดอร์ <code>data/backups</code> อัตโนมัติ และเก็บบันทึก 1 รายการว่าใครลบเมื่อใด</p>
    <label style="margin-top:12px">พิมพ์คำว่า <b>ลบทั้งหมด</b> เพื่อยืนยัน<input id="v48ClearTxt" autocomplete="off"></label>
    <div class="row-actions" style="margin-top:14px"><button class="btn danger" id="v48ClearGo" disabled>ลบประวัติทั้งหมด</button><button class="btn" id="v48ClearNo">ยกเลิก</button></div><p class="muted small" id="v48ClearMsg"></p>`);
  $('v48ClearTxt').oninput = e => { $('v48ClearGo').disabled = e.target.value.trim() !== 'ลบทั้งหมด'; };
  $('v48ClearNo').onclick = closeModal;
  $('v48ClearGo').onclick = async () => {
    $('v48ClearGo').disabled = true;
    try {
      const r = await api('/api/admin/audit/clear', 'POST', {confirm: $('v48ClearTxt').value});
      closeModal();
      toast(`ลบประวัติ ${N(r.deleted)} รายการแล้ว · สำรองไว้ที่ data/backups/${r.backup}`);
      renderAudit();
    } catch (e) { $('v48ClearMsg').textContent = e.message; $('v48ClearGo').disabled = false; }
  };
}

/* ตราสัญลักษณ์เว็บ: ย้ายไปแท็บ “รูปลักษณ์และโลโก้” ใน mathscope-v49.js */

// ถ้าระบบเข้าสู่หน้าหลักก่อนไฟล์นี้โหลดเสร็จ ให้สร้างเมนูใหม่อีกครั้งเพื่อให้มีเมนูที่เพิ่มในรุ่นนี้
if (S.me && !S.me.user.must_change && S.catalog && !$('shell').classList.contains('hidden')) showApp();
