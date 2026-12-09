/* MathScope v4.13
   - อัปเดตอัตโนมัติแบบนิ่ง (แก้หน้าเว็บกระตุก): ทุก 20 วินาทีดึงข้อมูลใหม่ให้ครบก่อน แล้ววาดหน้าใหม่เฉพาะเมื่อข้อมูลเปลี่ยนจริง
     ระหว่างวาดไม่ล้างตาราง/แผนที่/การ์ดรอโหลด ไม่เด้งตำแหน่งเลื่อน ไม่ปิดหัวข้อที่เปิดค้าง และไม่ล้างแบบฟอร์มที่กำลังกรอก
   - คำถามที่พบบ่อย: ผู้ดูแลเพิ่ม แก้ไข ลบ เรียงลำดับ และเลือกผู้เห็นแต่ละข้อได้ (นักศึกษา / อาจารย์ / ผู้ดูแลระบบ)
     เก็บที่เซิร์ฟเวอร์ (การตั้งค่า guide_faq) · ผู้ใช้อื่นได้รับเฉพาะข้อที่เลือกให้บทบาทของตนเห็น */
'use strict';

const V412 = {busy: false, sig: '', sigView: '', faqEdit: null, faqBound: false};
const V412_FORM_VIEWS = new Set(['admin', 'import', 'people', 'schools', 'account', 'accounts', 'guide']);

Object.assign(V48_ACTIONS, {'faq-save': 'แก้ไขคำถามที่พบบ่อย', 'faq-reset': 'คืนค่าคำถามที่พบบ่อยเป็นชุดเริ่มต้น'});

/* ---------- อัปเดตอัตโนมัติแบบนิ่ง ---------- */
// ข้อมูลที่หน้าปัจจุบันใช้ (ดึงใหม่ให้ครบก่อนวาด เพื่อให้วาดเสร็จในครั้งเดียว ไม่มีช่วง “กำลังโหลด…”)
function v412Slots() {
  const off = !!OFF(), staff = off && S.me && !isStudent(), v = S.view;
  return {subs: staff, lines: staff && (v === 'overview' || v === 'status'), zone: off && (v === 'overview' || v === 'map'),
    req: !!S.me && isAdmin() && (v === 'status' || v === 'accounts')};   // คำขอรหัสผ่านใหม่ (กล่องในหน้าสถานะ/รหัสเข้าใช้งาน)
}
function v412Sig() {
  const sl = v412Slots(), v = S.view, part = [v, JSON.stringify(S.catalog || null)];
  if (sl.subs && (v === 'overview' || v === 'status')) part.push(JSON.stringify(V48.subs.data || null));
  if (sl.lines) part.push(JSON.stringify(V410.lines.data || null));
  if (sl.zone) part.push(JSON.stringify(V48.zone.data || null));
  if (sl.req) part.push(JSON.stringify(V49.req.data || null));
  return part.join('\u0001');
}
async function v412Prefetch() {
  const sl = v412Slots(), jobs = [];
  if (sl.subs) jobs.push(subsData(true).then(d => { v48Badges(d); }));
  else V48.subs.at = 0;
  if (sl.lines) jobs.push(v410Lines(true));
  else V410.lines.at = 0;
  if (sl.zone) jobs.push(zoneData(true));
  if (sl.req) jobs.push(v49Requests(true));
  await Promise.allSettled(jobs);   // ส่วนที่โหลดไม่ได้ ให้หน้าวาดจากข้อมูลเดิมตามปกติ
}
// แบบฟอร์มที่ผู้ใช้กรอกค้างไว้ (ยังไม่บันทึก) — ไม่วาดทับ
function v412Dirty(view) {
  if (S.view === 'guide' && V412.faqEdit) return true;
  return [...view.querySelectorAll('input,textarea,select')].some(el => {
    if (el.disabled || el.type === 'hidden' || el.type === 'search' || el.closest('[data-v412-free]')) return false;
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked !== el.defaultChecked;
    if (el.type === 'file') return !!el.files?.length;
    if (el.tagName === 'SELECT') return [...el.options].some(o => o.selected !== o.defaultSelected);
    return el.value !== el.defaultValue;
  });
}
function v412Stamp() {
  document.querySelectorAll('[data-v412-at]').forEach(x => { x.textContent = v411Clock(V410.lines.at); });
}
// วาดหน้าปัจจุบันใหม่โดยคงความสูง ตำแหน่งเลื่อน หัวข้อที่เปิด และการเลื่อนตารางแนวนอนไว้
function v412Redraw() {
  const view = $('view-' + S.view);
  if (!view) { renderView(); return; }
  const y = window.scrollY;
  const open = new Map([...view.querySelectorAll('details')].map(d => [d.querySelector('summary')?.textContent.trim() || '', d.open]));
  const sx = [...view.querySelectorAll('.scroll-table')].map(t => t.scrollLeft);
  view.style.minHeight = view.offsetHeight + 'px';
  renderView();
  if (typeof enhanceViewV3 === 'function') enhanceViewV3();
  const settle = () => {
    view.querySelectorAll('details').forEach(d => { const k = d.querySelector('summary')?.textContent.trim() || ''; if (open.has(k)) d.open = open.get(k); });
    view.querySelectorAll('.scroll-table').forEach((t, i) => { if (sx[i]) t.scrollLeft = sx[i]; });
    window.scrollTo({top: y, behavior: 'instant'});
  };
  settle();
  // ส่วนที่วาดตามหลัง (การ์ด/แผนที่) ใช้ข้อมูลที่ดึงไว้แล้ว จึงเสร็จก่อนรอบนี้ · ใช้ setTimeout เพราะ requestAnimationFrame ไม่ทำงานเมื่อแท็บถูกซ่อน
  setTimeout(() => { settle(); setTimeout(() => { view.style.minHeight = ''; }, 400); }, 30);
}
refreshData = async function (mode) {
  if (!S.me || S.me.user.must_change) return;
  const auto = mode === 'auto';
  if (auto && V412.busy) return;
  V412.busy = true;
  try {
    await loadCatalog(S.termId, S.offeringId);
    await v412Prefetch();
  } catch (e) { toast(e.message, true); return; } finally { V412.busy = false; }
  if (S.view === 'assessment' && S.selectedId) { if (typeof enhanceViewV3 === 'function') enhanceViewV3(); return; }
  const sig = v412Sig(), same = V412.sigView === S.view && V412.sig === sig;
  const view = $('view-' + S.view);
  if (auto && (same || (V412_FORM_VIEWS.has(S.view) && view && v412Dirty(view)))) { if (same) v412Stamp(); return; }
  V412.sig = sig; V412.sigView = S.view;
  v412Redraw();
};
// ทุกครั้งที่เปลี่ยนหน้า ให้รอบอัปเดตถัดไปวาดใหม่หนึ่งครั้งจากข้อมูลล่าสุด
const v412BaseShowView = showView;
showView = function () { V412.sigView = ''; return v412BaseShowView.apply(this, arguments); };

// ตารางสถานะรายสาย: ระหว่างโหลดรอบใหม่ แสดงข้อมูลชุดล่าสุดไว้ก่อน (ไม่ปล่อยกล่องว่างจนหน้ายุบแล้วขยาย)
const v412BaseLineCards = v410LineCards;
v410LineCards = function () {
  const c = V410.lines;
  if (S.me && !isStudent() && OFF() && c.data && c.key === String(S.offeringId || '')) {
    let html = null;
    document.querySelectorAll('[data-v410-lines]').forEach(h => {
      if (h.innerHTML.trim()) return;
      if (html === null) html = isAdmin() ? v410AdminLines(c.data) : v410TeacherLine(c.data);
      h.innerHTML = html;
    });
  }
  return v412BaseLineCards.apply(this, arguments);
};

/* ---------- คำถามที่พบบ่อย (ผู้ดูแลแก้ไขได้) ---------- */
const V412_FAQ_ROLES = [['student', 'นักศึกษา'], ['teacher', 'อาจารย์'], ['admin', 'ผู้ดูแลระบบ']];
const V412_FAQ_MAX = 60;
// ชุดเริ่มต้น = คำถามที่ระบบมีมาก่อน v4.13 (ทุกบทบาทเห็น) ใช้จนกว่าผู้ดูแลจะบันทึกชุดของตนเอง
const V412_FAQ_DEFAULT = [
  ['ตัวเลขสีแดงบนเมนูคืออะไร', 'คือจำนวนนักศึกษาที่ต้องดำเนินการ ได้แก่ ส่งลิงก์หลักฐานใหม่รอตรวจ หรือมีผลที่อาจารย์ติ๊กไว้แต่ยังไม่กด “ยืนยันผล” อาจารย์เห็นเฉพาะสายของตนเอง ผู้ดูแลเห็นทุกสาย แตะตัวเลขเพื่อดูรายชื่อในหน้าสถานะการส่งงาน'],
  ['บางหัวข้อไม่มีหลักฐานให้แนบ ทำอย่างไร', 'ในหน้าส่งหลักฐาน กด “ไม่มีหลักฐานในหัวข้อนี้” (ใส่เหตุผลได้) เกณฑ์นั้นนับว่าดำเนินการแล้ว อาจารย์เห็นว่านักศึกษาแจ้งไว้และประเมินตามที่สังเกตได้จริง เปลี่ยนเป็นส่งลิงก์ภายหลังได้จนกว่าอาจารย์จะส่งผลทั้งสาย'],
  ['ลืมรหัสผ่าน ใครออกรหัสใหม่ให้', 'ผู้ดูแลระบบเท่านั้น นักศึกษาและอาจารย์ส่งคำขอได้จากหน้าเข้าสู่ระบบ (ลืมรหัสผ่าน) หรือแจ้งผู้ดูแลโดยตรง ผู้ดูแลออกรหัสชั่วคราวได้ที่เมนูรหัสเข้าใช้งาน หรือปุ่ม “รหัสใหม่” ในหน้าสถานะการส่งงาน'],
  ['หลายคนเข้าใช้งานพร้อมกันได้หรือไม่', 'ได้ ระบบรองรับอาจารย์และนักศึกษาทั้งรายวิชาเข้าพร้อมกัน ข้อมูลบันทึกทันทีที่กด และหน้าสถานะอัปเดตเองทุก 20 วินาที ถ้าผู้ดูแลกับอาจารย์แก้ผลเกณฑ์เดียวกันพร้อมกัน ระบบไม่บันทึกทับ จะแจ้งให้โหลดผลล่าสุดก่อน · ใช้บัญชีของตนเองเสมอ ไม่ใช้บัญชีร่วมกัน'],
  ['เปลี่ยนอาจารย์นิเทศหรือเพิ่ม/ถอนนักศึกษากลางภาค', 'ผู้ดูแลใช้เมนู “ผู้ใช้และสายนิเทศ” → แท็บ “ปรับรายชื่อระหว่างภาคเรียน” ย้ายนักศึกษาโดยผลประเมินเดิมไม่หาย เพิ่มนักศึกษาใหม่ ถอนรายชื่อ (สำรองไฟล์ก่อนลบ) และปิด/เปิดบัญชีอาจารย์'],
  ['อาจารย์แก้ไขคะแนนภายหลังได้หรือไม่', 'ได้ อาจารย์กด “แก้ไขผล” รายเกณฑ์ได้เรื่อย ๆ (เช่น นักศึกษาส่งงานเพิ่ม) จนกว่าจะกด “ส่งผลทั้งสาย” เมื่อส่งแล้วผลของทั้งสายถูกล็อก ถ้าต้องแก้อีก ให้กด “ขอปลดล็อก” แล้วผู้ดูแลระบบปลดล็อกให้'],
  ['นักศึกษาส่งลิงก์ผิดทำอย่างไร', 'ในหน้าส่งหลักฐาน กด “แก้ไขลิงก์” เพื่อวางลิงก์ใหม่ หรือ “ลบลิงก์” เพื่อนำออก ทำได้จนกว่าอาจารย์นิเทศจะส่งผลทั้งสาย ถ้าเกณฑ์นั้นอาจารย์ยืนยันผลแล้ว จะกลับไปรอตรวจใหม่'],
  ['เกณฑ์แบบ 5 ระดับใช้ได้หรือไม่', 'ได้ ผู้ดูแลเลือกรูปแบบ “ระดับคุณภาพ” ในตัวสร้าง Rubric (มีชุด 5/4/3 ระดับ แก้ชื่อและคำอธิบายได้) อาจารย์เลือก 1 ระดับต่อเกณฑ์ คะแนน = น้ำหนัก × ระดับที่ได้ ÷ ระดับสูงสุด ใช้ปนกับแบบติ๊กตัวบ่งชี้ในรายวิชาเดียวได้ และปรับได้ก่อนเริ่มให้คะแนนของรายวิชานั้น'],
  ['คะแนนจะออกเมื่อใด', 'เกรดเป็นผลทางการเมื่ออาจารย์กด “ยืนยันผล” ครบทุกเกณฑ์ย่อยของรายวิชา ระหว่างนั้นอาจารย์เห็นคะแนนและเกรดชั่วคราว นักศึกษาไม่เห็นผลชั่วคราว'],
  ['เริ่มภาคเรียนใหม่ต้องทำอย่างไร', 'ผู้ดูแลสร้างภาคเรียนใหม่ แล้วเลือกคัดลอกรายวิชา Rubric ช่วงเกรด และโครงสร้างสายนิเทศจากภาคเรียนก่อนได้ โดยคะแนนเก่าจะยังอยู่กับภาคเรียนเดิม ไม่ยกยอดคะแนนไปเทอมใหม่'],
  ['ภาคเรียนเดียวมีหลายรายวิชาได้หรือไม่', 'ได้ แต่ละรายวิชามี Rubric ช่วงเกรด สายนิเทศ รายชื่อ และคะแนนแยกจากกัน เลือกสลับรายวิชาได้จากตัวเลือกมุมขวาบน นักศึกษาและอาจารย์จะเห็นเฉพาะรายวิชาที่ตนเกี่ยวข้อง'],
  ['ระยะทาง 130 กิโลเมตรตรวจอย่างไร', 'หมุดและวงบนแผนที่ใช้ระยะเส้นตรงเพื่อให้เห็นพื้นที่เท่านั้น การตัดสินระยะทางต้องใช้ค่าระยะทางตามถนนที่ตรวจสอบและบันทึกไว้'],
  ['ส่งหลักฐานให้ปลอดภัยอย่างไร', 'แนบลิงก์จากพื้นที่จัดเก็บที่อาจารย์เปิดได้ หลีกเลี่ยงการตั้งค่าเป็นสาธารณะหากมีข้อมูลส่วนบุคคลของผู้เรียน'],
  ['ถ้าลิงก์หลักฐานเปลี่ยนหลังตรวจแล้ว', 'เมื่อผู้เรียนแก้หลักฐานที่ตรวจแล้ว สถานะ “ตรวจครบ” ของเกณฑ์นั้นจะถูกเปิดให้ตรวจซ้ำ เพื่อป้องกันคะแนนอ้างอิงหลักฐานเก่า']
];
const v412AllRoles = () => V412_FAQ_ROLES.map(r => r[0]);
function v412FaqConf() {
  const raw = S.catalog?.settings?.guide_faq;
  if (raw) {
    try {
      const d = JSON.parse(raw);
      if (Array.isArray(d.items)) return {custom: true, items: d.items.map(x => ({q: String(x.q || ''), a: String(x.a || ''), roles: Array.isArray(x.roles) ? x.roles : []})), at: d.updated_at, by: d.updated_by};
    } catch (e) { /* ค่าเสีย: ใช้ชุดเริ่มต้น */ }
  }
  return {custom: false, items: V412_FAQ_DEFAULT.map(([q, a]) => ({q, a, roles: v412AllRoles()}))};
}
// คำตอบ: ขึ้นบรรทัดใหม่ได้ และลิงก์ https:// กดได้ (ข้อความถูก escape ก่อนเสมอ)
const v412FaqText = a => E(a).replace(/https?:\/\/[^\s<>]+/g, u => {
  const url = u.replace(/(&#39;|&quot;|[.,;:!?)\]}])+$/, ''), tail = u.slice(url.length);
  return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${tail}`;
});
const v412Who = roles => roles.length === 3 ? 'ทุกคน' : V412_FAQ_ROLES.filter(([k]) => roles.includes(k)).map(r => r[1]).join(' · ') || 'ยังไม่ได้เลือก';

const v412BaseGuide = renderGuide;
renderGuide = function () {
  v412BaseGuide.apply(this, arguments);
  const view = $('view-guide'), box = view?.querySelector('.guide-faq');
  if (!box) return;
  const conf = v412FaqConf(), role = S.me.user.role;
  const list = isAdmin() ? conf.items : conf.items.filter(x => x.roles.includes(role));
  box.classList.add('v412-faq');
  if (isAdmin()) {
    const note = conf.custom ? `ชุดที่ผู้ดูแลกำหนด${conf.at ? ` · แก้ไขล่าสุด ${E(fmtTH(conf.at))}` : ''}${conf.by ? ` โดย ${E(conf.by)}` : ''}` : 'ใช้ชุดเริ่มต้นของระบบ (ยังไม่เคยแก้ไข)';
    box.insertAdjacentHTML('beforebegin', `<div class="v412-faq-bar"><span class="small muted">${note} · ${N(list.length)} ข้อ · ข้อความเป็นข้อมูลที่ผู้ดูแลพิมพ์เอง ระบบไม่ได้ตรวจความถูกต้องให้</span>${V412.faqEdit ? '' : '<button type="button" class="btn small primary" data-faq-edit>✎ เพิ่ม/แก้ไข/ลบ คำถาม</button>'}</div>`);
  }
  if (isAdmin() && V412.faqEdit) v412FaqEditor(box);
  else box.innerHTML = list.length ? list.map(x => `<details><summary>${E(x.q)}</summary><p class="v412-faq-a">${v412FaqText(x.a)}</p>${isAdmin() ? `<div class="v412-faq-who">ผู้ที่เห็น: ${E(v412Who(x.roles))}</div>` : ''}</details>`).join('')
    : `<p class="muted">ยังไม่มีคำถามที่พบบ่อย${isAdmin() ? ' · กด “เพิ่ม/แก้ไข/ลบ คำถาม” เพื่อเพิ่ม' : ''}</p>`;
  v412FaqBind(view);
};
function v412FaqEditor(box) {
  const d = V412.faqEdit, n = d.items.length;
  box.innerHTML = `<div class="card v412-faq-edit" data-v412-free>
    <div class="card-head"><div><h3>แก้ไขคำถามที่พบบ่อย</h3><p>เพิ่ม แก้ไข ลบ และเรียงลำดับ · เลือกว่าแต่ละข้อให้ใครเห็น · มีผลเมื่อกด “บันทึก” (ยังไม่บันทึก = กดยกเลิกได้)</p></div><span class="chip blue">${N(n)}/${N(V412_FAQ_MAX)} ข้อ</span></div>
    ${n ? `<ol class="v412-faq-list">${d.items.map((x, i) => `<li class="v412-faq-row" data-i="${i}">
      <div class="v412-faq-no" aria-hidden="true">${i + 1}</div>
      <div class="v412-faq-fields">
        <label class="v412-faq-label">คำถามข้อ ${i + 1}<input data-f="q" maxlength="200" value="${E(x.q)}" placeholder="เช่น ส่งงานช้าได้หรือไม่"></label>
        <label class="v412-faq-label">คำตอบ<textarea data-f="a" rows="3" maxlength="3000" placeholder="พิมพ์คำตอบ ขึ้นบรรทัดใหม่ได้ ใส่ลิงก์ https:// ได้">${E(x.a)}</textarea></label>
        <div class="v412-faq-roles" role="group" aria-label="ผู้ที่เห็นคำถามข้อ ${i + 1}"><span class="small muted">ผู้ที่เห็น:</span>${V412_FAQ_ROLES.map(([k, l]) => `<label class="v412-check"><input type="checkbox" data-role="${k}" ${x.roles.includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}</div>
      </div>
      <div class="v412-faq-tools"><button type="button" class="btn small ghost" data-faq-move="-1" ${i ? '' : 'disabled'} aria-label="เลื่อนข้อ ${i + 1} ขึ้น" title="เลื่อนขึ้น">↑</button><button type="button" class="btn small ghost" data-faq-move="1" ${i < n - 1 ? '' : 'disabled'} aria-label="เลื่อนข้อ ${i + 1} ลง" title="เลื่อนลง">↓</button><button type="button" class="btn small danger" data-faq-del aria-label="ลบข้อ ${i + 1}">ลบ</button></div>
    </li>`).join('')}</ol>` : '<p class="muted">ยังไม่มีคำถาม กด “+ เพิ่มคำถาม” · ถ้าบันทึกโดยไม่มีคำถามเลย หน้าคู่มือจะไม่แสดงหัวข้อคำถาม</p>'}
    <div class="row-actions"><button type="button" class="btn" data-faq-add ${n >= V412_FAQ_MAX ? 'disabled' : ''}>+ เพิ่มคำถาม</button></div>
    <div class="row-actions v412-faq-save"><button type="button" class="btn primary" data-faq-save>บันทึก</button><button type="button" class="btn" data-faq-cancel>ยกเลิก</button><button type="button" class="btn ghost" data-faq-reset>กลับไปใช้ชุดเริ่มต้นของระบบ</button></div>
    <p class="muted small">คำถามยาวได้ 200 ตัวอักษร คำตอบ 3,000 ตัวอักษร สูงสุด ${N(V412_FAQ_MAX)} ข้อ · ลิงก์ที่ขึ้นต้นด้วย https:// จะกดเปิดได้ · การบันทึกถูกเก็บในประวัติการใช้งาน</p>
  </div>`;
}
function v412FaqRead(box) {
  const d = V412.faqEdit;
  box?.querySelectorAll('.v412-faq-row').forEach(row => {
    const x = d.items[Number(row.dataset.i)];
    if (!x) return;
    x.q = row.querySelector('[data-f="q"]').value;
    x.a = row.querySelector('[data-f="a"]').value;
    x.roles = [...row.querySelectorAll('[data-role]')].filter(c => c.checked).map(c => c.dataset.role);
  });
}
function v412FaqBind(view) {
  if (V412.faqBound) return;
  V412.faqBound = true;
  view.addEventListener('click', async e => {
    const t = e.target, box = view.querySelector('.guide-faq');
    if (!isAdmin()) return;
    if (t.closest('[data-faq-edit]')) {
      const conf = v412FaqConf();
      V412.faqEdit = {items: conf.items.map(x => ({...x, roles: [...x.roles]})), start: JSON.stringify(conf.items), was: conf.items.length};
      renderGuide();
      view.querySelector('.v412-faq-edit')?.scrollIntoView({behavior: 'smooth', block: 'start'});
      return;
    }
    if (!V412.faqEdit || !t.closest('.v412-faq-edit')) return;
    const d = V412.faqEdit, row = t.closest('.v412-faq-row'), i = row ? Number(row.dataset.i) : -1;
    v412FaqRead(box);
    if (t.closest('[data-faq-add]')) {
      if (d.items.length >= V412_FAQ_MAX) return;
      d.items.push({q: '', a: '', roles: v412AllRoles()});
      renderGuide();
      const last = view.querySelector('.v412-faq-row:last-child [data-f="q"]');
      last?.scrollIntoView({behavior: 'smooth', block: 'center'}); last?.focus({preventScroll: true});
      return;
    }
    const mv = t.closest('[data-faq-move]');
    if (mv && i >= 0) {
      const j = i + Number(mv.dataset.faqMove);
      if (j < 0 || j >= d.items.length) return;
      [d.items[i], d.items[j]] = [d.items[j], d.items[i]];
      renderGuide();
      view.querySelector(`.v412-faq-row[data-i="${j}"] [data-faq-move="${mv.dataset.faqMove}"]:not([disabled])`)?.focus({preventScroll: true});
      return;
    }
    if (t.closest('[data-faq-del]') && i >= 0) { d.items.splice(i, 1); renderGuide(); return; }
    if (t.closest('[data-faq-cancel]')) {
      if (JSON.stringify(d.items) !== d.start && !confirm('ยกเลิกการแก้ไขที่ยังไม่บันทึก?')) return;
      V412.faqEdit = null; renderGuide(); return;
    }
    if (t.closest('[data-faq-reset]')) {
      if (!confirm(`กลับไปใช้คำถามชุดเริ่มต้นของระบบ (${N(V412_FAQ_DEFAULT.length)} ข้อ ทุกคนเห็น)?\nข้อที่เพิ่มหรือแก้ไขไว้จะหายไป`)) return;
      try { await api('/api/admin/faq', 'PUT', {items: null}); } catch (er) { toast(er.message, true); return; }
      if (S.catalog?.settings) delete S.catalog.settings.guide_faq;
      V412.faqEdit = null; renderGuide(); toast('กลับไปใช้คำถามชุดเริ่มต้นของระบบแล้ว'); return;
    }
    const sv = t.closest('[data-faq-save]');
    if (sv) {
      const items = d.items.map(x => ({q: x.q.trim(), a: x.a.trim(), roles: x.roles}));
      const bad = items.findIndex(x => !x.q || !x.a || !x.roles.length);
      if (bad >= 0) {
        const x = items[bad];
        toast(`ข้อ ${bad + 1}: ${!x.q || !x.a ? 'ต้องมีทั้งคำถามและคำตอบ' : 'เลือกผู้ที่เห็นอย่างน้อย 1 กลุ่ม'}`, true);
        view.querySelector(`.v412-faq-row[data-i="${bad}"] ${!x.q ? '[data-f="q"]' : !x.a ? '[data-f="a"]' : '[data-role]'}`)?.focus();
        return;
      }
      if (items.length < d.was && !confirm(`บันทึกคำถาม ${N(items.length)} ข้อ (ลบออก ${N(d.was - items.length)} ข้อจากเดิม)?`)) return;
      sv.disabled = true;
      let out;
      try { out = await api('/api/admin/faq', 'PUT', {items}); } catch (er) { sv.disabled = false; toast(er.message, true); return; }
      if (S.catalog?.settings) S.catalog.settings.guide_faq = out.guide_faq;
      V412.faqEdit = null; renderGuide(); toast(`บันทึกคำถามที่พบบ่อยแล้ว (${N(items.length)} ข้อ)`);
    }
  });
  // พิมพ์แล้วเก็บลงฉบับร่างทันที (กันข้อความหายเมื่อหน้าวาดใหม่)
  view.addEventListener('input', e => { if (V412.faqEdit && e.target.closest('.v412-faq-edit')) v412FaqRead(view.querySelector('.guide-faq')); });
  view.addEventListener('change', e => { if (V412.faqEdit && e.target.closest('.v412-faq-edit')) v412FaqRead(view.querySelector('.guide-faq')); });
}
// เตือนก่อนปิดแท็บถ้ายังไม่บันทึกคำถามที่แก้ไว้
addEventListener('beforeunload', e => {
  if (V412.faqEdit && JSON.stringify(V412.faqEdit.items) !== V412.faqEdit.start) { e.preventDefault(); e.returnValue = ''; }
});

// ถ้าหน้าหลักแสดงก่อนไฟล์นี้โหลดเสร็จ ให้วาดหน้าปัจจุบันใหม่ด้วยรุ่นนี้
if (S.me && !S.me.user.must_change && S.catalog && !$('shell').classList.contains('hidden')) showApp();
