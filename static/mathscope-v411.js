/* MathScope v4.11
   - สถานะแบบเรียลไทม์: อาจารย์เห็นงานของตนเอง ผู้ดูแลเห็นภาพรวมทุกสาย (ยังไม่ได้ประเมิน / กำลังประเมิน / รอส่ง / ส่งผลแล้ว)
     หน้าแรกและหน้าสถานะดึงข้อมูลใหม่ทุก 20 วินาที · หน้าส่งหลักฐานของนักศึกษาตรวจสถานะใหม่ทุก 25 วินาที
   - ตัวเลขบนเมนู: แตะตัวเลขเพื่อดูรายชื่อในหน้าสถานะ (v4.13 เอากล่องอธิบายในหน้าสถานะออก)
   - นักศึกษา: แต่ละเกณฑ์เลือก “ส่งลิงก์” หรือ “ไม่มีหลักฐานในหัวข้อนี้” · ไม่แสดงผลประเมิน แสดงสถานะการประเมินแทน
   - ออกรหัสผ่านใหม่: ผู้ดูแลระบบเท่านั้น (ซ่อนจากหน้าอาจารย์)
   - ผู้ดูแล: ปรับรายชื่อระหว่างภาคเรียน (เพิ่ม ย้าย ถอน นักศึกษา · ย้ายนักศึกษาของอาจารย์ · ปิด/เปิดบัญชีอาจารย์)
     และดาวน์โหลดข้อมูลทั้งหมดเป็น ZIP */
'use strict';

const V411 = {mt: {src: '', sel: new Set(), wd: ''}};

Object.assign(V48_ACTIONS, {
  'enrollment-transfer': 'ย้ายนักศึกษา/เปลี่ยนอาจารย์นิเทศ', 'enrollment-withdraw': 'ถอนนักศึกษาออกจากรายวิชา',
  'export-all': 'ดาวน์โหลดข้อมูลทั้งหมด (ZIP)', 'enrollment-save': 'มอบหมายนักศึกษา', 'enrollment-delete': 'ลบการมอบหมาย',
  'guard-block': 'ระงับการเข้าถึงชั่วคราว (คำขอถี่ผิดปกติ/รหัสผิดหลายครั้ง)'
});
const v411Clock = t => new Date(t || Date.now()).toLocaleTimeString('th-TH', {hour: '2-digit', minute: '2-digit', second: '2-digit'});
const v411IsNone = r => !!(r && r.evidence && r.evidence.none && !hasEvidence(r));

/* ---------- เรียลไทม์: ทุกครั้งที่ระบบรีเฟรช (อัตโนมัติ 20 วินาที / หลังบันทึก) ให้ดึงสถานะใหม่จริง ---------- */
const v411BaseRefresh = refreshData;
refreshData = async function () {
  if (typeof V48 === 'object') V48.subs.at = 0;
  V410.lines.at = 0;
  return v411BaseRefresh.apply(this, arguments);
};
// นักศึกษาในหน้าส่งหลักฐาน: อัปเดตสถานะการตรวจจากอาจารย์โดยไม่ต้องกดรีเฟรช (ไม่รบกวนขณะพิมพ์ลิงก์)
setInterval(async () => {
  if (!S.me || S.me.user.must_change || !isStudent() || S.view !== 'assessment' || !S.selectedId || !S.assessment) return;
  if (document.visibilityState !== 'visible' || !$('overlay').classList.contains('hidden') || V410.edit.size) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if ([...document.querySelectorAll('#view-assessment [data-v410-form] input')].some(i => i.value.trim() && i.value !== i.defaultValue)) return;
  try {
    const x = await api('/api/assessment/' + S.selectedId);
    if (S.view !== 'assessment' || JSON.stringify(x) === JSON.stringify(S.assessment)) return;
    S.assessment = x;
    v410Rerender();
  } catch (e) { /* เครือข่ายหลุดชั่วคราว: ลองใหม่รอบถัดไป */ }
}, 25000);

/* ---------- ตัวเลขบนเมนู ---------- */
v48Badges = function (d) {
  const need = d.rows.filter(v49Need), n = need.length;
  const t = `ตัวเลข ${n} = นักศึกษา ${n} คนมีงานส่งรอตรวจ หรือมีผลที่ติ๊กไว้แต่ยังไม่กดยืนยัน · แตะเพื่อดูรายชื่อ`;
  v49Badge('status', n, t);
  v49Badge('assessment', isAdmin() ? 0 : n, t);   // ผู้ดูแลดูภาพรวมที่เมนูสถานะ ไม่ซ้ำสองที่
};
document.addEventListener('click', e => {
  if (e.target.closest('.navbtn[data-view="status"] .nav-badge') && typeof V48 === 'object') { V48.st = 'pending'; V48.adv = '*'; }
}, true);

/* ---------- สถานะรายสาย ---------- */
function v411LineKey(l) {
  if (l.submitted_at) return l.unlock_requested_at ? 'req' : 'sent';
  if (l.students && l.complete === l.students) return 'ready';
  return l.started ? 'run' : 'idle';
}
const V411_LINE = {
  idle: ['light v411-idle', 'ยังไม่ได้ประเมิน'], run: ['warn', 'กำลังประเมิน'], ready: ['blue', 'ยืนยันครบ · รอกดส่งผล'],
  sent: ['good', '🔒 ส่งผลแล้ว'], req: ['warn', 'ขอปลดล็อก']
};
const v411Pct = l => l.items_total ? Math.round(l.reviewed_items / l.items_total * 100) : 0;
function v411Progress(l) {
  return `<div class="v410-progress v411-prog" role="img" aria-label="ยืนยันผลแล้ว ${l.reviewed_items} จาก ${l.items_total} เกณฑ์"><b style="width:${v411Pct(l)}%"></b></div>
    <div class="small">ยืนยันผลแล้ว <b>${N(l.reviewed_items)}/${N(l.items_total)}</b> เกณฑ์ (${v411Pct(l)}%) · ครบ ${N(l.complete)}/${N(l.students)} คน</div>
    <div class="small muted">เริ่มประเมินแล้ว ${N(l.started)}/${N(l.students)} คน · นักศึกษาส่งลิงก์ ${N(l.evidence)} เกณฑ์${l.none ? ` · แจ้งไม่มีหลักฐาน ${N(l.none)}` : ''}</div>`;
}
v410TeacherLine = function (d) {
  const L = d.lines[0];
  if (!L) return '';
  const key = v411LineKey(L), [cls, label] = V411_LINE[key], all = key === 'ready';
  let body;
  if (d.offering_locked) body = '<p class="muted small">รายวิชานี้ถูกล็อกโดยผู้ดูแลระบบแล้ว ผลทั้งหมดเป็นผลทางการ</p>';
  else if (L.submitted_at) {
    body = `<p class="small">ส่งเมื่อ ${E(fmtTH(L.submitted_at))}${L.submitted_by ? ' โดย ' + E(L.submitted_by) : ''} · ผลของทุกคนในสายเป็นผลทางการและถูกล็อก</p>
      ${L.unlock_requested_at ? `<p class="v410-req-note">ส่งคำขอปลดล็อกแล้วเมื่อ ${E(fmtTH(L.unlock_requested_at))}: “${E(L.unlock_reason)}” · รอผู้ดูแลระบบ</p>` : ''}
      <div class="row-actions"><button type="button" class="btn small" data-v410-request>${L.unlock_requested_at ? 'แก้ไขเหตุผลที่ขอปลดล็อก' : 'ขอปลดล็อก (เช่น นักศึกษาขอส่งงานเพิ่ม)'}</button></div>`;
  } else {
    const left = (S.catalog.enrollments || []).filter(e => e.advisor_id === L.advisor_id && !e.evaluation?.complete);
    body = `${v411Progress(L)}
      <p class="small" style="margin-top:6px">${all ? 'ยืนยันผลครบทุกคนแล้ว ตรวจทานอีกครั้งแล้วกดส่งผลทั้งสาย' : !L.started ? 'ยังไม่ได้เริ่มประเมินนักศึกษาในสายนี้' : `ยังยืนยันผลไม่ครบ ${N(L.students - L.complete)} คน — แก้ไขและยืนยันผลได้เรื่อย ๆ จนกว่าจะกดส่งผลทั้งสาย`}</p>
      <div class="row-actions">${all ? `<button type="button" class="btn primary" data-v410-submit="${L.advisor_id}">ส่งผลทั้งสาย (${N(L.students)} คน)</button>` : `<button type="button" class="btn" disabled title="ยืนยันผลให้ครบทุกคนก่อน">ส่งผลทั้งสาย</button>${left[0] ? `<button type="button" class="btn small primary" data-v410-open="${left[0].id}">${L.started ? 'ไปยืนยันผล' : 'เริ่มประเมิน'}: ${E(left[0].student_name)} →</button>` : ''}`}</div>
      <p class="muted small">เมื่อส่งแล้ว ระบบล็อกผลของทั้งสาย (อาจารย์และนักศึกษาแก้ไม่ได้) ถ้าภายหลังต้องแก้ไข ให้กดขอปลดล็อก ผู้ดูแลระบบเป็นผู้ปลดล็อก</p>`;
  }
  return `<div class="card v410-line"><div class="card-head"><div><h3>งานประเมินของฉัน · ส่งผลทั้งสาย</h3><p>${E(courseLabel(OFF()))}${L.tracks.length ? ' · ' + E(L.tracks.join(', ')) : ''} · ${N(L.students)} คน · ข้อมูล ณ <span data-v412-at>${E(v411Clock(V410.lines.at))}</span></p></div><span class="chip ${cls}">${label}</span></div>${body}</div>`;
};
v410AdminLines = function (d) {
  const ls = d.lines;
  if (!ls.length) return '';
  const cnt = {idle: 0, run: 0, ready: 0, sent: 0, req: 0};
  ls.forEach(l => { cnt[v411LineKey(l)]++; });
  const sent = cnt.sent + cnt.req;
  const act = l => {
    const k = v411LineKey(l), b = [];
    if (l.submitted_at) b.push(`<button type="button" class="btn small ${l.unlock_requested_at ? 'primary' : ''}" data-v410-unlock="${l.advisor_id}" data-name="${E(l.teacher_name)}">ปลดล็อก</button>`);
    else if (!d.offering_locked && k === 'ready') b.push(`<button type="button" class="btn small" data-v410-submit="${l.advisor_id}" data-name="${E(l.teacher_name)}">ส่งผลแทน</button>`);
    b.push(`<button type="button" class="btn small ghost" data-v411-adv="${l.advisor_id}">ดูรายชื่อ</button>`);
    return `<div class="row-actions">${b.join('')}</div>`;
  };
  const rows = ls.map(l => {
    const k = v411LineKey(l), [cls, label] = V411_LINE[k];
    return `<tr class="${k === 'req' ? 'v410-row-req' : ''} v411-line-${k}"><td><div class="td-name">${E(l.teacher_name)}</div><div class="td-sub">${E(l.tracks.join(', '))}</div></td><td class="td-num">${N(l.students)}</td>
      <td class="v411-prog-cell">${v411Progress(l)}</td>
      <td><span class="chip ${cls}">${label}</span>${l.submitted_at ? `<div class="td-sub">${E(fmtTH(l.submitted_at))}</div>` : ''}${k === 'req' ? `<div class="td-sub v410-req-note">“${E(l.unlock_reason)}” · ${E(v48Ago(l.unlock_requested_at))}</div>` : ''}</td>
      <td class="small">${l.last_updated ? `${E(v48Ago(l.last_updated))}<div class="td-sub">${E(fmtTH(l.last_updated))}</div>` : '<span class="muted">ยังไม่มีการประเมิน</span>'}</td><td>${act(l)}</td></tr>`;
  }).join('');
  const pill = (k, n) => `<span class="v411-pill v411-pill-${k}"><b>${N(n)}</b> ${V411_LINE[k][1].replace('🔒 ', '')}</span>`;
  return `<div class="card v410-line v411-lines"><div class="card-head"><div><h3>สถานะการประเมินรายสายนิเทศ · ภาพรวมทั้งรายวิชา</h3><p>${E(courseLabel(OFF()))} · ส่งผลแล้ว ${N(sent)}/${N(ls.length)} สาย${cnt.req ? ` · <b class="v48-warn">คำขอปลดล็อก ${N(cnt.req)} รายการ</b>` : ''}</p></div><span class="chip ${sent === ls.length ? 'good' : 'light'}">${sent === ls.length ? 'ส่งครบทุกสาย' : `รอ ${N(ls.length - sent)} สาย`}</span></div>
    <div class="v411-pills">${pill('idle', cnt.idle)}${pill('run', cnt.run)}${pill('ready', cnt.ready)}${pill('sent', cnt.sent)}${cnt.req ? pill('req', cnt.req) : ''}</div>
    <div class="scroll-table"><table><thead><tr><th>อาจารย์นิเทศ / สาย</th><th>นักศึกษา</th><th>ความคืบหน้า</th><th>สถานะ</th><th>อัปเดตล่าสุด</th><th>จัดการ</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="v411-live"><span class="v411-dot-live" aria-hidden="true"></span><span class="small muted">ข้อมูล ณ <span data-v412-at>${E(v411Clock(V410.lines.at))}</span> · อัปเดตอัตโนมัติทุก 20 วินาทีขณะเปิดหน้านี้</span><button type="button" class="btn small ghost" data-v411-lines-refresh>↻ รีเฟรชตอนนี้</button></div>
    <p class="muted small">ยังไม่ได้ประเมิน = อาจารย์ยังไม่ได้ติ๊กหรือยืนยันผลของนักศึกษาคนใดในสาย · กำลังประเมิน = เริ่มแล้วแต่ยังยืนยันไม่ครบทุกคน · ส่งผลแล้ว = ล็อกผลทั้งสาย ผู้ดูแลปลดล็อกได้เมื่อจำเป็น</p></div>`;
};
document.addEventListener('click', async e => {
  const a = e.target.closest('[data-v411-adv]');
  if (a) { e.preventDefault(); V48.adv = a.dataset.v411Adv; V48.st = '*'; if (S.view === 'status') renderStatusView(); else showView('status'); return; }
  const r = e.target.closest('[data-v411-lines-refresh]');
  if (r) { e.preventDefault(); r.disabled = true; await v410LineCards(true); }
});

/* ---------- หน้าสถานะการส่งงาน: ปุ่มดาวน์โหลดทั้งหมด (ผู้ดูแล) ---------- */
const v411BaseStatus = renderStatusView;
renderStatusView = async function () {
  await v411BaseStatus.apply(this, arguments);
  const box = $('view-status'), top = box.querySelector('.v48-status-top');
  if (!top || S.view !== 'status') return;
  // v4.13: เอากล่องอธิบายตัวเลขบนเมนูออก เพราะตารางรายชื่อและปุ่มกรอง “มีงานรอตรวจ/รอยืนยัน” ด้านล่างแสดงอยู่แล้ว
  const bar = top.querySelector('.v48-toolbar');
  if (isAdmin() && bar && !bar.querySelector('[data-v411-zip]')) bar.insertAdjacentHTML('beforeend', '<a class="btn soft" href="/api/admin/export-all" download data-v411-zip title="ฐานข้อมูล + CSV ทุกรายวิชาทุกภาคเรียน">⇩ ข้อมูลทั้งหมด (ZIP)</a>');
};
document.addEventListener('click', e => { if (e.target.closest('[data-v411-zip]')) toast('กำลังเตรียมไฟล์ข้อมูลทั้งหมด… ไฟล์จะดาวน์โหลดเองเมื่อพร้อม'); });

/* ---------- หน้าแรกของอาจารย์: ตัวเลข “ประเมินครบ” อิงงานของตนเอง ---------- */
const v411BaseOverview = renderOverview;
renderOverview = function () {
  v411BaseOverview.apply(this, arguments);
  if (!isTeacher() || !OFF()) return;
  const ee = S.catalog.enrollments || [], sm = SUM();
  const done = ee.filter(e => e.evaluation?.complete).length, prog = ee.filter(e => e.evaluation?.status === 'in_progress').length;
  const k = [...document.querySelectorAll('#view-overview .grid.g6 .kpi')].find(x => x.querySelector('.label')?.textContent.trim() === 'ประเมินครบ');
  if (!k) return;
  k.querySelector('.label').textContent = 'ประเมินครบ · สายของฉัน';
  k.querySelector('.value').textContent = `${N(done)}/${N(ee.length)}`;
  k.querySelector('.hint').textContent = `กำลังประเมิน ${N(prog)} คน · ทั้งรายวิชา ${N(sm?.status?.completed || 0)}/${N(sm?.students || 0)}`;
};

/* ---------- นักศึกษา: ส่งลิงก์ หรือ แจ้งว่าไม่มีหลักฐาน · แสดงสถานะการประเมินแทนผลประเมิน ---------- */
renderAssessment = function () {
  if (isStudent()) return v411StudentAssessment();
  return v49StaffAssessment();
};
function v411EvalState(ev, line, n) {
  if (line || ev.complete) return ['done', 'ประเมินเรียบร้อย', line ? `อาจารย์นิเทศส่งผลทั้งสายแล้ว · ${fmtTH(line.submitted_at)}` : `อาจารย์ยืนยันผลครบ ${N(n)}/${N(n)} เกณฑ์`];
  if (ev.status === 'in_progress') return ['run', 'กำลังประเมิน', `อาจารย์ตรวจและยืนยันแล้ว ${N(ev.reviewed)}/${N(n)} เกณฑ์`];
  return ['idle', 'อาจารย์ยังไม่ได้ประเมิน', 'รออาจารย์นิเทศเปิดดูหลักฐานและตรวจ'];
}
function v411StudentAssessment() {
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
  const n = rubric.items.length, links = ev.items.filter(hasEvidence).length, nones = ev.items.filter(v411IsNone).length, done = links + nones;
  const missing = rubric.items.filter(it => { const r = byId.get(String(it.id)); return !hasEvidence(r) && !v411IsNone(r); });
  const showResult = ev.complete && !ev.results_hidden && ev.grade;
  const [stKey, stTitle, stSub] = v411EvalState(ev, line, n);

  const item = it => {
    const id = String(it.id), r = byId.get(id), evd = r.evidence, has = hasEvidence(r), none = v411IsNone(r);
    const editing = canEdit && (V410.edit.has(id) || (!has && !none));
    const status = r.reviewed ? '<span class="chip good">อาจารย์ตรวจแล้ว</span>' : has ? '<span class="chip blue">ส่งแล้ว · รอตรวจ</span>'
      : none ? '<span class="chip v411-chip-none">แจ้งว่าไม่มีหลักฐาน</span>' : '<span class="chip warn">ยังไม่ส่ง</span>';
    const link = has ? safeLink(evd.url) : '#';
    const shown = has && !editing ? `<div class="v410-ev"><div class="v49-ev">${link !== '#' ? `<a class="btn small primary" href="${E(link)}" target="_blank" rel="noopener noreferrer">เปิดดูลิงก์ ↗</a>` : ''}<div class="v49-ev-meta"><b title="${E(evd.url)}">${E(v49Host(evd.url))}</b><span>ส่งเมื่อ ${E(fmtTH(evd.updated_at))}</span></div></div>
        <div class="evidence-link v49-ev-url">${E(evd.url)}</div>${evd.note ? `<p class="caption">คำอธิบาย: ${E(evd.note)}</p>` : ''}
        ${canEdit ? `<div class="row-actions v410-ev-actions"><button type="button" class="btn small" data-v410-edit="${E(id)}">✎ แก้ไขลิงก์</button><button type="button" class="btn small ghost v410-del" data-v410-del="${E(id)}">ลบลิงก์</button></div>${r.reviewed ? '<p class="small muted">อาจารย์ยืนยันผลเกณฑ์นี้แล้ว ถ้าแก้ไขหรือลบลิงก์ เกณฑ์นี้จะกลับไปรอตรวจใหม่</p>' : ''}` : ''}</div>` : '';
    const noneBox = none && !editing ? `<div class="v411-none"><div><b>แจ้งแล้วว่าเกณฑ์นี้ไม่มีหลักฐานให้แนบ</b> <span class="small muted">เมื่อ ${E(fmtTH(evd.updated_at))}</span></div>${evd.note ? `<p class="caption">เหตุผล: ${E(evd.note)}</p>` : ''}
        ${canEdit ? `<div class="row-actions v410-ev-actions"><button type="button" class="btn small" data-v410-edit="${E(id)}">ส่งลิงก์แทน</button><button type="button" class="btn small ghost" data-v411-unnone="${E(id)}">ยกเลิกการแจ้ง</button></div>` : ''}</div>` : '';
    const form = editing ? `<form class="v410-ev-form" data-v410-form="${E(id)}" novalidate><label>ลิงก์หลักฐาน (URL)<input name="url" type="url" maxlength="2048" inputmode="url" autocomplete="off" placeholder="https://drive.google.com/…" value="${E(has ? evd.url : '')}"></label>
        <label>คำอธิบาย (ไม่บังคับ)<input name="note" maxlength="500" placeholder="เช่น แผนการสอนหน่วยที่ 2 ฉบับแก้ไข" value="${E(has ? evd.note || '' : '')}"></label>
        <div class="row-actions"><button class="btn small teal" type="submit">${has ? 'บันทึกลิงก์ใหม่' : 'ส่งลิงก์หลักฐาน'}</button>${has || none ? `<button type="button" class="btn small ghost" data-v410-cancel="${E(id)}">ยกเลิก</button>` : `<span class="v411-or small muted">หรือ</span><button type="button" class="btn small ghost v411-nonebtn" data-v411-none="${E(id)}">ไม่มีหลักฐานในหัวข้อนี้</button>`}</div></form>` : '';
    const notSent = !has && !none && !canEdit ? '<span class="chip warn">ไม่ได้ส่งลิงก์หลักฐาน</span>' : '';
    const ind = it.mode === 'levels'
      ? `<ol class="check-list v410-lv-list">${(it.levels || []).map((x, i) => `<li class="${r.checks && r.checks[i] ? 'is-on' : ''}"><b>${N(x.score)} · ${E(x.label)}</b>${x.desc ? ' — ' + E(x.desc) : ''}</li>`).join('')}</ol>`
      : r.checks == null ? `<ol class="check-list">${it.checks.map(l => `<li>${E(l)}</li>`).join('')}</ol>`
        : it.checks.map((l, i) => `<label class="checkline disabled"><input type="checkbox" disabled ${r.checks[i] ? 'checked' : ''}><span>${E(l)}</span></label>`).join('');
    return `<div class="rubric-item v410-sitem ${has ? 'has-ev' : none ? 'is-none' : ''}" data-item="${E(id)}"><div class="rubric-top"><div><b>${E(id)} · ${E(it.name)}</b><small>เต็ม ${N(it.max)} คะแนน · ${E(rubricModeLabel(it))}</small></div><span class="item-chips">${status}</span></div>
      <div class="rubric-body"><details class="v410-ind"><summary>${it.mode === 'levels' ? `ระดับคุณภาพที่อาจารย์ใช้ตัดสิน (${(it.levels || []).length} ระดับ)` : `ตัวบ่งชี้ที่อาจารย์ใช้ตรวจ (${it.checks.length} ข้อ)`}</summary>${ind}</details>
        <div class="v49-evblock"><div class="caption"><strong>หลักฐานของฉัน</strong>${canEdit ? ' · ส่งลิงก์ หรือแจ้งว่าไม่มีหลักฐาน แก้ไขได้จนกว่าอาจารย์จะส่งผลทั้งสาย' : ''}</div>${shown}${noneBox}${form}${notSent}</div>
        ${r.note ? `<p class="panel-note"><b>ข้อเสนอแนะจากอาจารย์:</b> ${E(r.note)}</p>` : ''}</div></div>`;
  };
  const groups = rubric.groups.map(g => `<div class="rubric-group-heading"><strong>${E(g.title)}</strong><span style="float:right">${N(g.max)} คะแนน</span></div>${rubric.items.filter(it => it.group === g.id).map(item).join('')}`).join('');
  const mix = `ส่งลิงก์ ${N(links)}${nones ? ` · แจ้งไม่มีหลักฐาน ${N(nones)}` : ''}`;
  const banner = term.locked ? '<div class="v49-banner info"><b>รายวิชานี้ปิดการแก้ไขแล้ว</b> · ดูลิงก์ที่ส่งไว้ได้ แต่ส่งหรือแก้ไขไม่ได้</div>'
    : line ? `<div class="v49-banner info v410-locked"><div><b>🔒 อาจารย์นิเทศส่งผลการประเมินของสายแล้ว</b> เมื่อ ${E(fmtTH(line.submitted_at))} · ส่ง แก้ไข หรือลบลิงก์หลักฐานไม่ได้แล้ว</div><span class="small">ถ้าจำเป็นต้องส่งงานเพิ่มหรือพบว่าส่งลิงก์ผิด ให้แจ้งอาจารย์นิเทศ (${E(st.teacher_name)}) เพื่อขอให้ผู้ดูแลระบบปลดล็อก</span></div>`
    : missing.length ? `<div class="v49-banner warn"><div><b>ดำเนินการแล้ว ${N(done)}/${N(n)} เกณฑ์</b> (${mix}) — เหลือ ${N(missing.length)} เกณฑ์ · แต่ละเกณฑ์ส่งลิงก์ หรือกด “ไม่มีหลักฐานในหัวข้อนี้” · แตะรหัสเพื่อไปยังเกณฑ์นั้น</div>${v410Jumps(missing.slice(0, 24))}</div>`
      : `<div class="v49-banner good"><div><b>✓ ส่งงานครบทุกเกณฑ์แล้ว</b> (${mix}) · แก้ไขได้จนกว่าอาจารย์จะส่งผลทั้งสาย</div></div>`;
  const steps = [['idle', 'อาจารย์ยังไม่ได้ประเมิน'], ['run', 'กำลังประเมิน'], ['done', 'ประเมินเรียบร้อย']];
  const side = `<div class="card sticky-card v49-side"><div class="card-head"><h3>สรุปของฉัน</h3></div>
    <div class="score-tile" style="margin-top:4px"><span>ส่งงานแล้ว</span><div class="huge number">${N(done)}<small class="of">/${N(n)}</small></div><span>เกณฑ์ย่อย · ${mix}</span><div class="score-bar"><b style="width:${n ? done / n * 100 : 0}%"></b></div></div>
    <div class="v411-eval is-${stKey}" role="status"><span class="small">สถานะการประเมินจากอาจารย์</span><strong>${E(stTitle)}</strong><span class="small">${E(stSub)}</span></div>
    <ol class="v411-evsteps" aria-label="ขั้นตอนการประเมิน">${steps.map(([k, l], i) => `<li class="${k === stKey ? 'is-on' : steps.findIndex(x => x[0] === stKey) > i ? 'is-past' : ''}">${E(l)}</li>`).join('')}</ol>
    <p class="rubric-note">${ev.results_hidden ? 'หน้านี้ไม่แสดงคะแนนและเกรด · ดูได้ว่าส่งครบหรือยัง เกณฑ์ใดอาจารย์ตรวจแล้ว และอ่านข้อเสนอแนะ' : showResult ? `ผู้ดูแลระบบเปิดให้นักศึกษาดูผลได้ · ผลทางการ ${N(ev.score)} คะแนน · เกรด ${E(ev.grade)}` : 'หน้านี้แสดงสถานะการประเมิน คะแนนและเกรดสรุปโดยอาจารย์นิเทศ'}</p>
    ${canEdit && missing.length ? `<div class="v49-left"><div class="small"><b>ยังไม่ดำเนินการ ${N(missing.length)} เกณฑ์</b> · แตะเพื่อไปยังเกณฑ์</div>${v410Jumps(missing)}</div>` : ''}
    <p class="panel-note" style="margin-top:12px">ตั้งสิทธิ์ไฟล์ให้อาจารย์เปิดดูได้ · หัวข้อใดไม่มีงานให้แนบ กด “ไม่มีหลักฐานในหัวข้อนี้” แทนการเว้นว่าง · ส่งลิงก์ผิด กด “แก้ไขลิงก์” หรือ “ลบลิงก์” ได้ทันที</p></div>`;
  view.innerHTML = head(canEdit ? 'แต่ละเกณฑ์: วางลิงก์หลักฐาน หรือแจ้งว่าไม่มีหลักฐาน · แก้ไขได้จนกว่าอาจารย์นิเทศจะส่งผลทั้งสาย' : 'ดูหลักฐานที่ส่งและข้อเสนอแนะจากอาจารย์',
    `<button type="button" class="btn soft" data-to-criteria>◈ ดูเกณฑ์ทั้งหมด</button>${showResult ? `<a class="btn" href="/api/pdf/student/${S.selectedId}" target="_blank">▤ ผลประเมิน PDF</a>` : ''}`) +
    `<div class="student-profile" style="margin-bottom:14px"><div class="initial">${iconName(st.student_name)}</div><div><strong>${E(st.student_name)}</strong><div class="sub">${E(st.sid)} · ${E(st.track_name)} · อาจารย์นิเทศ ${E(st.teacher_name)}</div><div class="sub">${E(courseLabel(term))} · ${E(term.term_title)}</div><div class="sub">${E(st.school_name || 'รอเลือกโรงเรียน')} · ${E(st.province || '')}</div></div><span class="chip ${stKey === 'done' ? 'good' : stKey === 'run' ? 'warn' : 'light'}" style="margin-left:auto">${E(stTitle)}</span></div>
    ${banner}<div class="student-detail-grid"><div class="rubric-panel">${groups}</div>${side}</div>`;

  view.querySelectorAll('[data-v410-form]').forEach(f => { f.onsubmit = e => { e.preventDefault(); v410SaveEvidence(f.dataset.v410Form, f); }; });
  view.querySelectorAll('[data-v410-edit]').forEach(b => { b.onclick = () => { V410.edit.add(b.dataset.v410Edit); v410Rerender(b.dataset.v410Edit); }; });
  view.querySelectorAll('[data-v410-cancel]').forEach(b => { b.onclick = () => { V410.edit.delete(b.dataset.v410Cancel); v410Rerender(); }; });
  view.querySelectorAll('[data-v410-del]').forEach(b => { b.onclick = () => v410DeleteEvidence(b.dataset.v410Del); });
  view.querySelectorAll('[data-v411-none]').forEach(b => { b.onclick = () => v411DeclareNone(b.dataset.v411None); });
  view.querySelectorAll('[data-v411-unnone]').forEach(b => { b.onclick = () => v411UndoNone(b.dataset.v411Unnone); });
  view.querySelectorAll('[data-v49-jump]').forEach(b => { b.onclick = () => v49Jump(b.dataset.v49Jump); });
}
async function v411DeclareNone(id) {
  const it = S.assessment.offering.rubric.items.find(x => String(x.id) === id), r = S.assessment.evaluation.items.find(x => x.id === id);
  const reason = await v410Prompt(`เกณฑ์ ${id} ไม่มีหลักฐานให้แนบ`, `<p><b>${E(it?.name || '')}</b></p><p class="small">ใช้เมื่อหัวข้อนี้ไม่มีงานให้ส่ง (เช่น โรงเรียนไม่มีกิจกรรมนี้ในภาคเรียน) อาจารย์จะเห็นว่าคุณแจ้งไว้ และประเมินตามที่สังเกตได้จริง · เปลี่ยนเป็นส่งลิงก์ภายหลังได้</p>${r?.reviewed ? '<p class="small"><b>อาจารย์ยืนยันผลเกณฑ์นี้แล้ว</b> ถ้าแจ้งตอนนี้ เกณฑ์นี้จะกลับไปรอตรวจใหม่</p>' : ''}`,
    {ok: 'ยืนยัน ไม่มีหลักฐาน', label: 'เหตุผล (ไม่บังคับ)', placeholder: 'เช่น โรงเรียนไม่มีกิจกรรมนี้ในภาคเรียนนี้', max: 500});
  if (reason === null) return;
  try {
    await api(`/api/evidence/${S.selectedId}/${encodeURIComponent(id)}`, 'PUT', {url: '', none: true, note: reason || ''});
    V410.edit.delete(id);
    await v410Reload();
    v410Rerender();
    toast(`แจ้งแล้วว่าเกณฑ์ ${id} ไม่มีหลักฐาน`);
  } catch (er) { toast(er.message, true); if (/ส่งผล|ปิดการแก้ไข/.test(er.message)) { try { await v410Reload(); v410Rerender(); } catch (e) { /* แสดงหน้าเดิม */ } } }
}
async function v411UndoNone(id) {
  if (!await v49Ask(`ยกเลิกการแจ้งเกณฑ์ ${id}?`, '<p>เกณฑ์นี้จะกลับเป็น “ยังไม่ส่ง” แล้วส่งลิงก์หรือแจ้งใหม่ได้</p>', 'ยกเลิกการแจ้ง')) return;
  try {
    await api(`/api/evidence/${S.selectedId}/${encodeURIComponent(id)}`, 'PUT', {url: '', none: false, note: ''});
    await v410Reload();
    v410Rerender(id);
    toast(`ยกเลิกการแจ้งเกณฑ์ ${id} แล้ว`);
  } catch (er) { toast(er.message, true); }
}

/* ---------- ผู้ดูแล: ปรับรายชื่อระหว่างภาคเรียน ---------- */
const v411BasePeople = renderPeople;
renderPeople = function () {
  if (!isAdmin()) return;
  const mt = S.peopleTab === 'midterm', keep = mt ? v411KeepForms() : null;   // เก็บค่าก่อนหน้าเดิมถูกวาดทับ
  v411BasePeople.apply(this, arguments);
  const strip = $('view-people').querySelector('.tabstrip');
  if (!strip) return;
  strip.insertAdjacentHTML('afterbegin', `<button class="tab ${mt ? 'active' : ''}" data-v411-ptab type="button">ปรับรายชื่อระหว่างภาคเรียน</button>`);
  strip.querySelector('[data-v411-ptab]').onclick = () => { S.peopleTab = 'midterm'; renderPeople(); };
  if (!mt) return;
  while (strip.nextSibling) strip.nextSibling.remove();
  strip.insertAdjacentHTML('afterend', v411MidtermHTML());
  v411BindMidterm();
  v411RestoreForms(keep);
};
// รีเฟรชอัตโนมัติทุก 20 วินาทีวาดแท็บนี้ใหม่: เก็บค่าที่กรอกค้างไว้แล้วใส่คืน ไม่ให้ข้อมูลที่พิมพ์หาย
function v411KeepForms() {
  const k = {add: null, wdTxt: $('v411WdTxt')?.value || '', wdClose: !!$('v411WdClose')?.checked, dst: $('v411Dst')?.value, dstTrack: $('v411DstTrack')?.value};
  const f = $('v411AddForm');
  if (f) k.add = [...f.elements].filter(el => el.name).map(el => [el.name, el.type === 'radio' ? (el.checked ? el.value : null) : el.value]).filter(x => x[1] !== null);
  return k;
}
function v411RestoreForms(k) {
  const f = $('v411AddForm');
  if (f && k.add) {
    for (const [name, val] of k.add) {
      const els = [...f.elements].filter(el => el.name === name);
      if (els[0]?.type === 'radio') els.forEach(el => { el.checked = el.value === val; });
      else if (els[0] && [...(els[0].options || [{value: val}])].some(o => o.value === val)) els[0].value = val;
    }
    f.querySelector('[name=mode]:checked')?.dispatchEvent(new Event('change'));
  }
  if ($('v411WdTxt') && k.wdTxt) { $('v411WdTxt').value = k.wdTxt; $('v411WdTxt').dispatchEvent(new Event('input')); }
  if ($('v411WdClose')) $('v411WdClose').checked = k.wdClose;
  for (const [id, v] of [['v411Dst', k.dst], ['v411DstTrack', k.dstTrack]]) if ($(id) && v != null && [...$(id).options].some(o => o.value === v)) $(id).value = v;
}
function v411Teachers() {
  const ee = S.catalog.enrollments || [], tr = new Set((S.catalog.tracks || []).map(t => t.id));
  const cnt = new Map();
  ee.forEach(e => cnt.set(e.advisor_id, (cnt.get(e.advisor_id) || 0) + 1));
  const inOff = new Set([...cnt.keys(), ...(S.catalog.teacher_tracks || []).filter(x => tr.has(x.track_id)).map(x => x.teacher_id)]);
  return (S.catalog.teachers || []).map(t => ({...t, n: cnt.get(t.id) || 0, here: inOff.has(t.id),
    tracks: (S.catalog.tracks || []).filter(x => (S.catalog.teacher_tracks || []).some(y => y.teacher_id === t.id && y.track_id === x.id)).map(x => x.name)}))
    .sort((a, b) => (b.here - a.here) || a.display_name.localeCompare(b.display_name, 'th'));
}
const v411Opt = (v, l, sel) => `<option value="${E(v)}" ${String(sel) === String(v) ? 'selected' : ''}>${E(l)}</option>`;
function v411MidtermHTML() {
  if (!OFF()) return empty('ยังไม่มีรายวิชาในภาคเรียนนี้', 'เลือกภาคเรียน/รายวิชาที่มุมขวาบนก่อน');
  const o = OFF(), locked = !!o.locked;
  return `<div class="v411-mt">
    <div class="panel-note v411-mt-note"><b>${E(courseLabel(o))} · ${E(S.catalog.term.title)}</b> — ใช้เมื่อมีการเปลี่ยนแปลงระหว่างภาคเรียน ทุกรายการบันทึกในประวัติการใช้งาน · การย้ายนักศึกษา<b>ไม่ลบ</b>หลักฐานหรือผลประเมิน · การถอนรายชื่อสำรองไฟล์ฐานข้อมูลก่อนลบทุกครั้ง · <a href="/api/admin/export-all" download data-v411-zip>ดาวน์โหลดข้อมูลทั้งหมดเก็บไว้ก่อน (ZIP)</a></div>
    ${locked ? '<div class="v49-banner warn"><b>รายวิชานี้ถูกล็อกแล้ว</b> · ปลดล็อกที่เมนูตั้งค่า → รายวิชาในภาคเรียน ก่อนปรับรายชื่อ</div>' : ''}
    <div class="v411-mt-grid">
      <section class="v411-box" id="v411Move">${v411MoveHTML()}</section>
      <section class="v411-box" id="v411Add">${v411AddHTML()}</section>
      <section class="v411-box" id="v411Wd">${v411WdHTML()}</section>
      <section class="v411-box" id="v411Tch">${v411TchHTML()}</section>
    </div></div>`;
}
function v411MoveHTML() {
  const ee = S.catalog.enrollments || [], ts = v411Teachers(), m = V411.mt;
  const srcs = ts.filter(t => t.n);
  if (m.src && !srcs.some(t => String(t.id) === m.src)) { m.src = ''; m.sel.clear(); }
  const mine = m.src ? ee.filter(e => String(e.advisor_id) === m.src).sort((a, b) => a.student_name.localeCompare(b.student_name, 'th')) : [];
  for (const id of [...m.sel]) if (!mine.some(e => e.id === id)) m.sel.delete(id);
  const targets = ts.filter(t => t.active && String(t.id) !== m.src);
  return `<h4>1 · ย้ายนักศึกษา / เปลี่ยนอาจารย์นิเทศ</h4><p class="small muted">เช่น อาจารย์ลาหรือเปลี่ยนผู้รับผิดชอบกลางภาค · หลักฐานและผลที่ประเมินไว้ย้ายไปด้วยครบ อาจารย์ใหม่ประเมินต่อได้ทันที อาจารย์เดิมจะไม่เห็นนักศึกษาเหล่านี้อีก</p>
    <label>จากอาจารย์นิเทศ<select id="v411Src"><option value="">— เลือกอาจารย์ต้นทาง —</option>${srcs.map(t => v411Opt(t.id, `${t.display_name} (${t.n} คน)${t.active ? '' : ' · ปิดบัญชี'}`, m.src)).join('')}</select></label>
    ${m.src ? `<div class="v411-picklist"><label class="checkline v411-all"><input type="checkbox" id="v411All" ${mine.length && mine.every(e => m.sel.has(e.id)) ? 'checked' : ''}><span><b>เลือกทั้งหมด ${N(mine.length)} คน</b></span></label>
      ${mine.map(e => `<label class="checkline"><input type="checkbox" data-v411-pick="${e.id}" ${m.sel.has(e.id) ? 'checked' : ''}><span>${E(e.student_name)} <span class="muted small">${E(e.sid)} · ${E(e.track_name)}${e.evaluation?.reviewed ? ` · ยืนยันแล้ว ${N(e.evaluation.reviewed)} เกณฑ์` : ''}</span></span></label>`).join('')}</div>
    <div class="form-grid"><label>ไปยังอาจารย์นิเทศ<select id="v411Dst">${targets.map(t => v411Opt(t.id, t.display_name)).join('') || '<option value="">ไม่มีอาจารย์ที่เปิดใช้งานท่านอื่น</option>'}</select></label>
      <label>สายนิเทศปลายทาง<select id="v411DstTrack"><option value="">คงสายเดิมของแต่ละคน</option>${(S.catalog.tracks || []).map(t => v411Opt(t.id, t.name)).join('')}</select></label></div>
    <p class="small muted">ระบบเพิ่มสิทธิ์สายนิเทศให้อาจารย์ปลายทางอัตโนมัติ · ถ้าสายของอาจารย์ปลายทาง “ส่งผลแล้ว” ระบบจะเปิดสายให้ยืนยันใหม่</p>
    <div class="row-actions"><button type="button" class="btn primary" id="v411MoveGo" ${m.sel.size && targets.length ? '' : 'disabled'}>ย้ายนักศึกษาที่เลือก (${N(m.sel.size)} คน)</button></div>` : '<p class="small muted">เลือกอาจารย์ต้นทางเพื่อแสดงรายชื่อนักศึกษา</p>'}`;
}
function v411AddHTML() {
  const ee = S.catalog.enrollments || [], enrolled = new Set(ee.map(e => e.student_id));
  const free = (S.catalog.students || []).filter(s => s.active && !enrolled.has(s.id)).sort((a, b) => a.display_name.localeCompare(b.display_name, 'th'));
  const ts = v411Teachers().filter(t => t.active);
  return `<h4>2 · เพิ่มนักศึกษาเข้ารายวิชานี้</h4><p class="small muted">นักศึกษาที่ลงทะเบียนช้าหรือเพิ่มกลางภาค · ถ้าสายของอาจารย์ที่เลือกส่งผลแล้ว ระบบจะเปิดสายให้ประเมินคนใหม่</p>
    <form id="v411AddForm" class="stack"><div class="v411-seg" role="radiogroup"><label><input type="radio" name="mode" value="new" checked> สร้างบัญชีใหม่</label><label><input type="radio" name="mode" value="old" ${free.length ? '' : 'disabled'}> ใช้บัญชีที่มีอยู่ (${N(free.length)})</label></div>
      <div class="form-grid" data-v411-new><label>ชื่อผู้ใช้ / รหัสนักศึกษา<input name="username" maxlength="80" placeholder="เช่น 664100123" autocomplete="off"></label><label>ชื่อ-นามสกุล<input name="display_name" maxlength="250" placeholder="ชื่อที่แสดงในระบบ"></label></div>
      <label data-v411-old hidden>บัญชีนักศึกษา<select name="student_id">${free.map(s => v411Opt(s.id, `${s.username} · ${s.display_name}`)).join('')}</select></label>
      <div class="form-grid"><label>อาจารย์นิเทศ<select name="advisor_id">${ts.map(t => v411Opt(t.id, t.display_name)).join('')}</select></label><label>สายนิเทศ<select name="track_id">${(S.catalog.tracks || []).map(t => v411Opt(t.id, t.name)).join('')}</select></label>
        <label class="full">โรงเรียน (ไม่บังคับ)<select name="school_id"><option value="">ยังไม่เลือก</option>${(S.catalog.schools || []).map(s => v411Opt(s.id, `${s.name} ${s.province || ''}`)).join('')}</select></label></div>
      <div class="row-actions"><button class="btn primary" type="submit" ${ts.length && (S.catalog.tracks || []).length ? '' : 'disabled'}>เพิ่มเข้ารายวิชา</button></div>
      <p class="small muted">บัญชีใหม่: ระบบสร้างรหัสชั่วคราวให้และแสดงครั้งเดียว นักศึกษาต้องตั้งรหัสใหม่เมื่อเข้าครั้งแรก · เพิ่มหลายคนพร้อมกันใช้เมนูนำเข้าข้อมูล</p></form>`;
}
function v411WdHTML() {
  const ee = [...(S.catalog.enrollments || [])].sort((a, b) => a.student_name.localeCompare(b.student_name, 'th')), m = V411.mt;
  if (m.wd && !ee.some(e => String(e.id) === m.wd)) m.wd = '';
  const e = ee.find(x => String(x.id) === m.wd), v = e?.evaluation || {};
  return `<h4>3 · ถอนนักศึกษาออกจากรายวิชา</h4><p class="small muted">เช่น นักศึกษาถอนรายวิชา/ย้ายรายวิชา · ลบหลักฐานและผลประเมิน<b>ของรายวิชานี้</b> (รายวิชาอื่นไม่กระทบ) ระบบสำรองฐานข้อมูลทั้งไฟล์และเก็บสำเนาข้อมูลที่ลบไว้ในประวัติก่อนลบ · ถ้าแค่เปลี่ยนอาจารย์ ใช้ข้อ 1</p>
    <label>นักศึกษา<select id="v411WdSel"><option value="">— เลือกนักศึกษา —</option>${ee.map(x => v411Opt(x.id, `${x.student_name} · ${x.sid} · ${x.teacher_name}`, m.wd)).join('')}</select></label>
    ${e ? `<div class="v411-wd-info"><span>ลิงก์หลักฐาน <b>${N(v.evidence || 0)}</b></span><span>แจ้งไม่มีหลักฐาน <b>${N(v.none || 0)}</b></span><span>ยืนยันผลแล้ว <b>${N(v.reviewed || 0)}/${N(v.items_count || 0)}</b> เกณฑ์</span></div>
      <label class="checkline"><input type="checkbox" id="v411WdClose"><span>ปิดบัญชีนักศึกษาคนนี้ด้วย (เฉพาะเมื่อไม่ได้ลงรายวิชาอื่นไว้) · เข้าสู่ระบบไม่ได้จนกว่าจะเปิดใหม่</span></label>
      <label>พิมพ์คำว่า <b>ถอนรายชื่อ</b> เพื่อยืนยัน<input id="v411WdTxt" autocomplete="off"></label>
      <div class="row-actions"><button type="button" class="btn danger" id="v411WdGo" disabled>ถอน ${E(e.student_name)} ออกจากรายวิชา</button></div>` : ''}`;
}
function v411TchHTML() {
  const ts = v411Teachers();
  return `<h4>4 · อาจารย์นิเทศ: เพิ่ม · ปิดบัญชี · เปิดบัญชี</h4><p class="small muted">อาจารย์ที่หยุดปฏิบัติหน้าที่: ย้ายนักศึกษาให้อาจารย์ท่านอื่นก่อน แล้วปิดบัญชี (ประวัติการประเมินเดิมยังอยู่ครบ) · อาจารย์ใหม่: เพิ่มบัญชี → กำหนดสายนิเทศ → ย้ายนักศึกษาให้</p>
    <div class="row-actions" style="margin:6px 0 10px"><button type="button" class="btn primary small" id="v411AddT">+ เพิ่มอาจารย์นิเทศ</button></div>
    <div class="scroll-table"><table><thead><tr><th>อาจารย์</th><th>นักศึกษาในวิชานี้</th><th>บัญชี</th><th>จัดการ</th></tr></thead><tbody>${ts.map(t => `<tr class="${t.here ? '' : 'v411-dim'}"><td><div class="td-name">${E(t.display_name)}</div><div class="td-sub">${E(t.username)}${t.tracks.length ? ' · ' + E(t.tracks.join(', ')) : t.here ? '' : ' · ไม่มีสายในรายวิชานี้'}</div></td><td class="td-num">${N(t.n)}</td><td><span class="chip ${t.active ? 'good' : 'bad'}">${t.active ? 'ใช้งาน' : 'ปิดบัญชี'}</span></td>
      <td><div class="row-actions">${t.n ? `<button type="button" class="btn small" data-v411-moveall="${t.id}">ย้ายนักศึกษาทั้งหมด</button>` : ''}<button type="button" class="btn small ghost" data-v411-tt="${t.id}">สายนิเทศ</button>${t.active ? `<button type="button" class="btn small ghost v410-del" data-v411-off="${t.id}" ${t.n ? 'disabled title="ย้ายนักศึกษาออกก่อนปิดบัญชี"' : ''}>ปิดบัญชี</button>` : `<button type="button" class="btn small" data-v411-on="${t.id}">เปิดบัญชี</button>`}</div></td></tr>`).join('') || '<tr><td colspan="4" class="muted">ยังไม่มีอาจารย์</td></tr>'}</tbody></table></div>`;
}
function v411Section(id, html) { const el = $(id); if (el) { el.innerHTML = html; v411BindMidterm(); } }
async function v411EnsureTrack(aid, tid) {
  const tt = S.catalog.teacher_tracks || [], here = new Set((S.catalog.tracks || []).map(t => t.id));
  if (tt.some(x => x.teacher_id === aid && x.track_id === tid)) return;
  // แก้เฉพาะสายของรายวิชานี้ (offering_id) สายในรายวิชาอื่นของอาจารย์คงเดิม
  await api('/api/admin/record', 'POST', {entity: 'teacher_tracks', action: 'save', id: aid, data: {teacher_id: aid, offering_id: S.offeringId, track_ids: [...tt.filter(x => x.teacher_id === aid && here.has(x.track_id)).map(x => x.track_id), tid]}});
}
async function v411After(msg) {
  V410.lines.at = 0;
  if (typeof V48 === 'object') V48.subs.at = 0;
  await refreshData();
  if (msg) toast(msg);
}
function v411BindMidterm() {
  const v = $('view-people'), m = V411.mt;
  const src = v.querySelector('#v411Src');
  if (src) src.onchange = () => { m.src = src.value; m.sel.clear(); v411Section('v411Move', v411MoveHTML()); };
  v.querySelector('#v411All')?.addEventListener('change', e => { const ee = (S.catalog.enrollments || []).filter(x => String(x.advisor_id) === m.src); ee.forEach(x => e.target.checked ? m.sel.add(x.id) : m.sel.delete(x.id)); v411Section('v411Move', v411MoveHTML()); });
  v.querySelectorAll('[data-v411-pick]').forEach(c => { c.onchange = () => { const id = Number(c.dataset.v411Pick); c.checked ? m.sel.add(id) : m.sel.delete(id); v411Section('v411Move', v411MoveHTML()); }; });
  const go = v.querySelector('#v411MoveGo');
  if (go) go.onclick = async () => {
    const dst = Number(v.querySelector('#v411Dst').value), track = Number(v.querySelector('#v411DstTrack').value) || null;
    if (!dst) { toast('เลือกอาจารย์ปลายทางก่อน', true); return; }
    const ee = (S.catalog.enrollments || []).filter(e => m.sel.has(e.id));
    const T = (S.catalog.teachers || []).find(t => t.id === dst), from = (S.catalog.teachers || []).find(t => String(t.id) === m.src);
    const tr = track ? (S.catalog.tracks || []).find(t => t.id === track)?.name : 'คงสายเดิม';
    let reopen = false;
    try { reopen = !!(await v410Lines(true)).lines.find(l => l.advisor_id === dst)?.submitted_at; } catch (e) { /* แสดงต่อได้ */ }
    if (!await v49Ask(`ย้ายนักศึกษา ${ee.length} คน?`, `<p>จาก <b>${E(from?.display_name || '')}</b> → <b>${E(T?.display_name || '')}</b> · สาย: ${E(tr || '')}</p>
      <ul class="v49-ask-list">${ee.slice(0, 12).map(e => `<li>${E(e.student_name)} <span class="muted small">${E(e.sid)}</span></li>`).join('')}${ee.length > 12 ? `<li>และอีก ${ee.length - 12} คน</li>` : ''}</ul>
      <p class="small">หลักฐานและผลที่ประเมินไว้ย้ายไปด้วยครบ · อาจารย์ใหม่ประเมินต่อได้ทันที · อาจารย์เดิมจะไม่เห็นนักศึกษาเหล่านี้อีก</p>${reopen ? '<p class="panel-note danger-note">สายของอาจารย์ปลายทางส่งผลแล้ว ระบบจะเปิดสายนั้นให้ยืนยันและส่งผลใหม่</p>' : ''}`, `ย้าย ${ee.length} คน`)) return;
    go.disabled = true;
    try {
      const r = await api('/api/admin/transfer', 'POST', {offering_id: S.offeringId, enrollment_ids: [...m.sel], advisor_id: dst, track_id: track});
      m.sel.clear(); m.src = '';
      await v411After(`ย้ายนักศึกษา ${N(r.moved)} คนไปยัง ${r.teacher} แล้ว${r.line_reopened ? ' · เปิดสายปลายทางให้ยืนยันใหม่' : ''}${r.tracks_added ? ' · เพิ่มสิทธิ์สายให้อาจารย์ปลายทางแล้ว' : ''}`);
    } catch (e) { toast(e.message, true); go.disabled = false; }
  };
  const add = v.querySelector('#v411AddForm');
  if (add) {
    const sync = () => { const old = add.elements.mode.value === 'old'; add.querySelector('[data-v411-new]').hidden = old; add.querySelector('[data-v411-old]').hidden = !old; };
    add.querySelectorAll('[name=mode]').forEach(x => { x.onchange = sync; });
    // เลือกอาจารย์แล้วเลือกสายของอาจารย์ท่านนั้นให้อัตโนมัติ (ถ้ามีสายในรายวิชานี้)
    add.elements.advisor_id.onchange = () => {
      const aid = Number(add.elements.advisor_id.value), here = new Set((S.catalog.tracks || []).map(t => t.id));
      const own = (S.catalog.teacher_tracks || []).find(x => x.teacher_id === aid && here.has(x.track_id));
      if (own) add.elements.track_id.value = String(own.track_id);
    };
    add.onsubmit = async e => {
      e.preventDefault();
      const f = formVal(add), aid = Number(f.advisor_id), tid = Number(f.track_id), btn = add.querySelector('[type=submit]');
      if (f.mode === 'new' && (!txt(f.username) || !txt(f.display_name))) { toast('กรอกชื่อผู้ใช้และชื่อ-นามสกุลให้ครบ', true); return; }
      if (f.mode === 'old' && !f.student_id) { toast('เลือกบัญชีนักศึกษา', true); return; }
      btn.disabled = true;
      let sid = Number(f.student_id), creds = [];
      try {
        if (f.mode === 'new') {
          const out = await api('/api/admin/record', 'POST', {entity: 'student', action: 'save', id: null, data: {username: txt(f.username), display_name: txt(f.display_name)}});
          sid = out.id; creds = out.credentials || [];
        }
      } catch (er) { toast(er.message, true); btn.disabled = false; return; }
      try {
        await v411EnsureTrack(aid, tid);
        await api('/api/admin/record', 'POST', {entity: 'enrollment', action: 'save', id: null, data: {offering_id: S.offeringId, student_id: sid, track_id: tid, advisor_id: aid, school_id: f.school_id || null}});
        await v411After('เพิ่มนักศึกษาเข้ารายวิชาแล้ว');
      } catch (er) {
        toast((creds.length ? 'สร้างบัญชีแล้ว แต่ยังมอบหมายเข้ารายวิชาไม่สำเร็จ: ' : '') + er.message, true);
        await refreshData();
      }
      if (creds.length) showCredentials(creds);
    };
  }
  const wd = v.querySelector('#v411WdSel');
  if (wd) wd.onchange = () => { m.wd = wd.value; v411Section('v411Wd', v411WdHTML()); };
  const wt = v.querySelector('#v411WdTxt'), wg = v.querySelector('#v411WdGo');
  if (wt && wg) {
    wt.oninput = () => { wg.disabled = wt.value.trim() !== 'ถอนรายชื่อ'; };
    wg.onclick = async () => {
      wg.disabled = true;
      try {
        const r = await api('/api/admin/withdraw', 'POST', {enrollment_id: Number(m.wd), confirm: wt.value, close_account: v.querySelector('#v411WdClose').checked});
        m.wd = '';
        await v411After(`ถอนรายชื่อแล้ว (ลบผลประเมิน ${N(r.reviews)} เกณฑ์ · หลักฐาน ${N(r.evidence)} รายการ${r.account_closed ? ' · ปิดบัญชีแล้ว' : ''}) · สำรองไว้ที่ data/backups/${r.backup}`);
      } catch (e) { toast(e.message, true); wg.disabled = false; }
    };
  }
  v.querySelector('#v411AddT')?.addEventListener('click', () => editUser('teacher'));
  v.querySelectorAll('[data-v411-tt]').forEach(b => { b.onclick = () => editTeacherTracks(Number(b.dataset.v411Tt)); });
  v.querySelectorAll('[data-v411-moveall]').forEach(b => {
    b.onclick = () => {
      m.src = b.dataset.v411Moveall; m.sel = new Set((S.catalog.enrollments || []).filter(e => String(e.advisor_id) === m.src).map(e => e.id));
      v411Section('v411Move', v411MoveHTML());
      $('v411Move')?.scrollIntoView({behavior: 'smooth', block: 'start'});
    };
  });
  const setActive = async (id, on) => {
    const t = (S.catalog.teachers || []).find(x => x.id === id);
    if (!t) return;
    if (!on && !await v49Ask(`ปิดบัญชี ${t.display_name}?`, '<p>อาจารย์ท่านนี้จะเข้าสู่ระบบไม่ได้ ประวัติการประเมินและรายชื่อในภาคเรียนก่อน ๆ ยังอยู่ครบ · เปิดบัญชีคืนได้ทุกเมื่อ</p>', 'ปิดบัญชี', true)) return;
    try { await api('/api/admin/record', 'POST', {entity: 'teacher', action: 'save', id, data: {username: t.username, display_name: t.display_name, active: on}}); await v411After(on ? 'เปิดบัญชีแล้ว' : 'ปิดบัญชีแล้ว'); } catch (e) { toast(e.message, true); }
  };
  v.querySelectorAll('[data-v411-off]').forEach(b => { b.onclick = () => setActive(Number(b.dataset.v411Off), false); });
  v.querySelectorAll('[data-v411-on]').forEach(b => { b.onclick = () => setActive(Number(b.dataset.v411On), true); });
}

/* ---------- บัญชีของฉัน (ผู้ดูแล): สำรองและดาวน์โหลดข้อมูลทั้งหมด ---------- */
const v411BaseAccount = renderAccount;
renderAccount = function () {
  v411BaseAccount.apply(this, arguments);
  if (!isAdmin() || $('v411Dl')) return;
  const html = `<div class="card v411-dl" id="v411Dl"><div class="card-head"><div><h3>สำรองและดาวน์โหลดข้อมูลทั้งหมด</h3><p>กันไว้เผื่อระบบหรือเครื่องมีปัญหา · ผู้ดูแลระบบเท่านั้น · การดาวน์โหลดถูกบันทึกในประวัติการใช้งาน</p></div><span class="chip blue">ผู้ดูแลระบบ</span></div>
    <div class="row-actions"><a class="btn primary" href="/api/admin/export-all" download data-v411-zip>⇩ ดาวน์โหลดข้อมูลทั้งหมด (ZIP)</a><a class="btn" href="/api/admin/backup">⇩ ไฟล์ฐานข้อมูลอย่างเดียว (.db)</a></div>
    <ul class="v411-dl-list small"><li><b>ไฟล์ฐานข้อมูล</b> กู้คืนระบบได้ทั้งหมด (ผู้ใช้ หลักฐาน ผลประเมิน การตั้งค่า โลโก้)</li><li><b>CSV ทุกรายวิชาทุกภาคเรียน</b> คะแนนและเกรด · วันเวลาส่งและลิงก์หลักฐานรายเกณฑ์ · สถานะส่งผลรายสาย · เปิดด้วย Excel ได้</li><li>รายชื่อผู้ใช้ (ไม่มีรหัสผ่าน) · โรงเรียน · ประวัติการใช้งาน · เกณฑ์การประเมิน (JSON) · ไฟล์อธิบายวิธีกู้คืน</li></ul>
    <p class="panel-note">แนะนำ: ดาวน์โหลดเก็บอย่างน้อยสัปดาห์ละครั้งและก่อนปิดภาคเรียน เก็บไว้ในไดรฟ์ของหน่วยงาน (ไฟล์มีข้อมูลส่วนบุคคล ไม่ส่งต่อในกลุ่มแชต)</p></div>`;
  const brand = $('v410Brand');
  brand ? brand.insertAdjacentHTML('beforebegin', html) : $('view-account').insertAdjacentHTML('beforeend', html);
};

// ถ้าหน้าหลักแสดงก่อนไฟล์นี้โหลดเสร็จ ให้วาดหน้าปัจจุบันใหม่ด้วยรุ่นนี้
if (S.me && !S.me.user.must_change && S.catalog && !$('shell').classList.contains('hidden')) showApp();
