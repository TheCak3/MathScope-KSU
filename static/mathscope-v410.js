/* MathScope v4.10
   - ส่งผลทั้งสาย: อาจารย์แก้ไขผลได้เรื่อย ๆ จนกว่าจะกด “ส่งผลทั้งสาย” แล้วสายนั้นถูกล็อก (อาจารย์และนักศึกษาแก้ไม่ได้)
     อาจารย์กด “ขอปลดล็อก” พร้อมเหตุผล · ผู้ดูแลระบบเป็นผู้ปลดล็อกรายสาย
   - นักศึกษา: ส่ง แก้ไข หรือลบลิงก์หลักฐานรายเกณฑ์ได้ (กันส่งลิงก์ผิด) จนกว่าอาจารย์ส่งผลทั้งสาย
   - รูปลักษณ์เว็บไซต์และโลโก้ (ผู้ดูแล) ย้ายมาอยู่ที่เมนู “บัญชีของฉัน”
   - แท็บ “ภาพรวมการตั้งค่า”: ภาคเรียน → รายวิชา → Rubric/เกรด/สายนิเทศ/รายชื่อ ใช้ได้ทุกภาคเรียน หลายวิชาต่อภาคเรียน
   - เกณฑ์แบบระดับคุณภาพ (เช่น 5 ระดับ) ทำงานร่วมกับตัวสร้างเกณฑ์ใน mathscope-v4.js และหน้าประเมินใน mathscope-v49.js */
'use strict';

const V410 = {lines: {key: '', at: 0, data: null, p: null}, edit: new Set()};

Object.assign(V48_ACTIONS, {'line-submit': 'ส่งผลการประเมินทั้งสาย', 'line-unlock': 'ปลดล็อกสายนิเทศ', 'line-unlock-request': 'ขอปลดล็อกสายนิเทศ'});
{
  const n = NAV.find(x => x[0] === 'admin');
  if (n) n[2] = 'ตั้งค่าภาคเรียน รายวิชา และ Rubric';
  titles.admin = 'ตั้งค่าภาคเรียน / รายวิชา / Rubric';
}

/* ---------- ตัวช่วย ---------- */
function v410Prompt(title, html, opt = {}) {
  const {ok = 'ส่ง', label = '', placeholder = '', min = 0, max = 300, value = ''} = opt;
  return new Promise(res => {
    modal(`<p class="eyebrow">REQUEST</p><h2>${E(title)}</h2>${html}<form id="v410PForm" class="stack"><label>${E(label)}<textarea name="v" rows="3" maxlength="${max}" ${min ? `required minlength="${min}"` : ''} placeholder="${E(placeholder)}">${E(value)}</textarea></label><div class="row-actions"><button class="btn primary">${E(ok)}</button><button type="button" class="btn" id="v410PNo">ยกเลิก</button></div></form>`);
    $('v410PForm').onsubmit = e => { e.preventDefault(); const v = txt(formVal(e.target).v); closeModal(); res(v); };
    $('v410PNo').onclick = () => { closeModal(); res(null); };
  });
}
function v410Rerender(focusId) {
  const y = window.scrollY;
  renderAssessment();
  if (typeof enhanceViewV3 === 'function') enhanceViewV3();
  window.scrollTo({top: y, behavior: 'instant'});
  if (focusId) document.querySelector(`#view-assessment [data-v410-form="${CSS.escape(focusId)}"] input[name=url]`)?.focus({preventScroll: true});
}
const v410Jumps = list => `<div class="v49-jumps">${list.map(it => `<button type="button" class="v49-jump" data-v49-jump="${E(it.id)}" title="${E(it.name)}">${E(it.id)}</button>`).join('')}</div>`;

/* ---------- สถานะการส่งผลรายสาย ---------- */
function v410Lines(force) {
  const c = V410.lines, key = String(S.offeringId || '');
  if (!key || isStudent()) return Promise.resolve({lines: [], offering_locked: false});
  if (!force && c.key === key && c.data && Date.now() - c.at < 15000) return Promise.resolve(c.data);
  if (c.p && c.key === key) return c.p;
  c.key = key;
  c.p = api('/api/lines?offering_id=' + encodeURIComponent(key)).then(d => { c.data = d; c.at = Date.now(); return d; }).finally(() => { c.p = null; });
  return c.p;
}
async function v410After() {
  V410.lines.at = 0;
  if (typeof V48 === 'object') V48.subs.at = 0;
  if (S.view === 'assessment' && S.selectedId) { try { S.assessment = await api('/api/assessment/' + S.selectedId); } catch (e) { /* แสดงหน้าเดิม */ } }
  try { await loadCatalog(S.termId, S.offeringId); } catch (e) { toast(e.message, true); }
  const y = window.scrollY;
  renderView();
  if (typeof enhanceViewV3 === 'function') enhanceViewV3();
  window.scrollTo({top: y, behavior: 'instant'});
  v410LineCards(true);
}
async function v410Submit(adv, name) {
  let L;
  try { L = (await v410Lines(true)).lines.find(x => x.advisor_id === adv); } catch (er) { toast(er.message, true); return; }
  if (!L) return;
  if (L.complete < L.students) { toast(`ยังยืนยันผลไม่ครบ ${L.students - L.complete} คน`, true); return; }
  const ok = await v49Ask(`ส่งผลการประเมินทั้งสาย${isAdmin() ? ' · ' + name : ''}?`, `<div class="v49-ask-sum"><div><span>นักศึกษาในสาย</span><b>${N(L.students)}</b></div><div><span>ยืนยันผลครบ</span><b>${N(L.complete)}</b></div></div>
    <ul class="v49-ask-list"><li>ผลของทุกคนในสายนี้เป็น<b>ผลทางการ</b>และถูก<b>ล็อก</b></li><li>อาจารย์แก้คะแนนไม่ได้ และนักศึกษาส่ง แก้ไข หรือลบลิงก์หลักฐานไม่ได้</li><li>ถ้าภายหลังนักศึกษาขอส่งงานเพิ่ม ให้กด “ขอปลดล็อก” แล้วผู้ดูแลระบบจะปลดล็อกให้</li></ul>`, 'ส่งผลทั้งสาย');
  if (!ok) return;
  try {
    await api('/api/lines/submit', 'POST', {offering_id: S.offeringId, advisor_id: adv});
    toast('ส่งผลทั้งสายแล้ว · ผลของสายนี้ถูกล็อก');
    await v410After();
  } catch (er) { toast(er.message, true); }
}
async function v410Request() {
  let L = null;
  try { L = (await v410Lines(true)).lines[0]; } catch (e) { /* ใช้ค่าว่าง */ }
  const reason = await v410Prompt('ขอปลดล็อกสายนิเทศ', '<p>ระบุเหตุผลให้ผู้ดูแลระบบ เมื่อผู้ดูแลปลดล็อกแล้ว คุณแก้ไขผลได้ตามปกติ และนักศึกษาส่งลิงก์ใหม่ได้ แก้เสร็จแล้วกด “ส่งผลทั้งสาย” อีกครั้ง</p>',
    {ok: 'ส่งคำขอ', label: 'เหตุผลที่ขอปลดล็อก', placeholder: 'เช่น นักศึกษา 2 คนขอส่งงานเพิ่มเกณฑ์ 3.2', min: 3, value: L?.unlock_reason || ''});
  if (!reason) return;
  try {
    await api('/api/lines/request-unlock', 'POST', {offering_id: S.offeringId, reason});
    toast('ส่งคำขอปลดล็อกถึงผู้ดูแลระบบแล้ว');
    V410.lines.at = 0; v410LineCards(true);
  } catch (er) { toast(er.message, true); }
}
async function v410Unlock(adv, name) {
  let L = null;
  try { L = (await v410Lines(true)).lines.find(x => x.advisor_id === adv); } catch (e) { /* ไม่มีรายละเอียดคำขอ */ }
  const ok = await v49Ask(`ปลดล็อกสายของ ${name}?`, `${L?.unlock_reason ? `<p class="panel-note">คำขอจากอาจารย์ (${E(fmtTH(L.unlock_requested_at))}): ${E(L.unlock_reason)}</p>` : ''}
    <p>อาจารย์จะแก้ไขผลการประเมินได้อีกครั้ง และนักศึกษาในสายนี้ส่ง แก้ไข หรือลบลิงก์หลักฐานได้ เกณฑ์ที่นักศึกษาส่งลิงก์ใหม่จะกลับไปรอตรวจ</p>
    <p class="small muted">ผลที่ยืนยันไว้ยังอยู่ครบ · อาจารย์ต้องกด “ส่งผลทั้งสาย” อีกครั้งเมื่อแก้ไขเสร็จ · การปลดล็อกถูกบันทึกในประวัติการใช้งาน</p>`, 'ปลดล็อกสายนี้');
  if (!ok) return;
  try {
    await api('/api/lines/unlock', 'POST', {offering_id: S.offeringId, advisor_id: adv});
    toast(`ปลดล็อกสายของ ${name} แล้ว`);
    await v410After();
  } catch (er) { toast(er.message, true); }
}
document.addEventListener('click', e => {
  const s = e.target.closest('[data-v410-submit]');
  if (s) { e.preventDefault(); v410Submit(Number(s.dataset.v410Submit), s.dataset.name || ''); return; }
  const u = e.target.closest('[data-v410-unlock]');
  if (u) { e.preventDefault(); v410Unlock(Number(u.dataset.v410Unlock), u.dataset.name || ''); return; }
  const r = e.target.closest('[data-v410-request]');
  if (r) { e.preventDefault(); v410Request(); return; }
  const o = e.target.closest('[data-v410-open]');
  if (o) { e.preventDefault(); openAssessment(Number(o.dataset.v410Open)); }
});

// หน้าประเมิน (อาจารย์/ผู้ดูแล): แถบแจ้งว่าสายนี้ส่งผลแล้ว และปุ่มส่งผลเมื่อยืนยันครบทุกคน
function v410LineBanner(d) {
  const L = d.line, st = d.student, ev = d.evaluation;
  const act = isAdmin() ? `<button type="button" class="btn small primary" data-v410-unlock="${st.advisor_id}" data-name="${E(st.teacher_name)}">ปลดล็อกสายของ ${E(st.teacher_name)}</button>`
    : '<button type="button" class="btn small" data-v410-request>ขอปลดล็อกจากผู้ดูแล</button>';
  return `<div class="v49-banner info v410-locked"><div><b>🔒 ส่งผลทั้งสายแล้ว</b> เมื่อ ${E(fmtTH(L.submitted_at))}${L.submitted_by ? ' โดย ' + E(L.submitted_by) : ''} · ผลของนักศึกษาทุกคนในสายนี้ถูกล็อก${ev.complete ? ` · ผลทางการ ${N(ev.score)} คะแนน · เกรด ${E(ev.grade)}` : ''}</div>
    <div class="row-actions">${act}<span class="small">${isAdmin() ? 'ปลดล็อกเมื่อมีเหตุจำเป็น เช่น นักศึกษาขอส่งงานเพิ่ม แล้วอาจารย์แก้ไขและส่งผลใหม่' : 'ถ้านักศึกษาขอส่งงานเพิ่มหรือต้องแก้คะแนน กดขอปลดล็อก ผู้ดูแลระบบเป็นผู้ปลดล็อกให้'}</span></div></div>`;
}
function v410LineReady(d) {
  if (d.offering.locked || d.line) return '';
  const adv = d.student.advisor_id, mine = (S.catalog.enrollments || []).filter(e => e.advisor_id === adv);
  if (!mine.length || !mine.every(e => e.evaluation?.complete)) return '';
  return `<button type="button" class="btn small primary" data-v410-submit="${adv}" data-name="${E(d.student.teacher_name)}">ยืนยันครบทุกคนแล้ว · ส่งผลทั้งสาย →</button>`;
}

// การ์ดการส่งผลรายสาย: หน้าแรก + หน้าสถานะการส่งงาน (อาจารย์เห็นสายตนเอง ผู้ดูแลเห็นทุกสาย)
function v410TeacherLine(d) {
  const L = d.lines[0];
  if (!L) return '';
  const all = L.complete === L.students;
  const chip = L.submitted_at ? '<span class="chip good">🔒 ส่งผลแล้ว</span>' : all ? '<span class="chip good">พร้อมส่ง</span>' : `<span class="chip warn">ยืนยันแล้ว ${N(L.complete)}/${N(L.students)} คน</span>`;
  let body;
  if (d.offering_locked) body = '<p class="muted small">รายวิชานี้ถูกล็อกโดยผู้ดูแลระบบแล้ว ผลทั้งหมดเป็นผลทางการ</p>';
  else if (L.submitted_at) {
    body = `<p class="small">ส่งเมื่อ ${E(fmtTH(L.submitted_at))}${L.submitted_by ? ' โดย ' + E(L.submitted_by) : ''} · ผลของทุกคนในสายเป็นผลทางการและถูกล็อก</p>
      ${L.unlock_requested_at ? `<p class="v410-req-note">ส่งคำขอปลดล็อกแล้วเมื่อ ${E(fmtTH(L.unlock_requested_at))}: “${E(L.unlock_reason)}” · รอผู้ดูแลระบบ</p>` : ''}
      <div class="row-actions"><button type="button" class="btn small" data-v410-request>${L.unlock_requested_at ? 'แก้ไขเหตุผลที่ขอปลดล็อก' : 'ขอปลดล็อก (เช่น นักศึกษาขอส่งงานเพิ่ม)'}</button></div>`;
  } else {
    const left = (S.catalog.enrollments || []).filter(e => e.advisor_id === L.advisor_id && !e.evaluation?.complete);
    body = `<div class="v410-progress" role="img" aria-label="ยืนยันผลแล้ว ${L.complete} จาก ${L.students} คน"><b style="width:${L.students ? L.complete / L.students * 100 : 0}%"></b></div>
      <p class="small">${all ? 'ยืนยันผลครบทุกคนแล้ว ตรวจทานอีกครั้งแล้วกดส่งผลทั้งสาย' : `ยังยืนยันผลไม่ครบ ${N(L.students - L.complete)} คน — แก้ไขและยืนยันผลได้เรื่อย ๆ จนกว่าจะกดส่งผลทั้งสาย`}</p>
      <div class="row-actions">${all ? `<button type="button" class="btn primary" data-v410-submit="${L.advisor_id}">ส่งผลทั้งสาย (${N(L.students)} คน)</button>` : `<button type="button" class="btn" disabled title="ยืนยันผลให้ครบทุกคนก่อน">ส่งผลทั้งสาย</button>${left[0] ? `<button type="button" class="btn small primary" data-v410-open="${left[0].id}">ไปยืนยันผล: ${E(left[0].student_name)} →</button>` : ''}`}</div>
      <p class="muted small">เมื่อส่งแล้ว ระบบล็อกผลของทั้งสาย (อาจารย์และนักศึกษาแก้ไม่ได้) ถ้าภายหลังต้องแก้ไข ให้กดขอปลดล็อก ผู้ดูแลระบบเป็นผู้ปลดล็อก</p>`;
  }
  return `<div class="card v410-line"><div class="card-head"><div><h3>ส่งผลการประเมินทั้งสาย</h3><p>${E(courseLabel(OFF()))}${L.tracks.length ? ' · ' + E(L.tracks.join(', ')) : ''} · ${N(L.students)} คน</p></div>${chip}</div>${body}</div>`;
}
function v410AdminLines(d) {
  const ls = d.lines;
  if (!ls.length) return '';
  const sub = ls.filter(l => l.submitted_at).length, req = ls.filter(l => l.submitted_at && l.unlock_requested_at).length;
  const state = l => l.submitted_at ? (l.unlock_requested_at ? '<span class="chip warn">ขอปลดล็อก</span>' : '<span class="chip good">🔒 ส่งผลแล้ว</span>')
    : l.complete === l.students ? '<span class="chip blue">ยืนยันครบ · รออาจารย์ส่ง</span>' : `<span class="chip light">กำลังประเมิน</span>`;
  const act = l => l.submitted_at ? `<button type="button" class="btn small ${l.unlock_requested_at ? 'primary' : ''}" data-v410-unlock="${l.advisor_id}" data-name="${E(l.teacher_name)}">ปลดล็อก</button>`
    : !d.offering_locked && l.complete === l.students ? `<button type="button" class="btn small" data-v410-submit="${l.advisor_id}" data-name="${E(l.teacher_name)}">ส่งผลแทน</button>` : '';
  const rows = ls.map(l => `<tr class="${l.submitted_at && l.unlock_requested_at ? 'v410-row-req' : ''}"><td><div class="td-name">${E(l.teacher_name)}</div><div class="td-sub">${E(l.tracks.join(', '))}</div></td><td class="td-num">${N(l.complete)}/${N(l.students)}</td>
    <td>${state(l)}${l.submitted_at ? `<div class="td-sub">${E(fmtTH(l.submitted_at))}</div>` : ''}${l.submitted_at && l.unlock_requested_at ? `<div class="td-sub v410-req-note">“${E(l.unlock_reason)}” · ${E(v48Ago(l.unlock_requested_at))}</div>` : ''}</td><td>${act(l)}</td></tr>`).join('');
  return `<div class="card v410-line"><div class="card-head"><div><h3>การส่งผลรายสายนิเทศ</h3><p>${E(courseLabel(OFF()))} · ส่งผลแล้ว ${N(sub)}/${N(ls.length)} สาย${req ? ` · <b class="v48-warn">คำขอปลดล็อก ${N(req)} รายการ</b>` : ''}</p></div><span class="chip ${sub === ls.length ? 'good' : 'light'}">${sub === ls.length ? 'ส่งครบทุกสาย' : `รอ ${N(ls.length - sub)} สาย`}</span></div>
    <div class="scroll-table"><table><thead><tr><th>อาจารย์นิเทศ / สาย</th><th>ยืนยันครบ (คน)</th><th>สถานะ</th><th>จัดการ</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="muted small">อาจารย์แก้ไขผลได้จนกว่าจะกด “ส่งผลทั้งสาย” · ส่งแล้วสายนั้นถูกล็อก ผู้ดูแลปลดล็อกได้เมื่อมีเหตุจำเป็น (เช่น นักศึกษาขอส่งงานเพิ่ม) · ล็อกทั้งรายวิชาได้ที่เมนูตั้งค่า → รายวิชาในภาคเรียน</p></div>`;
}
async function v410LineCards(force) {
  if (!S.me || isStudent() || !OFF()) return;
  const hosts = document.querySelectorAll('[data-v410-lines]');
  let d;
  try { d = await v410Lines(force); } catch (e) { hosts.forEach(h => { h.innerHTML = ''; }); return; }
  if (isAdmin()) {
    const req = d.lines.filter(l => l.submitted_at && l.unlock_requested_at).length;
    v49Badge('overview', req, `คำขอปลดล็อกสายนิเทศ ${req} รายการ`);
  }
  const html = isAdmin() ? v410AdminLines(d) : v410TeacherLine(d);
  document.querySelectorAll('[data-v410-lines]').forEach(h => { h.innerHTML = html; });
}
const v410BasePending = v48Pending;
v48Pending = async function () {
  const p = v410BasePending();
  const card = $('pendingCard');
  if (card && !$('view-overview').querySelector('[data-v410-lines]')) card.insertAdjacentHTML('afterend', '<div class="v410-line-host" data-v410-lines></div>');
  v410LineCards();
  return p;
};
const v410BaseStatus = renderStatusView;
renderStatusView = async function () {
  await v410BaseStatus();
  const top = $('view-status').querySelector('.v48-status-top');
  if (top && !top.querySelector('[data-v410-lines]')) top.insertAdjacentHTML('afterbegin', '<div class="v410-line-host" data-v410-lines></div>');
  v410LineCards();
};

/* ---------- หน้าส่งหลักฐาน (นักศึกษา): ส่ง แก้ไข ลบลิงก์ ---------- */
renderAssessment = function () {
  if (isStudent()) return v410StudentAssessment();
  return v49StaffAssessment();
};
function v410StudentAssessment() {
  const view = $('view-assessment'), ee = S.catalog.enrollments || [];
  const head = (desc, actions = '') => sectionHeading('EVIDENCE · RUBRIC', 'ส่งหลักฐานตามเกณฑ์การประเมิน', desc, actions);
  if (!ee.length) { view.innerHTML = head('ตามเกณฑ์การให้คะแนนของรายวิชา') + empty('ยังไม่มีรายชื่อของคุณในรายวิชานี้', 'โปรดติดต่ออาจารย์นิเทศหรือผู้ดูแลระบบ'); return; }
  let sel = ee.find(e => e.id === S.selectedId);
  if (!sel) { sel = ee[0]; S.selectedId = sel.id; S.assessment = null; }
  if (!S.assessment || S.assessment.student.id !== S.selectedId) {
    view.innerHTML = head('กำลังโหลดข้อมูล โปรดรอสักครู่');
    api('/api/assessment/' + S.selectedId).then(x => { S.assessment = x; renderAssessment(); if (typeof enhanceViewV3 === 'function') enhanceViewV3(); }).catch(e => toast(e.message, true));
    return;
  }
  const d = S.assessment, st = d.student, term = d.offering, ev = d.evaluation, rubric = term.rubric, line = d.line;
  const canEdit = !term.locked && !line;
  const byId = new Map(ev.items.map(r => [r.id, r]));
  const n = rubric.items.length, sent = ev.items.filter(hasEvidence).length;
  const missing = rubric.items.filter(it => !hasEvidence(byId.get(String(it.id))));
  const showResult = ev.complete && !ev.results_hidden && ev.grade;

  const item = it => {
    const id = String(it.id), r = byId.get(id), evd = r.evidence, has = hasEvidence(r);
    const editing = canEdit && (!has || V410.edit.has(id));
    const status = r.reviewed ? '<span class="chip good">อาจารย์ตรวจแล้ว</span>' : has ? '<span class="chip blue">ส่งแล้ว · รอตรวจ</span>' : '<span class="chip warn">ยังไม่ส่ง</span>';
    const link = has ? safeLink(evd.url) : '#';
    const shown = has && !editing ? `<div class="v410-ev"><div class="v49-ev">${link !== '#' ? `<a class="btn small primary" href="${E(link)}" target="_blank" rel="noopener noreferrer">เปิดดูลิงก์ ↗</a>` : ''}<div class="v49-ev-meta"><b title="${E(evd.url)}">${E(v49Host(evd.url))}</b><span>ส่งเมื่อ ${E(fmtTH(evd.updated_at))}</span></div></div>
        <div class="evidence-link v49-ev-url">${E(evd.url)}</div>${evd.note ? `<p class="caption">คำอธิบาย: ${E(evd.note)}</p>` : ''}
        ${canEdit ? `<div class="row-actions v410-ev-actions"><button type="button" class="btn small" data-v410-edit="${E(id)}">✎ แก้ไขลิงก์</button><button type="button" class="btn small ghost v410-del" data-v410-del="${E(id)}">ลบลิงก์</button></div>${r.reviewed ? '<p class="small muted">อาจารย์ยืนยันผลเกณฑ์นี้แล้ว ถ้าแก้ไขหรือลบลิงก์ เกณฑ์นี้จะกลับไปรอตรวจใหม่</p>' : ''}` : ''}</div>` : '';
    const form = editing ? `<form class="v410-ev-form" data-v410-form="${E(id)}" novalidate><label>ลิงก์หลักฐาน (URL)<input name="url" type="url" maxlength="2048" inputmode="url" autocomplete="off" placeholder="https://drive.google.com/…" value="${E(has ? evd.url : '')}"></label>
        <label>คำอธิบาย (ไม่บังคับ)<input name="note" maxlength="500" placeholder="เช่น แผนการสอนหน่วยที่ 2 ฉบับแก้ไข" value="${E(has ? evd.note || '' : '')}"></label>
        <div class="row-actions"><button class="btn small teal" type="submit">${has ? 'บันทึกลิงก์ใหม่' : 'ส่งลิงก์หลักฐาน'}</button>${has ? `<button type="button" class="btn small ghost" data-v410-cancel="${E(id)}">ยกเลิก</button>` : ''}</div></form>` : '';
    const none = !has && !canEdit ? '<span class="chip warn">ไม่ได้ส่งลิงก์หลักฐาน</span>' : '';
    const ind = it.mode === 'levels'
      ? `<ol class="check-list v410-lv-list">${(it.levels || []).map((x, i) => `<li class="${r.checks && r.checks[i] ? 'is-on' : ''}"><b>${N(x.score)} · ${E(x.label)}</b>${x.desc ? ' — ' + E(x.desc) : ''}</li>`).join('')}</ol>`
      : r.checks == null ? `<ol class="check-list">${it.checks.map(l => `<li>${E(l)}</li>`).join('')}</ol>`
        : it.checks.map((l, i) => `<label class="checkline disabled"><input type="checkbox" disabled ${r.checks[i] ? 'checked' : ''}><span>${E(l)}</span></label>`).join('');
    return `<div class="rubric-item v410-sitem ${has ? 'has-ev' : ''}" data-item="${E(id)}"><div class="rubric-top"><div><b>${E(id)} · ${E(it.name)}</b><small>เต็ม ${N(it.max)} คะแนน · ${E(rubricModeLabel(it))}</small></div><span class="item-chips">${status}</span></div>
      <div class="rubric-body"><details class="v410-ind"><summary>${it.mode === 'levels' ? `ระดับคุณภาพที่อาจารย์ใช้ตัดสิน (${(it.levels || []).length} ระดับ)` : `ตัวบ่งชี้ที่อาจารย์ใช้ตรวจ (${it.checks.length} ข้อ)`}</summary>${ind}</details>
        <div class="v49-evblock"><div class="caption"><strong>หลักฐานของฉัน</strong>${canEdit ? ' · ส่ง แก้ไข หรือลบลิงก์ได้จนกว่าอาจารย์จะส่งผลทั้งสาย' : ''}</div>${shown}${form}${none}</div>
        ${r.note ? `<p class="panel-note"><b>ข้อเสนอแนะจากอาจารย์:</b> ${E(r.note)}</p>` : ''}</div></div>`;
  };
  const groups = rubric.groups.map(g => `<div class="rubric-group-heading"><strong>${E(g.title)}</strong><span style="float:right">${N(g.max)} คะแนน</span></div>${rubric.items.filter(it => it.group === g.id).map(item).join('')}`).join('');
  const banner = term.locked ? '<div class="v49-banner info"><b>รายวิชานี้ปิดการแก้ไขแล้ว</b> · ดูลิงก์ที่ส่งไว้ได้ แต่ส่งหรือแก้ไขไม่ได้</div>'
    : line ? `<div class="v49-banner info v410-locked"><div><b>🔒 อาจารย์นิเทศส่งผลการประเมินของสายแล้ว</b> เมื่อ ${E(fmtTH(line.submitted_at))} · ส่ง แก้ไข หรือลบลิงก์หลักฐานไม่ได้แล้ว</div><span class="small">ถ้าจำเป็นต้องส่งงานเพิ่มหรือพบว่าส่งลิงก์ผิด ให้แจ้งอาจารย์นิเทศ (${E(st.teacher_name)}) เพื่อขอให้ผู้ดูแลระบบปลดล็อก</span></div>`
    : missing.length ? `<div class="v49-banner warn"><div><b>ส่งหลักฐานแล้ว ${N(sent)}/${N(n)} เกณฑ์</b> — ยังไม่ส่ง ${N(missing.length)} เกณฑ์ · แตะรหัสเพื่อไปยังเกณฑ์นั้น</div>${v410Jumps(missing.slice(0, 24))}</div>`
      : '<div class="v49-banner good"><div><b>✓ ส่งหลักฐานครบทุกเกณฑ์แล้ว</b> · แก้ไขหรือเปลี่ยนลิงก์ได้จนกว่าอาจารย์จะส่งผลทั้งสาย</div></div>';
  const side = `<div class="card sticky-card v49-side"><div class="card-head"><h3>สรุปของฉัน</h3></div>
    <div class="score-tile" style="margin-top:4px"><span>ส่งหลักฐานแล้ว</span><div class="huge number">${N(sent)}<small class="of">/${N(n)}</small></div><span>เกณฑ์ย่อย</span><div class="score-bar"><b style="width:${n ? sent / n * 100 : 0}%"></b></div></div>
    <div class="grid g2" style="gap:8px;text-align:center;margin-top:13px"><div class="summary-grade"><div class="small">อาจารย์ตรวจแล้ว</div><strong>${N(ev.reviewed)}/${N(n)}</strong></div><div class="summary-grade" style="background:#f0f6ff;border-color:#deebfc;color:#315eb1"><div class="small">${showResult ? 'เกรด' : 'ผลประเมิน'}</div><strong>${showResult ? E(ev.grade) : '—'}</strong></div></div>
    <div style="margin:12px 0">${statusChip(ev.status)}</div>
    <p class="rubric-note">${ev.results_hidden ? 'คะแนนและเกรดเปิดให้เฉพาะอาจารย์นิเทศในสายและผู้ดูแลระบบ · ดูได้ว่าส่งครบหรือยัง เกณฑ์ใดตรวจแล้ว และอ่านข้อเสนอแนะ' : showResult ? `ผลทางการ ${N(ev.score)} คะแนน · เกรด ${E(ev.grade)}` : 'คะแนนและเกรดแสดงเมื่ออาจารย์ยืนยันผลครบทุกเกณฑ์'}${line ? ' · อาจารย์ส่งผลทั้งสายแล้ว' : ''}</p>
    ${canEdit && missing.length ? `<div class="v49-left"><div class="small"><b>ยังไม่ส่ง ${N(missing.length)} เกณฑ์</b> · แตะเพื่อไปยังเกณฑ์</div>${v410Jumps(missing)}</div>` : ''}
    <p class="panel-note" style="margin-top:12px">ตั้งสิทธิ์ไฟล์ให้อาจารย์เปิดดูได้ และหลีกเลี่ยงการเผยแพร่ข้อมูลผู้เรียนโดยไม่จำเป็น · ส่งลิงก์ผิด กด “แก้ไขลิงก์” หรือ “ลบลิงก์” ได้ทันที</p></div>`;
  view.innerHTML = head(canEdit ? 'วางลิงก์หลักฐานทีละเกณฑ์ · แก้ไขหรือลบได้จนกว่าอาจารย์นิเทศจะส่งผลทั้งสาย' : 'ดูหลักฐานที่ส่งและข้อเสนอแนะจากอาจารย์',
    `<button type="button" class="btn soft" data-to-criteria>◈ ดูเกณฑ์ทั้งหมด</button>${showResult ? `<a class="btn" href="/api/pdf/student/${S.selectedId}" target="_blank">▤ ผลประเมิน PDF</a>` : ''}`) +
    `<div class="student-profile" style="margin-bottom:14px"><div class="initial">${iconName(st.student_name)}</div><div><strong>${E(st.student_name)}</strong><div class="sub">${E(st.sid)} · ${E(st.track_name)} · อาจารย์นิเทศ ${E(st.teacher_name)}</div><div class="sub">${E(courseLabel(term))} · ${E(term.term_title)}</div><div class="sub">${E(st.school_name || 'รอเลือกโรงเรียน')} · ${E(st.province || '')}</div></div><span class="chip ${canEdit ? 'blue' : 'warn'}" style="margin-left:auto">${term.locked ? 'ปิดการแก้ไข' : line ? '🔒 ส่งผลแล้ว' : 'เปิดส่งหลักฐาน'}</span></div>
    ${banner}<div class="student-detail-grid"><div class="rubric-panel">${groups}</div>${side}</div>`;

  view.querySelectorAll('[data-v410-form]').forEach(f => { f.onsubmit = e => { e.preventDefault(); v410SaveEvidence(f.dataset.v410Form, f); }; });
  view.querySelectorAll('[data-v410-edit]').forEach(b => { b.onclick = () => { V410.edit.add(b.dataset.v410Edit); v410Rerender(b.dataset.v410Edit); }; });
  view.querySelectorAll('[data-v410-cancel]').forEach(b => { b.onclick = () => { V410.edit.delete(b.dataset.v410Cancel); v410Rerender(); }; });
  view.querySelectorAll('[data-v410-del]').forEach(b => { b.onclick = () => v410DeleteEvidence(b.dataset.v410Del); });
  view.querySelectorAll('[data-v49-jump]').forEach(b => { b.onclick = () => v49Jump(b.dataset.v49Jump); });
}
async function v410Reload() {
  S.assessment = await api('/api/assessment/' + S.selectedId);
  loadCatalog(S.termId, S.offeringId).catch(() => {});
}
async function v410SaveEvidence(id, form) {
  const v = formVal(form), url = String(v.url || '').trim(), note = String(v.note || '').trim();
  if (!url) { toast('วางลิงก์หลักฐานก่อน (ถ้าต้องการนำลิงก์ออก กด “ลบลิงก์”)', true); form.elements.url.focus(); return; }
  let ok = false;
  try { const u = new URL(url); ok = ['http:', 'https:'].includes(u.protocol) && !!u.hostname; } catch (e) { ok = false; }
  if (!ok) { toast('ลิงก์ต้องขึ้นต้นด้วย https:// หรือ http:// เช่น https://drive.google.com/…', true); form.elements.url.focus(); return; }
  const r = S.assessment.evaluation.items.find(x => x.id === id), old = hasEvidence(r) ? r.evidence : null;
  if (old && old.url === url && (old.note || '') === note) { V410.edit.delete(id); v410Rerender(); return; }
  if (old && r.reviewed && !await v49Ask(`เปลี่ยนลิงก์หลักฐานเกณฑ์ ${id}?`, '<p>อาจารย์ยืนยันผลเกณฑ์นี้แล้ว ถ้าเปลี่ยนลิงก์ เกณฑ์นี้จะกลับไป<b>รอตรวจใหม่</b> และอาจารย์จะเห็นว่ามีการส่งลิงก์ใหม่</p>', 'บันทึกลิงก์ใหม่')) return;
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  try {
    await api(`/api/evidence/${S.selectedId}/${encodeURIComponent(id)}`, 'PUT', {url, note});
    V410.edit.delete(id);
    await v410Reload();
    v410Rerender();
    toast(old ? `บันทึกลิงก์ใหม่ของเกณฑ์ ${id} แล้ว` : `ส่งลิงก์หลักฐานเกณฑ์ ${id} แล้ว`);
  } catch (er) {
    toast(er.message, true); btn.disabled = false;
    if (/ส่งผล|ปิดการแก้ไข/.test(er.message)) { try { await v410Reload(); v410Rerender(); } catch (e) { /* แสดงหน้าเดิม */ } }
  }
}
async function v410DeleteEvidence(id) {
  const r = S.assessment.evaluation.items.find(x => x.id === id);
  if (!hasEvidence(r)) return;
  if (!await v49Ask(`ลบลิงก์หลักฐานเกณฑ์ ${id}?`, `<p class="v49-ev-url">${E(r.evidence.url)}</p><p>ลิงก์นี้จะถูกนำออกจากระบบ (ไฟล์ต้นฉบับในไดรฟ์ของคุณไม่ถูกลบ) แล้วส่งลิงก์ที่ถูกต้องใหม่ได้ทันที${r.reviewed ? ' · <b>อาจารย์ยืนยันผลเกณฑ์นี้แล้ว เกณฑ์นี้จะกลับไปรอตรวจ</b>' : ''}</p>`, 'ลบลิงก์', true)) return;
  try {
    await api(`/api/evidence/${S.selectedId}/${encodeURIComponent(id)}`, 'PUT', {url: '', note: ''});
    V410.edit.delete(id);
    await v410Reload();
    v410Rerender(id);
    toast(`ลบลิงก์ของเกณฑ์ ${id} แล้ว · ส่งลิงก์ใหม่ได้ในช่องเดิม`);
  } catch (er) { toast(er.message, true); }
}

/* ---------- บัญชีของฉัน: รูปลักษณ์เว็บไซต์และโลโก้ (ผู้ดูแล) ---------- */
const v410BaseAccount = renderAccount;
renderAccount = function () {
  v410BaseAccount();
  if (!isAdmin() || $('v410Brand')) return;
  $('view-account').insertAdjacentHTML('beforeend', `<div class="card v410-brand" id="v410Brand"><div class="card-head"><div><h3>รูปลักษณ์เว็บไซต์และโลโก้</h3><p>ชื่อระบบ สีธีม โลโก้ และชื่อหน่วยงาน ใช้กับทุกหน้าและทุกบทบาท · แก้ได้เฉพาะผู้ดูแลระบบ</p></div><span class="chip blue">ผู้ดูแลระบบ</span></div><div id="brandHost"><p class="muted">กำลังโหลด…</p></div></div>`);
  v49BrandCard();
};

/* ---------- แท็บ “ภาพรวมการตั้งค่า” (ผู้ดูแล) ---------- */
function adminSetupTab() {
  const C = S.catalog, terms = C.terms || [], term = C.term, o = OFF();
  const tracks = C.tracks || [], ee = C.enrollments || [];
  const staffed = new Set((C.teacher_tracks || []).filter(x => tracks.some(t => t.id === x.track_id)).map(x => x.track_id));
  const advisors = new Set(ee.map(e => e.advisor_id)), noSchool = ee.filter(e => !e.school_id).length;
  const rb = o?.rubric, total = rb ? sumMax(rb.items) : 0, lvN = rb ? rb.items.filter(i => i.mode === 'levels').length : 0;
  const stu = new Set(ee.map(e => e.student_id)), first = (C.students || []).filter(s => stu.has(s.id) && s.must_change).length;
  const steps = [
    [term ? 'done' : 'todo', 'ภาคเรียน', term ? `${E(term.title)} · ${term.active ? 'เปิดใช้งาน' : 'ไม่ใช้งาน'} · ${term.locked ? 'ล็อกแล้ว' : 'แก้ไขได้'}` : 'ยังไม่มีภาคเรียน', 'terms', 'จัดการภาคเรียน'],
    [o ? 'done' : 'todo', 'รายวิชาที่เปิดในภาคเรียน', `${N((C.offerings || []).length)} รายวิชา${o ? ' · กำลังตั้งค่า ' + E(courseLabel(o)) : ' · เปิดรายวิชาก่อน'}`, 'courses', 'รายวิชาในภาคเรียน'],
    [!o ? 'todo' : Math.abs(total - 100) < 1e-6 ? 'done' : 'warn', 'Rubric ของรายวิชา', o ? `${N(rb.groups.length)} องค์ประกอบ · ${N(rb.items.length)} เกณฑ์ย่อย · รวม ${N(total)}/100${lvN ? ` · แบบระดับคุณภาพ ${N(lvN)} เกณฑ์` : ''}` : '—', 'rubric', 'Rubric'],
    [o && o.grades?.length ? 'done' : 'todo', 'เกณฑ์ตัดเกรด', o ? [...o.grades].sort((a, b) => b.min - a.min).map(g => `${E(g.grade)} ≥${N(g.min)}`).join(' · ') : '—', 'grades', 'เกณฑ์ตัดเกรด'],
    [!tracks.length ? 'todo' : staffed.size < tracks.length ? 'warn' : 'done', 'สายนิเทศและอาจารย์ประจำสาย', `${N(tracks.length)} สาย${tracks.length ? ` · มีอาจารย์ประจำ ${N(staffed.size)} สาย` : ''}${staffed.size < tracks.length ? ` · <b>${N(tracks.length - staffed.size)} สายยังไม่มีอาจารย์</b>` : ''}`, 'view:people', 'ผู้ใช้และสายนิเทศ'],
    [!ee.length ? 'todo' : noSchool ? 'warn' : 'done', 'รายชื่อนักศึกษาและโรงเรียน', `${N(ee.length)} คน · อาจารย์นิเทศ ${N(advisors.size)} ท่าน${noSchool ? ` · <b>${N(noSchool)} คนยังไม่ระบุโรงเรียน</b>` : ''}`, 'view:import', 'นำเข้าข้อมูล'],
    [!ee.length ? 'todo' : first ? 'warn' : 'done', 'รหัสเข้าใช้งาน', ee.length ? (first ? `นักศึกษา ${N(first)} คนยังไม่ได้เข้าระบบ/เปลี่ยนรหัสครั้งแรก` : 'นักศึกษาทุกคนตั้งรหัสของตนเองแล้ว') : '—', 'view:accounts', 'รหัสเข้าใช้งาน'],
    ['todo', 'ระหว่างภาคเรียน: ติดตามและส่งผลรายสาย', '<span data-v410-setup-lines>กำลังโหลด…</span>', 'view:status', 'สถานะการส่งงาน'],
    [term?.locked || o?.locked ? 'done' : 'todo', 'ปิดภาคเรียน', 'ส่งผลครบทุกสาย → ล็อกรายวิชา → ส่งออก CSV/PDF → สำรองฐานข้อมูล → บันทึก Rubric เป็นแม่แบบ', 'courses', 'ล็อกและส่งออก']
  ];
  const stepLi = ([state, title, detail, go, label], i) => `<li class="v410-step is-${state}" ${i === 7 ? 'data-v410-step-lines' : ''}><span class="v410-dot" aria-hidden="true">${state === 'done' ? '✓' : state === 'warn' ? '!' : i + 1}</span><div><b>${i + 1}. ${title}</b><div class="small muted">${detail}</div></div><button type="button" class="btn small" data-v410-go="${go}">${label} →</button></li>`;
  const tree = terms.map(t => {
    const offs = termOfferings(t.id), cur = t.id === S.termId;
    return `<article class="v410-term ${cur ? 'is-cur' : ''}"><header><div><b>${E(t.title)}</b><span class="small muted">ปีการศึกษา ${E(t.year)} / ภาคเรียน ${E(t.semester)}</span></div><span class="item-chips">${t.active ? '<span class="chip good">ใช้งาน</span>' : '<span class="chip light">ไม่ใช้งาน</span>'}${t.locked ? '<span class="chip bad">ล็อก</span>' : ''}</span></header>
      ${offs.length ? `<ul>${offs.map(x => `<li><button type="button" class="v410-off ${x.id === S.offeringId ? 'is-cur' : ''}" data-v410-goto="${t.id}:${x.id}" aria-current="${x.id === S.offeringId}"><span>${E(courseLabel(x))}</span><small>${N(x.students || 0)} คน${x.locked ? ' · ล็อก' : ''}${x.id === S.offeringId ? ' · กำลังดู' : ''}</small></button></li>`).join('')}</ul>` : '<p class="muted small">ยังไม่เปิดรายวิชา</p>'}
      <div class="row-actions">${cur ? (t.locked ? '' : '<button type="button" class="btn small" data-v410-addoff>+ เปิดรายวิชาในภาคเรียนนี้</button>') : `<button type="button" class="btn small" data-v410-goto="${t.id}:">เปิดดูภาคเรียนนี้</button>`}</div></article>`;
  }).join('');
  return `<div class="pane-title"><div><h3>ภาพรวมการตั้งค่า · ใช้ได้ทุกภาคเรียน</h3><p class="muted small">ภาคเรียนหนึ่งเปิดได้หลายรายวิชา แต่ละรายวิชามี Rubric เกรด สายนิเทศ รายชื่อ และคะแนนของตนเอง · เริ่มภาคเรียนใหม่โดยคัดลอกโครงสร้างจากภาคเรียนเดิมได้ ผลย้อนหลังไม่ถูกเขียนทับ</p></div><div class="row-actions"><button type="button" class="btn primary" data-v410-newterm>+ เริ่มภาคเรียนใหม่</button></div></div>
    <ol class="v410-flow" aria-label="โครงสร้างข้อมูลของระบบ">${['ภาคเรียน', 'รายวิชาที่เปิด', 'Rubric + เกรด', 'สายนิเทศ + อาจารย์', 'นักศึกษา + โรงเรียน', 'ประเมิน → ส่งผลรายสาย'].map(x => `<li>${x}</li>`).join('')}</ol>
    <div class="v410-setup"><section><h4>ภาคเรียนและรายวิชาทั้งหมด</h4><p class="muted small">แตะรายวิชาเพื่อสลับไปตั้งค่าหรือดูข้อมูลของวิชานั้น (ทุกเมนูจะแสดงรายวิชาที่เลือก)</p><div class="v410-terms">${tree || empty('ยังไม่มีภาคเรียน', 'กด “+ เริ่มภาคเรียนใหม่”')}</div></section>
      <section><h4>รายการตรวจความพร้อม</h4><p class="muted small">${E(term?.title || '')}${o ? ' · ' + E(courseLabel(o)) : ''} · ทำตามลำดับ ✓ = พร้อม · ! = ควรตรวจ</p><ol class="v410-steps">${steps.map(stepLi).join('')}</ol></section></div>
    <details class="v410-howto"><summary>เริ่มภาคเรียนใหม่ทำอย่างไร (4 ขั้นตอน)</summary><ol>
      <li>กด “+ เริ่มภาคเรียนใหม่” แล้วเลือก “คัดลอกรายวิชาและ Rubric จากภาคเรียน” เดิม (เลือกคัดลอกโครงสร้างสายนิเทศและอาจารย์ประจำสายได้) — ระบบไม่คัดลอกนักศึกษา หลักฐาน หรือคะแนน</li>
      <li>ตรวจ Rubric และเกณฑ์ตัดเกรดของแต่ละรายวิชา ปรับได้ก่อนเริ่มให้คะแนน เช่น เปลี่ยนเกณฑ์ย่อยเป็นแบบระดับคุณภาพ 5 ระดับ หรือเลือกจากคลังแม่แบบ</li>
      <li>นำเข้ารายชื่อนักศึกษา โรงเรียน และอาจารย์ของภาคเรียนใหม่ แล้วออกรหัสเข้าใช้งาน</li>
      <li>ตั้งภาคเรียนใหม่เป็น “เปิดใช้” ส่วนภาคเรียนเก่าตั้งเป็น “ไม่ใช้งาน” หรือ “ล็อก” เพื่อเก็บผลย้อนหลังไว้อ่านอย่างเดียว</li></ol></details>`;
}
function v410BindSetup() {
  const v = $('view-admin');
  v.querySelectorAll('[data-v410-go]').forEach(b => { b.onclick = () => { const g = b.dataset.v410Go; if (g.startsWith('view:')) showView(g.slice(5)); else { S.adminTab = g; renderAdmin(); } }; });
  v.querySelectorAll('[data-v410-goto]').forEach(b => {
    b.onclick = async () => {
      const [t, o] = b.dataset.v410Goto.split(':');
      try { await loadCatalog(Number(t), o ? Number(o) : null); renderAdmin(); } catch (er) { toast(er.message, true); }
    };
  });
  v.querySelector('[data-v410-newterm]')?.addEventListener('click', () => editTerm());
  v.querySelector('[data-v410-addoff]')?.addEventListener('click', () => addOffering());
  const el = v.querySelector('[data-v410-setup-lines]');
  if (!el) return;
  if (!OFF()) { el.textContent = 'เปิดรายวิชาก่อน'; return; }
  v410Lines().then(d => {
    const ls = d.lines, sub = ls.filter(l => l.submitted_at).length, req = ls.filter(l => l.submitted_at && l.unlock_requested_at).length;
    el.innerHTML = ls.length ? `ส่งผลแล้ว ${N(sub)}/${N(ls.length)} สาย${req ? ` · <b>คำขอปลดล็อก ${N(req)} รายการ</b>` : ''}` : 'ยังไม่มีสายนิเทศที่มีนักศึกษา';
    const li = el.closest('.v410-step');
    if (li && ls.length) { li.className = 'v410-step ' + (req ? 'is-warn' : sub === ls.length ? 'is-done' : 'is-todo'); li.querySelector('.v410-dot').textContent = req ? '!' : sub === ls.length ? '✓' : '8'; }
  }).catch(() => { el.textContent = '—'; });
}
const v410BaseAdmin = renderAdmin;
renderAdmin = function () {
  v410BaseAdmin();
  if (isAdmin() && S.adminTab === 'setup' && $('view-admin').querySelector('.v410-setup')) v410BindSetup();
};

// ถ้าหน้าหลักแสดงก่อนไฟล์นี้โหลดเสร็จ ให้วาดหน้าปัจจุบันใหม่ด้วยรุ่นนี้
if (S.me && !S.me.user.must_change && S.catalog && !$('shell').classList.contains('hidden')) showApp();
