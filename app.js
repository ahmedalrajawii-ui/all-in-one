'use strict';
const LOCAL = ['localhost','127.0.0.1'].includes(location.hostname);
const API = LOCAL ? '/api' : window.CLOUD_API;
const $ = s => document.querySelector(s);
const app = $('#app'), layer = $('#layer'), navBar = $('#bar');
const uid = () => crypto.randomUUID();
const S = {rows:new Map(), pending:new Set(), cursor:0};
let token = null, info = {};
try { token = localStorage.getItem('token'); } catch {}

/* ---------- helpers ---------- */
function h(tag, props, ...kids){
  const e = document.createElement(tag);
  for (const [k,v] of Object.entries(props||{})){
    if (v==null||v===false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k==='class') e.className = v;
    else if (k==='value') e.value = v;
    else e.setAttribute(k, v===true?'':v);
  }
  for (const k of kids.flat()) if (k!=null&&k!==false) e.append(k);
  return e;
}
let tt; const toast = m => { const t=$('#toast'); t.textContent=m; t.className='on'; clearTimeout(tt); tt=setTimeout(()=>t.className='',2600); };
const httpUrl = u => { try { const x=new URL(/^[a-z]+:\/\//i.test(u)?u:'https://'+u); return /^https?:$/.test(x.protocol)&&x.hostname.includes('.')?x.href:null } catch { return null } };
const ICON={plus:'M12 5v14M5 12h14',back:'M4 12h16M14 6l6 6-6 6',home:'M4 11l8-7 8 7v9h-5v-6H9v6H4z',edit:'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',trash:'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',archive:'M4 5h16v4H4zM5.5 9v10h13V9M10 13h4',restore:'M5 12a7 7 0 107-7H7M10 2L7 5l3 3',gear:'M4 8h8M18 8h2M4 16h2M12 16h8M15 5.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM9 13.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z'};
const icon = n => { const d=h('span'); d.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="'+ICON[n]+'"/></svg>'; return d.firstChild; };
const copy = async t => { try { await navigator.clipboard.writeText(t); toast('تم النسخ'); } catch { toast('حدّد النص وانسخه يدويًا'); } };

/* ---------- storage on this device ---------- */
const idb = new Promise((ok)=>{ try{ const r=indexedDB.open('all-in-one',1); r.onupgradeneeded=()=>r.result.createObjectStore('kv'); r.onsuccess=()=>ok(r.result); r.onerror=()=>ok(null);}catch{ok(null)} });
const kv = async (mode,fn) => { const d=await idb; if(!d) return; return new Promise(ok=>{ const q=fn(d.transaction('kv',mode).objectStore('kv')); q.onsuccess=()=>ok(q.result); q.onerror=()=>ok(); }); };
const kget = k => kv('readonly',s=>s.get(k)), kset=(k,v)=>kv('readwrite',s=>s.put(v,k)), kdel=k=>kv('readwrite',s=>s.delete(k));
let st; const persist = () => { clearTimeout(st); st=setTimeout(persistNow,250); };
const persistNow = () => token && kset('state',{rows:[...S.rows.values()],pending:[...S.pending],cursor:S.cursor});

/* ---------- api + sync ---------- */
async function api(path, body, opt={}){
  const r = await fetch(API+path,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body||{}),...opt});
  const j = await r.json().catch(()=>({}));
  if (r.status===401 && path!=='/login'){ await signOut(); throw new Error('سجّل دخولك من جديد'); }
  if (!r.ok) throw new Error(j.error||'تعذّر الاتصال');
  return j;
}
async function signOut(){ token=null; try{localStorage.removeItem('token')}catch{} S.rows.clear(); S.pending.clear(); S.cursor=0; await kdel('state'); draft=null; if(layer.childElementCount) closeDlg(); history.replaceState({d:0},'',location.pathname+location.search); render(false,'fade'); }
let busy=false, again=false;
async function sync(){
  if(!token) return; if(busy){again=true;return} busy=true;
  try{
    let more=true, changed=false;
    while(more && token){
      const sent=[], sizes=[0]; for(const id of S.pending){ const r=S.rows.get(id); if(!r) continue; sizes[0]+=JSON.stringify(r).length; if(sent.length&&(sizes[0]>1.5e6||sent.length>=100)) break; sent.push(r); }
      const j = await api('/sync',{since:S.cursor,rows:sent});
      for(const r of sent) if(S.rows.get(r.id)===r) S.pending.delete(r.id);
      for(const r of j.rows){ const m=S.rows.get(r.id); if(!m||r.updated_at>m.updated_at){ S.rows.set(r.id,r); S.pending.delete(r.id); changed=true; } }
      S.cursor=j.cursor; if(j.info){ if(location.hash==='#/settings'&&(info.cloud!==j.info.cloud||info.online!==j.info.online)) changed=true; info={...info,...j.info}; } more=j.more||S.pending.size>0;
    }
    persist(); syncedFonts(); if(changed) refresh();
  }catch(e){ if(e.name!=='TypeError') console.warn(e); }
  busy=false; if(again){again=false;sync()}
}
function put(kind,data,{id=uid(),parent=null,deleted=false}={}){
  const old=S.rows.get(id);
  const r={id,kind,parent:old?old.parent:parent,data,deleted,updated_at:Math.max(Date.now(),old?old.updated_at+1:0)};
  S.rows.set(id,r); S.pending.add(id); persist(); setTimeout(sync,150); return r;
}
const edit=(r,data)=>put(r.kind,{...S.rows.get(r.id).data,...data},{id:r.id});
function del(r){ for(const c of kids(r.id)) del(c); put(r.kind,{...(r.data.file?{file:r.data.file}:{})},{id:r.id,deleted:true}); }
const all=(kind,parent=null)=>[...S.rows.values()].filter(r=>r.kind===kind&&!r.deleted&&(r.parent||null)===parent).sort((a,b)=>(a.data.at||0)-(b.data.at||0));
const kids=id=>[...S.rows.values()].filter(r=>r.parent===id&&!r.deleted);
const live=(id,kind)=>{const r=S.rows.get(id);return r&&!r.deleted&&r.kind===kind?r:null};

/* ---------- muse ---------- */
// محادثة Muse ما لها رقم ولا رابط: ننسخ الرسالة ونفتح واتساب باختيار المحادثة
const museBtn=(label,text,cls='btn')=>h('button',{class:cls,type:'button',onclick:async()=>{
  const phone=/Android|iPhone|iPad/i.test(navigator.userAgent); if(layer.childElementCount) closeDlg();
  let copied=true; const c=navigator.clipboard?.writeText(text).catch(()=>{copied=false});
  if(phone){ await Promise.race([c,new Promise(ok=>setTimeout(ok,300))]); toast(copied?'اختر محادثة Muse. الرسالة منسوخة':'اختر محادثة Muse'); location.href='whatsapp://send?text='+encodeURIComponent(text); }
  else { window.open('https://web.whatsapp.com/','_blank','noopener'); await c; toast('الرسالة منسوخة. الصقها في محادثة Muse'); }
}},label);

/* ---------- scrolling by hand ---------- */
function dragScroll(el,axis){
  let on=false,p=0,s=0,moved=false; el.classList.add('grab');
  el.addEventListener('pointerdown',e=>{ if(e.pointerType!=='mouse'||e.button||e.target.closest('input,textarea'))return; on=true;moved=false;p=axis==='x'?e.clientX:e.clientY;s=axis==='x'?el.scrollLeft:el.scrollTop; });
  const mv=e=>{ if(!el.isConnected){off();return} if(!on)return; const d=(axis==='x'?e.clientX:e.clientY)-p; if(Math.abs(d)>5){moved=true;el.classList.add('grabbing')} if(moved) el[axis==='x'?'scrollLeft':'scrollTop']=s-d; };
  const up=()=>{ on=false; el.classList.remove('grabbing'); setTimeout(()=>moved=false,0); };
  const off=()=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); };
  addEventListener('pointermove',mv); addEventListener('pointerup',up);
  el.addEventListener('click',e=>{ if(moved){e.preventDefault();e.stopPropagation()} },true);
  el.addEventListener('dragstart',e=>e.preventDefault());
  return el;
}
function scroller(cls,kidsArr,{hand=true}={}){
  const v=h('div',{class:'sv',tabindex:'0'},kidsArr), i=h('i'), rail=h('div',{class:'rail','aria-hidden':'true'},i), box=h('div',{class:'sc '+cls},v,rail);
  const draw=()=>{ const r=v.clientHeight/v.scrollHeight; rail.hidden=r>=.995; if(rail.hidden)return; const H=rail.clientHeight,t=Math.max(40,H*r); i.style.height=t+'px'; i.style.top=(H-t)*(v.scrollTop/(v.scrollHeight-v.clientHeight))+'px'; };
  v.addEventListener('scroll',draw); const ro=new ResizeObserver(draw); ro.observe(v); for(const k of v.children) ro.observe(k);
  const go=e=>{ const b=rail.getBoundingClientRect(),t=i.offsetHeight; v.scrollTop=(e.clientY-b.top-rail._o)/(b.height-t)*(v.scrollHeight-v.clientHeight); };
  rail.addEventListener('pointerdown',e=>{ e.preventDefault(); rail.setPointerCapture(e.pointerId); rail.classList.add('drag'); const b=i.getBoundingClientRect(); rail._o=e.clientY>=b.top&&e.clientY<=b.bottom?e.clientY-b.top:b.height/2; go(e); rail.onpointermove=go; });
  rail.addEventListener('lostpointercapture',()=>{ rail.onpointermove=null; rail.classList.remove('drag'); });
  if(hand) dragScroll(v,'y');
  return box;
}

/* ---------- dialogs ---------- */
let lastFocus, onClose, watcher;
const dim=on=>{ document.body.classList.toggle('blur',on); app.inert=on; navBar.inert=on; };
function dlg(node,closed){
  if(!layer.childElementCount) lastFocus=document.activeElement; onClose=closed; layer.replaceChildren(node); dim(true);
  if(!watcher&&'CloseWatcher' in window) try{ watcher=new CloseWatcher(); watcher.onclose=()=>{watcher=null;closeDlg()}; }catch{} // زر رجوع الجوال يقفل النافذة
  (node.querySelector('[autofocus],input,button')||node).focus();
}
function closeDlg(){
  if(!layer.childElementCount) return; const w=watcher; watcher=null; w&&w.destroy();
  const g=h('div',{class:'layer out','aria-hidden':'true'}); g.inert=true; g.append(...layer.childNodes); document.body.append(g); setTimeout(()=>g.remove(),270);
  dim(false); const f=onClose; onClose=null; f&&f(); lastFocus?.isConnected&&lastFocus.focus({preventScroll:true}); if(stale) refresh();
}
layer.addEventListener('pointerdown',e=>{ if(e.target===layer) closeDlg(); });
addEventListener('keydown',e=>{ if(e.key==='Escape') closeDlg(); });
const box=(title,...k)=>h('div',{class:'dlg',role:'dialog','aria-modal':'true','aria-label':title},h('h2',{},title),...k);
const ask=(title,text,yes,fn)=>dlg(box(title,h('p',{style:'margin-bottom:14px'},text),h('div',{class:'row'},h('button',{class:'btn',onclick:()=>{closeDlg();fn()}},yes),h('button',{class:'btn line',autofocus:true,onclick:closeDlg},'إلغاء'))));

/* ---------- screens ---------- */
// كل صفحة لها صفحة أم وحدة، وزر الجوال وزر الموقع يرجعون لها نفسها
const cur=()=>location.hash.replace(/^#\/?/,'');
const up=p=>{ const [a,b,c]=p.split('/'); if(!p||p==='projects') return null; if(a==='p'&&c) return 'p/'+b; if(a==='i') return c?'i/'+b:S.rows.get(b)?.parent?'p/'+S.rows.get(b).parent:'projects'; return 'projects'; };
const lvl=()=>history.state?.d||0;
const setPath=(p,d,push)=>history[push?'pushState':'replaceState']({d},'','#/'+p);
let shown={p:'',d:0};
function go(p){ const c=cur(); if(p===c) return;
  if(p===up(c)&&lvl()>0) return history.back();
  const push=p==='settings'||up(p)===c; setPath(p,p==='projects'?0:push?lvl()+1:lvl(),push); render(false,'fwd'); }
const goBack=()=>{ if(lvl()>0) history.back(); else { setPath(up(cur())||'projects',0); render(false,'back'); } };
const goHome=()=>{ if(lvl()>0) history.go(-lvl()); else if(cur()!=='projects'){ setPath('projects',0); render(false,'back'); } };
// من القائمة الجانبية: ننتقل لمشروع ثاني والرجوع منه يبقى لصفحة المشاريع
let nextPath=null;
try{ history.scrollRestoration='manual' }catch{}
const jump=p=>{ if(cur()===p) return; openSec={}; const n=lvl()-1; if(n<0) return go(p); if(n>0){ nextPath=p; history.go(-n); } else { setPath(p,1); render(false,'fade'); } };
const wideQ=matchMedia('(min-width:1000px)'), wide=()=>wideQ.matches;
wideQ.addEventListener('change',()=>{ stale=false; if(draft||typing()){ drawBar(app.firstChild); stale=true; } else render(true); });
const leave=fn=>{ if(draft&&draft.dirty()) ask('تجاهل التغييرات؟','ما انحفظت الفكرة للحين.','تجاهل',()=>{draft=null;fn()}); else {draft=null;fn()} };
function boot(){ const c=cur(); if(!token||!c||history.state) return; const l=[]; for(let p=c;p;p=up(p)) l.unshift(p); if(l[0]!=='projects') l.unshift('projects'); l.forEach((p,i)=>setPath(p,i,i>0)); }
addEventListener('popstate',()=>{
  const back=shown;
  if(layer.childElementCount){ setPath(back.p,back.d,true); closeDlg(); return; }
  if(draft&&draft.dirty()&&cur()!==back.p){ setPath(back.p,back.d,true); leave(goBack); return; }
  draft=null; if(nextPath){ setPath(nextPath,lvl()); nextPath=null; return render(false,'fade'); } boot(); render(false,lvl()<back.d?'back':'fwd');
});
const act=(name,ic,fn,on)=>h('button',{type:'button',class:on&&'on','aria-current':on&&'page',onclick:fn},icon(ic),h('span',{},name));
function drawBar(page){ const c=cur(); navBar.hidden=page.classList.contains('enter'); document.body.classList.toggle('nav',!navBar.hidden); if(navBar.hidden) return navBar.replaceChildren();
  if(wide()) return drawSide(c);
  navBar.replaceChildren(h('nav',{'aria-label':'التنقل'},up(c)&&act('رجوع','back',()=>leave(goBack)),act('الرئيسية','home',()=>leave(goHome),c==='projects'),page._acts||[],act('الإعدادات','gear',()=>leave(()=>go('settings')),c==='settings'))); }
/* ---------- laptop layout ---------- */
function projectOf(c){ const [a,b]=c.split('/'); return a==='p'?b:a==='i'?S.rows.get(b)?.parent:null; }
function drawSide(c){ const on=projectOf(c), top=navBar.querySelector('.slist')?.scrollTop||0;
  navBar.replaceChildren(h('nav',{class:'side','aria-label':'التنقل'},
    h('div',{class:'logo'},h('b',{},'الكل'),h('span',{},'في واحد')),
    act('الرئيسية','home',()=>leave(goHome),c==='projects'),
    h('div',{class:'shead'},h('span',{},'المشاريع'),h('button',{type:'button',class:'rm','aria-label':'إضافة مشروع جديد',title:'إضافة مشروع جديد',onclick:()=>leave(choose)},icon('plus'))),
    h('div',{class:'slist'},all('project').map(p=>h('button',{type:'button',class:on===p.id&&'on','aria-current':on===p.id&&'page',onclick:()=>c==='p/'+p.id?0:leave(()=>up(c)==='p/'+p.id&&lvl()>1?goBack():jump('p/'+p.id))},h('span',{},p.data.name)))),
    act('الإعدادات','gear',()=>leave(()=>go('settings')),c==='settings')));
  navBar.querySelector('.slist').scrollTop=top; }
function topBar(page){ const c=cur(); if(!up(c)) return; const pid=projectOf(c), pr=pid&&S.rows.get(pid), crumbs=[['المشاريع','projects']]; if(pr&&c!=='p/'+pid) crumbs.push([pr.data.name,'p/'+pid]);
  page.prepend(h('div',{class:'top'},h('button',{type:'button',class:'back',onclick:()=>leave(goBack)},icon('back'),h('span',{},'رجوع')),h('div',{class:'crumbs'},crumbs.map(x=>x[0]).join(' / ')),h('div',{class:'tacts'},page._acts||[]))); }
let opened=null, openSec={}, stale=false, draft=null, urls=new Set();
const typing=()=>{ const a=document.activeElement; return a&&/INPUT|TEXTAREA/.test(a.tagName)&&(a.value||a.dataset.hold); };
let calm=0; // ما نعيد الرسم وسط الحركة
function refresh(){ const w=calm-Date.now(); if(w>0){ setTimeout(refresh,w+20); return; } if(layer.childElementCount||typing()||draft){stale=true;return} render(true); }
addEventListener('focusout',()=>setTimeout(()=>{ if(stale&&!layer.childElementCount&&!typing()&&!draft) render(true) },300));

function render(keep,anim){
  stale=false;
  const tops=keep?[...document.querySelectorAll('.sv,.refs')].map(e=>[e.scrollTop,e.scrollLeft]):[]; const y=scrollY;
  let [a,b,c]=cur().split('/');
  if(token&&((a==='p'&&!live(b,'project'))||(a==='i'&&!live(b,'idea')))&&S.cursor){ setPath('projects',0); a='projects'; }
  let page;
  if(!token||!a) page=enter();
  else if(a==='p'&&live(b,'project')) page=c==='new'?ideaForm(b):project(live(b,'project'));
  else if(a==='i'&&live(b,'idea')) page=c==='edit'?ideaForm(live(b,'idea').parent,live(b,'idea')):idea(live(b,'idea'));
  else if(a==='settings') page=settingsPage();
  else page=projects();
  if(!page.classList.contains('edit')) draft=null;
  if(anim){ page.classList.add('in-'+anim); calm=Date.now()+480; }
  if(wide()&&!page.classList.contains('enter')) topBar(page);
  app.replaceChildren(page); drawBar(page); shown={p:cur(),d:lvl()}; opened=null;
  if(keep){ document.querySelectorAll('.sv,.refs').forEach((e,i)=>{ if(tops[i]){e.scrollTop=tops[i][0];e.scrollLeft=tops[i][1]} }); scrollTo(0,y); } else scrollTo(0,0);
}

const enterIn=()=>{ setPath('projects',0); render(false,'fwd'); };
function enter(){
  const first=LOCAL&&info.setup;
  const logo=h('div',{class:'logo'},h('b',{},'الكل'),h('span',{},'في واحد'));
  const btn=h('button',{class:'pill'},'دخول'), err=h('div',{class:'err',role:'alert'});
  const f=h('form',{},logo,btn);
  let inp,inp2;
  f.addEventListener('submit',async e=>{
    e.preventDefault();
    if(token){ enterIn(); return; }
    if(!inp){
      inp=h('input',{type:'password',autocomplete:first?'new-password':'current-password',placeholder:first?'اختر كلمة مرور (8 أحرف أو أكثر)':'كلمة المرور','aria-label':'كلمة المرور'});
      if(first) inp2=h('input',{type:'password',autocomplete:'new-password',placeholder:'أعد كتابتها','aria-label':'أعد كتابة كلمة المرور'});
      btn.before(inp); inp2&&btn.before(inp2); f.append(err); btn.classList.add('on'); inp.focus(); return;
    }
    err.textContent='';
    if(first){ if(inp.value.length<8){err.textContent='كلمة المرور أقصر من 8 أحرف';return} if(inp.value!==inp2.value){err.textContent='الكلمتان غير متطابقتين';return} }
    btn.disabled=true;
    try{
      const j=await api(first?'/setup':'/login',{password:inp.value});
      token=j.token; info.setup=false; try{localStorage.setItem('token',token)}catch{}
      await sync(); enterIn();
    }catch(x){ err.textContent=x.name==='TypeError'?'تعذّر الاتصال. تأكد من الإنترنت وحاول مرة ثانية':x.message; btn.disabled=false; }
  });
  return h('main',{class:'page enter'},f);
}

function card(p){ const open=all('todo',p.id).filter(r=>!r.data.done).length, last=all('update',p.id).pop(), ideas=all('idea',p.id).length, l=(p.data.links||[]).filter(x=>linkUrl(x.u));
  const n=(k,one,two,few,many)=>k===1?one:k===2?two:k<=10?k+' '+few:k+' '+many;
  return h('article',{class:'card'},h('button',{type:'button',class:'cname',onclick:()=>{openSec={};go('p/'+p.id)}},p.data.name),p.data.brief&&h('p',{},p.data.brief),
    l.length>0&&h('div',{class:'links'},l.map(x=>h('a',{class:'lk sm',href:linkUrl(x.u),target:'_blank',rel:'noopener noreferrer','aria-label':(LINK_NAMES[x.i]||'رابط')+': '+shortUrl(x.u),title:shortUrl(x.u)},linkIcon(x)))),
    h('div',{class:'meta'},h('span',{},open?n(open,'مهمة باقية','مهمتان باقيتان','مهام باقية','مهمة باقية'):'ما فيه مهام باقية'),ideas>0&&h('span',{},n(ideas,'فكرة','فكرتان','أفكار','فكرة')),last&&h('span',{},'آخر تحديث '+day(last.data.at)))); }
function projects(){
  const ps=all('project');
  if(wide()) return h('main',{class:'page home'},h('div',{class:'htop'},h('h1',{},'المشاريع'),h('button',{class:'btn',onclick:choose},'إضافة مشروع جديد')),
    ps.length?h('div',{class:'cards'},ps.map(card)):h('p',{class:'empty'},'ما فيه مشاريع للحين. أضف أول مشروع من الزر فوق.'));
  return h('main',{class:'page projects'},
    h('h1',{},'المشاريع'),
    scroller('plist',ps.length?ps.map(p=>h('button',{class:'pill',onclick:()=>{openSec={};go('p/'+p.id)}},p.data.name)):[h('p',{class:'empty'},'ما فيه مشاريع للحين. أضف أول مشروع من الزر تحت.')]),
    h('button',{class:'btn addp',onclick:choose},'إضافة مشروع جديد'));
}
function choose(){
  dlg(box('اختر',h('div',{class:'row'},
    h('button',{class:'btn',autofocus:true,onclick:()=>projectForm()},'يدويًا'),
    museBtn('Muse','أبي أضيف مشروع جديد في لوحة «الكل في واحد». اسألني عن اسم المشروع ونبذته، ثم أضفه.'))));
}
function projectForm(p){
  const n=h('input',{value:p?p.data.name:'',maxlength:'80',id:'pn',required:true}), b=h('textarea',{rows:'4',id:'pb',value:p?p.data.brief||'':''});
  dlg(box(p?'تعديل المشروع':'مشروع جديد',h('form',{onsubmit:e=>{ e.preventDefault(); if(!n.value.trim())return n.focus(); const d={name:n.value.trim(),brief:b.value.trim()}; const r=p?edit(p,d):put('project',{...d,at:Date.now()}); closeDlg(); if(p) render(true); else {openSec={};go('p/'+r.id)} }},
    h('div',{},h('label',{for:'pn'},'اسم المشروع'),n),h('div',{},h('label',{for:'pb'},'نبذة عن المشروع'),b),
    h('div',{class:'row'},h('button',{class:'btn'},'حفظ'),h('button',{class:'btn line',type:'button',onclick:closeDlg},'إلغاء')))));
}

const day=t=>new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{day:'numeric',month:'long',...(new Date(t).getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})}).format(t);
function quick(kind,p,ph){
  const i=h('input',{placeholder:ph,'aria-label':ph,maxlength:'1000'});
  return h('form',{class:'quick q-'+kind,onsubmit:e=>{ e.preventDefault(); const v=i.value.trim(); if(!v)return; put(kind,{text:v,at:Date.now(),by:'me'},{parent:p.id}); render(true); document.querySelector('.q-'+kind+' input')?.focus({preventScroll:true}); }},i,h('button',{class:'btn'},'إضافة'));
}
const iconBtn=(ic,name,r,fn)=>h('button',{type:'button',class:'rm','aria-label':name+': '+(r.data.text||'').slice(0,40),title:name,onclick:fn},icon(ic));
const rm=r=>iconBtn('trash','حذف',r,()=>ask('حذف',r.data.text,'حذف',()=>{del(r);render(true)}));
function foldAway(btn,hold){ const li=btn.closest('li'), H=li.offsetHeight; li.inert=true; calm=Date.now()+hold+420;
  setTimeout(()=>{ li.style.overflow='hidden'; li.animate([{height:H+'px',opacity:1},{height:0,opacity:0,paddingBlock:0}],{duration:360,easing:'ease-in-out',fill:'forwards'}); },hold); setTimeout(refresh,hold+430); }
function editText(r,title){ const t=h('textarea',{rows:'5',maxlength:'1000','aria-label':title,value:r.data.text});
  dlg(box(title,h('form',{onsubmit:e=>{ e.preventDefault(); const v=t.value.trim(); if(!v) return t.focus(); closeDlg(); if(v!==S.rows.get(r.id).data.text) edit(r,{text:v}); render(true); }},t,h('div',{class:'row'},h('button',{class:'btn'},'حفظ'),h('button',{class:'btn line',type:'button',onclick:closeDlg},'إلغاء'))))); t.focus(); t.setSelectionRange(t.value.length,t.value.length); }
const more=(k,n,hide)=>n>0&&h('button',{type:'button',class:'more','aria-expanded':String(!!openSec['all_'+k]),onclick:()=>{openSec['all_'+k]=!openSec['all_'+k];render(true)}},openSec['all_'+k]?hide:'عرض الكل ('+n+')');
const none=t=>h('p',{class:'empty',style:'text-align:start'},t);
function updates(p){
  const l=all('update',p.id).reverse(), on=l.filter(r=>!r.data.arch), old=l.filter(r=>r.data.arch);
  const row=r=>h('li',{class:r.data.arch&&'arch'},h('span',{class:'d'}),h('span',{class:'x'},r.data.text,h('small',{},day(r.data.at)+(r.data.by==='muse'?' · Muse':'')+(r.data.arch?' · مؤرشف':''))),
    r.data.arch?[iconBtn('restore','استرجاع',r,()=>{edit(r,{arch:false});render(true)}),rm(r)]:iconBtn('archive','أرشفة',r,e=>{ edit(r,{arch:true}); openSec.all_u?render(true):foldAway(e.currentTarget,0); toast('انتقل إلى الأرشيف'); }));
  const show=openSec.all_u?[...on,...old]:on;
  return [show.length?h('ul',{},show.map(row)):none(old.length?'كل التحديثات مؤرشفة.':'ما فيه تحديثات للحين.'),more('u',old.length,'إخفاء المؤرشف'),quick('update',p,'اكتب تحديثًا')];
}
function todos(p){
  const l=all('todo',p.id), on=l.filter(r=>!r.data.done), ok=l.filter(r=>r.data.done).reverse();
  const row=r=>{ const d=!!r.data.done; const f=e=>{ const li=e.currentTarget.closest('li'); edit(r,{done:!d}); if(d||openSec.all_t) return render(true); li.classList.add('done'); foldAway(li.firstChild,650); toast('تمت المهمة'); };
    return h('li',{class:d&&'done'},h('button',{class:'d',role:'checkbox','aria-checked':String(d),'aria-label':'تم: '+r.data.text,onclick:f}),h('button',{class:'x',tabindex:'-1',onclick:f},r.data.text),iconBtn('edit','تعديل',r,()=>editText(r,'تعديل المهمة')),rm(r)); };
  const show=openSec.all_t?[...on,...ok]:on;
  return [show.length?h('ul',{},show.map(row)):none(ok.length?'ما باقي شي، كل المهام منجزة.':'ما فيه شي مطلوب للحين.'),more('t',ok.length,'إخفاء المنجز'),quick('todo',p,'اكتب مهمة'),museBtn('إضافة عن طريق Muse','أضف مهمة إلى قائمة المطلوب عمله في مشروع «'+p.data.name+'» في لوحة «الكل في واحد»: ','btn muse')];
}
// بطاقة وحدة مفتوحة فقط: فتح الثانية يقفل السابقة
function toggleSec(k){ const cols=()=>getComputedStyle($('.secs')).gridTemplateColumns, a=cols(); openSec.k=opened=openSec.k===k?null:k; render(true); const b=cols();
  if(a!==b&&a.split(' ').length===b.split(' ').length&&!matchMedia('(prefers-reduced-motion:reduce)').matches) $('.secs').animate([{gridTemplateColumns:a},{gridTemplateColumns:b}],{duration:420,easing:'cubic-bezier(.25,.6,.25,1)'});
  $('.s-'+k+'>.t').focus({preventScroll:true}); calm=Date.now()+440; }
function project(p){
  const sec=(k,t,fn)=>{ const o=openSec.k===k; return h('section',{class:'sec s-'+k+(o?' open':'')},h('button',{class:'t','aria-expanded':String(o),onclick:()=>toggleSec(k)},t),h('div',{class:'box'},o&&h('div',{class:'in'+(opened===k?' grow':'')},fn()))); };
  return Object.assign(h('main',{class:'page proj'},
    h('header',{class:'head'},h('h1',{},p.data.name),p.data.brief&&h('p',{class:'brief'},p.data.brief),linkRow(p)),
    h('div',{class:'secs'+(openSec.k?' o-'+openSec.k:'')},sec('u','التحديثات',()=>updates(p)),
    sec('t','المطلوب عمله',()=>todos(p)),
    sec('i','أفكار عن المشروع',()=>{ const l=all('idea',p.id); return [scroller('ibox',[l.length?h('div',{class:'igrid'},l.map(r=>h('button',{class:'idea',onclick:()=>go('i/'+r.id)},h('span',{},r.data.title)))):h('p',{class:'empty'},'ما فيه أفكار للحين.')]),h('button',{class:'btn',onclick:()=>go('p/'+p.id+'/new')},'إضافة فكرة')]; }))),
    {_acts:[act('تعديل','edit',()=>projectForm(p)),act('حذف','trash',()=>ask('حذف المشروع','ينحذف «'+p.data.name+'» مع تحديثاته ومهامه وأفكاره من كل أجهزتك.','حذف',()=>{del(p);goBack()}))]});
}

/* ---------- project links ---------- */
const LINK_NAMES={globe:'موقع',cursor:'نظام أو تطبيق',facebook:'فيسبوك',instagram:'إنستقرام',x:'إكس',tiktok:'تيك توك',youtube:'يوتيوب',snapchat:'سناب شات',linkedin:'لينكدإن',whatsapp:'واتساب',telegram:'تيليجرام',threads:'ثريدز',pinterest:'بنترست',messenger:'ماسنجر',discord:'ديسكورد',twitch:'تويتش',mail:'بريد',phone:'جوال',pin:'موقع على الخريطة',person:'حساب شخصي',home:'رئيسية'};
const linkUrl=v=>{ v=v.trim(); if(/^mailto:[^\s@]+@[^\s@]+$|^tel:\+?[\d-]{5,}$/i.test(v)) return v; if(/^[^\s@\/:]+@[^\s@\/]+\.[^\s@\/]+$/.test(v)) return 'mailto:'+v; if(/^\+?[\d\s-]{7,}$/.test(v)) return 'tel:'+v.replace(/[\s-]/g,''); return httpUrl(v); };
function guessIcon(u){ if(!u) return 'globe'; if(u.startsWith('mailto:')) return 'mail'; if(u.startsWith('tel:')) return 'phone'; const x=new URL(u), k=x.hostname.replace(/^(www|m|web|mobile)\./,''), is=(...d)=>d.some(q=>k===q||k.endsWith('.'+q));
  if(is('google.com')&&x.pathname.startsWith('/maps')||is('maps.app.goo.gl')) return 'pin';
  for(const [n,...d] of [['messenger','messenger.com','m.me'],['facebook','facebook.com','fb.com','fb.me'],['instagram','instagram.com'],['x','x.com','twitter.com'],['tiktok','tiktok.com'],['youtube','youtube.com','youtu.be'],['snapchat','snapchat.com'],['linkedin','linkedin.com','lnkd.in'],['whatsapp','whatsapp.com','wa.me'],['telegram','t.me','telegram.me'],['threads','threads.net','threads.com'],['pinterest','pinterest.com','pin.it'],['discord','discord.com','discord.gg'],['twitch','twitch.tv']]) if(is(...d)) return n;
  return 'globe'; }
const linkIcon=l=>{ if(l.img&&/^data:image\/png;base64,/.test(l.img)) return h('img',{src:l.img,alt:''}); const d=h('span'); d.innerHTML='<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="'+(LINK_ICONS[l.i]||LINK_ICONS.globe)+'"/></svg>'; return d.firstChild; };
const showUrl=u=>{ try{ return decodeURI(u) }catch{ return u } };
const shortUrl=u=>showUrl(u).replace(/^(https?:\/\/(www\.)?|mailto:|tel:)/,'').replace(/\/$/,'');
function linkRow(p){ const l=p.data.links||[];
  return h('div',{class:'links'},l.map(x=>linkUrl(x.u)&&h('a',{class:'lk',href:linkUrl(x.u),target:'_blank',rel:'noopener noreferrer','aria-label':(x.img?'رابط':LINK_NAMES[x.i]||'رابط')+': '+shortUrl(x.u),title:shortUrl(x.u)},linkIcon(x))),
    h('button',{type:'button',class:'lk plus','aria-label':l.length?'إضافة رابط أو تعديل الروابط':'إضافة رابط',title:'إضافة رابط',onclick:()=>linksDlg(p.id)},icon('plus'),!l.length&&h('span',{},'إضافة رابط'))); }
function linksDlg(pid,at=-1){
  const l=()=>S.rows.get(pid).data.links||[], save=v=>{ edit(S.rows.get(pid),{links:v}); stale=true; };
  const ed=at>=0?l()[at]:null; let pick=ed?{i:ed.i,img:ed.img}:{i:'globe'}, auto=!ed;
  const u=h('input',{type:'text',inputmode:'url',dir:'ltr',placeholder:'https://',id:'lu',maxlength:'2000',value:ed?showUrl(ed.u):'',oninput:()=>{ msg.textContent=''; if(auto){ pick={i:guessIcon(linkUrl(u.value))}; draw(); } }}), msg=h('p',{class:'err',role:'alert'}), grid=h('div',{class:'pick',role:'group','aria-label':'الأيقونة'});
  const file=h('input',{type:'file',accept:'image/*',hidden:true,onchange:()=>{ const f=file.files[0]; if(!f) return; const o=URL.createObjectURL(f), im=new Image(); im.onload=()=>{ const c=h('canvas'); c.width=c.height=128; const k=Math.max(128/im.naturalWidth,128/im.naturalHeight)||1, w=(im.naturalWidth||128)*k, t=(im.naturalHeight||128)*k; c.getContext('2d').drawImage(im,(128-w)/2,(128-t)/2,w,t); pick={i:'globe',img:c.toDataURL('image/png')}; auto=false; URL.revokeObjectURL(o); draw(); }; im.onerror=()=>{ URL.revokeObjectURL(o); msg.textContent='ما قدرت أفتح هذي الصورة'; }; im.src=o; }});
  const draw=()=>{ grid.replaceChildren(...Object.keys(LINK_NAMES).map(k=>h('button',{type:'button','aria-label':LINK_NAMES[k],title:LINK_NAMES[k],'aria-pressed':String(!pick.img&&pick.i===k),onclick:()=>{pick={i:k};auto=false;draw()}},linkIcon({i:k}))),
    ...(pick.img?[h('button',{type:'button','aria-label':'أيقونتك','aria-pressed':'true'},linkIcon(pick))]:[]),h('button',{type:'button',class:'own','aria-label':'أيقونة من جهازك',title:'أيقونة من جهازك',onclick:()=>file.click()},icon('plus'))); };
  draw();
  const rows=l().length>0&&!ed&&h('ul',{class:'lkl'},l().map((x,i)=>h('li',{},h('span',{class:'lk sm'},linkIcon(x)),h('span',{class:'x',dir:'ltr'},shortUrl(x.u)),iconBtn('edit','تعديل الرابط',{data:{text:shortUrl(x.u)}},()=>linksDlg(pid,i)),iconBtn('trash','حذف الرابط',{data:{text:shortUrl(x.u)}},()=>{ save(l().filter((_,j)=>j!==i)); linksDlg(pid); toast('انحذف الرابط'); }))));
  dlg(box(ed?'تعديل الرابط':'روابط المشروع',rows,h('form',{onsubmit:e=>{ e.preventDefault(); const v=linkUrl(u.value); if(!v){ msg.textContent='اكتب رابط صحيح'; return u.focus(); } const n={u:v,i:pick.i,...(pick.img?{img:pick.img}:{})}; const c=[...l()]; if(!ed&&c.some(x=>x.u===v)){ msg.textContent='هذا الرابط موجود'; return; } if(ed) c[at]=n; else c.push(n); save(c); closeDlg(); toast(ed?'تعدّل الرابط':'انضاف الرابط'); }},
    h('div',{},h('label',{for:'lu'},ed?'الرابط':'رابط جديد'),u),h('div',{},h('label',{},'الأيقونة'),grid),file,msg,h('div',{class:'row'},h('button',{class:'btn'},ed?'حفظ':'إضافة'),h('button',{class:'btn line',type:'button',onclick:closeDlg},'إغلاق')))));
}

/* ---------- references ---------- */
const refCard=(r,kill)=>{ const d=r.data; const pic=h('span',{class:'pic'},d.preview&&/^data:image\//.test(d.preview)?h('img',{src:d.preview,alt:''}):h('span',{},d.type==='video'?'فيديو':d.type==='image'?'صورة':d.host||'موقع'));
  return h('div',{class:'ref'},h(kill?'div':'button',{style:'display:block;width:100%;text-align:start',onclick:kill?null:()=>openRef(r)},pic,h('span',{class:'cap'},d.title||d.host||'')),kill&&h('button',{class:'kill',type:'button','aria-label':'إزالة المرجع '+(d.title||''),onclick:kill},'×')); };
async function openRef(r){
  const d=r.data;
  if(d.type==='url'){ const u=httpUrl(d.url); u&&window.open(u,'_blank','noopener,noreferrer'); return; }
  const slot=h('div',{style:'display:contents'}), msg=h('p',{role:'status'},'جاري الفتح…');
  if(d.preview) slot.append(h('img',{src:d.preview,alt:d.title||''}));
  let alive=true; dlg(h('div',{class:'view'},slot,msg,h('button',{class:'btn',onclick:closeDlg},'إغلاق')),()=>alive=false);
  if(!d.file){ msg.textContent=''; return; }
  for(let n=0;alive&&n<24;n++){
    try{
      const j=await api('/file',{id:r.id}); if(!alive)return;
      if(j.status==='ready'){ const u=new URL(j.url,location.href).href; slot.replaceChildren(d.type==='video'?h('video',{src:u,controls:true,playsinline:true}):h('img',{src:u,alt:d.title||''})); msg.textContent=''; return; }
      if(j.status==='big'){ msg.textContent='هذا الملف أكبر من 50MB، يفتح من اللابتوب فقط.'; return; }
      msg.textContent=j.online?'جاري إحضار الملف الأصلي من اللابتوب…':'هذي معاينة. الملف الأصلي على اللابتوب، ويفتح إذا كان شغّال.'; if(!j.online) return;
    }catch{ msg.textContent='تعذّر الاتصال. هذي معاينة فقط.'; return; }
    await new Promise(ok=>setTimeout(ok,5000));
  }
  if(alive) msg.textContent='اللابتوب ما رد للحين. جرّب بعد شوي.';
}
const shrink=(src,w,hh)=>{ const s=Math.min(1,900/Math.max(w,hh)), c=h('canvas'); c.width=Math.max(1,w*s); c.height=Math.max(1,hh*s); const x=c.getContext('2d'); x.fillStyle='#fff'; x.fillRect(0,0,c.width,c.height); x.drawImage(src,0,0,c.width,c.height); return c.toDataURL('image/jpeg',.78); };
const loadImg=u=>new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(shrink(i,i.naturalWidth,i.naturalHeight));i.onerror=no;i.src=u});
const loadVid=u=>new Promise((ok,no)=>{const v=document.createElement('video');v.muted=true;v.playsInline=true;v.preload='auto';const t=setTimeout(no,8000);v.onloadeddata=()=>{v.currentTime=Math.min(1,(v.duration||2)/3)};v.onseeked=()=>{clearTimeout(t);ok(shrink(v,v.videoWidth,v.videoHeight))};v.onerror=no;v.src=u});
async function upload(id,file){
  if(LOCAL){ const r=await fetch(API+'/upload/'+id,{method:'PUT',headers:{authorization:'Bearer '+token},body:file}); if(!r.ok) throw new Error('ما انحفظ الملف'); return; }
  if(file.size>50*1024*1024) throw new Error('الملف أكبر من 50MB. ارفعه من اللابتوب');
  const j=await api('/upload-url',{id}); const r=await fetch(j.url,{method:'PUT',headers:{'content-type':file.type||'application/octet-stream'},body:file}); if(!r.ok) throw new Error('ما انرفع الملف'); await api('/uploaded',{id});
}
function addRef(done){
  const u=h('input',{type:'text',inputmode:'url',dir:'ltr',placeholder:'https://','aria-label':'رابط الموقع',id:'ru'}), msg=h('p',{class:'err',role:'status'}); let work=false;
  const pick=(type)=>{ const f=h('input',{type:'file',accept:type+'/*',multiple:true,onchange:async()=>{
      if(work)return; work=true;
      for(const file of f.files){ msg.textContent='جاري رفع '+file.name+'…'; const id=uid(), o=URL.createObjectURL(file); let preview=null; try{preview=await(type==='image'?loadImg:loadVid)(o)}catch{} URL.revokeObjectURL(o);
        try{ await upload(id,file); done({id,data:{type,title:file.name,preview,file:{name:file.name,size:file.size,mime:file.type},at:Date.now()}}); }catch(e){ msg.textContent=e.message; work=false; return; } }
      work=false; closeDlg(); }}); f.click(); };
  dlg(box('إضافة مرجع',h('form',{onsubmit:async e=>{ e.preventDefault(); if(work)return; const x=httpUrl(u.value.trim()); if(!x){msg.textContent='اكتب رابط موقع صحيح';return u.focus()} work=true; msg.textContent='جاري التقاط صورة الموقع…';
      const host=new URL(x).hostname.replace(/^www\./,''); let title=host,preview=null; try{ const j=await api('/preview',{url:x}); title=j.title||host; if(j.image) preview=await loadImg(j.image).catch(()=>null); }catch{}
      done({id:uid(),data:{type:'url',url:x,host,title,preview,at:Date.now()}}); closeDlg(); }},
    h('div',{},h('label',{for:'ru'},'رابط موقع'),h('div',{class:'quick',style:'margin:0'},u,h('button',{class:'btn'},'إضافة'))),
    h('div',{class:'row'},h('button',{class:'btn line',type:'button',onclick:()=>pick('image')},'صورة'),h('button',{class:'btn line',type:'button',onclick:()=>pick('video')},'فيديو')),msg)));
}

function idea(r){
  const rs=all('ref',r.id);
  return Object.assign(h('main',{class:'page'},
    h('h1',{class:'ititle'},r.data.title),
    h('div',{class:'two'},scroller('det',[h('div',{},r.data.details||'ما فيه تفاصيل.')],{hand:false}),
    h('section',{},h('h2',{class:'rh'},'المراجع'),
    rs.length?dragScroll(h('div',{class:'refs',tabindex:'0','aria-label':'المراجع'},rs.map(x=>refCard(x))),'x'):h('p',{class:'empty',style:'text-align:start'},'ما فيه مراجع. أضفها من «تعديل».')))),
    {_acts:[act('تعديل','edit',()=>go('i/'+r.id+'/edit')),act('حذف','trash',()=>ask('حذف الفكرة','تنحذف «'+r.data.title+'» مع مراجعها من كل أجهزتك.','حذف',()=>{del(r);goBack()}))]});
}
function ideaForm(pid,r){
  if(!draft||draft.id!==(r?.id||'new'+pid)) draft={id:r?.id||'new'+pid,title:r?.data.title||'',details:r?.data.details||'',add:[],rm:new Set()};
  const D=draft, t=h('input',{class:'ti',placeholder:'عنوان الفكرة','aria-label':'عنوان الفكرة',maxlength:'120',value:D.title,oninput:e=>D.title=e.target.value}), d=h('textarea',{placeholder:'اكتب تفاصيل الفكرة هنا','aria-label':'تفاصيل الفكرة',value:D.details,oninput:e=>D.details=e.target.value});
  const strip=h('div',{class:'refs'});
  const draw=()=>{ const ex=r?all('ref',r.id).filter(x=>!D.rm.has(x.id)):[]; strip.replaceChildren(...ex.map(x=>refCard(x,()=>{D.rm.add(x.id);draw()})),...D.add.map(x=>refCard(x,()=>{D.add=D.add.filter(y=>y!==x);draw()}))); strip.hidden=!strip.childElementCount; };
  draw(); dragScroll(strip,'x');
  D.dirty=()=>!!(D.add.length||D.rm.size||D.title!==(r?.data.title||'')||D.details!==(r?.data.details||''));
  return h('main',{class:'page edit'},
    t,d,strip,
    h('div',{class:'foot'},h('button',{class:'btn',onclick:()=>addRef(x=>{D.add.push(x);draw()})},'إضافة مرجع'),
      h('button',{class:'btn',onclick:()=>{ if(!D.title.trim()){toast('اكتب عنوان الفكرة');return t.focus()} const v={title:D.title.trim(),details:D.details.trim()}; const x=r?edit(r,v):put('idea',{...v,at:Date.now(),by:'me'},{parent:pid});
        for(const id of D.rm) del(S.rows.get(id)); for(const a of D.add) put('ref',a.data,{id:a.id,parent:x.id}); draft=null; openSec.k='i'; if(r) goBack(); else { setPath('i/'+x.id,lvl()); render(false,'fwd'); } }},'حفظ')));
}

/* ---------- night mode ---------- */
const theme=()=>{ try{return localStorage.getItem('theme')||'auto'}catch{return 'auto'} };
const sysDark=matchMedia('(prefers-color-scheme:dark)');
function applyTheme(){ const t=theme(), d=t==='dark'||(t==='auto'&&sysDark.matches); document.documentElement.dataset.theme=d?'dark':'light'; $('meta[name=theme-color]').content=d?'#121212':'#f2f2f2'; }
const setTheme=k=>{ try{localStorage.setItem('theme',k)}catch{} applyTheme(); };
sysDark.addEventListener('change',applyTheme); applyTheme();

/* ---------- settings ---------- */
const useFonts=async f=>{ for(const x of f||[]){ try{ const ff=new FontFace('TSU',x.buf,{weight:x.w}); await ff.load(); document.fonts.add(ff);}catch(e){ console.warn('font',e.message) } } };
let fontSig='';
async function loadFonts(){ const f=await kget('fonts'); if(f){ fontSig=f.sig||''; await useFonts(f.list); } }
async function syncedFonts(){ // الخط يوصل من اللابتوب مع المزامنة وينحفظ في هذا الجهاز
  const l=[...S.rows.values()].filter(r=>r.id.startsWith('font-')&&!r.deleted&&r.data.b64), sig=l.map(r=>r.data.h).sort().join(); if(!l.length||sig===fontSig) return; fontSig=sig;
  const list=l.map(r=>({w:r.data.w,buf:Uint8Array.from(atob(r.data.b64),c=>c.charCodeAt(0)).buffer})); await kset('fonts',{sig,list}); await useFonts(list); }
function settingsPage(){
  const out=h('div',{class:'stack'}), old=h('input',{type:'password',autocomplete:'current-password',id:'po'}), nw=h('input',{type:'password',autocomplete:'new-password',id:'pn2'}), pm=h('p',{class:'err',role:'status'});
  return h('main',{class:'page sets'},h('h1',{style:'margin-bottom:20px'},'الإعدادات'),
    h('section',{class:'set'},h('h2',{},'المظهر'),h('div',{class:'seg',role:'group','aria-label':'المظهر'},[['light','نهاري'],['dark','ليلي'],['auto','تلقائي']].map(([k,t])=>h('button',{type:'button','aria-pressed':String(theme()===k),onclick:()=>{setTheme(k);render(true)}},t))),h('p',{style:'margin:10px 0 0'},'«تلقائي» يتبع إعداد جهازك.')),
    h('section',{class:'set'},h('h2',{},'المزامنة'),h('p',{},info.cloud===undefined&&info.online===undefined?'جاري التحقق…':!LOCAL?(info.online?'اللابتوب متصل الحين، وكل الملفات الأصلية متاحة.':'اللابتوب غير متصل. تقدر تتصفح وتعدّل، وتتحدّث بياناته إذا اشتغل.'):info.cloud==='on'?'النسخة السحابية شغّالة. آخر مزامنة: '+new Date(info.last).toLocaleTimeString('ar-SA-u-nu-latn',{hour:'numeric',minute:'2-digit'}):info.cloud==='error'?'النسخة السحابية ما ترد الحين. تعديلاتك محفوظة على اللابتوب وتتزامن أول ما يرجع الاتصال.':'النسخة السحابية غير مفعّلة. بياناتك على اللابتوب فقط.')),
    h('section',{class:'set'},h('h2',{},'ربط Muse باللوحة'),h('p',{},'عشان Muse يعبّي التحديثات والمهام والمشاريع بنفسه. المفتاح الجديد يلغي القديم.'),
      h('button',{class:'btn',onclick:async()=>{ try{ const j=await api('/muse-key'); const m='Create a Custom Connector for a remote MCP server and connect to it:\n- Name: All in One\n- Transport: remote streamable HTTP\n- URL: '+j.url+'\n- Auth: API key sent as Authorization: Bearer\nThen list its tools. Every evening, ask me what I did on each project and save it with add_updates.';
        out.replaceChildren(h('p',{},'1. انسخ هذي الرسالة وأرسلها لـ Muse:'),h('code',{},m),h('div',{},h('button',{class:'btn line',onclick:()=>copy(m)},'نسخ الرسالة')),h('p',{},'2. إذا فتح Muse خانة المفتاح الآمنة، الصق فيها هذا المفتاح. لا ترسله داخل المحادثة، وما راح يظهر لك مرة ثانية:'),h('code',{},j.key),h('div',{},h('button',{class:'btn line',onclick:()=>copy(j.key)},'نسخ المفتاح'))); }catch(e){toast(e.message)} }},'إنشاء مفتاح ربط'),h('div',{style:'height:14px'}),out),
    LOCAL&&h('section',{class:'set'},h('h2',{},'تغيير كلمة المرور'),h('form',{class:'stack',onsubmit:async e=>{ e.preventDefault(); if(nw.value.length<8){pm.textContent='كلمة المرور الجديدة أقصر من 8 أحرف';return} try{ const j=await api('/password',{old:old.value,password:nw.value}); token=j.token; try{localStorage.setItem('token',token)}catch{} old.value=nw.value=''; pm.textContent=''; toast('تغيّرت كلمة المرور، وطلعت كل الأجهزة الثانية'); }catch(x){pm.textContent=x.message} }},h('div',{},h('label',{for:'po'},'الحالية'),old),h('div',{},h('label',{for:'pn2'},'الجديدة'),nw),h('div',{},h('button',{class:'btn'},'تغيير')),pm)),
    h('section',{class:'set'},h('button',{class:'btn line',onclick:()=>S.pending.size?ask('تسجيل الخروج','فيه تغييرات ما تزامنت للحين وبتضيع من هذا الجهاز.','خروج',signOut):signOut()},'تسجيل الخروج')));
}

/* ---------- start ---------- */
(async()=>{
  loadFonts().then(syncedFonts);
  if(token){ const s=await kget('state'); if(s){ for(const r of s.rows) S.rows.set(r.id,r); s.pending.forEach(i=>S.pending.add(i)); S.cursor=s.cursor; } }
  if(LOCAL) try{ info=await (await fetch(API+'/hello')).json(); }catch{}
  boot(); render(false,'fade'); await sync();
  setInterval(()=>document.visibilityState==='visible'&&sync(),LOCAL?5000:20000);
  document.addEventListener('visibilitychange',()=>{ document.visibilityState==='visible'?sync():persistNow(); });
  addEventListener('online',sync);
})();
