/* MathScope v4 — ภาคเรียน → รายวิชาที่เปิด → Rubric/เกรด/สายนิเทศ
   หน้าจอผู้ดูแลสำหรับจัดการโครงสร้างที่ใช้ซ้ำได้ทุกภาคเรียน
   เซิร์ฟเวอร์เป็นผู้ตรวจสิทธิ์และตรวจความถูกต้องของ Rubric ทุกครั้ง หน้าจอนี้เป็นเพียงตัวช่วยกรอก */
'use strict';

const sumMax = items => Math.round(items.reduce((a, x) => a + Number(x.max || 0), 0) * 1e4) / 1e4;
const termOfferings = termId => (S.catalog.all_offerings || []).filter(o => o.term_id === termId);
const bool = v => v === true || v === 'true' || v === 'on';
// ข้อความรูปแบบการให้คะแนน ใช้ร่วมกันทุกหน้า (ตัวสร้างเกณฑ์ หน้าเกณฑ์ หน้าประเมิน)
const rubricModeLabel = it => it.mode === 'levels' ? `ระดับคุณภาพ ${(it.levels || []).length} ระดับ (เลือก 1 ระดับ)` : it.mode === 'binary' ? `ผ่านครบ ${(it.checks || []).length} ข้อจึงได้เต็ม` : `ตามจำนวนที่ผ่าน จาก ${(it.checks || []).length} ตัวบ่งชี้`;

/* ---------- ฉบับร่าง Rubric: แก้ได้หลายจุดแล้วบันทึกครั้งเดียวเมื่อรวมครบ 100 ---------- */
function rubricDraft() {
  const o = OFF();
  if (!o) return null;
  if (!S.rubricDraft || S.draftFor !== o.id || !S.draftDirty) {
    S.rubricDraft = JSON.parse(JSON.stringify(o.rubric));
    S.draftFor = o.id;
    S.draftDirty = false;
  }
  return S.rubricDraft;
}
function touchDraft() {
  const rb = S.rubricDraft;
  rb.groups.forEach(g => { g.max = sumMax(rb.items.filter(i => i.group === g.id)); });
  rb.max = sumMax(rb.items);
  S.draftDirty = true;
  closeModal();
  renderAdmin();
}
async function saveDraft() {
  try {
    await api('/api/admin/rubric', 'POST', { offering_id: S.offeringId, rubric: S.rubricDraft });
    S.draftDirty = false;
    await refreshData();
    toast('บันทึก Rubric ของรายวิชานี้แล้ว');
  } catch (er) { toast(er.message, true); }
}

/* ---------- แท็บ: ภาคเรียน ---------- */
function adminTermsTab() {
  const tt = S.catalog.terms || [];
  return `<div class="pane-title"><div><h3>ภาคเรียนและประวัติ</h3><p class="muted small">ภาคเรียนหนึ่งเปิดได้หลายรายวิชา แต่ละรายวิชามี Rubric เกรด สายนิเทศ และรายชื่อของตนเอง</p></div><button class="btn primary" id="addTerm">+ สร้างภาคเรียนใหม่</button></div>
  <div class="scroll-table"><table><thead><tr><th>ปีการศึกษา / ภาคเรียน</th><th>ชื่อ</th><th>รายวิชาที่เปิด</th><th>สถานะ</th><th>การบันทึก</th><th>จัดการ</th></tr></thead><tbody>${tt.map(t => {
    const offs = termOfferings(t.id);
    return `<tr><td class="td-name">${E(t.year)} / ${E(t.semester)}</td><td>${E(t.title)}</td><td>${offs.length ? offs.map(o => `<span class="chip light">${E(courseLabel(o))} · ${o.students} คน</span>`).join(' ') : '<span class="chip warn">ยังไม่เปิดรายวิชา</span>'}</td><td><span class="chip ${t.active ? 'good' : 'warn'}">${t.active ? 'เปิดใช้งาน' : 'ไม่ใช้งาน'}</span></td><td><span class="chip ${t.locked ? 'bad' : 'blue'}">${t.locked ? 'ล็อกทั้งภาคเรียน' : 'แก้ไขได้'}</span></td><td><div class="row-actions"><button class="btn small" data-edit-term="${t.id}">แก้ไข</button><button class="btn small" data-select-term="${t.id}">เปิดดู</button><a class="btn small soft" href="/api/export/term/${t.id}">⇩ CSV ทุกวิชา</a></div></td></tr>`;
  }).join('')}</tbody></table></div>
  <p class="panel-note" style="margin-top:15px">สร้างภาคเรียนใหม่โดยคัดลอกรายวิชา Rubric ช่วงเกรด และ (เลือกได้) โครงสร้างสายนิเทศจากภาคเรียนก่อน ระบบไม่คัดลอกรายชื่อนักศึกษา หลักฐาน หรือคะแนน ผลย้อนหลังจึงไม่ถูกเขียนทับ</p>`;
}
function editTerm(id) {
  const term = S.catalog.terms.find(t => t.id === id);
  modal(`<p class="eyebrow">ACADEMIC PERIOD MANAGEMENT</p><h2>${term ? 'แก้ไข' : 'สร้าง'}ภาคเรียน</h2><form class="stack" id="termForm"><div class="form-grid"><label>ปีการศึกษา พ.ศ.<input name="year" value="${E(term?.year || '')}" placeholder="เช่น 2570" required></label><label>ภาคเรียน<input name="semester" value="${E(term?.semester || '')}" placeholder="1 / 2 / ฤดูร้อน" required></label><label class="full">ชื่อที่แสดง<input name="title" required value="${E(term?.title || '')}" placeholder="ปีการศึกษา 2570 · ภาคเรียน 1"></label>${!term ? `<label class="full">คัดลอกรายวิชาและ Rubric จากภาคเรียน<select name="base_term_id"><option value="">ไม่คัดลอก (เริ่มภาคเรียนว่าง แล้วเปิดรายวิชาเอง)</option>${S.catalog.terms.map(t => `<option value="${t.id}" ${t.id === S.termId ? 'selected' : ''}>${E(t.title)} (${termOfferings(t.id).length} รายวิชา)</option>`).join('')}</select></label><label class="checkline full"><input type="checkbox" name="copy_tracks" checked><span>คัดลอกโครงสร้างสายนิเทศและอาจารย์ประจำสายด้วย (ไม่คัดลอกนักศึกษาและคะแนน)</span></label>` : `<label>การใช้งาน<select name="active"><option value="true" ${term.active ? 'selected' : ''}>เปิดใช้</option><option value="false" ${!term.active ? 'selected' : ''}>ไม่ใช้งาน</option></select></label><label>อนุญาตให้แก้ไข<select name="locked"><option value="false" ${!term.locked ? 'selected' : ''}>เปิดการแก้ไข</option><option value="true" ${term.locked ? 'selected' : ''}>ล็อกทั้งภาคเรียน (ทุกรายวิชา)</option></select></label>`}</div><div class="form-actions"><button class="btn primary">บันทึกภาคเรียน</button>${term ? `<button type="button" id="removeTerm" class="btn danger">ลบภาคเรียน (เฉพาะที่ไม่มีนักศึกษา)</button>` : ''}</div></form>`);
  if (term) $('removeTerm').onclick = () => delRecord('term', id, term.title);
  $('termForm').onsubmit = async e => {
    e.preventDefault();
    const data = formVal(e.target);
    data.active = data.active !== 'false'; data.locked = data.locked === 'true'; data.copy_tracks = bool(data.copy_tracks);
    try {
      const out = await upsert('term', id, data);
      if (!id && out?.id) { await loadCatalog(out.id, null); renderAdmin(); }
    } catch (er) { toast(er.message, true); }
  };
}

/* ---------- แท็บ: รายวิชาในภาคเรียน + ทะเบียนรายวิชา ---------- */
function adminCoursesTab() {
  const offs = S.catalog.offerings || [], term = S.catalog.term, courses = S.catalog.courses || [];
  return `<div class="pane-title"><div><h3>รายวิชาที่เปิดใน ${E(term.title)}</h3><p class="muted small">${offs.length} รายวิชา · เลือกรายวิชาที่มุมขวาบนเพื่อสลับดูข้อมูลทั้งระบบ</p></div><button class="btn primary" id="addOffering" ${term.locked ? 'disabled' : ''}>+ เปิดรายวิชาในภาคเรียนนี้</button></div>
  ${offs.length ? `<div class="scroll-table"><table><thead><tr><th>รายวิชา</th><th>นักศึกษา</th><th>สถานะ</th><th>จัดการ</th></tr></thead><tbody>${offs.map(o => `<tr><td><div class="td-name">${E(courseLabel(o))}</div><div class="td-sub">${o.id === S.offeringId ? 'กำลังเปิดดูอยู่' : ''}</div></td><td class="td-num">${o.students}</td><td><span class="chip ${o.locked || term.locked ? 'bad' : 'blue'}">${term.locked ? 'ล็อกตามภาคเรียน' : o.locked ? 'ล็อกรายวิชา' : 'แก้ไขได้'}</span></td><td><div class="row-actions"><button class="btn small ${o.id === S.offeringId ? 'soft' : 'primary'}" data-open-offering="${o.id}">เปิดดู</button><button class="btn small" data-lock-offering="${o.id}" data-lock-to="${o.locked ? '0' : '1'}">${o.locked ? 'ปลดล็อก' : 'ล็อก'}</button><button class="btn small" data-template-from="${o.id}">บันทึกเป็นแม่แบบ</button>${o.students ? '' : `<button class="btn small danger" data-del-offering="${o.id}">ลบ</button>`}</div></td></tr>`).join('')}</tbody></table></div>` : empty('ภาคเรียนนี้ยังไม่ได้เปิดรายวิชา', 'กด “+ เปิดรายวิชาในภาคเรียนนี้” แล้วเลือกแม่แบบ Rubric')}
  <div class="pane-title" style="margin-top:26px"><div><h3>ทะเบียนรายวิชาทั้งหมด</h3><p class="muted small">รายวิชาหนึ่งเปิดซ้ำได้ทุกภาคเรียน แก้รหัสและชื่อได้ที่นี่</p></div><button class="btn" id="addCourse">+ เพิ่มรายวิชา</button></div>
  <div class="scroll-table"><table><thead><tr><th>รหัส</th><th>ชื่อรายวิชา</th><th>เปิดมาแล้ว</th><th>สถานะ</th><th>จัดการ</th></tr></thead><tbody>${courses.map(c => `<tr><td>${c.code ? E(c.code) : '<span class="muted">ยังไม่ระบุ</span>'}</td><td><div class="td-name">${E(c.name)}</div><div class="td-sub">${E(c.description || '')}</div></td><td class="td-num">${c.offerings} ภาคเรียน</td><td><span class="chip ${c.active ? 'good' : 'warn'}">${c.active ? 'ใช้งาน' : 'ปิดใช้งาน'}</span></td><td><button class="btn small" data-edit-course="${c.id}">แก้ไข</button></td></tr>`).join('') || '<tr><td colspan="5">ยังไม่มีรายวิชา</td></tr>'}</tbody></table></div>`;
}
function editCourse(id) {
  const c = (S.catalog.courses || []).find(x => x.id === id);
  modal(`<p class="eyebrow">COURSE REGISTRY</p><h2>${c ? 'แก้ไข' : 'เพิ่ม'}รายวิชา</h2><form id="courseForm" class="stack"><div class="form-grid"><label>รหัสวิชา (ถ้ามี)<input name="code" maxlength="40" value="${E(c?.code || '')}" placeholder="ตามหลักสูตร"></label><label>ชื่อรายวิชา<input name="name" required maxlength="200" value="${E(c?.name || '')}"></label><label class="full">คำอธิบาย / กลุ่มเป้าหมาย<textarea name="description" rows="2" maxlength="1000">${E(c?.description || '')}</textarea></label>${c ? `<label class="full">สถานะ<select name="active"><option value="true" ${c.active ? 'selected' : ''}>ใช้งาน</option><option value="false" ${!c.active ? 'selected' : ''}>ปิดใช้งาน (ไม่แสดงให้เลือกเปิดใหม่)</option></select></label>` : ''}</div><div class="form-actions"><button class="btn primary">บันทึกรายวิชา</button>${c && !c.offerings ? '<button type="button" class="btn danger" id="removeCourse">ลบรายวิชา</button>' : ''}</div></form>`);
  $('courseForm').onsubmit = async e => { e.preventDefault(); const d = formVal(e.target); d.active = d.active !== 'false'; try { await upsert('course', id, d); } catch (er) { toast(er.message, true); } };
  if ($('removeCourse')) $('removeCourse').onclick = () => delRecord('course', id, c.name);
}
function sourceOptions() {
  const tpl = (S.catalog.templates || []).map(t => `<option value="t:${t.id}">${E(t.name)} (${t.items} เกณฑ์ย่อย)</option>`).join('');
  const prev = (S.catalog.all_offerings || []).map(o => `<option value="o:${o.id}">${E(courseLabel(o))} · ${E(o.term_title)}</option>`).join('');
  return `${tpl ? `<optgroup label="คลังแม่แบบ Rubric">${tpl}</optgroup>` : ''}${prev ? `<optgroup label="คัดลอกจากรายวิชาที่เคยเปิด">${prev}</optgroup>` : ''}`;
}
function addOffering() {
  const used = new Set((S.catalog.offerings || []).map(o => o.course_id));
  const free = (S.catalog.courses || []).filter(c => c.active && !used.has(c.id));
  modal(`<p class="eyebrow">OPEN A COURSE IN THIS TERM</p><h2>เปิดรายวิชาใน ${E(S.catalog.term.title)}</h2><p class="muted small">รายวิชาจะได้สำเนา Rubric และช่วงเกรดของตนเอง แก้ไขภายหลังได้จนกว่าจะเริ่มให้คะแนน</p><form id="offeringForm" class="stack"><label>รายวิชา<select name="course_id" id="offCourse">${free.map(c => `<option value="${c.id}">${E((c.code ? c.code + ' ' : '') + c.name)}</option>`).join('')}<option value="">＋ สร้างรายวิชาใหม่…</option></select></label><div class="form-grid" id="newCourseFields"><label>รหัสวิชาใหม่ (ถ้ามี)<input name="course_code" maxlength="40"></label><label>ชื่อรายวิชาใหม่<input name="course_name" maxlength="200"></label></div><label>เกณฑ์ประเมินตั้งต้น<select name="source">${sourceOptions()}</select></label><label class="checkline"><input type="checkbox" name="copy_tracks"><span>ถ้าคัดลอกจากรายวิชาที่เคยเปิด: นำโครงสร้างสายนิเทศและอาจารย์ประจำสายมาด้วย</span></label><div class="form-actions"><button class="btn primary">เปิดรายวิชา</button></div></form>`);
  const sync = () => { const isNew = !$('offCourse').value; $('newCourseFields').classList.toggle('hidden', !isNew); };
  $('offCourse').onchange = sync; sync();
  $('offeringForm').onsubmit = async e => {
    e.preventDefault();
    const d = formVal(e.target), data = { term_id: S.termId, copy_tracks: bool(d.copy_tracks) };
    if (d.course_id) data.course_id = Number(d.course_id);
    else { if (!txt(d.course_name)) { toast('กรุณากรอกชื่อรายวิชาใหม่', true); return; } data.course_code = txt(d.course_code); data.course_name = txt(d.course_name); }
    const [kind, sid] = String(d.source || '').split(':');
    if (kind === 't') data.template_id = Number(sid); else if (kind === 'o') data.source_offering_id = Number(sid);
    try { const out = await upsert('offering', null, data); if (out?.id) { await loadCatalog(S.termId, out.id); S.adminTab = 'rubric'; renderAdmin(); } } catch (er) { toast(er.message, true); }
  };
}
function saveAsTemplate(offeringId) {
  const o = (S.catalog.all_offerings || []).find(x => x.id === offeringId);
  modal(`<p class="eyebrow">REUSABLE RUBRIC TEMPLATE</p><h2>บันทึกเป็นแม่แบบใช้ซ้ำ</h2><p class="muted small">คัดลอก Rubric และช่วงเกรดของ “${E(courseLabel(o))} · ${E(o?.term_title || '')}” เข้าคลังแม่แบบ ไม่รวมรายชื่อหรือคะแนน</p><form id="tplForm" class="stack"><label>ชื่อแม่แบบ<input name="name" required maxlength="200" value="${E(courseLabel(o))} · ${E(o?.term_title || '')}"></label><label>คำอธิบาย<textarea name="description" rows="2" maxlength="1000"></textarea></label><button class="btn primary">บันทึกเข้าคลังแม่แบบ</button></form>`);
  $('tplForm').onsubmit = async e => { e.preventDefault(); try { await upsert('template', null, { ...formVal(e.target), offering_id: offeringId }); S.adminTab = 'templates'; renderAdmin(); } catch (er) { toast(er.message, true); } };
}

/* ---------- แท็บ: Rubric ของรายวิชา (ตัวสร้างเกณฑ์) ---------- */
function adminRubricTab() {
  const o = OFF();
  if (!o) return empty('ยังไม่มีรายวิชาในภาคเรียนนี้', 'เปิดรายวิชาก่อนที่แท็บ “รายวิชาในภาคเรียน”');
  const rb = rubricDraft(), total = sumMax(rb.items), ok = Math.abs(total - 100) < 1e-6;
  const scored = (S.catalog.enrollments || []).some(e => e.evaluation.status !== 'not_started');
  const ro = o.locked || scored;
  const groups = rb.groups.map(g => {
    const items = rb.items.filter(i => i.group === g.id);
    return `<div class="rubric-group-heading" style="margin-top:14px"><strong>${E(g.title)}</strong><span style="float:right">${N(sumMax(items))} คะแนน${ro ? '' : ` · <button class="btn small" data-edit-group="${E(g.id)}">แก้ชื่อ</button> <button class="btn small soft" data-add-item="${E(g.id)}">+ เกณฑ์ย่อย</button> <button class="btn small danger" data-del-group="${E(g.id)}">ลบ</button>`}</span></div>
    <div class="scroll-table"><table><thead><tr><th>รหัส</th><th>เกณฑ์ย่อย</th><th>น้ำหนัก</th><th>การให้คะแนน</th><th>จัดการ</th></tr></thead><tbody>${items.map(it => `<tr><td>${E(it.id)}</td><td class="td-name">${E(it.name)}</td><td class="td-num">${N(it.max)}</td><td>${rubricModeLabel(it)}</td><td><div class="row-actions"><button class="btn small" data-edit-rubric="${E(it.id)}">${ro ? 'ดู' : 'แก้ไข'}</button>${ro ? '' : `<button class="btn small danger" data-del-item="${E(it.id)}">ลบ</button>`}</div></td></tr>`).join('') || '<tr><td colspan="5" class="muted">ยังไม่มีเกณฑ์ย่อยในองค์ประกอบนี้</td></tr>'}</tbody></table></div>`;
  }).join('');
  return `<div class="pane-title"><div><h3>เกณฑ์ประเมินของ ${E(courseLabel(o))}</h3><p class="muted small">${E(rb.title || '')}</p><p style="margin-top:6px"><span class="chip">${rb.groups.length} องค์ประกอบ</span> <span class="chip">${rb.items.length} เกณฑ์ย่อย</span> <span class="chip">${rb.items.reduce((a, i) => a + (i.mode === 'levels' ? 0 : i.checks.length), 0)} ตัวบ่งชี้</span>${rb.items.some(i => i.mode === 'levels') ? ` <span class="chip blue">${rb.items.filter(i => i.mode === 'levels').length} เกณฑ์แบบระดับคุณภาพ</span>` : ''} <span class="chip ${ok ? 'good' : 'bad'}">รวม ${N(total)} / 100 คะแนน</span>${S.draftDirty ? ' <span class="chip warn">มีการแก้ไขที่ยังไม่บันทึก</span>' : ''}</p></div>
  <div class="row-actions">${ro ? '' : `<button class="btn" id="renameRubric">แก้ชื่อเกณฑ์</button><button class="btn" id="addGroup">+ องค์ประกอบ</button><button class="btn" id="goRubricImport">⇧ อัปโหลดเกณฑ์</button>`}${S.draftDirty ? `<button class="btn" id="discardDraft">ยกเลิกการแก้ไข</button><button class="btn primary" id="saveDraftBtn" ${ok ? '' : 'disabled title="คะแนนรวมต้องเท่ากับ 100"'}>บันทึก Rubric</button>` : ''}</div></div>
  ${o.locked ? '<p class="panel-note danger-note">รายวิชาหรือภาคเรียนนี้ถูกล็อก ไม่สามารถแก้ไขเกณฑ์ได้</p>' : scored ? '<p class="panel-note danger-note">รายวิชานี้เริ่มให้คะแนนแล้ว เกณฑ์ถูกตรึงไว้เพื่อรักษาหลักฐานการประเมิน หากต้องการเกณฑ์ใหม่ให้เปิดรายวิชานี้ในภาคเรียนถัดไปแล้วปรับแก้ที่นั่น</p>' : (!ok ? `<p class="panel-note danger-note">คะแนนรวมขณะนี้ ${N(total)} คะแนน ต้องปรับให้ครบ 100 ก่อนจึงจะบันทึกได้</p>` : '')}
  ${groups || empty('ยังไม่มีองค์ประกอบ', 'กด “+ องค์ประกอบ” เพื่อเริ่มสร้างเกณฑ์')}
  <p class="panel-note" style="margin-top:12px">สูตรคะแนนของเกณฑ์ย่อย = (จำนวนตัวบ่งชี้ที่ผ่าน ÷ จำนวนตัวบ่งชี้ทั้งหมด) × น้ำหนัก · แบบ “ผ่านครบจึงได้เต็ม” ให้ 0 หรือเต็มเท่านั้น · แต่ละเกณฑ์ย่อยมีตัวบ่งชี้ได้ 1–8 ข้อ · แบบ “ระดับคุณภาพ” (เช่น 5 ระดับ) อาจารย์เลือกได้ 1 ระดับ คะแนน = น้ำหนัก × (ระดับที่ได้ ÷ ระดับสูงสุด) · ใช้หลายรูปแบบปนกันในรายวิชาเดียวได้</p>`;
}
// ชุดระดับคุณภาพสำเร็จรูป (ชื่อระดับแก้ได้ทั้งหมด) · คะแนน = น้ำหนัก × ระดับที่ได้ ÷ ระดับสูงสุด
const LEVEL_PRESETS = {
  5: [[5, 'ดีมาก'], [4, 'ดี'], [3, 'พอใช้'], [2, 'ควรปรับปรุง'], [1, 'ต้องปรับปรุง']],
  4: [[4, 'ดีมาก'], [3, 'ดี'], [2, 'พอใช้'], [1, 'ควรปรับปรุง']],
  3: [[3, 'ดี'], [2, 'พอใช้'], [1, 'ควรปรับปรุง']]
};
const levelText = x => `ระดับ ${x.score} ${x.label}${x.desc ? ' — ' + x.desc : ''}`;
function levelRow(x, ro) {
  const dis = ro ? 'readonly' : '';
  return `<div class="v410-lv-row"><label>คะแนน<input data-lv="score" type="number" min="0" max="100" step="any" required value="${x?.score ?? ''}" ${dis}></label><label>ชื่อระดับ<input data-lv="label" maxlength="60" required value="${E(x?.label || '')}" ${dis}></label><label class="v410-lv-desc">คำอธิบาย (พฤติกรรมหรือหลักฐานที่เห็นในระดับนี้)<input data-lv="desc" maxlength="1000" value="${E(x?.desc || '')}" ${dis}></label>${ro ? '' : '<button type="button" class="btn small ghost" data-lv-del title="ลบระดับนี้">ลบ</button>'}</div>`;
}
function editRubricItem(id, groupId) {
  const rb = rubricDraft(), it = id == null ? null : rb.items.find(x => String(x.id) === String(id));
  const o = OFF(), ro = o.locked || (S.catalog.enrollments || []).some(e => e.evaluation.status !== 'not_started');
  const gid = it ? it.group : groupId;
  const siblings = rb.items.filter(x => x.group === gid).length, gIndex = rb.groups.findIndex(g => g.id === gid) + 1;
  const mode = it?.mode || 'analytic', lvMode = mode === 'levels';
  const levels = it?.levels?.length ? it.levels : LEVEL_PRESETS[5].map(([score, label]) => ({ score, label, desc: '' }));
  const opt = (v, t) => `<option value="${v}" ${mode === v ? 'selected' : ''}>${t}</option>`;
  modal(`<p class="eyebrow">RUBRIC CRITERION</p><h2>${it ? E(it.id) + ' · ' + E(it.name) : 'เพิ่มเกณฑ์ย่อย'}</h2><form id="rubricForm" class="stack"><div class="form-grid"><label>รหัสเกณฑ์<input name="id" required maxlength="40" value="${E(it ? it.id : gIndex + '.' + (siblings + 1))}" ${it || ro ? 'readonly' : ''}></label><label>องค์ประกอบ<select name="group" ${ro ? 'disabled' : ''}>${rb.groups.map(g => `<option value="${E(g.id)}" ${g.id === gid ? 'selected' : ''}>${E(g.title)}</option>`).join('')}</select></label><label class="full">ชื่อเกณฑ์<input name="name" required maxlength="200" value="${E(it?.name || '')}" ${ro ? 'readonly' : ''}></label><label>คะแนนเต็ม (น้ำหนัก)<input name="max" type="number" min="0.25" max="100" step=".25" required value="${it?.max ?? ''}" ${ro ? 'readonly' : ''}></label><label>รูปแบบการให้คะแนน<select name="mode" ${ro ? 'disabled' : ''}>${opt('analytic', 'ตามจำนวนตัวบ่งชี้ที่ผ่าน (ติ๊กได้หลายข้อ)')}${opt('binary', 'ผ่านครบทุกข้อจึงได้เต็ม (0 หรือเต็ม)')}${opt('levels', 'ระดับคุณภาพ เช่น 5 ระดับ (เลือก 1 ระดับ)')}</select></label></div>
    <div id="rbChecksBox" class="${lvMode ? 'hidden' : ''}"><label>ตัวบ่งชี้ — บรรทัดละ 1 ข้อ (1–8 ข้อ)<textarea name="checks" rows="8" ${ro ? 'readonly' : ''} ${!lvMode && !ro ? 'required' : ''}>${E(lvMode ? '' : (it?.checks || []).join('\n'))}</textarea></label></div>
    <div id="rbLevelsBox" class="v410-levels ${lvMode ? '' : 'hidden'}"><div class="v410-lv-head"><b>ระดับคุณภาพ (2–10 ระดับ)</b>${ro ? '' : '<span class="small muted">เริ่มจากชุดสำเร็จรูป:</span><button type="button" class="btn small" data-lv-preset="5">5 ระดับ</button><button type="button" class="btn small" data-lv-preset="4">4 ระดับ</button><button type="button" class="btn small" data-lv-preset="3">3 ระดับ</button>'}</div>
      <div id="rbLevelRows">${levels.map(x => levelRow(x, ro)).join('')}</div>${ro ? '' : '<button type="button" class="btn small soft" id="rbAddLevel">+ เพิ่มระดับ</button>'}
      <p class="muted small">อาจารย์เลือกได้ 1 ระดับต่อเกณฑ์ · คะแนนที่ได้ = คะแนนเต็ม × (คะแนนระดับที่เลือก ÷ คะแนนระดับสูงสุด)<span id="rbLvEx"></span> · ระบบเรียงระดับจากมากไปน้อยให้อัตโนมัติ · ชื่อระดับและคำอธิบายแก้ให้ตรงเกณฑ์ของคณะได้</p></div>
    ${ro ? '<p class="panel-note">ดูอย่างเดียว · รายวิชานี้เริ่มให้คะแนนแล้วหรือถูกล็อก</p>' : '<button class="btn primary">นำไปใช้ในฉบับร่าง</button>'}</form>`);
  const f = $('rubricForm');
  const rowsNow = () => [...f.querySelectorAll('.v410-lv-row')].map(r => ({ score: r.querySelector('[data-lv=score]').value.trim(), label: txt(r.querySelector('[data-lv=label]').value), desc: txt(r.querySelector('[data-lv=desc]').value) }));
  const example = () => {
    const sc = rowsNow().map(x => Number(x.score)).filter(x => isFinite(x) && x > 0).sort((p, q) => q - p), mx = Number(f.elements.max.value);
    $('rbLvEx').textContent = sc.length > 1 && mx > 0 ? ` เช่น เต็ม ${N(mx)} ได้ระดับ ${sc[1]} จาก ${sc[0]} → ${N(mx * sc[1] / sc[0])} คะแนน` : '';
  };
  const sync = () => {
    const lv = f.elements.mode.value === 'levels';
    $('rbChecksBox').classList.toggle('hidden', lv); $('rbLevelsBox').classList.toggle('hidden', !lv);
    f.elements.checks.required = !lv && !ro;
    f.querySelectorAll('[data-lv]').forEach(x => { if (x.dataset.lv !== 'desc') x.required = lv && !ro; });
    example();
  };
  f.elements.mode.onchange = sync; f.oninput = example; sync();
  if (!ro) {
    f.querySelectorAll('[data-lv-preset]').forEach(b => { b.onclick = () => { $('rbLevelRows').innerHTML = LEVEL_PRESETS[b.dataset.lvPreset].map(([score, label]) => levelRow({ score, label, desc: '' })).join(''); sync(); }; });
    $('rbAddLevel').onclick = () => {
      if (f.querySelectorAll('.v410-lv-row').length >= 10) { toast('กำหนดได้ไม่เกิน 10 ระดับ', true); return; }
      const sc = rowsNow().map(x => Number(x.score)).filter(isFinite);
      $('rbLevelRows').insertAdjacentHTML('beforeend', levelRow({ score: sc.length ? Math.max(0, Math.min(...sc) - 1) : '', label: '', desc: '' })); sync();
    };
    $('rbLevelRows').onclick = e => {
      const b = e.target.closest('[data-lv-del]');
      if (!b) return;
      if (f.querySelectorAll('.v410-lv-row').length <= 2) { toast('ต้องมีอย่างน้อย 2 ระดับ', true); return; }
      b.closest('.v410-lv-row').remove(); example();
    };
  }
  f.onsubmit = e => {
    e.preventDefault();
    if (ro) return;
    const d = formVal(e.target), newId = txt(d.id);
    if (!it && rb.items.some(x => String(x.id) === newId)) { toast('รหัสเกณฑ์ซ้ำ: ' + newId, true); return; }
    const group = rb.groups.find(g => String(g.id) === String(d.group)).id;
    const rec = { id: it ? it.id : newId, group, name: txt(d.name), max: Number(d.max), mode: d.mode };
    if (d.mode === 'levels') {
      const lv = rowsNow().map(x => ({ ...x, score: Number(x.score) }));
      if (lv.length < 2 || lv.length > 10) { toast('ระดับคุณภาพต้องมี 2–10 ระดับ', true); return; }
      if (lv.some(x => !isFinite(x.score) || x.score < 0 || x.score > 100 || !x.label)) { toast('ทุกระดับต้องมีคะแนน 0–100 และชื่อระดับ', true); return; }
      if (new Set(lv.map(x => x.score)).size !== lv.length) { toast('คะแนนของแต่ละระดับต้องไม่ซ้ำกัน', true); return; }
      lv.sort((p, q) => q.score - p.score);
      if (lv[0].score <= 0) { toast('ระดับสูงสุดต้องมีคะแนนมากกว่า 0', true); return; }
      rec.levels = lv; rec.checks = lv.map(levelText);
    } else {
      const checks = String(d.checks || '').split('\n').map(x => x.trim()).filter(Boolean);
      if (checks.length < 1 || checks.length > 8) { toast('ต้องมีตัวบ่งชี้ 1–8 ข้อ (บรรทัดละ 1 ข้อ)', true); return; }
      rec.checks = checks;
    }
    if (it) { delete it.levels; Object.assign(it, rec); } else rb.items.push(rec);
    // จัดเรียงตามลำดับองค์ประกอบ เพื่อให้หน้าประเมินและรายงานอ่านง่าย
    rb.items.sort((p, q) => rb.groups.findIndex(g => g.id === p.group) - rb.groups.findIndex(g => g.id === q.group) || String(p.id).localeCompare(String(q.id), 'th', { numeric: true }));
    touchDraft();
  };
}
function editGroup(id) {
  const rb = rubricDraft(), g = rb.groups.find(x => String(x.id) === String(id));
  modal(`<p class="eyebrow">RUBRIC CATEGORY</p><h2>${g ? 'แก้ชื่อ' : 'เพิ่ม'}องค์ประกอบ</h2><form id="groupForm" class="stack"><label>ชื่อองค์ประกอบ<input name="title" required maxlength="200" value="${E(g?.title || '')}" placeholder="เช่น องค์ประกอบที่ 6: การนำเสนอผลงาน"></label><p class="muted small">คะแนนเต็มขององค์ประกอบคำนวณจากผลรวมเกณฑ์ย่อยโดยอัตโนมัติ</p><button class="btn primary">นำไปใช้ในฉบับร่าง</button></form>`);
  $('groupForm').onsubmit = e => {
    e.preventDefault();
    const title = txt(formVal(e.target).title);
    if (g) g.title = title;
    else rb.groups.push({ id: rb.groups.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1, title, max: 0 });
    touchDraft();
  };
}
function renameRubric() {
  const rb = rubricDraft();
  modal(`<p class="eyebrow">RUBRIC TITLE</p><h2>ชื่อและฉบับของเกณฑ์</h2><form id="titleForm" class="stack"><label>ชื่อเกณฑ์ประเมิน<input name="title" required maxlength="200" value="${E(rb.title || '')}"></label><label>ฉบับ / หมายเหตุ<input name="version" maxlength="200" value="${E(rb.version || '')}"></label><button class="btn primary">นำไปใช้ในฉบับร่าง</button></form>`);
  $('titleForm').onsubmit = e => { e.preventDefault(); const d = formVal(e.target); rb.title = txt(d.title); rb.version = txt(d.version); touchDraft(); };
}

/* ---------- แท็บ: เกณฑ์ตัดเกรด ---------- */
function gradeRow(g) {
  return `<div class="form-grid grade-row" style="align-items:end;margin-bottom:8px"><label>ระดับ<input name="grade" required maxlength="10" value="${E(g?.grade ?? '')}"></label><label>คะแนนขั้นต่ำ (≥)<input name="min" type="number" min="0" max="100" step=".01" required value="${g?.min ?? ''}"></label><button type="button" class="btn small danger" data-del-grade style="justify-self:start">ลบระดับนี้</button></div>`;
}
function adminGradesTab() {
  const o = OFF();
  if (!o) return empty('ยังไม่มีรายวิชาในภาคเรียนนี้', 'เปิดรายวิชาก่อนที่แท็บ “รายวิชาในภาคเรียน”');
  return `<div class="pane-title"><div><h3>เกณฑ์ตัดเกรดของ ${E(courseLabel(o))}</h3><p class="muted small">ค่าเริ่มต้น A ≥ 80 · แก้ชื่อระดับ เพิ่ม หรือลดจำนวนระดับได้ (เช่น ผ่าน/ไม่ผ่าน) · ไม่มีการปัดเศษเลื่อนเกรด</p></div></div><form id="gradeForm" class="stack"><div id="gradeRows">${o.grades.map(gradeRow).join('')}</div><div class="row-actions"><button type="button" class="btn" id="addGrade">+ เพิ่มระดับ</button><button class="btn primary">บันทึกช่วงเกรด</button></div></form><p class="panel-note" style="margin-top:13px">ระดับสุดท้ายต้องเริ่มที่ 0 คะแนน และเรียงจากมากไปน้อย · เมื่อเริ่มให้คะแนนแล้วระบบจะไม่ให้แก้ช่วงเกรดของรายวิชานี้ในภาคเรียนเดิม</p>`;
}
async function saveGradeScale(e) {
  e.preventDefault();
  const grades = [...e.target.querySelectorAll('.grade-row')].map(r => ({ grade: txt(r.querySelector('[name=grade]').value), min: Number(r.querySelector('[name=min]').value) })).sort((a, b) => b.min - a.min);
  try { await api('/api/admin/grades', 'POST', { offering_id: S.offeringId, grades }); await refreshData(); toast('บันทึกช่วงเกรดเรียบร้อย'); } catch (er) { toast(er.message, true); }
}

/* ---------- แท็บ: คลังแม่แบบ ---------- */
function adminTemplatesTab() {
  const tp = S.catalog.templates || [], o = OFF();
  return `<div class="pane-title"><div><h3>คลังแม่แบบ Rubric</h3><p class="muted small">แม่แบบ = Rubric + ช่วงเกรด ใช้เปิดรายวิชาใดก็ได้ในทุกภาคเรียน การแก้หรือลบแม่แบบไม่กระทบรายวิชาที่นำไปใช้แล้ว</p></div><div class="row-actions">${o ? `<button class="btn primary" id="tplFromCurrent">+ บันทึก Rubric ของรายวิชาปัจจุบันเป็นแม่แบบ</button>` : ''}<button class="btn" id="tplImport">⇧ นำเข้าแม่แบบจากไฟล์ JSON</button></div></div>
  <div class="grid g3">${tp.map(t => `<div class="card" style="box-shadow:none"><h3>${E(t.name)}</h3><p class="muted small">${E(t.description || '—')}</p><p style="margin:8px 0"><span class="chip">${t.groups} องค์ประกอบ</span> <span class="chip">${t.items} เกณฑ์ย่อย</span> <span class="chip">${t.indicators} ตัวบ่งชี้</span></p><div class="row-actions">${o ? `<button class="btn small primary" data-apply-template="${t.id}">ใช้กับรายวิชานี้</button>` : ''}<button class="btn small" data-download-template="${t.id}">⇩ JSON</button><button class="btn small" data-edit-template="${t.id}">แก้ชื่อ</button><button class="btn small danger" data-del-template="${t.id}">ลบ</button></div></div>`).join('') || empty('ยังไม่มีแม่แบบ', 'บันทึก Rubric ของรายวิชาเป็นแม่แบบ หรือนำเข้าจากไฟล์')}</div>`;
}
function editTemplate(id) {
  const t = S.catalog.templates.find(x => x.id === id);
  modal(`<p class="eyebrow">RUBRIC TEMPLATE</p><h2>แก้ชื่อแม่แบบ</h2><form id="tplEdit" class="stack"><label>ชื่อแม่แบบ<input name="name" required maxlength="200" value="${E(t.name)}"></label><label>คำอธิบาย<textarea name="description" rows="2" maxlength="1000">${E(t.description || '')}</textarea></label><button class="btn primary">บันทึก</button></form>`);
  $('tplEdit').onsubmit = async e => { e.preventDefault(); try { await upsert('template', id, formVal(e.target)); } catch (er) { toast(er.message, true); } };
}
async function applyTemplate(id) {
  const t = S.catalog.templates.find(x => x.id === id), o = OFF();
  if (!confirm(`แทนที่ Rubric และช่วงเกรดของ “${courseLabel(o)}” ด้วยแม่แบบ “${t.name}” ?\nทำได้เฉพาะรายวิชาที่ยังไม่เริ่มให้คะแนน`)) return;
  try { S.draftDirty = false; await upsert('offering', o.id, { template_id: id }); S.adminTab = 'rubric'; renderAdmin(); } catch (er) { toast(er.message, true); }
}

/* ---------- แท็บ: ตั้งค่าทั่วไป ---------- */
// หน้าแรกก่อนเข้าสู่ระบบ และการเปิดผลคะแนนให้นักศึกษา (ค่าเริ่มต้น: เปิดหน้าแรก แสดงชื่อเต็ม ไม่แสดงผลคะแนนต่อนักศึกษา)
function privacySettings(st) {
  const opt = (name, cur, list) => `<select name="${name}">${list.map(([v, label]) => `<option value="${v}" ${String(cur) === v ? 'selected' : ''}>${E(label)}</option>`).join('')}</select>`;
  return `<div class="full pane-title" style="margin-top:6px"><h3>หน้าแรกก่อนเข้าสู่ระบบและการเปิดเผยผล</h3></div>
    <label>หน้าแรกก่อนเข้าสู่ระบบ${opt('public_home', st.public_home ?? '1', [['1', 'เปิด · แสดงโซนอาจารย์ แผนที่ เกณฑ์ และสถานะการส่งงาน'], ['0', 'ปิด · เปิดเว็บแล้วไปหน้าเข้าสู่ระบบทันที']])}</label>
    <label>ชื่อนักศึกษาบนหน้าแรก${opt('public_names', st.public_names ?? 'full', [['full', 'ชื่อ-สกุลเต็ม'], ['short', 'ชื่อ + อักษรแรกของนามสกุล'], ['none', 'ไม่แสดงชื่อ (แสดงเฉพาะจำนวน)']])}</label>
    <label class="full">ผลคะแนนและเกรดของนักศึกษา${opt('student_results', st.student_results ?? '0', [['0', 'ไม่แสดงต่อนักศึกษา · เห็นได้เฉพาะอาจารย์นิเทศในสายและผู้ดูแล (ค่าเริ่มต้น)'], ['1', 'ให้นักศึกษาเห็นคะแนนและเกรดของตนเองหลังประเมินครบ']])}</label>
    <p class="full panel-note">หน้าแรกเปิดดูได้โดยไม่ต้องเข้าสู่ระบบ ไม่แสดงรหัสนักศึกษา เบอร์ติดต่อ คะแนน หรือเกรด · ถ้าเปิดระบบสู่อินเทอร์เน็ต ควรพิจารณาเลือก “ชื่อ + อักษรแรกของนามสกุล” หรือ “ไม่แสดงชื่อ” ตามนโยบายคุ้มครองข้อมูลส่วนบุคคลของมหาวิทยาลัย</p>`;
}
function adminSettingsTab() {
  const st = S.catalog.settings;
  return `<div class="pane-title"><h3>ตั้งค่ามหาวิทยาลัยและการนิเทศ</h3></div><form id="settingsForm" class="stack"><div class="form-grid"><label class="full">ชื่อหน่วยงาน<input name="institution" required value="${E(st.institution || '')}"></label><label>ละติจูดมหาวิทยาลัย<input name="campus_lat" type="number" step="any" required value="${E(st.campus_lat)}"></label><label>ลองจิจูดมหาวิทยาลัย<input name="campus_lon" type="number" step="any" required value="${E(st.campus_lon)}"></label><label>ระยะทางสูงสุด (กม.)<input name="distance_limit_km" type="number" step=".01" min="1" required value="${E(st.distance_limit_km)}"></label><label class="full">ข้อความแจ้งเตือน<textarea name="notice">${E(st.notice || '')}</textarea></label>${privacySettings(st)}</div><div class="row-actions"><button class="btn primary">บันทึกการตั้งค่า</button><a class="btn soft" href="/api/admin/backup">⇩ สำรองฐานข้อมูลทั้งหมด (.db)</a><a class="btn soft" href="/api/admin/export-all" download data-v411-zip>⇩ ข้อมูลทั้งหมด (ZIP: ฐานข้อมูล + CSV)</a></div></form><p class="panel-note danger-note" style="margin-top:13px">กรุณายืนยันพิกัดมหาวิทยาลัยจากแหล่งที่เชื่อถือได้ก่อนอ้างอิงเชิงนโยบาย ระยะทางตามถนนของแต่ละโรงเรียนกรอกแยกในหน้าโรงเรียน</p>`;
}

/* ---------- หน้าหลักผู้ดูแล ---------- */
function renderAdmin() {
  if (!isAdmin()) return;
  // รูปลักษณ์และโลโก้ย้ายไปอยู่ที่เมนู “บัญชีของฉัน” (v4.10)
  const tabs = [['setup', 'ภาพรวมการตั้งค่า'], ['terms', 'ภาคเรียน'], ['courses', 'รายวิชาในภาคเรียน'], ['rubric', 'Rubric ของรายวิชา'], ['grades', 'เกณฑ์ตัดเกรด'], ['templates', 'คลังแม่แบบ'], ['settings', 'ตั้งค่าทั่วไป']];
  if (!tabs.some(t => t[0] === S.adminTab)) S.adminTab = 'setup';
  const body = ({ setup: () => (typeof adminSetupTab === 'function' ? adminSetupTab() : adminTermsTab()), terms: adminTermsTab, courses: adminCoursesTab, rubric: adminRubricTab, grades: adminGradesTab, templates: adminTemplatesTab, settings: adminSettingsTab }[S.adminTab] || adminTermsTab)();
  const o = OFF();
  $('view-admin').innerHTML = sectionHeading('SYSTEM CONFIGURATION', 'ตั้งค่าภาคเรียน รายวิชา และเกณฑ์ประเมิน', `กำลังดู: ${S.catalog.term.title}${o ? ' · ' + courseLabel(o) : ' · ยังไม่มีรายวิชา'} — ข้อมูลแต่ละรายวิชาและภาคเรียนแยกจากกัน ไม่เขียนทับคะแนนย้อนหลัง`) + `<div class="card"><div class="tabstrip" role="tablist">${tabs.map(([k, v]) => `<button class="tab ${S.adminTab === k ? 'active' : ''}" role="tab" aria-selected="${S.adminTab === k}" data-admin-tab="${k}">${v}</button>`).join('')}</div>${body}</div>`;
  const on = (sel, fn) => document.querySelectorAll('#view-admin ' + sel).forEach(b => { b.onclick = () => fn(b); });
  on('[data-admin-tab]', b => { S.adminTab = b.dataset.adminTab; renderAdmin(); });
  // ภาคเรียน
  on('#addTerm', () => editTerm());
  on('[data-edit-term]', b => editTerm(Number(b.dataset.editTerm)));
  on('[data-select-term]', async b => { await loadCatalog(Number(b.dataset.selectTerm), null); S.adminTab = 'courses'; renderAdmin(); });
  // รายวิชา
  on('#addOffering', () => addOffering());
  on('#addCourse', () => editCourse());
  on('[data-edit-course]', b => editCourse(Number(b.dataset.editCourse)));
  on('[data-open-offering]', async b => { await loadCatalog(S.termId, Number(b.dataset.openOffering)); renderAdmin(); });
  on('[data-lock-offering]', async b => { try { await upsert('offering', Number(b.dataset.lockOffering), { locked: b.dataset.lockTo === '1' }); } catch (er) { toast(er.message, true); } });
  on('[data-template-from]', b => saveAsTemplate(Number(b.dataset.templateFrom)));
  on('[data-del-offering]', b => delRecord('offering', Number(b.dataset.delOffering), 'รายวิชานี้ออกจากภาคเรียน'));
  // Rubric
  on('#renameRubric', () => renameRubric());
  on('#addGroup', () => editGroup());
  on('#goRubricImport', () => { showView('import'); setTimeout(() => { $('importKind').value = 'rubric'; }, 0); });
  on('#saveDraftBtn', () => saveDraft());
  on('#discardDraft', () => { S.draftDirty = false; renderAdmin(); });
  on('[data-edit-rubric]', b => editRubricItem(b.dataset.editRubric));
  on('[data-add-item]', b => editRubricItem(null, rubricDraft().groups.find(g => String(g.id) === b.dataset.addItem).id));
  on('[data-edit-group]', b => editGroup(b.dataset.editGroup));
  on('[data-del-item]', b => { const rb = rubricDraft(); if (!confirm('ลบเกณฑ์ย่อย ' + b.dataset.delItem + ' ออกจากฉบับร่าง ?')) return; rb.items = rb.items.filter(x => String(x.id) !== b.dataset.delItem); touchDraft(); });
  on('[data-del-group]', b => { const rb = rubricDraft(), g = rb.groups.find(x => String(x.id) === b.dataset.delGroup); if (!confirm('ลบองค์ประกอบ “' + g.title + '” พร้อมเกณฑ์ย่อยทั้งหมดในองค์ประกอบนี้ออกจากฉบับร่าง ?')) return; rb.items = rb.items.filter(x => x.group !== g.id); rb.groups = rb.groups.filter(x => x !== g); touchDraft(); });
  // เกรด
  if ($('gradeForm')) {
    $('gradeForm').onsubmit = saveGradeScale;
    const bindDel = () => document.querySelectorAll('[data-del-grade]').forEach(b => { b.onclick = () => b.closest('.grade-row').remove(); });
    $('addGrade').onclick = () => { $('gradeRows').insertAdjacentHTML('beforeend', gradeRow()); bindDel(); };
    bindDel();
  }
  // แม่แบบ
  on('#tplFromCurrent', () => saveAsTemplate(S.offeringId));
  on('#tplImport', () => { showView('import'); setTimeout(() => { $('importKind').value = 'template'; }, 0); });
  on('[data-apply-template]', b => applyTemplate(Number(b.dataset.applyTemplate)));
  on('[data-edit-template]', b => editTemplate(Number(b.dataset.editTemplate)));
  on('[data-del-template]', b => delRecord('template', Number(b.dataset.delTemplate), 'แม่แบบนี้'));
  on('[data-download-template]', async b => { try { const t = await api('/api/admin/template/' + b.dataset.downloadTemplate); downloadText('MathScope_Rubric_template_' + t.id + '.json', JSON.stringify(t.rubric, null, 2), 'application/json'); } catch (er) { toast(er.message, true); } });
  if ($('settingsForm')) $('settingsForm').onsubmit = saveSettings;
}
