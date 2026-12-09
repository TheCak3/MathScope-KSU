/* MathScope v3 progressive enhancement.
   Uses the v2 permission model and server-based scoring unchanged.
   Navigation, guidance, responsive menu, and rubric chapters only affect presentation. */
'use strict';
function closeMobileMenu(){
  document.body.classList.remove('menu-open');
  const scrim=document.getElementById('mobileScrim');
  if(scrim)scrim.classList.add('hidden');
  const btn=document.getElementById('mobileMenuBtn');
  if(btn){btn.setAttribute('aria-expanded','false');btn.setAttribute('aria-label','เปิดเมนูหลัก')}
}
function openMobileMenu(){
  document.body.classList.add('menu-open');
  document.getElementById('mobileScrim')?.classList.remove('hidden');
  const btn=document.getElementById('mobileMenuBtn');
  if(btn){btn.setAttribute('aria-expanded','true');btn.setAttribute('aria-label','ปิดเมนูหลัก')}
  document.querySelector('#navigation .navbtn')?.focus();
}
function roleStep(){
  if(isAdmin()){
    const pending=(S.catalog?.enrollments||[]).filter(x=>!x.evaluation?.complete).length;
    const initial=!(S.catalog?.enrollments||[]).length;
    return {symbol:'∑',title:initial?'เริ่มต้นด้วยรายชื่อและสายนิเทศ':'ตรวจความพร้อมของการประเมิน',
      detail:initial?'เลือกภาคเรียนและรายวิชา นำเข้ารายชื่อจาก Excel/CSV จากนั้นกำหนดอาจารย์ โรงเรียนและเกณฑ์ประเมินก่อนเปิดให้นักศึกษาใช้งาน':`มีนักศึกษาที่ยังประเมินไม่ครบ ${pending} คน ตรวจสถานะเป็นรายสายนิเทศและส่งออกรายงานได้`,
      actions:[[initial?'นำเข้ารายชื่อ':'ดูสถานะทั้งหมด',initial?'import':'students'],['จัดการภาคเรียน รายวิชา และเกณฑ์','admin']]};
  }
  if(isTeacher()){
    const pending=(S.catalog?.enrollments||[]).filter(x=>!x.evaluation?.complete).length;
    return {symbol:'✓',title:pending?'ประเมินนักศึกษาที่รับผิดชอบให้ครบ':'งานประเมินรายวิชานี้ครบแล้ว',
      detail:pending?`มี ${pending} คนที่ยังต้องตรวจตาม Rubric หรือยืนยันเกณฑ์ ตรวจลิงก์หลักฐานก่อนติ๊กให้คะแนนทุกครั้ง`:'สามารถตรวจทานผลย้อนหลังหรือดาวน์โหลดรายงาน PDF ของสายนิเทศได้',
      actions:[['เปิดหน้าประเมิน','assessment'],['ดูรายชื่อนักศึกษา','students']]};
  }
  const x=(S.catalog?.enrollments||[])[0];
  return {symbol:'ƒ',title:x?.evaluation?.complete?'ตรวจสอบผลประเมินของฉัน':'ส่งหลักฐานตาม Rubric เพื่อให้อาจารย์ตรวจ',
    detail:x?.evaluation?.complete?(x.evaluation.results_hidden?'อาจารย์ตรวจครบทุกเกณฑ์แล้ว อ่านข้อเสนอแนะรายเกณฑ์ได้ · คะแนนและเกรดแจ้งโดยอาจารย์นิเทศในสาย':'อาจารย์ตรวจครบแล้ว สามารถอ่านข้อเสนอแนะและผลคะแนนของตนเองได้'):'ตรวจเกณฑ์ทุกหมวดของรายวิชา แล้วแนบ URL หลักฐานแยกตามข้อ พร้อมคำอธิบายการส่งที่ชัดเจน',
    actions:[['เปิดเกณฑ์และหลักฐาน','assessment'],['ดูพื้นที่นิเทศของฉัน','map']]};
}
function enhanceOverviewV3(){
  const view=document.getElementById('view-overview');
  if(!view||view.querySelector('.next-step'))return;
  const hero=view.querySelector('.hero'); if(!hero)return;
  const r=roleStep();
  const guide=document.createElement('div');guide.className='next-step';
  guide.innerHTML=`<div class="next-step-copy"><div class="next-step-icon" aria-hidden="true">${r.symbol}</div><div><strong>เริ่มตรงนี้ · ${E(r.title)}</strong><p>${E(r.detail)}</p></div></div><div class="next-step-actions">${r.actions.map((a,i)=>`<button type="button" class="btn ${i===0?'primary':'soft'}" data-v3-view="${E(a[1])}">${E(a[0])}</button>`).join('')}<button type="button" class="btn" data-v3-view="guide">คู่มือใช้งาน</button></div>`;
  hero.insertAdjacentElement('afterend',guide);
  guide.querySelectorAll('[data-v3-view]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.v3View)));
}
function prepareRubricV3(){
  const view=document.getElementById('view-assessment');
  const panel=view?.querySelector('.rubric-panel');
  if(!panel||panel.dataset.v3Grouped)return;
  panel.dataset.v3Grouped='yes';
  const groups=S.assessment?.offering?.rubric?.groups||[];
  const items=S.assessment?.evaluation?.items||[];
  const headingNodes=[...panel.querySelectorAll('.rubric-group-heading')];
  if(!headingNodes.length)return;
  if(!S.v3OpenChapters)S.v3OpenChapters=new Set(['0']);
  let chapters=[];
  headingNodes.forEach((heading,index)=>{
    const g=groups[index];
    const gItems=(S.assessment.offering.rubric.items||[]).filter(i=>i.group===g?.id);
    const reviewed=gItems.reduce((n,it)=>n+(items.find(x=>x.id===String(it.id))?.reviewed?1:0),0);
    const title=heading.querySelector('strong')?.textContent||`องค์ประกอบที่ ${index+1}`;
    const detail=document.createElement('details');detail.className='rubric-chapter';detail.dataset.chapter=String(index);
    if(S.v3OpenChapters.has(String(index)))detail.open=true;
    const summary=document.createElement('summary');
    summary.innerHTML=`<strong>${E(title)}</strong><span class="chapter-progress">${reviewed}/${gItems.length} ตรวจครบ</span><span class="chapter-meta">เต็ม ${N(g?.max||0)} คะแนน</span>`;
    heading.replaceWith(detail);detail.append(summary);
    let next=detail.nextElementSibling;
    while(next&&next.classList.contains('rubric-item')){
      const after=next.nextElementSibling;detail.append(next);next=after;
    }
    detail.addEventListener('toggle',()=>{
      if(detail.open)S.v3OpenChapters.add(String(index));else S.v3OpenChapters.delete(String(index));
    });
    chapters.push(detail);
  });
  const reviewed=items.filter(x=>x.reviewed).length,total=items.length;
  const tool=document.createElement('div');tool.className='assessment-tools';
  const state=isStudent()?'เลือกหมวดแล้วใส่ลิงก์หลักฐานในข้อที่เกี่ยวข้อง':'เลือกหมวดเพื่อดูตัวบ่งชี้และตรวจหลักฐาน';
  tool.innerHTML=`<p><b>Rubric ${groups.length} หมวด · ${total} เกณฑ์ย่อย</b><br>${E(state)}</p><button type="button" class="btn small soft" id="v3Expand">ขยายทั้งหมด</button><button type="button" class="btn small" id="v3Collapse">ย่อทั้งหมด</button>${!isStudent()&&reviewed<total?'<button type="button" class="btn small primary" id="v3Next">ไปเกณฑ์ที่ยังไม่ตรวจ →</button>':''}`;
  panel.prepend(tool);
  document.getElementById('v3Expand').addEventListener('click',()=>chapters.forEach((d,i)=>{d.open=true;S.v3OpenChapters.add(String(i))}));
  document.getElementById('v3Collapse').addEventListener('click',()=>chapters.forEach((d,i)=>{d.open=false;S.v3OpenChapters.delete(String(i))}));
  document.getElementById('v3Next')?.addEventListener('click',()=>{
    const pending=items.find(i=>!i.reviewed);
    if(!pending)return;
    const element=[...view.querySelectorAll('.rubric-item')].find(n=>n.dataset.item===pending.id);
    if(!element)return;
    const parent=element.closest('details');
    if(parent){parent.open=true;S.v3OpenChapters.add(parent.dataset.chapter)}
    element.scrollIntoView({behavior:'smooth',block:'center'});
    element.querySelector('[data-check]')?.focus({preventScroll:true});
  });
  // Anchor each section to support sharing visual location in print and keyboard navigation.
  view.querySelectorAll('.rubric-item').forEach(node=>node.id='item-'+node.dataset.item.replace(/[^a-zA-Z0-9-]/g,'-'));
}
function renderGuide(){
  const view=document.getElementById('view-guide');if(!view)return;
  const cards=isAdmin()?[
    ['01','ตั้งภาคเรียน รายวิชา และเกณฑ์','สร้างภาคเรียน เปิดรายวิชาได้หลายวิชาต่อภาคเรียน เลือกแม่แบบ Rubric ที่รวม 100 คะแนน และตั้งช่วงเกรดของแต่ละวิชาให้ตรงระเบียบมหาวิทยาลัย','admin','ตั้งค่า'],
    ['02','นำเข้าข้อมูลรายชื่อ','นำเข้าไฟล์ Excel / CSV เพื่อสร้างบัญชีนักศึกษา อาจารย์นิเทศ และสายนิเทศ แล้วตรวจตำแหน่งโรงเรียน','import','นำเข้าข้อมูล'],
    ['03','ติดตามความคืบหน้าและรายงาน','ดูว่าใครยังไม่ตรวจครบ และดาวน์โหลด PDF / CSV สำหรับการประชุมหรือสรุปผลภาคเรียน','students','ดูสถานะ']
  ]:isTeacher()?[
    ['01','เลือกรายชื่อนักศึกษา','เลือกนักศึกษาของสายนิเทศที่ได้รับมอบหมาย ระบบจะไม่แสดงข้อมูลของอาจารย์ท่านอื่น','students','เปิดรายชื่อ'],
    ['02','ตรวจหลักฐานตามเกณฑ์','เปิดหมวดที่ต้องการ อ่านตัวบ่งชี้ของแต่ละเกณฑ์ และเปิดลิงก์หลักฐานก่อนทำเครื่องหมายข้อที่ผ่าน','assessment','เริ่มประเมิน'],
    ['03','ยืนยันคะแนนและออกรายงาน','กด “ยืนยันผล” รายเกณฑ์หรือ “ยืนยันผลทั้งคน” ให้ครบทุกเกณฑ์ ระบบจึงสรุปเกรดทางการ และสามารถกด PDF เก็บหลักฐานได้','assessment','หน้าประเมิน']
  ]:[
    ['01','ตรวจสอบข้อมูลสายนิเทศ','ดูชื่อโรงเรียน อาจารย์นิเทศ และพื้นที่รับผิดชอบเพื่อเตรียมส่งงานให้ถูกต้อง','overview','ข้อมูลของฉัน'],
    ['02','อ่านเกณฑ์ก่อนส่งงาน','ศึกษาองค์ประกอบ เกณฑ์ย่อย และตัวบ่งชี้ของรายวิชา (รวม 100 คะแนน) เพื่อทราบว่าต้องมีหลักฐานอะไรบ้าง','assessment','ดูเกณฑ์'],
    ['03','ส่งลิงก์หลักฐานทีละรายการ','วางลิงก์ที่อาจารย์เข้าถึงได้ พร้อมคำอธิบาย ไม่ควรเปิดเผยข้อมูลนักเรียนที่ไม่เกี่ยวข้อง','assessment','ส่งหลักฐาน']
  ];
  const faq=[
    ['คะแนนจะออกเมื่อใด','เกรดเป็นผลทางการเมื่ออาจารย์กด “ยืนยันผล” ครบทุกเกณฑ์ย่อยของรายวิชา ระหว่างนั้นอาจารย์เห็นคะแนนและเกรดชั่วคราว นักศึกษาไม่เห็นผลชั่วคราว'],
    ['เริ่มภาคเรียนใหม่ต้องทำอย่างไร','ผู้ดูแลสร้างภาคเรียนใหม่ แล้วเลือกคัดลอกรายวิชา Rubric ช่วงเกรด และโครงสร้างสายนิเทศจากภาคเรียนก่อนได้ โดยคะแนนเก่าจะยังอยู่กับภาคเรียนเดิม ไม่ยกยอดคะแนนไปเทอมใหม่'],
    ['ภาคเรียนเดียวมีหลายรายวิชาได้หรือไม่','ได้ แต่ละรายวิชามี Rubric ช่วงเกรด สายนิเทศ รายชื่อ และคะแนนแยกจากกัน เลือกสลับรายวิชาได้จากตัวเลือกมุมขวาบน นักศึกษาและอาจารย์จะเห็นเฉพาะรายวิชาที่ตนเกี่ยวข้อง'],
    ['ระยะทาง 130 กิโลเมตรตรวจอย่างไร','หมุดและวงบนแผนที่ใช้ระยะเส้นตรงเพื่อให้เห็นพื้นที่เท่านั้น การตัดสินระยะทางต้องใช้ค่าระยะทางตามถนนที่ตรวจสอบและบันทึกไว้'],
    ['ส่งหลักฐานให้ปลอดภัยอย่างไร','แนบลิงก์จากพื้นที่จัดเก็บที่อาจารย์เปิดได้ หลีกเลี่ยงการตั้งค่าเป็นสาธารณะหากมีข้อมูลส่วนบุคคลของผู้เรียน'],
    ['ถ้าลิงก์หลักฐานเปลี่ยนหลังตรวจแล้ว','เมื่อผู้เรียนแก้หลักฐานที่ตรวจแล้ว สถานะ “ตรวจครบ” ของเกณฑ์นั้นจะถูกเปิดให้ตรวจซ้ำ เพื่อป้องกันคะแนนอ้างอิงหลักฐานเก่า'],
  ];
  view.innerHTML=`<section class="guide-hero"><div class="eyebrow" style="color:#9af3dc">GETTING STARTED / MATHSCOPE</div><h2>ทุกขั้นตอนมีเหตุผล ทุกคะแนนมีหลักฐาน</h2><p>คู่มือเฉพาะบทบาท ${E(roleName[S.me.user.role])} — เริ่มจากงานสำคัญ 3 ขั้นตอน แล้วกลับมาดูแนวปฏิบัติได้ทุกเมื่อ</p></section><div class="guide-grid">${cards.map(c=>`<article class="guide-card"><div class="step-num">${c[0]}</div><strong>${E(c[1])}</strong><p>${E(c[2])}</p><button type="button" class="btn small ${c[0]==='01'?'primary':'soft'}" data-guide-view="${E(c[3])}">${E(c[4])} →</button></article>`).join('')}</div><div class="section-head" style="margin-top:30px"><div><div class="eyebrow">HELP CENTER</div><h2>คำถามที่พบบ่อย</h2><p>ข้อควรทราบสำหรับการประเมินที่โปร่งใสและเป็นธรรม</p></div></div><div class="guide-faq">${faq.map(x=>`<details><summary>${E(x[0])}</summary><p>${E(x[1])}</p></details>`).join('')}</div>`;
  view.querySelectorAll('[data-guide-view]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.guideView)));
}
function enhanceViewV3(){
  if(!S.me||S.me.user.must_change)return;
  if(S.view==='overview')enhanceOverviewV3();
  if(S.view==='assessment')prepareRubricV3();
  if(S.view==='students'){
    document.getElementById('studentSearch')?.setAttribute('aria-label','ค้นหานักศึกษา');
    document.getElementById('studentTrack')?.setAttribute('aria-label','กรองตามสายนิเทศ');
    document.getElementById('studentStatus')?.setAttribute('aria-label','กรองตามสถานะการประเมิน');
  }
  if(S.view==='map'){
    document.getElementById('mapSearch')?.setAttribute('aria-label','ค้นหาโรงเรียนบนแผนที่');
    document.getElementById('mapTeacher')?.setAttribute('aria-label','กรองแผนที่ตามอาจารย์');
    document.getElementById('mapProvince')?.setAttribute('aria-label','กรองแผนที่ตามจังหวัด');
  }
}
// Progressive enhancements to pre-existing controls.
(function initV3(){
  const menu=document.getElementById('mobileMenuBtn');
  menu?.addEventListener('click',()=>document.body.classList.contains('menu-open')?closeMobileMenu():openMobileMenu());
  document.getElementById('mobileScrim')?.addEventListener('click',closeMobileMenu);
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMobileMenu()});
  document.getElementById('toggleLoginPass')?.addEventListener('click',e=>{
    const input=document.getElementById('loginPass');const show=input.type==='password';
    input.type=show?'text':'password';e.currentTarget.textContent=show?'ซ่อน':'แสดง';
    e.currentTarget.setAttribute('aria-pressed',String(show));e.currentTarget.setAttribute('aria-label',show?'ซ่อนรหัสผ่าน':'แสดงรหัสผ่าน');
  });
})();
