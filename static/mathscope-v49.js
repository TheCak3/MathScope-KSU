/* MathScope v4.9
   - หน้าประเมิน (อาจารย์/ผู้ดูแล): เปิดดูลิงก์หลักฐานที่นักศึกษาส่งเพื่อให้คะแนน (ไม่มีช่องบันทึกหลักฐานแทนนักศึกษา)
   - ยืนยันผลด้วยปุ่มรายเกณฑ์ หรือ “ยืนยันผลทั้งคน” ครั้งเดียว · แถบเตือนเกณฑ์ที่ยังไม่ยืนยัน · เตือนในหน้าแรกและตัวเลขบนเมนู
   - คะแนนแสดงคู่กับเกรดเสมอ (เกรดชั่วคราวจนกว่าจะยืนยันครบทุกเกณฑ์ · นักศึกษาไม่เห็นผลชั่วคราว)
   - ลืมรหัสผ่าน: แนวทางรายบทบาทและแบบฟอร์มขอรหัสใหม่ในหน้าเข้าสู่ระบบ · ผู้ดูแลระบบออกรหัสชั่วคราวรายบุคคล (ตั้งแต่ v4.11 อาจารย์ออกรหัสไม่ได้)
   - แท็บ “รูปลักษณ์และโลโก้”: ชุดสีสำเร็จรูป เลือกสีเอง ย่อโลโก้อัตโนมัติ ตัวอย่างสด ชื่อระบบ/ชื่อรอง/หน่วยงาน */
'use strict';

const V49 = {req: {at: 0, data: null, p: null}};

/* ---------- ตัวช่วย ---------- */
function v49Ask(title, html, ok = 'ยืนยัน', danger = false) {
  return new Promise(res => {
    modal(`<p class="eyebrow">CONFIRM</p><h2>${E(title)}</h2>${html}<div class="row-actions" style="margin-top:16px"><button class="btn ${danger ? 'danger' : 'primary'}" id="v49Ok">${E(ok)}</button><button class="btn" id="v49No">ยกเลิก</button></div>`);
    $('v49Ok').onclick = () => { closeModal(); res(true); };
    $('v49No').onclick = () => { closeModal(); res(false); };
  });
}
function v49Host(u) {
  try { const x = new URL(u); return x.hostname.replace(/^www\./, ''); } catch (e) { return String(u || '').slice(0, 40); }
}
function v49Badge(view, n, title) {
  const btn = document.querySelector(`.navbtn[data-view="${view}"]`);
  if (!btn) return;
  let b = btn.querySelector('.nav-badge');
  if (!n) { b?.remove(); return; }
  if (!b) { b = document.createElement('span'); b.className = 'nav-badge'; btn.appendChild(b); }
  b.textContent = n > 99 ? '99+' : String(n);
  b.title = title;
}
const v49Need = r => r.pending > 0 || r.draft > 0;

Object.assign(V48_ACTIONS, {
  'review-confirm-all': 'ยืนยันผลทั้งคน', 'password-reset': 'ออกรหัสชั่วคราวรายบุคคล', 'password-help-request': 'ขอรหัสผ่านใหม่ (ลืมรหัส)',
  'password-help-dismiss': 'ปิดคำขอรหัสผ่าน', 'help-contact-save': 'แก้ช่องทางติดต่อหน้าเข้าสู่ระบบ', 'branding-save': 'แก้รูปลักษณ์และโลโก้',
  'logout': 'ออกจากระบบ'
});

/* ---------- เกรดคู่คะแนน (ตารางนักศึกษา) ---------- */
gradeChip = function (e) {
  const v = e.evaluation;
  if (!v || v.grade == null) return '<span class="chip light">รอสรุป</span>';
  return v.complete ? `<span class="chip ${v.grade === 'A' ? 'good' : 'blue'}" title="ยืนยันผลครบทุกเกณฑ์แล้ว">เกรด ${E(v.grade)}</span>`
    : `<span class="chip light v49-prov" title="ยังยืนยันผลไม่ครบทุกเกณฑ์ เกรดอาจเปลี่ยน">เกรด ${E(v.grade)} · ชั่วคราว</span>`;
};

/* ---------- หน้าประเมิน (อาจารย์/ผู้ดูแล) ---------- */
const v49BaseAssessment = renderAssessment;
renderAssessment = function () {
  if (isStudent()) return v49BaseAssessment();
  return v49StaffAssessment();
};

function v49StaffAssessment() {
  const view = $('view-assessment'), ee = S.catalog.enrollments || [];
  if (!ee.length) { view.innerHTML = sectionHeading('RUBRIC ASSESSMENT', 'ประเมินและตรวจสอบหลักฐาน', 'ตามเกณฑ์การให้คะแนนของรายวิชา') + empty('ยังไม่มีรายชื่อนักศึกษา', 'ผู้ดูแลต้องนำเข้ารายชื่อก่อน'); return; }
  let sel = ee.find(e => e.id === S.selectedId);
  if (!sel) { sel = ee[0]; S.selectedId = sel.id; S.assessment = null; }
  if (!S.assessment || S.assessment.student.id !== S.selectedId) {
    view.innerHTML = sectionHeading('RUBRIC ASSESSMENT', 'กำลังโหลดข้อมูล', 'โปรดรอสักครู่');
    api('/api/assessment/' + S.selectedId).then(x => { S.assessment = x; renderAssessment(); if (typeof enhanceViewV3 === 'function') enhanceViewV3(); }).catch(e => toast(e.message, true));
    return;
  }
  const d = S.assessment, st = d.student, term = d.offering, ev = d.evaluation, rubric = term.rubric;
  const line = d.line, canReview = !term.locked && !line, n = ev.items_count, prov = !ev.complete;
  const byId = new Map(ev.items.map(r => [r.id, r]));
  const left = rubric.items.filter(it => !byId.get(String(it.id))?.reviewed);
  const at = ee.findIndex(e => e.id === S.selectedId);
  const next = [...ee.slice(at + 1), ...ee.slice(0, Math.max(0, at))].find(e => !e.evaluation?.complete);
  const scale = [...(term.grades || [])].sort((a, b) => Number(b.min) - Number(a.min)).map(g => `${E(g.grade)} ≥${N(g.min)}`).join(' · ');

  const item = it => {
    const id = String(it.id), r = byId.get(id), evd = r.evidence, has = hasEvidence(r), lock = !canReview || r.reviewed;
    const link = has ? safeLink(evd.url) : '#';
    // นักศึกษาแก้/ส่งลิงก์หลังการตรวจครั้งก่อน → ระบบเปิดเกณฑ์นี้ให้ตรวจซ้ำอัตโนมัติ (ตัวบ่งชี้เดิมยังอยู่)
    const resub = !r.reviewed && has && evd.updated_at && r.updated_at && evd.updated_at > r.updated_at;
    const who = r.assessor_id ? (d.assessors || {})[String(r.assessor_id)] : '';
    const ticked = r.checks.filter(Boolean).length, lvMode = it.mode === 'levels';
    const top = lvMode ? Math.max(...(it.levels || []).map(x => Number(x.score)), 1) : 1;
    const evidence = has ? `<div class="v49-ev">${link !== '#' ? `<a class="btn small primary" href="${E(link)}" target="_blank" rel="noopener noreferrer">เปิดดูหลักฐาน ↗</a>` : '<span class="chip bad">ลิงก์ไม่ใช่ http/https จึงเปิดจากระบบไม่ได้</span>'}
        <div class="v49-ev-meta"><b title="${E(evd.url)}">${E(v49Host(evd.url))}</b><span>ส่งเมื่อ ${E(fmtTH(evd.updated_at))}</span></div></div>
        <div class="evidence-link v49-ev-url">${E(evd.url)}</div>${evd.note ? `<p class="caption">คำอธิบายจากนักศึกษา: ${E(evd.note)}</p>` : ''}
        ${resub ? `<p class="v49-resub">⚠ นักศึกษาส่งลิงก์ใหม่หลังการตรวจครั้งก่อน (${E(fmtTH(evd.updated_at))}) ระบบเปิดเกณฑ์นี้ให้ตรวจซ้ำ เปิดดูแล้วกดยืนยันอีกครั้ง</p>` : ''}`
      : evd && evd.none ? `<div class="v411-none-staff"><span class="chip">นักศึกษาแจ้งว่าไม่มีหลักฐานในเกณฑ์นี้</span><span class="small muted">แจ้งเมื่อ ${E(fmtTH(evd.updated_at))}</span>${evd.note ? `<p class="caption">เหตุผลจากนักศึกษา: ${E(evd.note)}</p>` : ''}<p class="small muted">ประเมินตามที่สังเกตได้จริง หรือยืนยันเป็น 0 คะแนนถ้าไม่มีผลงาน</p></div>`
      : '<span class="chip warn">นักศึกษายังไม่ส่งลิงก์หลักฐาน</span>';
    const checks = lvMode ? `<div class="v410-lv-pick" role="radiogroup" aria-label="เลือกระดับคุณภาพของเกณฑ์ ${E(id)}">${(it.levels || []).map((x, i) => `<label class="v410-lv-opt ${lock ? 'disabled' : ''} ${r.checks[i] ? 'is-on' : ''}"><input data-check="${E(id)}" data-idx="${i}" type="radio" name="lv-${E(id)}" ${r.checks[i] ? 'checked' : ''} ${lock ? 'disabled' : ''}><span class="v410-lv-score">${N(x.score)}</span><span class="v410-lv-text"><b>${E(x.label)}</b>${x.desc ? `<small>${E(x.desc)}</small>` : ''}</span><em>${N(it.max * x.score / top)} คะแนน</em></label>`).join('')}${!lock && ticked ? `<button type="button" class="v49-linkbtn small" data-v410-clear="${E(id)}">ล้างการเลือกระดับ</button>` : ''}</div>`
      : it.checks.map((label, i) => `<label class="checkline ${lock ? 'disabled' : ''}"><input data-check="${E(id)}" data-idx="${i}" type="checkbox" ${r.checks[i] ? 'checked' : ''} ${lock ? 'disabled' : ''}><span>${E(label)}</span></label>`).join('');
    const got = lvMode ? (r.level ? `ได้ระดับ ${N(r.level.score)} ${E(r.level.label)} → ${N(r.score)} คะแนน` : 'ยังไม่ได้เลือกระดับ → 0 คะแนน') : `ผ่าน ${ticked}/${it.checks.length} ตัวบ่งชี้ → ${N(r.score)} คะแนน`;
    const confirm = !canReview ? `<div class="v49-confirm ${r.reviewed ? 'is-done' : ''}"><span class="chip ${r.reviewed ? 'good' : ''}">${r.reviewed ? '✓ ยืนยันผลแล้ว' : 'ยังไม่ยืนยัน'}</span><span class="small muted">${lvMode && r.level ? got + ' · ' : ''}${line ? 'ส่งผลทั้งสายแล้ว (ล็อก)' : 'ปิดการแก้ไขรายวิชาแล้ว'}</span></div>`
      : r.reviewed ? `<div class="v49-confirm is-done"><span class="chip good">✓ ยืนยันผลแล้ว</span><span class="small muted">${lvMode && r.level ? got + ' · ' : ''}${E(fmtTH(r.updated_at))}${who ? ' · ' + E(who) : ''}</span><button type="button" class="btn small ghost" data-v49-unconfirm="${E(id)}">แก้ไขผล (ยกเลิกการยืนยัน)</button></div>`
      : `<div class="v49-confirm"><span class="chip warn">ยังไม่ยืนยันผล</span><span class="small muted">${got}</span><button type="button" class="btn small primary" data-v49-confirm="${E(id)}">✓ ยืนยันผลเกณฑ์ ${E(id)}</button></div>`;
    const note = canReview ? `<details class="v49-note" ${r.note ? 'open' : ''}><summary>ข้อเสนอแนะถึงนักศึกษา${r.note ? ' · มีแล้ว' : ' (ไม่บังคับ)'}</summary><textarea data-review-note="${E(id)}" rows="2" maxlength="4000" placeholder="ข้อเสนอแนะสำหรับนักศึกษา (นักศึกษาเห็นข้อความนี้)">${E(r.note)}</textarea><button type="button" class="btn small soft" data-v49-note="${E(id)}">บันทึกข้อเสนอแนะ</button></details>`
      : (r.note ? `<p class="panel-note"><b>ข้อเสนอแนะ:</b> ${E(r.note)}</p>` : '');
    return `<div class="rubric-item v49-item ${r.reviewed ? 'is-confirmed' : ''}" data-item="${E(id)}">
      <div class="rubric-top"><div><b>${E(id)} · ${E(it.name)}</b><small>${E(rubricModeLabel(it))}</small></div>
        <span class="item-chips"><span class="chip ${r.reviewed ? 'good' : 'blue'}">${N(r.score)} / ${N(it.max)} คะแนน</span>${r.reviewed ? '' : '<span class="chip light">รอยืนยัน</span>'}</span></div>
      <div class="rubric-body"><div class="v49-evblock"><div class="caption"><strong>หลักฐานจากนักศึกษา</strong> · เปิดดูลิงก์ แล้ว${lvMode ? 'เลือกระดับคุณภาพ' : 'ติ๊กตัวบ่งชี้ที่ผ่าน'}</div>${evidence}</div>
        <div class="v49-checks">${checks}</div>${confirm}${note}</div></div>`;
  };
  const groups = rubric.groups.map(g => `<div class="rubric-group-heading"><strong>${E(g.title)}</strong><span style="float:right">${N(g.max)} คะแนน</span></div>${rubric.items.filter(it => it.group === g.id).map(item).join('')}`).join('');
  const jumps = list => `<div class="v49-jumps">${list.map(it => `<button type="button" class="v49-jump" data-v49-jump="${E(it.id)}" title="${E(it.name)}">${E(it.id)}</button>`).join('')}</div>`;
  const nextBtn = next ? `<button type="button" class="btn small" data-v49-next="${next.id}">คนถัดไปที่ยังยืนยันไม่ครบ: ${E(next.student_name)} →</button>` : '';
  const banner = !term.locked && line && typeof v410LineBanner === 'function' ? v410LineBanner(d) : !canReview ? `<div class="v49-banner info"><b>รายวิชา/ภาคเรียนนี้ปิดการแก้ไขแล้ว</b> · ${ev.complete ? `ผลทางการ ${N(ev.score)} คะแนน · เกรด ${E(ev.grade)}` : `ยืนยันผลแล้ว ${ev.reviewed}/${n} เกณฑ์`}</div>`
    : ev.complete ? `<div class="v49-banner good"><div><b>✓ ยืนยันผลครบทุกเกณฑ์แล้ว</b> · คะแนน ${N(ev.score)} / 100 · <b>เกรด ${E(ev.grade)}</b> (ผลทางการ)</div>${nextBtn || (typeof v410LineReady === 'function' ? v410LineReady(d) : '')}</div>`
    : `<div class="v49-banner warn"><div><b>⚠ ยังไม่ยืนยันผล ${left.length} จาก ${n} เกณฑ์</b> — คะแนน ${N(ev.score)} และเกรด ${E(ev.grade)} ตอนนี้เป็น<b>ผลชั่วคราว</b> จะเป็นผลทางการเมื่อยืนยันครบทุกเกณฑ์</div>${left.length < n ? jumps(left.slice(0, 18)) : ''}${left.length < n && left.length > 18 ? `<span class="small">และอีก ${left.length - 18} เกณฑ์</span>` : ''}
        <div class="row-actions"><button type="button" class="btn primary" data-v49-all>✓ ยืนยันผลทั้งคน (${left.length} เกณฑ์ที่เหลือ)</button><span class="small">หรือกดยืนยันทีละเกณฑ์ที่ปุ่มใต้แต่ละเกณฑ์</span></div></div>`;
  const sideList = ee.length > 1 ? `<label>เลือกนักศึกษา<select id="assessmentStudent">${ee.map(e => `<option value="${e.id}" ${e.id === S.selectedId ? 'selected' : ''}>${E(e.sid)} · ${E(e.student_name)}${e.evaluation?.complete ? ' ✓' : ''}</option>`).join('')}</select></label>` : '';
  const side = `<div class="card sticky-card v49-side"><div class="card-head"><h3>สรุปผลรายบุคคล</h3></div>${sideList}
    <div class="score-tile" style="margin-top:12px"><span>คะแนนรวม${prov ? ' (ชั่วคราว)' : ''}</span><div class="huge number" id="scoreNow">${N(ev.score)}</div><span>เต็ม 100 คะแนน</span><div class="score-bar"><b id="scoreProgress" style="width:${Math.min(100, ev.score || 0)}%"></b></div></div>
    <div class="grid g2" style="gap:8px;text-align:center;margin-top:13px"><div class="summary-grade ${prov ? 'v49-prov-grade' : ''}"><div class="small">เกรด${prov ? ' · ชั่วคราว' : ' · ทางการ'}</div><strong id="gradeNow">${E(ev.grade)}</strong></div><div class="summary-grade" style="background:#f0f6ff;border-color:#deebfc;color:#315eb1"><div class="small">ยืนยันผลแล้ว</div><strong id="reviewedNow">${ev.reviewed}/${n}</strong></div></div>
    <div style="margin:12px 0">${statusChip(ev.status)}</div>
    ${canReview && left.length ? `<div class="v49-left"><div class="small"><b>ยังไม่ยืนยัน ${left.length} เกณฑ์</b> · แตะเพื่อไปยังเกณฑ์</div>${jumps(left)}<button type="button" class="btn primary wide" data-v49-all>✓ ยืนยันผลทั้งคน <span>${left.length} เกณฑ์</span></button></div>` : ''}
    <p class="rubric-note">${ev.complete ? 'ยืนยันผลครบทุกเกณฑ์แล้ว เกรดนี้เป็นผลทางการตามเกณฑ์ตัดเกรดของรายวิชา' : 'เกรดคำนวณจากคะแนนปัจจุบัน เป็นผลชั่วคราวจนกว่าจะยืนยันผลครบทุกเกณฑ์ · นักศึกษาไม่เห็นคะแนนและเกรดชั่วคราว'}${scale ? `<br>เกณฑ์ตัดเกรด: ${scale}` : ''}</p>
    ${next ? `<button type="button" class="btn wide" data-v49-next="${next.id}">ถัดไป: ${E(next.student_name)} <span>→</span></button>` : ''}</div>`;

  view.innerHTML = sectionHeading('ANALYTIC RUBRIC · 100 POINTS', 'ประเมินและตรวจสอบหลักฐาน', 'เปิดดูลิงก์หลักฐานที่นักศึกษาส่ง ติ๊กตัวบ่งชี้ที่ผ่าน แล้วยืนยันผลรายเกณฑ์หรือทั้งคน',
    `<button type="button" class="btn soft" data-to-criteria>◈ ดูเกณฑ์ทั้งหมด</button><a class="btn" href="/api/pdf/student/${S.selectedId}" target="_blank">▤ พิมพ์ PDF</a>`) +
    `<div class="student-profile" style="margin-bottom:14px"><div class="initial">${iconName(st.student_name)}</div><div><strong>${E(st.student_name)}</strong><div class="sub">${E(st.sid)} · ${E(st.track_name)} · ${E(st.teacher_name)}</div><div class="sub">${E(courseLabel(term))} · ${E(term.term_title)}</div><div class="sub">${E(st.school_name || 'รอเลือกโรงเรียน')} · ${E(st.province || '')}</div></div><span class="chip ${term.locked || line ? 'warn' : 'blue'}" style="margin-left:auto">${term.locked ? 'ปิดการแก้ไข' : line ? '🔒 ส่งผลทั้งสายแล้ว' : 'เปิดประเมิน'}</span></div>
    ${banner}<div class="student-detail-grid"><div class="rubric-panel">${groups}</div>${side}</div>`;

  if ($('assessmentStudent')) $('assessmentStudent').onchange = e => openAssessment(Number(e.target.value));
  view.querySelectorAll('[data-check]').forEach(el => { el.onchange = () => v49Save(el.dataset.check, false, 'draft'); });
  view.querySelectorAll('[data-v49-confirm]').forEach(b => { b.onclick = () => v49Confirm(b.dataset.v49Confirm); });
  view.querySelectorAll('[data-v49-unconfirm]').forEach(b => { b.onclick = () => v49Save(b.dataset.v49Unconfirm, false, 'unconfirm'); });
  view.querySelectorAll('[data-v49-note]').forEach(b => { b.onclick = () => v49Save(b.dataset.v49Note, !!byId.get(b.dataset.v49Note)?.reviewed, 'note'); });
  view.querySelectorAll('[data-v49-all]').forEach(b => { b.onclick = v49ConfirmAll; });
  view.querySelectorAll('[data-v49-jump]').forEach(b => { b.onclick = () => v49Jump(b.dataset.v49Jump); });
  view.querySelectorAll('[data-v49-next]').forEach(b => { b.onclick = () => openAssessment(Number(b.dataset.v49Next)); });
  view.querySelectorAll('[data-v410-clear]').forEach(b => { b.onclick = () => { view.querySelectorAll(`[data-check="${CSS.escape(b.dataset.v410Clear)}"]`).forEach(x => { x.checked = false; }); v49Save(b.dataset.v410Clear, false, 'draft'); }; });
}

async function v49Refresh() {
  S.assessment = await api('/api/assessment/' + S.selectedId);
  const top = window.scrollY;
  renderAssessment();
  if (typeof enhanceViewV3 === 'function') enhanceViewV3();
  window.scrollTo({top, behavior: 'instant'});
  if (typeof V48 === 'object') V48.subs.at = 0;
  loadCatalog(S.termId, S.offeringId).then(() => {
    // รายชื่อด้านข้าง (✓ ครบ / คนถัดไป / พร้อมส่งผลทั้งสาย) อ้างอิงข้อมูลรายวิชาล่าสุด
    const typing = document.activeElement && document.activeElement.matches && document.activeElement.matches('#view-assessment textarea, #view-assessment input');
    if (S.view === 'assessment' && !isStudent() && !typing) { const y = window.scrollY; renderAssessment(); if (typeof enhanceViewV3 === 'function') enhanceViewV3(); window.scrollTo({top: y, behavior: 'instant'}); }
    return subsData(true);
  }).then(v48Badges).catch(() => {});
}
async function v49Save(itemId, reviewed, kind) {
  const box = document.querySelector(`.rubric-item[data-item="${CSS.escape(itemId)}"]`);
  if (!box) return;
  const checks = [...box.querySelectorAll('[data-check]')].map(x => x.checked);
  const note = box.querySelector('[data-review-note]')?.value || '';
  box.classList.add('is-saving');
  try {
    const r0 = S.assessment.evaluation.items.find(x => x.id === itemId);   // v4.11: กันบันทึกทับผลที่ผู้อื่นเพิ่งแก้
    await api(`/api/review/${S.selectedId}/${encodeURIComponent(itemId)}`, 'PUT', {checks, reviewed, note, base: r0 ? (r0.updated_at || '') : null});
    await v49Refresh();
    if (kind === 'confirm') toast(`ยืนยันผลเกณฑ์ ${itemId} แล้ว`);
    else if (kind === 'unconfirm') toast(`ยกเลิกการยืนยันเกณฑ์ ${itemId} แล้ว แก้ตัวบ่งชี้แล้วกดยืนยันอีกครั้ง`);
    else if (kind === 'note') toast('บันทึกข้อเสนอแนะแล้ว');
  } catch (e) { toast(e.message, true); box.classList.remove('is-saving'); if (/ผู้ใช้อื่น/.test(e.message)) v49Refresh().catch(() => {}); }
}
async function v49Confirm(itemId) {
  const box = document.querySelector(`.rubric-item[data-item="${CSS.escape(itemId)}"]`);
  const r = S.assessment.evaluation.items.find(x => x.id === itemId);
  if (!box || !r) return;
  const ticked = [...box.querySelectorAll('[data-check]')].filter(x => x.checked).length;
  const lv = S.assessment.offering.rubric.items.find(x => String(x.id) === itemId)?.mode === 'levels';
  const warn = [];
  if (!hasEvidence(r)) warn.push(r.evidence && r.evidence.none ? 'นักศึกษา<b>แจ้งว่าไม่มีหลักฐาน</b>ในเกณฑ์นี้' : 'เกณฑ์นี้<b>ยังไม่มีลิงก์หลักฐาน</b>จากนักศึกษา');
  if (!ticked) warn.push(lv ? 'ยังไม่ได้เลือกระดับคุณภาพ เกณฑ์นี้จะได้ <b>0 คะแนน</b>' : 'ยังไม่ได้ติ๊กตัวบ่งชี้ใด เกณฑ์นี้จะได้ <b>0 คะแนน</b>');
  if (warn.length && !await v49Ask(`ยืนยันผลเกณฑ์ ${itemId}?`, `<ul class="v49-ask-list">${warn.map(w => `<li>${w}</li>`).join('')}</ul><p>ยืนยันผลตามที่เลือกไว้ตอนนี้หรือไม่ · แก้ไขภายหลังได้ด้วยปุ่ม “แก้ไขผล” จนกว่าจะส่งผลทั้งสาย</p>`, 'ยืนยันผล')) return;
  v49Save(itemId, true, 'confirm');
}
// บันทึกข้อเสนอแนะที่พิมพ์ค้างไว้ก่อนยืนยันทั้งคน เพื่อไม่ให้ข้อความหายเมื่อหน้าแสดงผลใหม่
async function v49FlushNotes() {
  for (const ta of document.querySelectorAll('#view-assessment [data-review-note]')) {
    const r = S.assessment.evaluation.items.find(x => x.id === ta.dataset.reviewNote);
    if (!r || ta.value.trim() === (r.note || '').trim()) continue;
    const box = ta.closest('.rubric-item'), checks = [...box.querySelectorAll('[data-check]')].map(x => x.checked);
    await api(`/api/review/${S.selectedId}/${encodeURIComponent(r.id)}`, 'PUT', {checks, reviewed: r.reviewed, note: ta.value});
  }
}
async function v49ConfirmAll() {
  const d = S.assessment, ev = d.evaluation;
  const rest = ev.items.filter(r => !r.reviewed);
  if (!rest.length) return;
  const noEv = rest.filter(r => !hasEvidence(r) && !(r.evidence && r.evidence.none)).map(r => r.id), noneEv = rest.filter(r => r.evidence && r.evidence.none).map(r => r.id), zero = rest.filter(r => !r.checks.some(Boolean)).map(r => r.id);
  const ok = await v49Ask(`ยืนยันผลทั้งคน · ${d.student.student_name}`, `<p>จะยืนยันผล <b>${rest.length} เกณฑ์</b>ที่เหลือตามตัวบ่งชี้/ระดับที่เลือกไว้ตอนนี้</p>
    <div class="v49-ask-sum"><div><span>คะแนนรวม</span><b>${N(ev.score)}</b></div><div><span>เกรด</span><b>${E(ev.grade)}</b></div></div>
    ${noEv.length ? `<p class="panel-note danger-note">ยังไม่มีลิงก์หลักฐาน ${noEv.length} เกณฑ์: ${noEv.map(E).join(', ')}</p>` : ''}
    ${noneEv.length ? `<p class="panel-note">นักศึกษาแจ้งว่าไม่มีหลักฐาน ${noneEv.length} เกณฑ์: ${noneEv.map(E).join(', ')}</p>` : ''}
    ${zero.length ? `<p class="panel-note danger-note">ยังไม่ได้ติ๊กตัวบ่งชี้หรือเลือกระดับ ${zero.length} เกณฑ์ (จะได้ 0 คะแนน): ${zero.map(E).join(', ')}</p>` : ''}
    <p class="small muted">เมื่อยืนยันครบ คะแนนและเกรดจะเป็นผลทางการ · แก้ไขรายเกณฑ์ภายหลังได้จนกว่าจะกด “ส่งผลทั้งสาย”</p>`, `ยืนยันผล ${rest.length} เกณฑ์`);
  if (!ok) return;
  try {
    await v49FlushNotes();
    const r = await api('/api/review-all/' + S.selectedId, 'POST', {});
    await v49Refresh();
    toast(`ยืนยันผลแล้ว ${r.confirmed.length} เกณฑ์ · ${N(r.evaluation.score)} คะแนน · เกรด ${r.evaluation.grade}${r.evaluation.complete ? ' (ผลทางการ)' : ''}`);
  } catch (e) { toast(e.message, true); }
}
function v49Jump(id) {
  const el = document.querySelector(`#view-assessment .rubric-item[data-item="${CSS.escape(id)}"]`);
  if (!el) return;
  const det = el.closest('details');
  if (det && !det.open) det.open = true;
  el.scrollIntoView({behavior: 'smooth', block: 'center'});
  el.classList.remove('v49-flash'); void el.offsetWidth; el.classList.add('v49-flash');
}

/* ---------- เตือนงานรอตรวจ/รอยืนยันผล (หน้าแรก + ตัวเลขบนเมนู) ---------- */
v48Badges = function (d) {
  const n = d.rows.filter(v49Need).length;
  for (const view of ['status', 'assessment']) v49Badge(view, n, `นักศึกษา ${n} คนมีงานรอตรวจหรือรอยืนยันผล`);
};
v48Pending = async function () {
  const host = $('view-overview').querySelector('.home-main');
  if (!host || $('pendingCard')) return;
  host.insertAdjacentHTML('beforebegin', `<div class="card v48-pending" id="pendingCard"><div class="card-head"><div><h3>งานรอตรวจและรอยืนยันผล</h3><p>${isTeacher() ? 'นักศึกษาในสายนิเทศของคุณ' : 'ทุกสายนิเทศในรายวิชานี้'} · เรียงจากส่งล่าสุด</p></div><span class="chip" id="pendingChip">…</span></div><div data-v49-reqhost="compact"></div><div id="pendingBody"><p class="muted small">กำลังโหลด…</p></div></div>`);
  v49ReqCards();
  let d;
  try { d = await subsData(); } catch (e) { const b = $('pendingBody'); if (b) b.innerHTML = `<p class="muted small">${E(e.message)}</p>`; return; }
  v48Badges(d);
  const body = $('pendingBody');
  if (!body || S.view !== 'overview') return;
  const n = d.items_count, need = d.rows.filter(v49Need);
  const lastSub = r => r.items.filter(x => x.url && !x.reviewed).reduce((m, x) => (x.submitted_at || '') > m ? x.submitted_at : m, '') || r.last_submitted || '';
  need.sort((a, b) => lastSub(b).localeCompare(lastSub(a)));
  const done = d.rows.filter(r => r.reviewed === n).length, waitN = need.filter(r => r.pending).length, draftN = need.filter(r => r.draft).length;
  $('pendingChip').className = 'chip ' + (need.length ? 'warn' : 'good');
  $('pendingChip').textContent = need.length ? `ต้องดำเนินการ ${N(need.length)} คน` : 'ไม่มีงานค้าง';
  const sum = `<div class="v48-pend-sum">${pubStack(d.states, d.total)}<span class="small muted">มีงานส่งใหม่รอตรวจ <b>${N(waitN)}</b> คน · ติ๊กแล้วแต่ยังไม่กดยืนยัน <b>${N(draftN)}</b> คน · ยืนยันผลครบแล้ว <b>${N(done)}</b>/${N(d.total)} คน</span></div>`;
  const li = r => {
    const wait = r.items.filter(x => x.url && !x.reviewed), drafts = r.items.filter(x => x.draft && !x.reviewed).length;
    return `<li><div><b>${E(r.student_name)}</b> <span class="muted small">${E(r.sid)}${isAdmin() ? ' · ' + E(r.teacher_name) : ''}${r.school_name ? ' · ' + E(r.school_name) : ''}</span>
      <div class="small">${wait.length ? `ส่งรอตรวจ <b>${N(wait.length)}</b> เกณฑ์: ${wait.slice(0, 4).map(x => E(x.id)).join(', ')}${wait.length > 4 ? ` และอีก ${N(wait.length - 4)}` : ''}` : ''}${wait.length && drafts ? ' · ' : ''}${drafts ? `<span class="v48-warn">ติ๊กแล้วรอกดยืนยัน <b>${N(drafts)}</b> เกณฑ์</span>` : ''}</div>
      <div class="muted small">ยืนยันผลแล้ว ${N(r.reviewed)}/${N(n)} เกณฑ์${lastSub(r) ? ` · ส่งล่าสุด ${E(fmtTH(lastSub(r)))} (${E(v48Ago(lastSub(r)))})` : ''}</div></div><button class="btn small primary" data-open-eid="${r.eid}">${wait.length ? 'ตรวจงาน' : 'ยืนยันผล'} →</button></li>`;
  };
  body.innerHTML = sum + (need.length ? `<ul class="v48-pend-list">${need.slice(0, 8).map(li).join('')}</ul>${need.length > 8 ? `<p class="muted small">แสดง 8 จาก ${N(need.length)} คน · ดูทั้งหมดที่เมนูสถานะการส่งงาน (กรอง “มีงานรอตรวจ”)</p>` : ''}`
    : `<p class="muted small v48-pend-empty">ไม่มีงานค้างตรวจหรือค้างยืนยัน เมื่อนักศึกษาส่งลิงก์หลักฐาน รายการจะขึ้นที่นี่ (รีเฟรชอัตโนมัติ)</p>`) +
    `<p class="small muted v49-pend-tip">ผลจะเป็นทางการเมื่อ “ยืนยันผล” ครบทุกเกณฑ์ · เกณฑ์ที่นักศึกษาไม่ส่ง ยืนยันเป็น 0 คะแนนได้ด้วยปุ่ม “ยืนยันผลทั้งคน” ในหน้าประเมิน</p><div class="row-actions"><button class="btn small" data-jump="status">ดูสถานะการส่งงานทั้งหมด →</button></div>`;
  body.querySelectorAll('[data-open-eid]').forEach(b => { b.onclick = () => openAssessment(Number(b.dataset.openEid)); });
  body.querySelectorAll('[data-jump]').forEach(b => { b.onclick = () => { if (b.dataset.jump === 'status') V48.st = 'pending'; showView(b.dataset.jump); }; });
};

/* ---------- ลืมรหัสผ่าน: คำขอ + ออกรหัสชั่วคราวรายบุคคล ---------- */
function v49Requests(force) {
  const c = V49.req;
  if (!force && c.data && Date.now() - c.at < 15000) return Promise.resolve(c.data);
  if (c.p) return c.p;
  c.p = api('/api/password-requests').then(d => { c.data = d; c.at = Date.now(); return d; }).finally(() => { c.p = null; });
  return c.p;
}
async function v49ReqCards(force) {
  if (!S.me || !isAdmin()) return;   // v4.11: คำขอรหัสผ่านใหม่และการออกรหัส = ผู้ดูแลระบบเท่านั้น
  let d;
  try { d = await v49Requests(force); } catch (e) { return; }
  const rs = d.requests;
  if (isAdmin()) v49Badge('accounts', rs.length, `คำขอรหัสผ่านใหม่ ${rs.length} รายการ`);
  document.querySelectorAll('[data-v49-reqhost]').forEach(host => {
    const compact = host.dataset.v49Reqhost === 'compact';
    if (!rs.length) { host.innerHTML = compact ? '' : '<p class="muted small v49-req-none">ยังไม่มีคำขอรหัสผ่านใหม่ค้างอยู่</p>'; return; }
    host.innerHTML = `<div class="v49-req"><div class="v49-req-head"><b>คำขอรหัสผ่านใหม่ ${N(rs.length)} รายการ</b><span class="small muted">ยืนยันตัวตนผู้ขอก่อน (เช่น โทรกลับหรือพบตัว) แล้วส่งรหัสให้เจ้าของบัญชีโดยตรง</span></div>
      <ul>${rs.map(r => `<li><div><b>${E(r.display_name)}</b> <span class="muted small">${E(r.username)} · ${r.role === 'student' ? 'นักศึกษา' + (isAdmin() && r.teacher_name ? ' · ' + E(r.teacher_name) : '') : 'อาจารย์นิเทศ'}</span>
        <div class="small">${r.contact ? 'ติดต่อกลับ: ' + E(r.contact) : 'ไม่ได้ระบุช่องทางติดต่อกลับ'}${r.message ? ' · ' + E(r.message) : ''}</div><div class="muted small">ขอเมื่อ ${E(fmtTH(r.created_at))} (${E(v48Ago(r.created_at))})</div></div>
        <div class="row-actions"><button class="btn small primary" data-v49-reset="${r.user_id}" data-name="${E(r.display_name)}">ออกรหัสชั่วคราว</button><button class="btn small ghost" data-v49-dismiss="${r.id}" data-name="${E(r.display_name)}">ปิดคำขอ</button></div></li>`).join('')}</ul></div>`;
  });
}
async function v49Reset(uid, name) {
  if (!await v49Ask(`ออกรหัสชั่วคราวใหม่ให้ ${name}?`, `<p>รหัสเดิมจะใช้ไม่ได้ทันที และบัญชีนี้จะออกจากระบบทุกอุปกรณ์ เจ้าของบัญชีต้องตั้งรหัสใหม่เมื่อเข้าสู่ระบบครั้งแรก</p><p class="small muted">ยืนยันตัวตนผู้ขอก่อนส่งรหัส และส่งให้เจ้าของบัญชีโดยตรง · การออกรหัสถูกบันทึกในประวัติการใช้งาน (ไม่บันทึกตัวรหัส)</p>`, 'ออกรหัสใหม่')) return;
  try {
    const r = await api('/api/password-reset', 'POST', {user_id: Number(uid)});
    v48ShowCredentials(r.credentials);
    V48.subs.at = 0;
    v49ReqCards(true);
  } catch (e) { toast(e.message, true); }
}
async function v49Dismiss(rid, name) {
  if (!await v49Ask(`ปิดคำขอของ ${name}?`, '<p>ใช้เมื่อช่วยเหลือทางอื่นแล้ว หรือคำขอไม่ได้มาจากเจ้าของบัญชี รหัสผ่านเดิมยังใช้ได้ตามปกติ · ข้อมูลติดต่อในคำขอจะถูกลบ</p>', 'ปิดคำขอ')) return;
  try { await api(`/api/password-requests/${rid}/dismiss`, 'POST', {}); toast('ปิดคำขอแล้ว'); v49ReqCards(true); } catch (e) { toast(e.message, true); }
}
document.addEventListener('click', e => {
  const r = e.target.closest('[data-v49-reset]');
  if (r) { e.preventDefault(); v49Reset(r.dataset.v49Reset, r.dataset.name || ''); return; }
  const x = e.target.closest('[data-v49-dismiss]');
  if (x) { e.preventDefault(); v49Dismiss(x.dataset.v49Dismiss, x.dataset.name || ''); }
});

// ผู้ดูแล: คำขอและช่องทางติดต่อในหน้ารหัสเข้าใช้งาน
const v49BaseAccounts = renderAccountsView;
renderAccountsView = function () {
  v49BaseAccounts();
  const top = $('view-accounts').querySelector('.v48-acct-top');
  if (!top || $('v49HelpCard')) return;
  top.insertAdjacentHTML('beforebegin', `<div class="card v49-help-card" id="v49HelpCard"><div class="card-head"><div><h3>ลืมรหัสผ่าน · คำขอและช่องทางช่วยเหลือ</h3><p>คำขอจากแบบฟอร์ม “ลืมรหัสผ่าน” ในหน้าเข้าสู่ระบบ · ผู้ดูแลระบบเท่านั้นที่เห็นคำขอและออกรหัสชั่วคราวได้</p></div></div>
    <div data-v49-reqhost="full"></div>
    <form id="v49HelpForm" class="v49-help-form"><label>ช่องทางติดต่อที่แสดงในหน้าเข้าสู่ระบบ<input name="text" maxlength="300" placeholder="เช่น งานฝึกประสบการณ์วิชาชีพ คณะครุศาสตร์ โทร 0-xxxx-xxxx" value="${E(S.catalog.settings.help_contact || '')}"></label><button class="btn" type="submit">บันทึก</button></form>
    <p class="muted small">ข้อความนี้เปิดให้ทุกคนเห็นก่อนเข้าสู่ระบบ ใช้ช่องทางของหน่วยงาน ไม่ควรใส่เบอร์โทรส่วนตัว · ผู้ดูแลลืมรหัส: ผู้ที่เข้าถึงเครื่องเซิร์ฟเวอร์รัน <code>python manage.py reset-admin</code></p></div>`);
  $('v49HelpForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await api('/api/admin/help-contact', 'PUT', {text: formVal(e.target).text || ''});
      S.catalog.settings.help_contact = r.help_contact;
      if (typeof BRAND === 'object') applyBranding({...BRAND, help_contact: r.help_contact});
      toast('บันทึกช่องทางติดต่อแล้ว แสดงในหน้าเข้าสู่ระบบทันที');
    } catch (er) { toast(er.message, true); }
  };
  v49ReqCards();
};
// อาจารย์/ผู้ดูแล: คำขอในหน้าสถานะการส่งงาน
const v49BaseStatus = renderStatusView;
renderStatusView = async function () {
  await v49BaseStatus();
  const top = $('view-status').querySelector('.v48-status-top');
  if (!top || $('v49StatusReq')) return;
  top.insertAdjacentHTML('afterbegin', '<div id="v49StatusReq" data-v49-reqhost="compact"></div>');
  v49ReqCards();
};

/* หน้าเข้าสู่ระบบ: แบบฟอร์มลืมรหัสผ่าน + ช่องทางติดต่อที่ผู้ดูแลกำหนด */
function v49HelpContact() {
  const el = $('helpContact');
  if (!el) return;
  const t = String((typeof BRAND === 'object' && BRAND.help_contact) || '').trim();
  el.classList.toggle('hidden', !t);
  el.innerHTML = t ? `<b>ติดต่อผู้ดูแลระบบ:</b> ${E(t)}` : '';
}
const v49BaseApplyBranding = applyBranding;
applyBranding = function (b) { v49BaseApplyBranding(b); v49HelpContact(); };
(function v49Forgot() {
  const f = $('forgotForm'), box = $('forgotBox');
  if (!f || !box) return;
  box.addEventListener('toggle', () => { if (box.open && !f.elements.username.value) f.elements.username.value = $('loginUser').value.trim(); });
  f.onsubmit = async e => {
    e.preventDefault();
    const v = formVal(f), msg = $('forgotMsg'), btn = f.querySelector('button[type=submit]');
    btn.disabled = true; msg.className = 'small'; msg.textContent = 'กำลังส่งคำขอ…';
    try {
      const r = await fetch('/api/password-help', {method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({username: v.username || '', contact: v.contact || ''})});
      const x = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof x.detail === 'string' ? x.detail : 'ส่งคำขอไม่สำเร็จ กรุณาติดต่อผู้ดูแลระบบโดยตรง');
      msg.className = 'small note-good'; msg.textContent = x.message; f.elements.contact.value = '';
    } catch (er) { msg.className = 'small note-bad'; msg.textContent = er.message; }
    btn.disabled = false;
  };
  v49HelpContact();
})();

/* ---------- แท็บรูปลักษณ์และโลโก้ (ผู้ดูแล) ---------- */
const V49_THEMES = [
  ['ราตรี', '#3154e9', '#111c34', '#0b9a91'], ['มหาสมุทร', '#0b63c1', '#0b2545', '#14a3b8'], ['มรกต', '#0f7a55', '#0b2a20', '#c99a2e'],
  ['อำพัน', '#b45309', '#2a1a08', '#2f8f7d'], ['กุหลาบ', '#be185d', '#2b0f1f', '#f08a5d'], ['กราไฟต์', '#3f4d5a', '#16191d', '#7a9aa8']
];
function v49Lum(h) {
  const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
}
const v49Contrast = (a, b) => { const x = v49Lum(a), y = v49Lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
function v49ResizeLogo(file) {
  return new Promise((res, rej) => {
    if (!/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(file.type)) return rej(new Error('รองรับไฟล์ PNG, JPG, WEBP, GIF หรือ SVG'));
    if (file.size > 5 * 1024 * 1024) return rej(new Error('ไฟล์ต้นฉบับใหญ่เกิน 5 MB'));
    const rd = new FileReader();
    rd.onerror = () => rej(new Error('อ่านไฟล์ไม่ได้'));
    rd.onload = () => {
      const img = new Image();
      img.onerror = () => rej(new Error('เปิดรูปนี้ไม่ได้ ไฟล์อาจเสียหาย'));
      img.onload = () => {
        try {
          const w0 = img.naturalWidth || 256, h0 = img.naturalHeight || 256, svg = file.type === 'image/svg+xml';
          const k = svg ? 256 / Math.max(w0, h0) : Math.min(1, 256 / Math.max(w0, h0));
          const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
          const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
          let out = cv.toDataURL('image/png');
          if (out.length > 390000) out = cv.toDataURL('image/webp', .9);
          if (out.length > 390000) return rej(new Error('ย่อโลโก้แล้วยังใหญ่เกิน 300 KB'));
          res({data: out, w, h, size: file.size, name: file.name});
        } catch (e) { rej(new Error('แปลงไฟล์นี้ไม่ได้ (SVG บางไฟล์มีองค์ประกอบที่เบราว์เซอร์ไม่อนุญาต) ลองบันทึกเป็น PNG ก่อน')); }
      };
      img.src = rd.result;
    };
    rd.readAsDataURL(file);
  });
}
function v49BrandCard() {
  const host = $('brandHost');
  if (!host || host.dataset.ready) return;
  host.dataset.ready = '1';
  const b = {...BRAND_DEF, ...(typeof BRAND === 'object' ? BRAND : {})};
  const st = {logo: null, remove: false, info: ''};
  host.innerHTML = `<form id="brandForm" class="v49-brand">
    <div class="v49-brand-main">
      <section><h4>ธีมสี</h4><p class="muted small">เลือกชุดสีสำเร็จรูป หรือปรับสีเองด้านล่าง (ทุกชุดผ่านเกณฑ์ความคมชัดของตัวอักษร)</p>
        <div class="v49-themes" role="group" aria-label="ชุดสี">${V49_THEMES.map(([name, p, dk, a], i) => `<button type="button" class="v49-theme" data-v49-theme="${i}" aria-pressed="false"><span class="v49-sw"><i style="background:${dk}"></i><i style="background:${p}"></i><i style="background:${a}"></i></span>${E(name)}</button>`).join('')}<button type="button" class="v49-theme" data-v49-theme="custom" aria-pressed="false"><span class="v49-sw v49-sw-custom"></span>กำหนดเอง</button></div>
        <div class="v49-colors"><label>พื้นเข้ม (แถบเมนู หัวหน้า)<span class="v49-color"><input name="brand_dark" type="color" value="${E(b.brand_dark)}"><code data-hex="brand_dark"></code></span></label>
          <label>สีหลัก (ปุ่ม ลิงก์)<span class="v49-color"><input name="brand_primary" type="color" value="${E(b.brand_primary)}"><code data-hex="brand_primary"></code></span></label>
          <label>สีเน้นรอง<span class="v49-color"><input name="brand_accent" type="color" value="${E(b.brand_accent)}"><code data-hex="brand_accent"></code></span></label></div>
        <p class="small" id="v49Contrast"></p></section>
      <section><h4>โลโก้</h4><div class="v49-logo-row"><span class="v49-logo-box" id="v49LogoBox"></span><div class="v49-logo-ctl">
          <label class="btn soft v49-file">⇪ อัปโหลดโลโก้<input id="brandLogo" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"></label>
          <button type="button" class="btn" id="v49LogoDefault">ใช้โลโก้เริ่มต้น (∑)</button>
          <p class="muted small" id="v49LogoInfo">PNG, JPG, WEBP, GIF หรือ SVG ไม่เกิน 5 MB · ระบบย่อเป็นไม่เกิน 256×256 px ให้อัตโนมัติ · แนะนำภาพจัตุรัสพื้นใส</p></div></div></section>
      <section><h4>ข้อมูลระบบ</h4><div class="form-grid">
        <label class="full">ชื่อระบบ (แถบเมนู หน้าแรก หน้าเข้าสู่ระบบ แท็บเบราว์เซอร์)<input name="site_name" required maxlength="60" value="${E(b.site_name)}"></label>
        <label class="full">ชื่อรอง / คำโปรย<input name="site_tagline" maxlength="80" value="${E(b.site_tagline || '')}"></label>
        <label class="full">หน่วยงาน (แสดงในรายงาน PDF)<input name="institution" required maxlength="200" value="${E(S.catalog.settings.institution || '')}"></label></div></section>
      <p class="muted small">โหมดสี มืด/ตามอุปกรณ์ ยังไม่รองรับในรุ่นนี้ หน้าจอใช้โทนสว่างเสมอ</p>
    </div>
    <aside class="v49-brand-side"><span class="small muted">ตัวอย่าง (ยังไม่บันทึก)</span><div id="brandPreview" class="v49-pv"></div>
      <div class="row-actions"><button class="btn primary" type="submit">บันทึกรูปลักษณ์</button><button class="btn soft" type="button" id="brandReset">คืนค่าเริ่มต้น</button></div><p class="small" id="brandMsg" role="status"></p></aside>
  </form>`;
  const f = $('brandForm');
  const val = () => formVal(f);
  const curLogo = () => st.logo ? st.logo.data : (st.remove ? null : b.logo);
  const draw = () => {
    const v = val(), P = v.brand_primary, D = v.brand_dark, A = v.brand_accent, logo = curLogo();
    const ti = V49_THEMES.findIndex(t => t[1] === P.toLowerCase() && t[2] === D.toLowerCase() && t[3] === A.toLowerCase());
    f.querySelectorAll('[data-v49-theme]').forEach(x => { const on = x.dataset.v49Theme === (ti < 0 ? 'custom' : String(ti)); x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', on); });
    f.querySelectorAll('[data-hex]').forEach(x => { x.textContent = v[x.dataset.hex]; });
    const warn = [];
    const cp = v49Contrast('#ffffff', P), cd = v49Contrast('#ffffff', D);
    if (cp < 4.5) warn.push(`ตัวอักษรสีขาวบนปุ่มสีหลักอ่านยาก (${cp.toFixed(1)}:1 ควรได้ 4.5:1 ขึ้นไป) ลองเลือกสีหลักที่เข้มขึ้น`);
    if (cd < 7) warn.push(`พื้นเข้มยังไม่เข้มพอสำหรับตัวอักษรบนแถบเมนู (${cd.toFixed(1)}:1 ควรได้ 7:1 ขึ้นไป)`);
    $('v49Contrast').className = 'small ' + (warn.length ? 'v49-warn-text' : 'note-good');
    $('v49Contrast').textContent = warn.length ? '⚠ ' + warn.join(' · ') : '✓ ความคมชัดของตัวอักษรผ่านเกณฑ์';
    const mark = logo ? `<span class="mark has-logo"><img src="${E(logo)}" alt=""></span>` : `<span class="mark" style="background:linear-gradient(135deg,${P},${A})">∑</span>`;
    $('v49LogoBox').innerHTML = mark;
    const parts = (v.site_name || 'MathScope').trim().split(/\s+/), Al = brandMix(A, '#ffffff', .4);
    const name = parts.length > 1 ? `${E(parts.slice(0, -1).join(' '))} <span style="color:${Al}">${E(parts[parts.length - 1])}</span>` : E(parts[0]);
    $('brandPreview').innerHTML = `<div class="v49-pv-side" style="background:linear-gradient(180deg,${D},${brandMix(D, P, .2)})"><div class="v49-pv-brand">${mark}<div><b>${name}</b><small>${E(v.site_tagline || '')}</small></div></div>
      <span class="v49-pv-nav is-on" style="box-shadow:inset 3px 0 ${Al}"><i style="color:${Al}">⌂</i> ภาพรวม</span><span class="v49-pv-nav"><i>◉</i> นักศึกษา</span><span class="v49-pv-nav"><i>✓</i> ประเมิน</span></div>
      <div class="v49-pv-main"><div class="v49-pv-hero" style="background:linear-gradient(108deg,${D},${brandMix(D, P, .5)} 58%,${brandMix(D, A, .45)})"><small>หน้าแรก</small><b>ภาพรวมการนิเทศ</b></div>
        <div class="v49-pv-row"><span class="btn primary" style="background:${P};border-color:${P};box-shadow:none">ปุ่มหลัก</span><span class="chip" style="background:${A}22;color:${brandMix(A, '#000000', .35)}">สีเน้นรอง</span><span style="color:${P};font-weight:700">ลิงก์</span></div>
        <div class="muted small">${E(v.institution || '')}</div></div>`;
  };
  f.oninput = draw;
  f.querySelectorAll('[data-v49-theme]').forEach(x => {
    x.onclick = () => {
      if (x.dataset.v49Theme === 'custom') { f.elements.brand_primary.focus(); return; }
      const t = V49_THEMES[Number(x.dataset.v49Theme)];
      f.elements.brand_primary.value = t[1]; f.elements.brand_dark.value = t[2]; f.elements.brand_accent.value = t[3];
      draw();
    };
  });
  $('brandLogo').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    $('v49LogoInfo').textContent = 'กำลังย่อโลโก้…';
    try {
      st.logo = await v49ResizeLogo(file); st.remove = false;
      $('v49LogoInfo').textContent = `${st.logo.name} · ย่อเป็น ${st.logo.w}×${st.logo.h} px (${Math.round(st.logo.data.length * .75 / 1024)} KB) · กดบันทึกเพื่อใช้งาน`;
    } catch (er) { st.logo = null; $('v49LogoInfo').textContent = er.message; }
    e.target.value = '';
    draw();
  };
  $('v49LogoDefault').onclick = () => { st.logo = null; st.remove = true; $('v49LogoInfo').textContent = 'จะกลับไปใช้สัญลักษณ์ ∑ เมื่อกดบันทึก'; draw(); };
  $('brandReset').onclick = () => {
    for (const k of ['site_name', 'site_tagline', 'brand_primary', 'brand_dark', 'brand_accent']) f.elements[k].value = BRAND_DEF[k];
    st.logo = null; st.remove = !!b.logo;
    $('v49LogoInfo').textContent = b.logo ? 'จะกลับไปใช้สัญลักษณ์ ∑ เมื่อกดบันทึก' : $('v49LogoInfo').textContent;
    draw();
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const v = val(), btn = f.querySelector('button[type=submit]');
    btn.disabled = true; $('brandMsg').className = 'small'; $('brandMsg').textContent = 'กำลังบันทึก…';
    try {
      const r = await api('/api/admin/branding', 'POST', {site_name: v.site_name, site_tagline: v.site_tagline, brand_primary: v.brand_primary, brand_dark: v.brand_dark, brand_accent: v.brand_accent,
        logo: st.logo ? st.logo.data : null, remove_logo: st.remove && !st.logo, institution: v.institution});
      applyBranding(r);
      S.catalog.settings.institution = v.institution.trim();
      toast('บันทึกรูปลักษณ์แล้ว ใช้กับทุกหน้าทันที');
      host.dataset.ready = ''; v49BrandCard();
    } catch (er) { $('brandMsg').className = 'small note-bad'; $('brandMsg').textContent = er.message; btn.disabled = false; }
  };
  draw();
}
const v49BaseAdmin = renderAdmin;
renderAdmin = function () {
  v49BaseAdmin();
  if (!isAdmin()) return;
  const tab = document.querySelector('#view-admin .tabstrip .tab.active'), strip = tab?.parentElement;
  if (tab && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = tab.offsetLeft - strip.offsetLeft - 12;
  if (S.adminTab === 'settings' && $('settingsForm') && !$('v49BrandHint')) {
    $('settingsForm').insertAdjacentHTML('beforebegin', '<p class="panel-note" id="v49BrandHint">ชื่อเว็บ สีธีม และโลโก้ อยู่ที่เมนู <button type="button" class="v49-linkbtn" data-admin-go="brand">บัญชีของฉัน → รูปลักษณ์เว็บไซต์และโลโก้</button></p>');
    document.querySelector('[data-admin-go]').onclick = () => { showView('account'); setTimeout(() => $('v410Brand')?.scrollIntoView({block: 'start', behavior: 'smooth'}), 80); };
  }
};

// ถ้าหน้าหลักแสดงก่อนไฟล์นี้โหลดเสร็จ ให้วาดหน้าปัจจุบันใหม่ด้วยรุ่นนี้
if (S.me && !S.me.user.must_change && S.catalog && !$('shell').classList.contains('hidden')) showApp();
