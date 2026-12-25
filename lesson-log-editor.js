(function(){
 'use strict';
 const ENDPOINT='https://asia-northeast3-fir-lms-prod.cloudfunctions.net/teacherPortalLessonLogs';
 const labels={draft:'작성 중',submitting:'Notion 전송 중',submitted:'제출 완료',sync_failed:'전송 확인 필요',archived:'보관됨'};
 const fieldLabels={title:'수업 제목',content:'수업 내용',materials:'수업 자료 · 링크',homework:'숙제',feedback:'지난 숙제 피드백',assessment:'테스트 · 평가'};
 const empty=()=>({studentId:'',lessonDate:'',lessonType:'개별정규',title:'',content:'',materials:'',homework:'',feedback:'',assessment:'',attachmentIds:[]});
 const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const id=()=>crypto.randomUUID();
 let journalTab='drafts',trackingPage=0,trackingResult=null,trackingEpoch=0,lastViewedTeacher='';
 const todayKST=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
 let chosenOwner=null,overviewDefault='',unresolvedTeacher='',calendarMonth='',calendarDay='',teacherDialog=null,pickerTarget='';
 const defaultTrackingRange=()=>window.PortalPeriod?{start:PortalPeriod.range(todayKST().slice(0,7)).start,end:todayKST()}:{start:todayKST().slice(0,7)+'-01',end:todayKST()};
 let trackingFilter={...defaultTrackingRange(),ownerUid:''};
 function journalIcon(key){
   const paths={person:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 8 0 0 1 16 0v2',all:'M4 5h16 M4 12h16 M4 19h16',done:'M5 12l4 4L19 6',archive:'M4 8h16v12H4z M3 4h18v4H3z M9 12h6',chevron:'M6 9l6 6 6-6',close:'M6 6l12 12 M18 6L6 18',drafts:'M4 4h10v4h4v12H4z M14 4l4 4 M8 12h6 M8 16h4',overview:'M4 20V10h4v10 M10 20V4h4v16 M16 20v-7h4v7',history:'M5 5h14v15H5z M8 2v6 M16 2v6 M5 10h14 M9 14h6 M9 17h4',missing:'M4 5h16v15H4z M8 2v6 M16 2v6 M4 10h16 M12 13v3 M12 18h.01',sync:'M20 7a8 8 0 0 0-13-2L4 8 M4 3v5h5 M4 17a8 8 0 0 0 13 2l3-3 M20 21v-5h-5'};
   return '<svg class="ll-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[key]+'"/></svg>';
 }
 function journalTabs(){return '<nav class="ll-tabs" aria-label="수업일지 소메뉴">'+[...(context?.actor?.trackingOnly?[]:[['drafts','수업일지 제출']]),['overview',canChoose(context?.actor)?'강사별 현황':'나의 현황'],['history','지난 수업일지'],['missing','미작성 수업'],...(context?.actor?.admin?[['sync','미전송 관리']]:[])].map(([key,label])=>'<button class="ll-secondary" data-action="journal-tab" data-id="'+key+'" aria-current="'+(journalTab===key?'page':'false')+'">'+journalIcon(key)+'<span>'+label+'</span></button>').join('')+'</nav>';}

 const stateIcons={draft:'drafts',submitting:'sync',submitted:'done',sync_failed:'missing',archived:'archive'};
 function statusButtons(){return '<div class="ll-status-filter"><span class="ll-filter-label">상태</span><div class="ll-status-options" role="group" aria-label="수업일지 상태">'+[['','전체 상태'],...Object.entries(labels)].map(([key,label])=>`<button type="button" class="ll-status-button" data-action="status-filter" data-id="${key}" data-state="${key||'all'}" aria-pressed="${(listFilter.status||'')===key}">${journalIcon(stateIcons[key]||'all')}<span>${label}</span></button>`).join('')+'</div></div>';}
 function teacherGroup(subject){
   const p=String(subject||'').split(/[\/,&|]/)[0];
   if(/국어/.test(p))return '국어';if(/영어/.test(p))return '영어';if(/수학/.test(p))return '수학';
   if(/과학|과탐|물리|화학|생명|지구/.test(p))return '과학';if(/사회|사탐|역사|지리|한국사|세계사|윤리|경제|정치/.test(p))return '사회';return '기타';
 }
 function teacherGroups(teachers,query=''){
   const normalized=String(query).trim().toLocaleLowerCase('ko');
   const unique=[...new Map(teachers.map(t=>[t.uid,t])).values()];
   return ['국어','영어','수학','과학','사회','기타'].map(group=>({group,teachers:unique.filter(t=>teacherGroup(t.subject)===group&&`${t.name} ${t.subject||''} ${group}`.toLocaleLowerCase('ko').includes(normalized)).sort((a,b)=>a.name.localeCompare(b.name,'ko'))})).filter(g=>g.teachers.length);
 }
 function teacherDirectory(){return (context.teachers||[]).map(t=>{
   const matches=typeof teacherList!=='undefined'&&Array.isArray(teacherList)?teacherList.filter(x=>String(x.name||'').replace(/\s*T$/,'').trim()===String(t.name).replace(/\s*T$/,'').trim()):[];
   return {...t,subject:t.subject||(matches.length===1?matches[0].subject:'')||''};
 });}
 function canChoose(actor){return !!(actor?.admin||actor?.trackingOnly);}
 function selectedTeacher(target){return canChoose(context?.actor)?chosenOwner??(target==='overview'?overviewDefault:''):context.actor.uid;}
 function teacherControl(target){
   if(!canChoose(context?.actor))return '';
   const selected=selectedTeacher(target),teacher=teacherDirectory().find(t=>t.uid===selected);
   return `<div class="ll-teacher-filter"><span class="ll-filter-label">강사</span><button type="button" class="ll-secondary ll-teacher-trigger" data-action="teacher-picker" data-id="${target}" aria-haspopup="dialog">${journalIcon('person')}<span>${escape(unresolvedTeacher?'강사 선택':teacher?.name||(selected?'강사 선택':'전체 강사'))}</span>${journalIcon('chevron')}</button></div>`;
 }
 function closeTeacherPicker(){if(teacherDialog?.open)teacherDialog.close();}
 function paintTeacherOptions(query=''){
   if(!teacherDialog)return;const selected=selectedTeacher(pickerTarget),groups=teacherGroups(teacherDirectory(),query);
   teacherDialog.querySelector('[data-teacher-options]').innerHTML=(!query?`<button type="button" class="ll-teacher-option ll-teacher-all" data-action="teacher-select" data-id="" aria-pressed="${!selected}">${journalIcon('all')}<span>전체 강사<small>모든 강사의 기록을 함께 조회</small></span>${!selected?journalIcon('done'):''}</button>`:'')+groups.map(({group,teachers})=>`<section class="ll-teacher-group" data-subject="${group}" aria-label="${group} 강사"><h3>${group}<span>${teachers.length}명</span></h3><div>${teachers.map(t=>`<button type="button" class="ll-teacher-option" data-action="teacher-select" data-id="${escape(t.uid)}" aria-pressed="${selected===t.uid}"><span class="ll-teacher-avatar">${journalIcon('person')}</span><span>${escape(t.name)}<small>${escape(t.subject||'과목 미등록')}</small></span>${selected===t.uid?journalIcon('done'):''}</button>`).join('')}</div></section>`).join('')+(!groups.length?'<p class="ll-picker-empty" role="status">검색 결과가 없습니다. 이름이나 과목을 확인해 주세요.</p>':'');
 }
 function openTeacherPicker(target){
   if(!canChoose(context?.actor)||!['drafts','overview','history','missing','sync'].includes(target))return;
   closeTeacherPicker();pickerTarget=target;const opener=root.querySelector(`[data-action="teacher-picker"][data-id="${target}"]`),dialog=document.createElement('dialog');teacherDialog=dialog;
   dialog.className='ll-teacher-dialog';dialog.setAttribute('aria-labelledby','ll-teacher-title');
   dialog.innerHTML=`<div class="ll-picker-head"><div><h2 id="ll-teacher-title">강사 선택</h2><p>조회할 강사를 과목별로 선택하세요.</p></div><button type="button" class="ll-secondary" data-action="teacher-close" aria-label="강사 선택 닫기">${journalIcon('close')}</button></div><label class="ll-picker-search">이름·과목 검색<input type="search" data-teacher-search placeholder="강사 이름 또는 과목" autocomplete="off"></label><div class="ll-picker-options" data-teacher-options></div><p class="ll-picker-foot">조회 대상만 변경합니다. 작성·제출은 로그인 계정으로 진행합니다.</p>`;
   dialog.addEventListener('close',()=>{dialog.remove();if(teacherDialog===dialog)teacherDialog=null;if(opener?.isConnected)opener.focus();},{once:true});dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
   root.append(dialog);paintTeacherOptions();dialog.showModal();dialog.querySelector('input').focus();
 }
 async function chooseTeacher(value){
   if(!canChoose(context?.actor)||!teacherDialog?.open)return;
   if(value&&!teacherDirectory().some(t=>t.uid===value))return;
   const target=pickerTarget;closeTeacherPicker();unresolvedTeacher='';chosenOwner=value;queueCursor=null;queuePrevious=[];queueResult='';calendarDay='';
   if(target==='drafts'){await list();}
   else if(target==='sync'){await showQueue();}
   else{for(const input of root.querySelectorAll('[data-tracking]'))trackingFilter[input.dataset.tracking]=input.value;trackingPage=0;await showTracking();}
   root.querySelector(`[data-action="teacher-picker"][data-id="${target}"]`)?.focus();
 }

 let queueFilter={},queueCursor=null,queuePrevious=[],queueNext=null,queueRows=[],queueSelected=new Set(),queueBusy=false,queueResult='';
 let root,context,record,timer,busy=false,conflict=false,locked=false,initializing=false,session=0,poll,boundUid=null,listFilter={};
 const branch=sessionStorage.getItem('lessonLogBranch')||id();sessionStorage.setItem('lessonLogBranch',branch);
 const fixture=location.hostname==='localhost'||location.hostname==='127.0.0.1'?window.lessonLogTestAdapter:null;
 const online=()=>fixture?!fixture.offline:navigator.onLine;
 const uid=()=>fixture?fixture.uid:(typeof teacherPortalFirebaseState!=='undefined'?teacherPortalFirebaseState.auth?.currentUser?.uid:null);
 const ownsRecord=()=>!!record&&record.ownerUid===uid();
 function matchStudent(students,query){
   const normalized=String(query||'').trim().normalize('NFC');
   const matches=students.filter(s=>s.name.normalize('NFC')===normalized||studentOption(s)===normalized);
   return matches.length===1?matches[0]:null;
 }
 function studentOption(s){return `${s.name} · ${s.school||'학교 미등록'} · ${s.grade||'학년 미등록'}`.normalize('NFC');}
 function updateStudentMatch(input){
   const match=matchStudent(context.students,input.value);
   record.studentQuery=input.value;
   if(record.content.studentId!==(match?.studentId||''))studentHints.delete(record);
   record.content.studentId=match?.studentId||'';
   paintStudentHint();
   const status=root.querySelector('[data-student-match]');
   status.textContent=match?`${match.name} · ${match.school||'학교 미등록'} ${match.grade||''} 선택됨`:'이름을 입력해 주세요. 동명이인은 학교·학년까지 선택하면 연결됩니다.';
   status.dataset.matched=String(!!match);
 }
 // A hint is scoped to this in-memory draft and student, never to an editable name.
 const studentHints=new WeakMap();
 function paintStudentHint(){
   const box=root?.querySelector('[data-student-link]');
   if(!box||!record)return;
   const hint=studentHints.get(record);
   const status=hint?.studentId===record.content.studentId?hint?.status:'';
   box.hidden=!['missing','unknown','checking','verifyOnSubmit'].includes(status);
   if(box.hidden){box.textContent='';return;}
   box.dataset.status=status;
   const text={
     missing:'학생의 일지 제출 연결이 필요합니다. 초안은 저장됩니다. 데스크에 학생 연결을 요청해 주세요.',
     unknown:'학생 연결을 확인하지 못했습니다. 초안은 계속 작성할 수 있습니다.',
     checking:'학생의 일지 제출 연결을 확인하고 있습니다.',
     verifyOnSubmit:'제출할 때 학생의 노션 연결을 한 번 더 확인합니다.'
   };
   box.textContent=text[status];
   if(status==='missing'||status==='unknown'){
     const retry=document.createElement('button');
     retry.type='button';retry.className='ll-secondary';retry.dataset.action='check-student';
     retry.textContent='학생 연결 다시 확인';box.append(retry);
   }
 }
 async function checkDraftStudent(r,retry=false){
   const studentId=r?.content.studentId;
   if(!studentId||record!==r||!r.created||r.status!=='draft'||!ownsRecord()||r.uid!==uid()||!online()||conflict)return;
   const prior=studentHints.get(r);
   if(prior?.studentId===studentId&&(!retry||prior.status==='checking'))return;
   const hint={studentId,status:'checking'};
   studentHints.set(r,hint);
   paintStudentHint();
   try{
     const data=await api('studentLink',{id:r.id,studentId});
     hint.status=['missing','available','verifyOnSubmit'].includes(data?.status)?data.status:'unknown';
   }catch{hint.status='unknown';}
   if(record===r&&uid()===r.uid&&studentHints.get(r)===hint&&r.content.studentId===studentId){
     paintStudentHint();
     if(retry)root.querySelector('[data-student-search]')?.focus({preventScroll:true});
   }
 }
 function localMatches(row,owner,filter){
   return row.uid===owner&&!!row.id&&!!row.content&&
     (!filter.ownerUid||filter.ownerUid===(row.ownerUid||row.uid))&&
     (!filter.status||filter.status===row.status);
 }
 const db=new Promise((resolve,reject)=>{const r=indexedDB.open('sedu-private-lesson-logs',1);r.onupgradeneeded=()=>r.result.createObjectStore('records',{keyPath:'key'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 async function store(mode,fn){const d=await db;return new Promise((resolve,reject)=>{const tx=d.transaction('records',mode),req=fn(tx.objectStore('records'));tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
 const put=value=>store('readwrite',s=>s.put(structuredClone(value)));
 const all=()=>store('readonly',s=>s.getAll());
 function message(text,tone=''){const n=root?.querySelector('[data-save]');if(n){n.textContent=text;n.dataset.tone=tone;}const symbol=root?.querySelector('[data-backup]');if(symbol){symbol.dataset.mode=tone==='error'?'error':!online()||tone==='offline'?'offline':conflict?'paused':record?.status==='draft'?'active':'idle';}}
 function notice(text){const n=root?.querySelector('[data-notice]');if(n){n.textContent=text;n.hidden=!text;}}
 async function api(action,payload={}){
   const requestUid=uid();
   const check=()=>{if(!requestUid||requestUid!==uid()){const e=Error('계정이 변경됐습니다. 다시 열어 주세요.');e.code='AUTH_CHANGED';throw e;}};
   check();
   if(fixture){const result=await fixture.api(action,payload);check();return result;}
   async function request(refresh){
     const token=await getTeacherPortalFirebaseIdToken_(refresh);check();
     return fetch(ENDPOINT,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action,...payload}),signal:AbortSignal.timeout(30000)});
   }
   let r=await request(false);check();
   // A rejected authentication request has no mutation; refresh once, preserving
   // the original draft revision and mutation ID. Never replay network failures.
   if(r.status===401){r=await request(true);check();}
   if(action==='download'&&r.ok)return r.blob();
   const j=await r.json();if(!r.ok||!j.success){const e=new Error(j.message||'요청에 실패했습니다.');e.code=j.error;throw e;}return j.data;
 }
 function ensure(){
   if(root)return;
   root=document.createElement('section');root.id='lesson-log-page';root.style.display='none';root.setAttribute('aria-label','수업일지 관리');
   document.body.append(root);
   window.registerPortalWorkspacePage?.(root);
   root.addEventListener('input',e=>{if(e.target.matches('[data-teacher-search]')){paintTeacherOptions(e.target.value);return;}const key=e.target.dataset.field;if((!key&&!e.target.matches('[data-student-search]'))||locked||!record||!ownsRecord()||record.status!=='draft')return;if(e.target.matches('[data-student-search]'))updateStudentMatch(e.target);else record.content[key]=e.target.value;record.dirty=true;record.localAt=Date.now();persist().then(()=>{message('기기에 보관됨 · 서버 저장 대기');schedule();}).catch(storageError);});
   root.addEventListener('focusout',()=>flush());
   root.addEventListener('change',e=>{if(e.target.dataset.queueFilter){queueFilter[e.target.dataset.queueFilter]=e.target.value;queueCursor=null;queuePrevious=[];showQueue().catch(error=>notice(error.message));return;}if(e.target.matches('[data-queue-check]')){if(e.target.checked)queueSelected.add(e.target.dataset.queueCheck);else queueSelected.delete(e.target.dataset.queueCheck);updateQueueSelection();return;}if(e.target.matches('[data-queue-all]')){queueSelected=new Set(e.target.checked?queueRows.filter(r=>r.status==='sync_failed').map(r=>r.id):[]);root.querySelectorAll('[data-queue-check]').forEach(el=>el.checked=queueSelected.has(el.dataset.queueCheck));updateQueueSelection();return;}if(e.target.matches('[data-files]'))addFiles(e.target.files).catch(storageError);if(e.target.dataset.filter){listFilter[e.target.dataset.filter]=e.target.value;list().catch(error=>notice(error.message));}});
   root.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b)handle(b.dataset.action,b.dataset.id,b.dataset.local).catch(error=>notice(error.message));});
 }
 function storageError(){message('기기 저장 실패','error');notice('브라우저 저장 공간을 확인해 주세요. 저장 확인 전에는 창을 닫지 마세요.');}
 async function persist(){if(record&&record.uid===uid()&&ownsRecord())await put(record);}
 function schedule(){clearTimeout(timer);timer=setTimeout(()=>flush(),1300);}
 const filloutIcon='<img class="ll-fillout-icon" src="https://www.fillout.com/favicon.ico" alt="" width="20" height="20" referrerpolicy="no-referrer">';
 function loading(){return '<div class="ll-loading" role="status" aria-live="polite"><span class="ll-loading-book" aria-hidden="true"><i></i><i></i><i></i></span><strong>수업의 기록을 불러오고 있어요</strong><p>저장된 초안과 제출 내역을 안전하게 확인합니다.</p><span class="ll-loading-track" aria-hidden="true"></span></div>';}
 function chrome(title,sub){return `<header class="ll-head"><div><h1>${title}</h1><p>${sub}</p>${context?.verification?'<p role="status"><strong>테스트 전용 · 별도 Notion 테스트 DB에만 전송됩니다. 실제 수업 내용이나 개인 자료는 입력하지 마세요.</strong></p>':''}</div><button data-action="list" class="ll-secondary" ${initializing?'disabled aria-disabled="true"':''}>${!initializing&&!context?.actor?'다시 불러오기':'수업일지 제출 목록'}</button></header><div class="ll-notice" data-notice role="alert" hidden></div>`;}
 function linkNotice(editing=false){
   if(!context?.actor||context.actor.trackingOnly||(editing?!ownsRecord()||record.status!=='draft':selectedTeacher('drafts')&&selectedTeacher('drafts')!==uid()))return '';
   if(context.teacherLinked!==false&&context.teacherLinked!==null)return '';
   const missing=context.teacherLinked===false;
   return '<section class="ll-link-notice" data-link-status role="status"><div><strong>'+(missing?'수업일지 제출 연결이 필요합니다':'제출 연결을 확인하지 못했습니다')+'</strong><p>'+(missing?'초안은 저장할 수 있습니다. 데스크에 강사 계정 연결을 요청한 뒤 다시 확인해 주세요.':'초안은 계속 작성할 수 있습니다. 잠시 후 다시 확인해 주세요.')+'</p></div><button type="button" class="ll-secondary" data-action="check-link">연결 다시 확인</button></section>';
 }
 async function checkLink(){
   const box=root.querySelector('[data-link-status]'),owner=uid(),current=context;
   if(!box||!owner||owner!==boundUid||current?.actor?.uid!==owner||current.actor.trackingOnly)return;
   const button=box.querySelector('button'),title=box.querySelector('strong'),copy=box.querySelector('p');
   if(button.disabled)return;
   button.disabled=true;button.textContent='확인 중…';
   try{
     const result=await api('init');
     if(context!==current||uid()!==owner||!box.isConnected)return;
     if(result?.actor?.uid!==owner||typeof result.teacherLinked!=='boolean')throw Error();
     current.teacherLinked=result.teacherLinked;
     if(current.teacherLinked){
       box.classList.add('is-connected');
       title.textContent='수업일지 제출 계정이 연결되었습니다.';
       copy.textContent='수업 내용을 확인한 후 제출해 주세요.';
       button.hidden=true;box.tabIndex=-1;box.focus({preventScroll:true});
     }else{
       title.textContent='아직 제출 계정이 연결되지 않았습니다.';
       copy.textContent='초안은 저장할 수 있습니다. 데스크에 강사 계정 연결을 요청해 주세요.';
     }
     await put({key:'init:'+owner,uid:owner,context:current}).catch(()=>{});
   }catch{
     if(box.isConnected&&context===current&&uid()===owner){
       title.textContent='연결을 확인하지 못했습니다.';
       copy.textContent='작성 중인 내용은 그대로 유지됩니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
     }
   }finally{button.disabled=false;button.textContent='연결 다시 확인';}
 }
 async function list(){
   if(initializing)return;
   if(!context?.actor)return window.openPortalLessonLogs();
   journalTab='drafts';listFilter.ownerUid=selectedTeacher('drafts');const epoch=++trackingEpoch;
   if(record){await persist();await flush();if(epoch!==trackingEpoch)return;}record=null;conflict=false;clearInterval(poll);
   root.innerHTML=chrome('수업일지 관리','작성 중인 내용부터 전송 결과까지, 한곳에서 확인하세요.')+linkNotice()+`<div class="ll-list-tools ll-compose-tools"><button class="ll-primary" data-action="new">＋ 내 수업일지 작성</button><button data-action="legacy" class="ll-secondary">${filloutIcon} Fillout 열기 ↗</button><span data-save role="status" aria-live="polite"></span></div><div data-summary class="ll-summary"></div><div data-list class="ll-draft-list">${loading()}</div>`;
   if(window.hasPortalLegacyLog&&!window.hasPortalLegacyLog())root.querySelector('[data-action="legacy"]')?.remove();
   const filters=document.createElement('div');filters.className='ll-journal-filters';filters.innerHTML=statusButtons()+teacherControl('drafts');root.querySelector('[data-list]').before(filters);
   root.querySelector('.ll-head').insertAdjacentHTML('afterend',journalTabs());
   root.querySelector('.ll-head button')?.remove();
   if(requireTeacherSelection('[data-list]'))return;
   const records=await all();if(epoch!==trackingEpoch||boundUid!==uid())return;
   const local=records.filter(r=>localMatches(r,uid(),listFilter)&&!(context.deletedIds||[]).includes(r.id)),rows=new Map();
   local.forEach(r=>{rows.set(r.id,{...r,local:true});});
   try{const result=await api('list',listFilter);if(epoch!==trackingEpoch)return;context.deletedIds=[...new Set([...(context.deletedIds||[]),...(result.deletedIds||[])])];context.deletedIds.forEach(id=>rows.delete(id));result.rows.forEach(r=>{if(!rows.has(r.id)||!rows.get(r.id).dirty)rows.set(r.id,{...r,local:rows.has(r.id)});});window.lessonLogNextCursor=result.cursor;
     if(result.cursor){const b=document.createElement('button');b.textContent='이전 내역 더 보기';b.dataset.action='more';b.className='ll-secondary';root.append(b);}}
   catch(e){if(epoch!==trackingEpoch)return;notice('서버 목록을 가져오지 못했습니다. 이 기기에 남은 초안만 표시합니다.');}
   if(epoch!==trackingEpoch)return;
   paintRows([...rows.values(),...local.filter(r=>r.dirty&&!(context.deletedIds||[]).includes(r.id)&&rows.get(r.id)?.key!==r.key).map(r=>({...r,local:true,title:(r.content.title||'초안')+' · 별도 기기 복구본'}))]);
 }

 const syncErrors={NOTION_ID_PROPERTY_MISSING:'Notion 중복 방지 속성 누락 · 관리자 설정 확인 필요',NOTION_SCHEMA_SETUP_REQUIRED:'Notion DB 필수 항목 확인 필요',NOTION_ACCESS_REQUIRED:'Notion 연결 권한 확인 필요',NOTION_VALIDATION_FAILED:'Notion 입력 형식 확인 필요',NOTION_RATE_LIMITED:'Notion 요청량 초과',NOTION_TEMPORARY_ERROR:'Notion 일시적 서버 오류',NOTION_NETWORK_ERROR:'Notion 연결 지연',NOTION_RESULT_UNCERTAIN:'전송 결과 확인 필요 · 중복 방지를 위해 새 전송 중지',NOTION_DUPLICATE_REVIEW:'중복된 Notion 일지 확인 필요',DESTINATION_REVIEW_REQUIRED:'Notion 전송 대상 확인 필요',NOTION_FILE_PENDING:'첨부 처리 대기',NOTION_SYNC_FAILED:'전송 오류 · 재확인 필요'};
 const syncError=code=>syncErrors[code]||'전송 결과 확인 중';
 const queueTime=value=>value?new Date(value).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
 function updateQueueSelection(){
   const b=root.querySelector('[data-action="queue-retry"]');if(b){b.disabled=queueBusy||!queueSelected.size;b.textContent=queueBusy?'재처리 요청 중…':`선택 ${queueSelected.size}건 재처리`;}
   const all=root.querySelector('[data-queue-all]'),count=queueRows.filter(r=>r.status==='sync_failed').length;
   if(all){all.checked=count>0&&queueSelected.size===count;all.indeterminate=queueSelected.size>0&&queueSelected.size<count;}
 }
 async function showQueue(){
   if(!context?.actor?.admin)return;
   const epoch=++trackingEpoch;
   await persist();await flush();if(epoch!==trackingEpoch)return;
   record=null;clearInterval(poll);journalTab='sync';queueFilter.ownerUid=selectedTeacher('sync');queueSelected.clear();
   root.innerHTML=chrome('미전송 관리','작성 중인 초안과 Notion 전송이 끝나지 않은 일지를 모았습니다.')+journalTabs()+
     `<div class="ll-list-tools ll-queue-tools"><label>상태<select data-queue-filter="status"><option value="">전체 미전송</option><option value="draft" ${queueFilter.status==='draft'?'selected':''}>작성 중</option><option value="sync_failed" ${queueFilter.status==='sync_failed'?'selected':''}>확인 필요</option><option value="submitting" ${queueFilter.status==='submitting'?'selected':''}>전송·재시도 대기</option></select></label>${teacherControl('sync')}<button class="ll-secondary" data-action="queue-refresh">새로고침</button></div><p class="ll-muted">작성 중인 초안은 ‘검토·제출’에서 내용을 확인한 뒤 제출하세요. 일괄 재처리는 전송 실패한 일지만 대상으로 합니다.</p><p class="ll-queue-result" data-queue-result role="status">${escape(queueResult)}</p><div data-queue-content>${loading()}</div>`;
   root.querySelector('.ll-head button')?.remove();
   if(requireTeacherSelection('[data-queue-content]'))return;
   try{const result=await api('syncQueue',{...queueFilter,cursor:queueCursor});if(epoch!==trackingEpoch||journalTab!=='sync')return;queueRows=result.rows;queueNext=result.cursor;
     const el=root.querySelector('[data-queue-content]');
     el.innerHTML=`<div class="ll-queue-actions"><strong>현재 페이지 ${queueRows.length}건</strong><button class="ll-primary" data-action="queue-retry" disabled>선택 0건 재처리</button></div>${queueRows.length?`<div class="ll-queue-scroll" role="region" aria-label="미전송 수업일지 표" tabindex="0"><table class="ll-queue-table"><thead><tr><th><input type="checkbox" data-queue-all aria-label="현재 페이지의 확인 필요 일지 모두 선택"></th><th>수업일 / 제목</th><th>강사 / 학생</th><th>전송 상태 / 사유</th><th>제출 / 최근 확인</th><th>시도</th><th>원본</th></tr></thead><tbody>${queueRows.map(r=>`<tr><td><input type="checkbox" data-queue-check="${escape(r.id)}" aria-label="${escape(r.title||'제목 없는 일지')} 선택" ${r.status!=='sync_failed'?'disabled':''}></td><td><span>${escape(r.lessonDate)}</span><strong>${escape(r.title||'제목 없는 일지')}</strong></td><td><strong>${escape(r.teacherName)}</strong><span>${escape(r.studentName||'학생 확인 필요')}</span></td><td><span class="ll-state" data-state="${escape(r.status)}">${r.status==='draft'?'작성 중':r.status==='sync_failed'?'확인 필요':r.nextAttemptAt?'자동 재시도 대기':'전송 중'}</span><small>${escape(r.status==='draft'?'관리자 검토 후 제출 가능':r.lastError?syncError(r.lastError):'Notion 전송 결과 확인 중')}${r.nextAttemptAt?'<br>다음 시도 '+escape(queueTime(r.nextAttemptAt)):''}</small></td><td><span>${escape(queueTime(r.submittedAt))}</span><small>${escape(queueTime(r.updatedAt))}</small></td><td>${Number(r.attempts)||0}회</td><td><button class="ll-secondary" data-action="resume" data-id="${escape(r.id)}">${r.status==='draft'?'검토·제출':'보기'}</button></td></tr>`).join('')}</tbody></table></div>`:'<div class="ll-empty"><h2>미전송 일지가 없습니다</h2><p>현재 조건에 해당하는 미전송 일지가 없습니다.</p></div>'}<nav class="ll-list-tools" aria-label="미전송 목록 페이지"><button class="ll-secondary" data-action="queue-prev" ${queuePrevious.length?'':'disabled'}>이전</button><span>${queuePrevious.length+1}페이지 · 최대 40건</span><button class="ll-secondary" data-action="queue-next" ${queueNext?'':'disabled'}>다음</button></nav>`;
   }catch(e){if(epoch!==trackingEpoch)return;queueRows=[];root.querySelector('[data-queue-content]').innerHTML='<div class="ll-empty"><h2>미전송 목록을 불러오지 못했습니다</h2><p>새로고침을 눌러 다시 확인해 주세요.</p></div>';notice(e.message);}
 }
 async function retryQueue(){
   if(queueBusy||!queueSelected.size||!context?.actor?.admin)return;
   queueBusy=true;const epoch=trackingEpoch,ids=[...queueSelected];
   root.querySelectorAll('[data-queue-check],[data-queue-all],[data-queue-filter],[data-action^="queue-"]').forEach(el=>el.disabled=true);updateQueueSelection();
   try{const result=await api('retryBatch',{ids});if(epoch!==trackingEpoch)return;
     const queued=result.results.filter(r=>r.queued).length,failed=result.results.filter(r=>r.error).length,skipped=result.results.length-queued-failed;
     queueResult=`${queued}건 재처리 접수 · ${skipped}건 이미 처리 중 또는 완료 · ${failed}건 접수 실패. 접수는 Notion 전송 완료를 의미하지 않습니다.`;
   }catch(e){if(epoch!==trackingEpoch)return;queueResult='접수 결과를 확인하지 못했습니다. 목록을 새로고침해 상태를 확인한 뒤 다시 시도해 주세요.';}
   finally{queueBusy=false;if(epoch===trackingEpoch)await showQueue();}
 }

 async function showTracking(){
   const epoch=++trackingEpoch;
   if(record){await persist();await flush();if(epoch!==trackingEpoch)return;}
   record=null;clearInterval(poll);
   trackingFilter.ownerUid=selectedTeacher(journalTab);
   root.innerHTML=chrome('수업일지 관리','전송된 수업과 노션 일지를 대조합니다. 전화상담으로 대체한 수업은 미작성으로 표시될 수 있습니다.')+journalTabs()+
     '<div class="portal-period-note"><span>기본 조회: 이전 달 + 이번 달 · 시작일과 종료일을 바꿔 조회할 수 있습니다.</span><button type="button" data-action="tracking-two-months">최근 2개월</button></div><div class="ll-list-tools ll-tracking-tools"><label>시작일<input type="date" data-tracking="start" value="'+escape(trackingFilter.start)+'"></label><label>종료일<input type="date" data-tracking="end" value="'+escape(trackingFilter.end)+'"></label>'+
     (canChoose(context.actor)?teacherControl(journalTab):'<p class="ll-owner-note">'+escape(context.actor.name)+' · 로그인한 계정의 기록</p>')+
     '<button class="ll-primary" data-action="tracking-refresh">조회</button></div><div data-tracking-results>'+loading()+'</div>';
   root.querySelector('.ll-head button')?.remove();
   if(requireTeacherSelection('[data-tracking-results]'))return;
   try{const result=await api('tracking',{...trackingFilter,allTeachers:canChoose(context.actor)&&!trackingFilter.ownerUid,view:journalTab});if(epoch!==trackingEpoch)return;trackingResult=result;paintTracking();}
   catch(e){if(epoch!==trackingEpoch)return;root.querySelector('[data-tracking-results]').innerHTML='<div class="ll-empty"><h2>기록을 불러오지 못했어요</h2><p>조회 기간은 최대 3개월로 선택하고 다시 조회해 주세요.</p></div>';notice(e.message);}
 }
 function overviewStats(rows){
   const schools=new Map(),students=new Set();let matched=0,missing=0,waiting=0,minutes=0;
   for(const r of rows){
     if(r.status==='matched')matched++;else if(r.status==='missing')missing++;else waiting++;
     minutes+=Number(r.minutes)||0;
     if(!r.studentId)continue;
     students.add(r.studentId);const school=r.studentSchool||'학교 미등록';
     if(!schools.has(school))schools.set(school,new Set());schools.get(school).add(r.studentId);
   }
   return {matched,missing,waiting,minutes,students:students.size,total:rows.length,rate:matched+missing?Math.round(matched/(matched+missing)*100):null,schools:[...schools].map(([name,ids])=>({name,count:ids.size})).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'ko'))};
 }
 function requireTeacherSelection(selector){
   if(!unresolvedTeacher)return false;
   root.querySelector(selector).innerHTML='<div class="ll-empty" role="status"><h2>'+escape(unresolvedTeacher)+' 선생님의 일지 계정을 확인할 수 없습니다.</h2><p>위의 강사 선택에서 조회할 계정을 직접 선택해 주세요.</p></div>';
   return true;
 }
 function syncViewedTeacher(force=false){
   const viewed=typeof viewTeacherName==='string'?viewTeacherName:'';
   if(!force&&viewed===lastViewedTeacher)return;
   lastViewedTeacher=viewed;
   const normalized=name=>String(name||'').replace(/\s*T$/i,'').trim();
   const candidates=(context.teachers||[]).filter(t=>normalized(t.name)===normalized(viewed));
   const match=candidates.length===1?candidates[0].uid:'';
   const own=normalized(viewed)===normalized(context.actor.name);
   // Do not silently widen a specific staff selection to every teacher.
   unresolvedTeacher=canChoose(context.actor)&&viewed&&!own&&!match?viewed:'';
   overviewDefault=canChoose(context.actor)&&match&&(!context.actor.trackingOnly||match!==context.actor.uid)?match:context.actor.trackingOnly?'':context.actor.uid;
 }
 function trackingTeacherName(){if(canChoose(context.actor)&&!trackingFilter.ownerUid)return '전체 강사';return canChoose(context.actor)?(context.teachers||[]).find(t=>t.uid===trackingFilter.ownerUid)?.name||context.actor.name:context.actor.name;}
 function journalDuration(minutes,compact=false){
   const hours=Math.floor(minutes/60),rest=minutes%60;
   return [hours?hours+(compact?'h':'시간'):'',rest?rest+(compact?'m':'분'):''].filter(Boolean).join(compact?'':' ')||(compact?'0h':'0시간');
 }
 function monthOffset(month,offset){
   const [y,m]=month.split('-').map(Number);return new Date(Date.UTC(y,m-1+offset,1)).toISOString().slice(0,7);
 }
 function calendarMarkup(result){
   const start=trackingFilter.start,end=trackingFilter.end,first=start.slice(0,7),last=end.slice(0,7);
   if(!calendarMonth||calendarMonth<first||calendarMonth>last)calendarMonth=last;
   const month=calendarMonth,ready=result.source==='connected',byDay=new Map();
   for(const row of result.rows){
     if(!row.classDate?.startsWith(month+'-')||row.classDate<start||row.classDate>end)continue;
     if(!byDay.has(row.classDate))byDay.set(row.classDate,[]);byDay.get(row.classDate).push(row);
   }
   const monthRows=[...byDay.values()].flat(),summary=overviewStats(monthRows);
   const weekdays=['일','월','화','수','목','금','토'],today=todayKST(),monthStart=new Date(month+'-01T00:00:00Z').getUTCDay();
   const days=new Date(Date.parse(monthOffset(month,1)+'-01T00:00:00Z')-86400000).getUTCDate();
   const cells=Array.from({length:Math.ceil((monthStart+days)/7)*7},(_,i)=>{
     const n=i-monthStart+1;if(n<1||n>days)return '<div class="ll-cal-pad" aria-hidden="true"></div>';
     const date=month+'-'+String(n).padStart(2,'0'),outside=date<start||date>end,rows=byDay.get(date)||[],v=overviewStats(rows);
     const status=!ready?'집계 대기':v.missing?'미작성 '+v.missing:v.waiting?'확인 대기':'작성 완료';
     const label=date+' · '+journalDuration(v.minutes)+' · '+status;
     const content=`<span class="ll-cal-number">${n}</span>${rows.length?`<strong class="ll-cal-hours"><span>${journalDuration(v.minutes)}</span><abbr aria-hidden="true">${journalDuration(v.minutes,true)}</abbr></strong><small>${status}</small>`:''}`;
     if(!rows.length)return `<div class="ll-cal-cell ${outside?'outside':''}" aria-label="${date} · ${outside?'조회 기간 밖':'수업 없음'}">${content}</div>`;
     return `<button type="button" class="ll-cal-cell ${ready&&v.missing?'needs':''}" data-action="calendar-day" data-id="${date}" aria-label="${label}" aria-pressed="${date===calendarDay}" ${date===today?'aria-current="date"':''}>${content}</button>`;
   }).join('');
   const selected=byDay.get(calendarDay)||[];
   return `<section class="ll-calendar" aria-label="월별 수업 기록"><header><div><h3>월별 수업 기록</h3><p>전송된 수업 시수와 미작성 일지를 날짜별로 확인하세요.</p></div><div class="ll-cal-nav"><button type="button" data-action="calendar-month" data-id="-1" aria-label="이전 달" ${month===first?'disabled':''}>‹</button><strong aria-live="polite">${Number(month.slice(0,4))}년 ${Number(month.slice(5))}월</strong><button type="button" data-action="calendar-month" data-id="1" aria-label="다음 달" ${month===last?'disabled':''}>›</button></div></header>
   <div class="ll-cal-summary"><span>이달 수업 <b>${journalDuration(summary.minutes)}</b></span><span>${ready?'미작성 <b>'+summary.missing+'건</b>':'일지 집계 대기'}</span></div>
   <div class="ll-cal-grid">${weekdays.map(w=>'<div class="ll-cal-weekday">'+w+'</div>').join('')}${cells}</div>
   ${selected.length?`<div class="ll-cal-detail" aria-live="polite"><h4>${Number(calendarDay.slice(5,7))}월 ${Number(calendarDay.slice(-2))}일 · 수업 ${selected.length}건</h4><ul>${[...selected].sort((a,b)=>Number(b.status==='missing')-Number(a.status==='missing')||String(a.start).localeCompare(String(b.start))).map(r=>`<li><strong>${escape(r.studentName||'학생 미확인')}</strong><span>${escape([r.start&&r.end?r.start+'–'+r.end:'',r.subject].filter(Boolean).join(' · '))}</span><b>${journalDuration(Number(r.minutes)||0)}</b><em class="${ready&&r.status==='missing'?'needs':''}">${!ready?'집계 대기':r.status==='missing'?'미작성':r.status==='matched'?'작성 완료':'확인 대기'}</em></li>`).join('')}</ul></div>`:`<p class="ll-cal-note">${monthRows.length?'수업이 있는 날짜를 누르면 학생별 작성 상태를 볼 수 있습니다.':'이달 조회 기간에 전송된 수업이 없습니다.'}</p>`}</section>`;
 }
 function paintOverview(el,result){
   const s=overviewStats(result.rows),ready=result.source==='connected',rate=ready?s.rate:null;
   const chartRate=rate??0,schoolMax=s.schools[0]?.count||1;
   el.innerHTML=`<div class="ll-overview-heading"><div><h2>${escape(trackingTeacherName())}${trackingFilter.ownerUid?' 선생님의':''} 수업 기록</h2><p>수업의 흐름과 남은 기록을 한눈에 확인하세요.</p></div><span class="ll-sync-pill">${ready?'동기화 완료':'동기화 확인 필요'}</span></div>
   <div class="ll-insights"><section class="ll-completion" aria-label="수업일지 작성률"><h3>수업일지 작성률</h3><p>전송 완료된 학생별 수업 기준</p><div class="ll-ring-layout"><div class="ll-ring" role="img" aria-label="${rate===null?'작성률 집계 대기':`작성률 ${rate}%, 작성 완료 ${s.matched}건, 미작성 ${s.missing}건`}"><svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="82" class="ll-ring-track"/><circle cx="100" cy="100" r="82" class="ll-ring-value" pathLength="100" stroke-dasharray="${chartRate} ${100-chartRate}" transform="rotate(-90 100 100)"/></svg><div><strong>${rate===null?'—':rate+'<small>%</small>'}</strong><span>${rate===null?'집계 대기':'작성 완료'}</span></div></div><dl class="ll-chart-legend"><div><dt><i class="ll-dot done"></i>작성 완료</dt><dd>${ready?s.matched:'—'}<small>건</small></dd></div><div><dt><i class="ll-dot missing"></i>미작성</dt><dd>${ready?s.missing:'—'}<small>건</small></dd></div><div><dt><i class="ll-dot waiting"></i>확인·동기화 대기</dt><dd>${s.waiting}<small>건</small></dd></div></dl></div><p class="ll-chart-caption">작성 완료 ÷ (작성 완료 + 미작성) · 확인 대기는 계산에서 제외합니다.</p><button class="ll-secondary" data-action="overview-missing">${canChoose(context.actor)?'미작성 수업 확인':'내 미작성 수업 확인'}</button></section>
   <section class="ll-schools" aria-label="학교별 수업 학생"><div class="ll-school-heading"><div><h3>학교별 수업 학생</h3><p>선택 기간에 수업한 학생 · 학교별 중복 제외</p></div><strong>${s.students}<small>명</small></strong></div><div class="ll-school-bars">${s.schools.map(school=>`<div class="ll-school-bar"><span>${typeof renderPortalSchool_==='function'?renderPortalSchool_(school.name):escape(school.name)}</span><div class="ll-bar-track" aria-hidden="true"><i style="width:${school.count/schoolMax*100}%"></i></div><b>${school.count}<small>명</small></b></div>`).join('')||'<p class="ll-chart-empty">선택 기간에 전송 완료된 수업이 없습니다.</p>'}</div><p class="ll-chart-caption">현재 담당 배정 명단이 아닌, 선택 기간의 실제 수업을 기준으로 표시합니다.</p></section></div>
   <div data-calendar>${calendarMarkup(result)}</div><div class="ll-overview-footer"><span>학생별 수업 <b>${s.total}건</b></span><span>수업 시수 <b>${(s.minutes/60).toLocaleString('ko-KR',{maximumFractionDigits:1})}시간</b></span><span>${result.lastSyncedAt?'최근 동기화 '+escape(new Date(result.lastSyncedAt).toLocaleString('ko-KR')):'아직 동기화되지 않았습니다.'}</span></div>${!ready?'<p class="ll-notice" role="status">최신 Notion 기록을 확인할 수 없어 작성률과 미작성 수를 표시하지 않습니다. 동기화 후 다시 조회해 주세요.</p>':''}`;
 }
 function paintTracking(){
   const result=trackingResult;if(!result)return;
   const el=root.querySelector('[data-tracking-results]');if(!el)return;
   if(journalTab==='overview')return paintOverview(el,result);
   const rows=(journalTab==='history'?result.history:result.rows.filter(r=>r.status==='missing')).slice().sort((a,b)=>b.classDate.localeCompare(a.classDate));
   const unknown=result.rows.filter(r=>['unknown','review'].includes(r.status)).length;
   const current=rows.slice(trackingPage*40,(trackingPage+1)*40);
   const status=result.source==='connected'?'S-LMS와 동일한 대조 기준 · 동기화 '+new Date(result.lastSyncedAt).toLocaleString('ko-KR'):'Notion 동기화가 최신 상태가 아닙니다. 미작성 판정을 잠시 중지합니다.';
   el.innerHTML='<p class="ll-tracking-note" role="status">'+escape(status)+'</p><p class="ll-tracking-note">'+rows.length+'건 · '+(journalTab==='history'?'선택 기간의 기존 Notion 일지 (Fillout 포함)':'전송 완료된 실제 수업 중 일지가 확인되지 않은 수업')+(unknown?' · 확인/동기화 대기 '+unknown+'건은 미작성에서 제외':'')+'</p>'+
     '<div class="ll-table-scroll" tabindex="0" role="region" aria-label="일지 목록 · 가로 스크롤"><div class="ll-table-head ll-history-grid"><span>수업 제목</span><span>강사</span><span>학생</span><span>학교</span><span>수업일</span><span>시간</span><span>상태</span><span>원본 / 과목</span></div>'+current.map(r=>{
       const teacher=typeof renderPortalTeacher_==='function'?renderPortalTeacher_(r.teacherName,r.subject):escape(r.teacherName);
       const student=typeof renderPortalStudentName_==='function'?renderPortalStudentName_(r.studentName,r):escape(r.studentName);
       const candidates=context.students.filter(s=>s.name===r.studentName),schoolName=r.studentSchool||(candidates.length===1?candidates[0].school:'');
       const school=schoolName?(typeof renderPortalSchool_==='function'?renderPortalSchool_(schoolName):escape(schoolName)):'—';
       const url=r.url||r.notionUrl||'',safe=/^https:\/\/(?:app\.)?notion\.(?:so|com)\//.test(url);
       return '<article class="ll-tracking-row ll-history-grid"><strong title="'+escape(r.title||'')+'">'+escape(r.title||r.classDate+' 수업')+'</strong><span class="ll-person">'+teacher+'</span><span class="ll-person">'+student+'</span><span class="ll-school">'+school+'</span><span>'+escape(r.classDate)+'</span><span>'+escape(r.start&&r.end?r.start+'–'+r.end:'—')+'</span><span class="ll-state" data-state="'+(journalTab==='history'?'submitted':'sync_failed')+'">'+(journalTab==='history'?'작성 완료':'미작성')+'</span>'+(safe?'<a class="ll-secondary ll-notion-link" href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">Notion 일지 열기 ↗</a>':'<span>'+escape(r.subject||'—')+'</span>')+'</article>';
     }).join('')+'</div>'+(!rows.length?'<div class="ll-empty"><h2>'+ (result.source==='connected'?'해당 기간에 표시할 내역이 없습니다':'최신 동기화를 기다리고 있습니다')+'</h2><p>조회 기간을 확인해 주세요.</p></div>':'')+
     '<nav class="ll-list-tools" aria-label="일지 목록 페이지"><button class="ll-secondary" data-action="tracking-page" data-id="-1" '+(trackingPage===0?'disabled':'')+'>이전</button><span>'+(trackingPage+1)+' / '+Math.max(1,Math.ceil(rows.length/40))+'</span><button class="ll-secondary" data-action="tracking-page" data-id="1" '+((trackingPage+1)*40>=rows.length?'disabled':'')+'>다음</button></nav>';
 }
 function paintRows(rows,append=false){
   const el=root.querySelector('[data-list]');if(!el||journalTab!=='drafts')return;
   const html=rows.map(r=>{
     const student=context.students.find(s=>s.studentId===(r.studentId||r.content?.studentId));
     const name=r.studentName||student?.name||'학생 선택 전',teacher=r.teacherName||context.actor.name;
     const teacherLabel=typeof renderPortalTeacher_==='function'?renderPortalTeacher_(teacher):escape(teacher);
     const studentLabel=typeof renderPortalStudentName_==='function'?renderPortalStudentName_(name,student):escape(name);
     const school=student?.school?(typeof renderPortalSchool_==='function'?renderPortalSchool_(student.school):escape(student.school)):'';
     const date=r.lessonDate||r.content?.lessonDate||'날짜 선택 전';
     const saved=r.localAt?'기기 저장 '+new Date(r.localAt).toLocaleString('ko-KR'):r.updatedAt?new Date(r.updatedAt).toLocaleString('ko-KR'):'저장 확인 중';
     const state=r.dirty?'기기 복구본 있음':r.status==='draft'&&Date.now()-new Date(r.updatedAt||r.localAt).getTime()>7*86400000?'7일 이상 미제출':labels[r.status]||'작성 중';
     return `<button class="ll-draft ll-draft-grid" data-action="resume" data-id="${escape(r.id)}" data-local="${escape(r.local?r.key||'':'')}"><strong title="${escape(r.title||r.content?.title||'제목 없는 초안')}">${escape(r.title||r.content?.title||'제목 없는 초안')}</strong><span class="ll-person">${teacherLabel}</span><span class="ll-person">${studentLabel}</span><span class="ll-school">${school||'—'}</span><span>${escape(date)}</span><span>${escape(r.lessonType||r.content?.lessonType||'—')}</span><span>첨부 ${r.attachmentCount??r.content?.attachmentIds?.length??0}개</span><span>${escape(saved)}</span><span class="ll-state" data-state="${escape(r.status)}">${state}</span><span aria-hidden="true">›</span></button>`;
   }).join('')||'<div class="ll-empty"><h2>표시할 일지가 없어요</h2><p>필터를 확인하거나 새 수업일지를 작성해 주세요. 입력 내용은 자동 저장됩니다.</p></div>';
   el.classList.add('ll-table-scroll');el.tabIndex=0;el.setAttribute('aria-label','초안 목록 · 가로 스크롤');
   if(append)el.insertAdjacentHTML('beforeend',html);else el.innerHTML='<div class="ll-table-head ll-draft-grid"><span>수업 제목</span><span>강사</span><span>학생</span><span>학교</span><span>수업일</span><span>유형</span><span>첨부</span><span>마지막 저장</span><span>상태</span><span></span></div>'+html;
   const summary=root.querySelector('[data-summary]');
   if(summary){const states=[...el.querySelectorAll('.ll-state')].map(n=>n.dataset.state);summary.innerHTML=`<span class="ll-summary-caption">불러온 ${states.length}건 기준</span>`+[['draft','작성 중'],['submitted','제출 완료'],['sync_failed','전송 확인 필요']].map(([key,label])=>`<span><b>${states.filter(s=>s===key).length}</b> ${label}</span>`).join('');}
 }
 async function fresh(){conflict=false;const draftId=id();record={key:`${uid()}:${draftId}:${branch}`,uid:uid(),ownerUid:uid(),id:draftId,content:empty(),status:'draft',revision:0,dirty:false,created:false,files:[],localAt:Date.now(),teacherName:context.actor.name};await persist();render();await flush();}
 async function resume(draftId,localKey){
   await persist();await flush();clearInterval(poll);
   const locals=(await all()).filter(r=>r.uid===uid()&&r.id===draftId).sort((a,b)=>b.localAt-a.localAt);
   let remote;try{remote=await api('get',{id:draftId});}catch(e){if(!locals.length||['NOT_FOUND','PRIVATE_DRAFT_ACCESS_DENIED','UNAUTHENTICATED'].includes(e.code))throw e;}
   let local=(localKey&&locals.find(r=>r.key===localKey))||locals.find(r=>r.dirty||r.pending)||locals[0];
   // Older local records lacked ownerUid. Upgrade only after server ownership is verified.
   if(local&&remote&&remote.ownerUid===uid()&&!local.ownerUid)local={...local,ownerUid:remote.ownerUid};
   if(local&&remote&&JSON.stringify(local.content)===JSON.stringify(remote.content)){
     local={...local,dirty:false,pending:null,revision:remote.revision,created:true};await put(local);
   }
   if(local&&(local.dirty||local.pending||!remote)){record=local;record.key=`${uid()}:${draftId}:${branch}`;conflict=!!remote&&remote.revision!==local.revision&&!local.pending;}
   else{record={...remote,uid:uid(),key:`${uid()}:${draftId}:${branch}`,dirty:false,created:true,files:[...(local?.files||[]),...(remote.files||[]).filter(f=>!local?.files?.some(l=>l.id===f.id))],localAt:Date.now()};conflict=false;}
   // A previously submitted record must never be reopened as an editable local draft.
   if(remote&&remote.status!=='draft'){
     if(local?.dirty&&local.ownerUid===uid()){const recoveryId=id();await put({...local,key:`${uid()}:${recoveryId}:${branch}`,id:recoveryId,status:'draft',revision:0,created:false,pending:null,files:local.files.map(f=>({...f,uploaded:false})),recoveredFrom:draftId,localAt:Date.now()});await put({...local,dirty:false,pending:null});}
     record={...record,...remote,dirty:false,pending:null};conflict=false;
   }
   render();if(conflict)notice('다른 창에서 저장된 버전과 다릅니다. 기기 복구본은 유지됩니다. 아래에서 복구 방법을 선택하세요.');
   if(record.status==='submitting')startSubmissionPoll(record.id);
   if(record.status==='draft'&&!conflict)schedule();
 }
 function render(){
   if(!record||record.uid!==uid())return;
   const r=record,c=r.content,readonly=!ownsRecord()||r.status!=='draft',disabled=readonly?'disabled':'';
   root.innerHTML=chrome(readonly?'수업일지 확인':'수업일지 작성',!ownsRecord()?(r.status==='draft'?'관리자 검토 · 아래에서 제목과 본문을 확인하고 제출할 수 있습니다.':'읽기 전용 · 최종 제출된 내용만 재전송할 수 있습니다.'):readonly?'최종 제출한 원본을 확인합니다. 수정 없이 안전하게 보관됩니다.':'입력한 내용은 자동으로 보관됩니다. 제출은 모든 내용을 확인한 뒤 눌러 주세요.')+linkNotice(true)+`
     <div class="ll-save-bar"><span class="ll-state" data-state="${r.status}">${labels[r.status]}</span>${!readonly?`<span class="ll-backup" data-backup data-mode="${!online()?'offline':conflict?'paused':'active'}" aria-hidden="true">${journalIcon('sync')}</span>`:''}<div class="ll-save-copy">${!readonly?'<strong>자동 백업</strong>':''}<span data-save role="status" aria-live="polite">${!online()?'오프라인 · 기기 보관':r.dirty?'기기 복구본 있음':r.created?'저장됨':'초안 준비 중'}</span></div><button data-action="save" class="ll-text" ${disabled}>지금 저장</button></div>
     ${conflict?'<div class="ll-conflict"><strong>두 버전이 있습니다</strong><p>덮어쓰지 않고 복구본을 새 초안으로 보존할 수 있습니다.</p><button class="ll-secondary" data-action="copy">기기 복구본을 새 초안으로</button><button class="ll-secondary" data-action="server">서버 버전 열기</button></div>':''}
     <div class="ll-form ll-editor-layout"><fieldset class="ll-context" ${disabled}><legend>수업 정보</legend><p class="ll-section-help">누구와 함께한 수업인가요?</p><div class="ll-meta"><label>강사<input value="${escape(r.teacherName||context.actor.name)}" disabled></label><label>학생 이름 *<input data-student-search list="ll-student-options" autocomplete="off" aria-describedby="ll-student-match ll-student-link" value="${escape(r.studentQuery??context.students.find(s=>s.studentId===c.studentId)?.name??r.studentName??'')}" placeholder="학생 이름을 입력하세요" required><datalist id="ll-student-options">${context.students.map(s=>`<option value="${escape(studentOption(s))}"></option>`).join('')}</datalist><small id="ll-student-match" data-student-match role="status" data-matched="${!!c.studentId}">${c.studentId?'학생 선택됨':'이름이 같은 학생은 학교·학년으로 구분해 주세요.'}</small></label><label>수업일 *<input type="date" data-field="lessonDate" value="${escape(c.lessonDate)}" required></label><label>수업 유형<select data-field="lessonType">${context.lessonTypes.map(v=>`<option ${c.lessonType===v?'selected':''}>${escape(v)}</option>`).join('')}</select></label></div>${readonly?'':'<div id="ll-student-link" role="status" data-student-link hidden></div>'}</fieldset>
     <fieldset class="ll-writing" ${disabled}><legend>수업 기록</legend><p class="ll-section-help">배운 내용과 다음 수업에 필요한 기록을 남겨 주세요.</p><div class="ll-writing-fields">${Object.entries(fieldLabels).map(([key,label])=>`<label class="ll-field-${key}">${label}${['title','content'].includes(key)?' *':''}${key==='title'?`<input data-field="title" maxlength="200" value="${escape(c[key])}" placeholder="예: 함수의 극한 · 개념과 대표 문항" required>`:`<textarea data-field="${key}" maxlength="12000" rows="${key==='content'?8:3}" ${key==='content'?'required':''} placeholder="${key==='materials'?'교재명 또는 자료 링크':key==='content'?'오늘 다룬 개념, 풀이한 문제, 학생의 이해도를 기록해 주세요.':label+'을 입력하세요.'}">${escape(c[key])}</textarea>`}</label>`).join('')}</div></fieldset>
     <fieldset ${disabled}><legend>사진 · PDF 첨부</legend><p class="ll-muted">JPG, PNG, PDF · 파일당 10MB · 최대 10개. 업로드 완료 후 제출됩니다.</p>${!readonly?'<label class="ll-file-picker">＋ 파일 선택<input data-files type="file" accept="image/jpeg,image/png,application/pdf" multiple></label>':''}<ul class="ll-files">${c.attachmentIds.map(fileId=>{const f=r.files.find(f=>f.id===fileId)||r.snapshot?.files?.find(f=>f.id===fileId);return `<li><span>${escape(f?.name||'첨부 자료')}</span><small>${f?.uploaded||readonly?'첨부됨':'전송 대기'}</small>${!readonly?`<button data-action="remove" data-id="${fileId}" type="button">제외</button>`:''}</li>`;}).join('')}</ul></fieldset></div>
     ${readonly?`<div class="ll-read-files">${c.attachmentIds.map((fileId,i)=>`<button class="ll-secondary" data-action="download" data-id="${fileId}">첨부 ${i+1} 내려받기</button>`).join('')}</div>`:''}
     ${context.actor.admin&&r.status==='draft'&&!ownsRecord()?`<section class="ll-form"><h2>관리자 검토 후 제출</h2><p>작성자는 ${escape(r.teacherName)} 선생님으로 유지됩니다. 제목·본문 보완과 관리자 제출 이력이 보관되며, 제출 후에는 내용이 잠깁니다.</p><label>제출할 제목 *<input data-admin-title maxlength="200" value="${escape(c.title)}" required></label><label>제출할 수업 내용 *<textarea data-admin-content maxlength="12000" rows="8" required>${escape(c.content)}</textarea></label><button class="ll-primary" data-action="admin-submit">내용 확인 후 관리자 제출</button></section>`:''}
     <footer class="ll-actions"><p>${r.status==='sync_failed'?'원본은 안전하게 보관 중입니다. Notion 전송만 다시 확인합니다.':'제출 후에는 내용이 잠깁니다. 시수 동의와는 별개입니다.'}</p>${!readonly?'<button data-action="archive" class="ll-secondary">초안 보관</button><button data-action="submit" class="ll-primary">수업일지 제출</button>':r.status==='sync_failed'?'<button data-action="retry" class="ll-primary">Notion 전송 재확인</button>':''}</footer>`;
   if(r.notionPageId&&/^[a-f0-9-]{32,36}$/i.test(r.notionPageId)){const a=document.createElement('a');a.textContent='Notion 수업일지 열기 ↗';a.href='https://www.notion.so/'+r.notionPageId.replace(/-/g,'');a.target='_blank';a.rel='noopener';a.className='ll-secondary';root.querySelector('.ll-actions').append(a);}
   if(!readonly){
     paintStudentHint();
     if(!r.dirty&&!r.pending)checkDraftStudent(r);
   }
   if(r.lastError)notice(syncError(r.lastError)+'. 원본은 안전하게 보관되어 있습니다.');
 }
 function startSubmissionPoll(opened){
   clearInterval(poll);
   const epoch=session;let pending=false;
   const current=()=>epoch===session&&record?.id===opened&&record.status==='submitting';
   const visible=()=>document.visibilityState!=='hidden'&&root&&root.style.display!=='none';
   const timerId=setInterval(async()=>{
     if(!current()){clearInterval(timerId);return;}
     if(pending||!visible())return;
     pending=true;
     try{
       const data=await api('get',{id:opened});
       if(!current())return;
       if(data.status!=='submitting'){clearInterval(timerId);record={...record,...data};render();}
     }catch{}finally{pending=false;}
   },8000);
   poll=timerId;
 }

 async function flush(){
   clearTimeout(timer);
   if(!record||record.uid!==uid()||!ownsRecord()||record.status!=='draft'||conflict)return;
   if(busy)return;const r=record,opened=session;
   if(!online()){message('오프라인 임시 저장','offline');await persist();return;}
   busy=true;message('저장 중');
   try{
     if(!r.created){await api('create',{id:r.id});r.created=true;await put(r);}
     if(!r.pending&&r.dirty){r.pending={mutationId:id(),revision:r.revision,content:structuredClone(r.content)};await put(r);}
     if(r.pending){const sent=r.pending,result=await api('save',{id:r.id,...sent});r.revision=result.revision;r.pending=null;r.dirty=JSON.stringify(r.content)!==JSON.stringify(sent.content);await put(r);}
     if(!r.dirty&&!r.pending&&session===opened)checkDraftStudent(r);
     await uploadFiles(r);
     if(record===r&&session===opened){message(r.dirty?'저장 중':'저장됨','saved');if(r.dirty)schedule();}
   }catch(e){await put(r).catch(storageError);if(record===r){if(e.code==='REVISION_CONFLICT'){conflict=true;render();notice('다른 창의 변경을 발견했습니다. 기기 복구본을 새 초안으로 보존하거나 서버 버전을 확인하세요.');}else{message(online()?'저장 실패 · 기기 보관됨':'오프라인 임시 저장','error');notice(e.message);}}}
   finally{busy=false;if(record&&record!==r)schedule();}
 }
 async function addFiles(files){
   if(!record||record.status!=='draft'||!ownsRecord())return;
   for(const file of files){if(record.content.attachmentIds.length>=10||file.size>10*1024*1024||!['image/jpeg','image/png','application/pdf'].includes(file.type)){notice('JPG·PNG·PDF 파일만, 10MB 이하로 최대 10개까지 첨부할 수 있습니다.');continue;}
     const fileId=id();record.files.push({id:fileId,name:file.name,mime:file.type,blob:file,uploaded:false});record.content.attachmentIds.push(fileId);record.dirty=true;record.localAt=Date.now();}
   await persist();render();schedule();
 }
 async function uploadFiles(r){for(const f of r.files.filter(f=>r.content.attachmentIds.includes(f.id)&&!f.uploaded)){
   if(!f.blob&&r.recoveredFrom)f.blob=await api('download',{id:r.recoveredFrom,fileId:f.id});
   if(!f.blob)throw Error('첨부 파일 원본을 다시 선택해 주세요. 작성 내용은 보관 중입니다.');
   message('첨부 파일 전송 중');const bytes=new Uint8Array(await f.blob.arrayBuffer());let text='';for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384));
   await api('upload',{id:r.id,fileId:f.id,name:f.name,base64:btoa(text)});f.uploaded=true;await put(r);}}
 async function handle(action,value,localKey){
   if(action!=='legacy'){
     if(initializing)return;
     if(!context?.actor)return window.openPortalLessonLogs();
   }
   if(action==='check-link'&&!locked)return checkLink();
   if(action==='check-student'&&!locked)return checkDraftStudent(record,true);
   if(action==='teacher-picker'){if(queueBusy)return;return openTeacherPicker(value);}
   if(action==='teacher-close')return closeTeacherPicker();
   if(action==='teacher-select')return chooseTeacher(value||'');
   if(action==='status-filter'){if(!value||Object.hasOwn(labels,value)){listFilter.status=value||'';await list();root.querySelector(`[data-action="status-filter"][data-id="${value||''}"]`)?.focus();}return;}
   if(queueBusy&&action.startsWith('queue-'))return;
   if(action==='queue-refresh')return showQueue();
   if(action==='queue-retry')return retryQueue();
   if(action==='queue-next'&&queueNext){queuePrevious.push(queueCursor);queueCursor=queueNext;return showQueue();}
   if(action==='queue-prev'&&queuePrevious.length){queueCursor=queuePrevious.pop();return showQueue();}
   if(action==='calendar-day'||action==='calendar-month'){
     if(journalTab!=='overview'||!trackingResult)return;
     if(action==='calendar-day')calendarDay=calendarDay===value?'':value;
     else{const next=monthOffset(calendarMonth,Number(value));if(next<trackingFilter.start.slice(0,7)||next>trackingFilter.end.slice(0,7))return;calendarMonth=next;calendarDay='';}
     const el=root.querySelector('[data-calendar]');if(el){el.innerHTML=calendarMarkup(trackingResult);(el.querySelector(`[data-action="${action}"][data-id="${value}"]:not(:disabled)`)||el.querySelector('[data-action="calendar-month"]:not(:disabled)'))?.focus({preventScroll:true});}return;
   }
   if(action==='overview-missing'){chosenOwner=selectedTeacher('overview');journalTab='missing';trackingPage=0;return showTracking();}
   if(action==='journal-tab'){if(value==='drafts')return list();if(value==='sync')return showQueue();journalTab=value;trackingPage=0;return showTracking();}
   if(action==='tracking-two-months'){trackingFilter={...trackingFilter,...defaultTrackingRange()};trackingPage=0;return showTracking();}
   if(action==='tracking-refresh'){for(const input of root.querySelectorAll('[data-tracking]'))trackingFilter[input.dataset.tracking]=input.value;trackingPage=0;return showTracking();}
   if(action==='tracking-page'){trackingPage+=Number(value);return paintTracking();}
   if(locked)return;
   if(action==='admin-submit'){
     if(!context.actor.admin||record.status!=='draft')return;
     const title=root.querySelector('[data-admin-title]'),content=root.querySelector('[data-admin-content]');
     if(!title?.value.trim()||!content?.value.trim()){notice('제목과 수업 내용을 모두 입력해 주세요.');return;}
     if(!window.confirm('원래 강사 명의로 제출하며 제출 후에는 내용이 잠깁니다. 검토한 내용을 제출할까요?'))return;
     locked=true;const r=record,epoch=session;
     try{await api('adminSubmit',{id:r.id,revision:r.revision,review:{title:title.value,content:content.value}});if(epoch===session){await resume(r.id);notice('관리자 제출이 접수되었습니다. Notion 전송 완료 여부를 확인해 주세요.');}}
     catch(e){if(epoch===session)notice(({REVISION_CONFLICT:'강사가 초안을 변경했습니다. 목록에서 다시 열어 최신 내용을 검토해 주세요.',REQUIRED_FIELDS:'학생 연결, 제목과 본문을 확인해 주세요.',FILE_UPLOAD_PENDING:'첨부 업로드가 끝나지 않았습니다. 작성 강사가 업로드를 완료한 뒤 제출해 주세요.'})[e.code]||e.message);}
     finally{locked=false;}return;
   }

   if((action==='submit'||action==='confirm-submit')&&!record?.content.studentId){notice('학생 이름을 정확히 입력하거나 학교·학년이 표시된 검색 결과를 선택해 주세요.');root.querySelector('[data-student-search]')?.focus();return;}
   if(action==='submit'||action==='archive'){
     const n=root.querySelector('[data-notice]');n.hidden=false;n.innerHTML=action==='submit'?'<strong>제출 후에는 내용을 수정할 수 없습니다.</strong><p>모든 내용을 확인했나요?</p><button class="ll-primary" data-action="confirm-submit">확인하고 제출</button>':'<strong>내용을 삭제하지 않고 보관합니다.</strong><button class="ll-secondary" data-action="confirm-archive">초안 보관 확인</button>';
     n.tabIndex=-1;n.focus();n.scrollIntoView({block:'center',behavior:'smooth'});return;
   }
   if(action==='confirm-submit')action='submit';if(action==='confirm-archive')action='archive';
   if(action==='list')return list();if(action==='new'){trackingEpoch++;return fresh();}if(action==='resume'){trackingEpoch++;return resume(value,localKey);}
   if(action==='legacy'){window.openPortalLegacyLog?.();return;}
   if(action==='more'){const epoch=trackingEpoch;const data=await api('list',{...listFilter,cursor:window.lessonLogNextCursor});if(epoch!==trackingEpoch)return;paintRows(data.rows,true);window.lessonLogNextCursor=data.cursor;if(!data.cursor)root.querySelector('[data-action="more"]')?.remove();return;}
   if(action==='save')return flush();
   if(action==='server'){await put({...record,key:record.key+':recovery:'+id()});const data=await api('get',{id:record.id});record={...record,...data,dirty:false,pending:null,created:true};conflict=false;render();notice('기존 기기 복구본은 보존되어 있습니다. 서버 버전을 보고 있습니다.');return;}
   if(action==='copy'){const original=structuredClone(record);await fresh();record.content=original.content;record.files=original.files.map(f=>({...f,uploaded:false}));record.recoveredFrom=original.id;record.dirty=true;await persist();render();schedule();return;}
   if(action==='remove'){record.content.attachmentIds=record.content.attachmentIds.filter(x=>x!==value);record.dirty=true;await persist();render();schedule();return;}
   if(action==='download'){const blob=await api('download',{id:record.id,fileId:value});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=record.snapshot?.files?.find(f=>f.id===value)?.name||'수업자료';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return;}
   if(action==='archive'){await flush();if(busy||record.dirty||record.pending||conflict)throw Error('저장이 완료된 뒤 보관해 주세요.');await api('archive',{id:record.id,revision:record.revision});record.status='archived';await persist();return list();}
   if(action==='retry'){const result=await api('retry',{id:record.id});record.status=result.status;return resume(record.id);}
   if(action==='submit'){
     if(busy||conflict)return notice('저장 중이거나 충돌이 있습니다. 저장 상태를 먼저 확인해 주세요.');
     locked=true;root.querySelectorAll('fieldset,button').forEach(el=>el.disabled=true);
     try{await flush();if(record.dirty||record.pending||!record.created||conflict)throw Error('초안 저장을 완료한 뒤 제출해 주세요.');await uploadFiles(record);const result=await api('submit',{id:record.id,revision:record.revision});record.status=result.status;await persist();await resume(record.id);}
     finally{locked=false;render();}
   }
 }
 window.openPortalLessonLogs=async function(){
   ensure();root.style.display='block';
   if(boundUid===uid()&&(initializing||record&&ownsRecord()&&record.status==='draft'))return;
   const opened=++session;record=null;context=null;initializing=true;boundUid=uid();listFilter={};chosenOwner=null;calendarMonth='';calendarDay='';closeTeacherPicker();queueFilter={};queueCursor=null;queuePrevious=[];queueResult='';queueSelected.clear();trackingEpoch++;
   root.innerHTML=chrome('수업일지 관리','작성과 저장, 제출까지 한곳에서.')+loading();
   try{if(!uid())throw Error('먼저 로그인해 주세요.');
     let nextContext;
     try{nextContext=await api('init');}
     catch(e){if(online())throw e;const cached=(await all()).find(r=>r.key==='init:'+uid());if(!cached)throw e;nextContext=cached.context;}
     if(opened!==session)return;
     if(!nextContext?.actor||!Array.isArray(nextContext.students))throw Error('수업일지 계정 정보를 불러오지 못했습니다. 다시 불러오기를 눌러 주세요.');
     context=nextContext;
     await put({key:'init:'+uid(),uid:uid(),context});
     if(opened!==session)return;
     initializing=false;
     syncViewedTeacher(true);
     if(canChoose(context.actor)&&overviewDefault&&overviewDefault!==context.actor.uid)chosenOwner=overviewDefault;
     if(context.actor.trackingOnly){journalTab='overview';await showTracking();}else await list();}
   catch(e){if(opened!==session)return;initializing=false;context=null;root.innerHTML=chrome('수업일지 관리','연결을 확인해 주세요.')+(window.hasPortalLegacyLog&&!window.hasPortalLegacyLog()?'':'<button data-action="legacy" class="ll-primary">'+filloutIcon+' Fillout 열기 ↗</button>');notice(e.message);}
 };
 window.refreshPortalJournalTeacher=function(){if(initializing||!canChoose(context?.actor))return;syncViewedTeacher(true);chosenOwner=overviewDefault;queueCursor=null;queuePrevious=[];queueResult='';calendarDay='';if(root&&root.style.display!=='none'&&!record){trackingPage=0;if(journalTab==='drafts')list();else if(journalTab==='sync')showQueue();else showTracking();}};
 window.addEventListener('online',()=>flush());
 window.addEventListener('offline',()=>{if(record?.status==='draft')message('오프라인 · 기기에 임시 보관','offline');});
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){persist().catch(storageError);flush();}});
 window.addEventListener('pagehide',()=>{persist().catch(()=>{});/* Network delivery is never assumed at pagehide. */});
 window.addEventListener('beforeunload',e=>{if(record?.dirty||record?.pending){persist().catch(()=>{});e.preventDefault();e.returnValue='';}});
 // Authentication changes must never leave the previous teacher's private editor visible.
 setInterval(()=>{if(boundUid&&boundUid!==uid()){closeTeacherPicker();record=null;context=null;initializing=false;boundUid=null;session++;trackingEpoch++;queueRows=[];queueSelected.clear();queueResult='';if(root){root.innerHTML='';root.style.display='none';}clearInterval(poll);clearTimeout(timer);}},1000);
 window.readPortalLessonCheck=range=>api('tracking',{...range,view:'overview'});
 window.openPortalJournalDate=async function(date){
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
   const owner=uid();
   if(record){await persist();await flush();if(busy||record?.dirty||record?.pending||conflict){notice('작성 중인 내용을 저장한 뒤 날짜별 현황을 열어 주세요.');return;}}
   if(uid()!==owner)return;
   if(context?.actor&&boundUid===owner&&record&&ownsRecord()){root.style.display='block';}
   else await window.openPortalLessonLogs();
   if(!owner||uid()!==owner||!context?.actor)return;
   journalTab='overview';trackingFilter={start:date,end:date,ownerUid:owner};await showTracking();
 };
 window.lessonLogLocalRecovery={open:window.openPortalLessonLogs};
})();
