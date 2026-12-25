(function(){
 'use strict';
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const icon=name=>`<span class="material-icons-round" aria-hidden="true">${name}</span>`;
 let installed=false,latest=null,latestScope='',latestPending=false,latestRequest=0,latestLoadedAt=0,noticeUid='',noticePending=false;
 let comparisonKey='',comparisonRequest=0;
 const teacher=()=>viewTeacherName||currentUser.name||'';
 const scope=()=>currentUser.uid+'|'+teacher();
 async function api(mode,extra={}){
   const token=await getTeacherPortalFirebaseIdToken_(false);
   const r=await fetch('https://asia-northeast3-fir-lms-prod.cloudfunctions.net/teacherPortalBootstrap',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({mode,...extra}),signal:AbortSignal.timeout(25000)});
   const data=await r.json();if(!r.ok||data.success!==true)throw Error(data.message||'조회하지 못했습니다. 다시 시도해 주세요.');return data;
 }
 function install(){
   if(installed||!$('dashboard-main'))return;installed=true;document.body.classList.add('home-renewal');
   const main=$('dashboard-main'),side=$('dashboard-sidebar');
   const brand=document.createElement('div');brand.className='ph-brand';brand.innerHTML=`<span class="ph-logo" aria-hidden="true"></span><div><strong>에스에듀</strong><small>강사 포털</small></div>`;side.prepend(brand);
   side.append(document.querySelector('.portal-version-dock'));
   const favorites=document.createElement('nav');favorites.className='ph-favorites';favorites.setAttribute('aria-label','즐겨찾기');favorites.innerHTML=`<a href="https://sedubanpo.github.io/sso/workspace/?app=lms" target="_top">${icon('layers')}<span>S-LMS</span>${icon('north_east')}</a><a href="https://sedubanpo.github.io/sso/workspace/?app=timetable" target="_top">${icon('calendar_month')}<span>라이브 시간표</span>${icon('north_east')}</a>`;side.querySelector('.portal-version-dock').before(favorites);
   const home=document.createElement('button');home.type='button';home.className='ph-nav-home';home.dataset.phPage='home';home.innerHTML=icon('home')+'홈';home.onclick=()=>window.portalHomeNavigate('home');brand.after(home);
   const admin=$('admin-panel');home.before(admin);
   const adminTools=document.createElement('div');adminTools.className='ph-admin-tools';
   const toolNames=['학생 관리','강사 관리','정보 새로 읽기','Supabase 업로드'];
   admin.querySelectorAll('.admin-primary-btn,.admin-utility-row>button').forEach((button,i)=>{button.title=toolNames[i];button.setAttribute('aria-label',toolNames[i]);adminTools.append(button);});admin.append(adminTools);
   const hero=$('mobile-greeting-card');main.prepend(hero);const clock=document.createElement('div');clock.className='ph-clock';clock.innerHTML='<span id="ph-clock-date"></span><strong id="ph-clock-time"></strong>';hero.append(clock);
   const mobileBrand=brand.cloneNode(true);mobileBrand.classList.add('ph-mobile-brand');hero.before(mobileBrand);
   const summary=document.createElement('section');summary.className='ph-summary';summary.setAttribute('aria-label','강사별 2개월 수업 현황');hero.after(summary);
   const profile=side.querySelector('.header-area');summary.append(profile);
   profile.querySelectorAll('.icon-btn').forEach((el,i)=>{el.setAttribute('role','button');el.setAttribute('aria-label',i?'로그아웃':'비밀번호 변경');el.tabIndex=0;el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click();}};});
   const month=document.createElement('div');month.className='ph-month';month.innerHTML=`<button type="button" aria-label="이전 달" onclick="changeMonth(-1)">${icon('chevron_left')}</button><strong id="ph-month-title"></strong><button type="button" aria-label="다음 달" onclick="changeMonth(1)">${icon('chevron_right')}</button><button type="button" class="ph-history" onclick="portalHomeNavigate('history')">${icon('history')}시수 변경 이력</button>`;summary.append(month);
   const readError=document.createElement('div');
   readError.id='ph-period-retry';readError.hidden=true;readError.setAttribute('role','alert');
   readError.innerHTML='<span>수업 현황을 불러오지 못했습니다.</span><button type="button" onclick="refreshCurrentHours()">다시 불러오기</button>';
   summary.append(readError,$('desktop-kpi-board'));
   const cards=[...$('desktop-kpi-board').children];
   cards.slice(0,2).forEach((card,i)=>card.insertAdjacentHTML('beforeend',`<div class="ph-trend" id="ph-trend-${i}" aria-live="polite">주간 비교 조회 중</div>`));
   cards.forEach((card,i)=>{card.insertAdjacentHTML('afterbegin',`<span class="ph-kpi-icon">${icon(['menu_book','schedule','description'][i])}</span>`);card.tabIndex=0;card.setAttribute('role','button');card.onclick=()=>i<2?openHoursModal():openKpiDetailModal('missing');card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();card.click();}};});
   const makeup=document.createElement('button');makeup.className='desktop-kpi-card ph-makeup';makeup.type='button';makeup.onclick=()=>openKpiDetailModal('makeup');makeup.innerHTML=`<span class="ph-kpi-icon">${icon('event_available')}</span><div class="desktop-kpi-label">보강 / 보충</div><div class="desktop-kpi-value" id="ph-makeup-count">—</div><div class="desktop-kpi-sub">선택 2개월에 등록된 수업 기준</div>`;$('desktop-kpi-board').append(makeup);
   const sign=document.createElement('section');sign.id='ph-sign';sign.className='ph-sign';sign.setAttribute('aria-live','polite');summary.after(sign);
   const lower=document.createElement('div');lower.className='ph-lower';sign.after(lower);
   const recent=document.createElement('section');recent.id='ph-recent';recent.className='ph-panel';lower.append(recent);
   lower.append($('desktop-event-board'));
   const rail=document.createElement('div');rail.className='ph-right';lower.append(rail);
   const notice=document.createElement('section');notice.id='ph-notices';notice.className='ph-panel';notice.innerHTML='<h2>공지사항 <small>S-LMS</small></h2><p class="ph-muted">공지를 불러오고 있습니다.</p>';rail.append(notice);
   const quick=document.createElement('section');quick.className='ph-panel';quick.innerHTML=`<h2>빠른 메뉴</h2><div class="ph-quick"><button onclick="openLink('log')">${icon('edit_note')}수업일지</button><button onclick="openLink('grades')">${icon('assessment')}성적 제출</button><button onclick="openHomeroomModal()">${icon('supervisor_account')}담임 업무</button><button onclick="openTimetableModal()">${icon('calendar_month')}주간 시간표</button></div>`;rail.append(quick);
   const nav=document.createElement('nav');nav.className='ph-bottom';nav.setAttribute('aria-label','강사 포털 메뉴');
   nav.innerHTML=`<button type="button" data-ph-page="home" onclick="portalHomeNavigate('home')">${icon('home')}홈</button><button type="button" data-ph-page="hours-modal" onclick="portalHomeNavigate('hours')">${icon('schedule')}시수 조회</button><button type="button" data-ph-page="lesson-log-page" onclick="openLink('log')">${icon('edit_note')}수업일지</button><button type="button" onclick="portalHomeNavigate('more',this)" aria-controls="dashboard-sidebar" aria-expanded="false" id="ph-more-toggle">${icon('more_horiz')}더보기</button>`;
   document.body.append(nav);
   const close=document.createElement('button');close.type='button';close.className='ph-menu-close';close.textContent='메뉴 닫기';close.onclick=()=>setMenuOpen(false);side.prepend(close);
   side.addEventListener('click',event=>{
     if(event.target.closest('.glass-card-menu,.ph-nav-home,.ph-admin-tools button,.admin-picker-btn,.btn-action,#portal-update-log-button,[data-ph-view],.ph-favorites a'))setMenuOpen(false);
   },true);
   syncCurrentPage('home');
   const dateFormat = new Intl.DateTimeFormat('ko-KR', { timeZone:'Asia/Seoul', month:'long', day:'numeric', weekday:'short' });
   const timeFormat = new Intl.DateTimeFormat('ko-KR', { timeZone:'Asia/Seoul', hour:'numeric', minute:'2-digit', hour12:true });
   const hourFormat = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Seoul', hour:'numeric', hourCycle:'h23' });
   function tick(){
     const now = new Date();
     $('ph-clock-date').textContent = dateFormat.format(now);
     $('ph-clock-time').textContent = timeFormat.format(now);
     updateGreetingCard(Number(hourFormat.format(now)));
   }
   tick();setInterval(tick,30000);installWorkspace();
 }
 const effectiveHours=r=>getCalculatedHours(r);
 function clockText(value){const m=String(value||'').match(/^(\d{1,2}):(\d{2})/);if(!m)return value||'시간 확인';const h=Number(m[1]);return `${h<12?'오전':'오후'} ${h%12||12}:${m[2]}`;}
 function hoursText(value){return `${formatRecognizedHours(value,0)}시간`;}
 function deltaMarkup(value,unit){const rounded=Math.round(value*100)/100,tone=rounded>0?'up':rounded<0?'down':'flat';return `<span class="ph-delta ${tone}">${icon(rounded>0?'trending_up':rounded<0?'trending_down':'trending_flat')}${rounded>0?'+':''}${unit==='H'?formatRecognizedHours(rounded):rounded}${unit}</span><span>지난주 대비</span>`;}
 const dayShift=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
 function weeklyTotals(rows,anchor){
   const start=dayShift(anchor,-6),previousStart=dayShift(anchor,-13),previousEnd=dayShift(anchor,-7);
   const recent={count:0,hours:0},previous={count:0,hours:0};
   rows.forEach(r=>{const date=r.dateKey,hours=effectiveHours(r);if(!date||hours<=0)return;const bucket=date>=start&&date<=anchor?recent:date>=previousStart&&date<=previousEnd?previous:null;if(bucket){bucket.count++;bucket.hours+=hours;}});
   return {recent,previous,start,end:anchor,previousStart,previousEnd};
 }
 async function loadComparison(force=false){
   if(typeof fetchTeacherMonthlyEntriesDirect_!=='function')return;
   const key=scope()+'|'+currentYear+'-'+currentMonth;if(!force&&key===comparisonKey)return;comparisonKey=key;
   const request=++comparisonRequest,year=currentYear,month=currentMonth,name=teacher();
   [0,1].forEach(i=>{const trend=$('ph-trend-'+i);trend.removeAttribute('title');trend.textContent='주간 비교 조회 중';});
   const read=async(y,m)=>parseTeacherDataEntries(await fetchTeacherMonthlyEntriesDirect_({year:y,month0:m,teacherName:name},force));
   try{
     const rows=window.PortalPeriod?(await Promise.all(PortalPeriod.months(year,month).map(m=>read(m.year,m.month0)))).flat():await read(year,month);const dates=rows.map(r=>r.dateKey).filter(Boolean).sort();const anchor=dates.at(-1);
     if(!anchor){if(request===comparisonRequest)[0,1].forEach(i=>$('ph-trend-'+i).textContent='선택 2개월의 등록 수업 없음');return;}
     const first=dayShift(anchor,-13),[py,pm]=first.split('-').map(Number);
     if(!rows.some(r=>String(r.dateKey||'').slice(0,7)===`${py}-${String(pm).padStart(2,'0')}`))rows.push(...await read(py,pm-1));
     if(request!==comparisonRequest||key!==scope()+'|'+currentYear+'-'+currentMonth)return;
     const total=weeklyTotals(rows,anchor),range=`${total.start.slice(5).replace('-','/')}–${anchor.slice(5).replace('-','/')} · 직전 7일 대비`;
     [total.recent.count-total.previous.count,total.recent.hours-total.previous.hours].forEach((v,i)=>{
       const el=$('ph-trend-'+i);el.innerHTML=deltaMarkup(v,i?'H':'건')+`<small class="ph-week-range">${range}</small>`;
       el.title=`최근 등록일 기준: ${total.start} ~ ${anchor} (${i?hoursText(total.recent.hours):total.recent.count+'건'}) / ${total.previousStart} ~ ${total.previousEnd} (${i?hoursText(total.previous.hours):total.previous.count+'건'}). 위 큰 숫자는 선택 2개월 누계입니다.`;
     });
   }catch(e){if(request===comparisonRequest){comparisonKey='';[0,1].forEach(i=>$('ph-trend-'+i).textContent='주간 비교를 불러오지 못했습니다.');}}
 }
 function paintLatest(){
   const sign=$('ph-sign'),recent=$('ph-recent');
   if(!sign||!recent)return;
   const rows=latest?.date&&Array.isArray(latest.rows)?latest.rows:[];
   const readonly=currentUser.staffReadOnly===true||normalizeTeacherName(teacher())!==normalizeTeacherName(currentUser.name);
   sign.setAttribute('aria-busy',String(latestPending));
   recent.setAttribute('aria-busy',String(latestPending));
   if(!rows.length){
     let title='결산할 수업이 없습니다',message='출결이 등록되면 최근 수업일의 결산 내역이 표시됩니다.',symbol='event_note',recentText='등록된 수업이 없습니다.';
     if(latestPending){
       title='최근 수업 조회 중';message='최근 수업일과 시수 동의 여부를 확인하고 있습니다.';symbol='schedule';recentText='수업 목록을 불러오고 있습니다.';
     }else if(latest?.error){
       title='최근 수업을 불러오지 못했습니다';message='다시 조회해 주세요.';symbol='error_outline';recentText='수업 목록을 불러오지 못했습니다.';
     }
     const retry=latest?.error?`<button type="button" onclick="refreshPortalHomeData(true)">다시 시도 ${icon('refresh')}</button>`:'';
     sign.innerHTML=`<div class="ph-sign-symbol">${icon(symbol)}</div><div class="ph-sign-copy"><h2>${title}</h2><p>${message}</p></div>${retry}`;
     recent.innerHTML=`<header><h2>지난 수업</h2></header><p class="ph-muted">${recentText}</p>`;
     return;
   }
   const sum=rows.reduce((total,row)=>total+effectiveHours(row),0);
   const status=sum<=0?'동의 대상 없음':latest.signed?'시수 동의 완료':'시수 동의 필요';
   const action=sum<=0||readonly?'결산 내역 조회':latest.signed?'서명 내역 확인':'확인 후 서명하기';
   sign.innerHTML=`<div class="ph-sign-symbol">${icon(sum<=0?'event_note':latest.signed?'verified':'draw')}</div><div class="ph-sign-copy"><h2>${esc(latest.date)} 수업 결산</h2><p>${rows.length}건 · ${hoursText(sum)} · ${status}</p></div><button type="button" onclick="openPortalLatestLesson()">${action} ${icon('chevron_right')}</button>`;
   const lessons=rows.slice(0,5).map(row=>{
     const hours=effectiveHours(row);
     const type=row.status==='당일취소'||String(row.status||'').includes('예고')?row.status:getClassTypeLabel(row);
     const tone=hours<=0?'':latest.signed?'signed':'pending';
     return `<button type="button" class="ph-lesson ${tone}" onclick="openPortalLatestLesson()"><span class="ph-lesson-time">${esc(clockText(row.start))}<br>${esc(clockText(row.end))}</span><span class="ph-lesson-person"><span class="ph-student">${renderPortalStudentName_(row.student,row)}</span><span class="ph-type">${esc(type)}</span></span><span class="ph-lesson-result"><strong>${hoursText(hours)}</strong><small class="ph-status ${tone}">${hours<=0?'동의 대상 아님':latest.signed?'동의 완료':'동의 필요'}</small></span>${icon('chevron_right')}</button>`;
   }).join('');
   recent.innerHTML=`<header><h2>지난 수업 <small>${rows.length}건</small></h2><button type="button" onclick="openPortalLatestLesson()">전체보기 ${icon('chevron_right')}</button></header><p class="ph-muted">${esc(latest.date)} · 최근 등록 수업일</p><div class="ph-lessons">${lessons}</div>`;
 }
 window.renderPortalHome=function(stats){
   install();if(!currentUser?.uid)return;
   $('ph-month-title').textContent=window.PortalPeriod?PortalPeriod.label(currentYear,currentMonth):`${currentYear}년 ${currentMonth+1}월`;
   $('ph-period-retry').hidden=!stats?.readError;
   $('desktop-kpi-board').setAttribute('aria-busy',String(!!stats?.pending&&!stats?.readError));
   $('ph-makeup-count').textContent=stats?.pending?'—':Number(stats?.makeupCount||0)+'회';
   const profile=$('dashboard-main').querySelector('.header-area');profile.setAttribute('aria-label',(currentUser.staffReadOnly?'실무자 · 출결 업로드 가능 · ':isAdminMode?'관리자 · ':'')+'현재 조회 강사 '+teacher());
   refreshPortalHomeData();loadPortalLmsNotices();loadComparison();window.maybeShowPortalLessonCheck?.();
 };
 window.refreshPortalHomeData=async function(force){
   install();if(!currentUser?.uid)return;
   if(force)loadComparison(true);
   const key=scope();if(!force&&latestScope===key&&(latestPending||Date.now()-latestLoadedAt<60000))return;
   latestScope=key;latest=null;latestPending=true;paintLatest();const id=++latestRequest;
   try{const result=await api('homeLatestHours',{teacherName:teacher()});if(id!==latestRequest||scope()!==key)return;latest=result;latestLoadedAt=Date.now();}
   catch(e){if(id===latestRequest&&scope()===key){latest={error:true};latestLoadedAt=Date.now();}}
   finally{if(id===latestRequest&&scope()===key){latestPending=false;paintLatest();}}
 };
 window.loadPortalLmsNotices=async function(force){
   install();const uid=currentUser?.uid;if(!uid||(!force&&noticeUid===uid)||noticePending)return;
   noticeUid=uid;noticePending=true;$('ph-notices').innerHTML='<h2>공지사항 <small>S-LMS</small></h2><p class="ph-muted">공지를 불러오고 있습니다.</p>';
   try{const data=await api('lmsNotices');if(currentUser.uid!==uid){noticeUid='';return;}
     $('ph-notices').innerHTML=`<header><h2>공지사항 <small>S-LMS</small></h2><button type="button" onclick="loadPortalLmsNotices(true)" aria-label="공지 새로고침">${icon('refresh')}</button></header><div class="ph-notice-list">${data.rows.length?data.rows.map(n=>`<details class="ph-notice"><summary><span class="ph-notice-dot" aria-hidden="true"></span><span class="ph-notice-title">${esc(n.content)}</span>${n.updatedAt?`<time datetime="${esc(n.updatedAt)}" title="${esc(n.updatedAt.slice(0,10))} 업데이트">${esc(n.updatedAt.slice(5,10).replace('-','.'))}</time>`:''}${icon('expand_more')}</summary><p>${esc(n.content)}</p></details>`).join(''):'<p class="ph-muted">등록된 공지사항이 없습니다.</p>'}</div>`;
   }catch(e){if(currentUser.uid===uid)$('ph-notices').innerHTML='<h2>공지사항</h2><p class="ph-muted">LMS 공지를 불러오지 못했습니다.</p><button onclick="loadPortalLmsNotices(true)">다시 시도</button>';}
   finally{noticePending=false;if(currentUser?.uid&&currentUser.uid!==uid)loadPortalLmsNotices();}
 };
 window.openPortalLatestLesson=function(){
   if(!latest?.date||!latest.rows?.length)return;
   const [y,m,d]=latest.date.split('-').map(Number),key=scope();
   currentYear=y;currentMonth=m-1;selectedDay=null;hoursFocusedStudentName='';
   openHoursModal(()=>{if(scope()===key&&currentYear===y&&currentMonth===m-1)selectDate(d,null);});
 };
 window.openPortalGradeGuide=function(){
   let guide=$('ph-grade-guide');
   if(!guide){
     guide=document.createElement('dialog');
     guide.id='ph-grade-guide';guide.setAttribute('aria-labelledby','ph-grade-title');guide.setAttribute('aria-describedby','ph-grade-instructions');
     guide.innerHTML=`<h2 id="ph-grade-title">성적 제출</h2>
       <p id="ph-grade-instructions">허브에서 <strong>에스LMS</strong>를 선택하세요. 권한이 있는 담당 학생의 성적을 입력할 수 있습니다.</p>
       <ol><li>학생 관리</li><li>성적 관리</li><li>성적 입력</li></ol>
       <footer><button type="button" autofocus>닫기</button><a href="https://sedubanpo.github.io/sso/workspace/?app=lms" target="_blank" rel="noopener noreferrer">허브 열기 ${icon('open_in_new')}<span class="ph-sr-only">새 탭</span></a></footer>`;
     guide.querySelector('button').onclick=()=>guide.close();
     document.body.append(guide);
   }
   if(!guide.open)guide.showModal();
 };
 let menuOpener=null;
 function setMenuOpen(open,trigger){
   if(open===document.body.classList.contains('ph-menu-open'))return;
   document.body.classList.toggle('ph-menu-open',open);
   document.querySelectorAll('[aria-controls="dashboard-sidebar"]').forEach(button=>button.setAttribute('aria-expanded',String(open)));
   if(open){
     menuOpener=trigger||document.activeElement;
     document.querySelector('.ph-menu-close').focus({preventScroll:true});
   }else{
     if(menuOpener?.isConnected&&menuOpener.getClientRects().length)menuOpener.focus({preventScroll:true});
     menuOpener=null;
   }
 }
 function syncCurrentPage(pageId){
   document.querySelectorAll('[data-ph-page]').forEach(button=>{
     if(button.dataset.phPage===pageId)button.setAttribute('aria-current','page');
     else button.removeAttribute('aria-current');
   });
 }
 window.portalHomeNavigate=function(target,trigger){
   if(target==='more'){setMenuOpen(!document.body.classList.contains('ph-menu-open'),trigger);return;}
   setMenuOpen(false);
   if(target==='home'){window.portalWorkspaceHome?.();$('dashboard-main').scrollTop=0;window.scrollTo(0,0);}
   else {openHoursModal();if(target==='history')toggleHoursHistory();}
 };
 function installWorkspace(){
   const main=$('dashboard-main'),side=$('dashboard-sidebar');
   const utilities=document.createElement('div');utilities.className='ph-view-tools';
   utilities.innerHTML=`<button type="button" onclick="portalHomeNavigate('more',this)" aria-controls="dashboard-sidebar" aria-expanded="false" aria-label="전체 메뉴">${icon('menu')}</button><button type="button" onclick="openPortalUpdateLogModal()">${icon('history_edu')}업데이트</button><span class="ph-view-switch" aria-label="화면 보기"><button type="button" data-ph-view="desktop" onclick="portalSetView('desktop')" aria-label="PC 보기">${icon('desktop_windows')}<span>PC</span></button><button type="button" data-ph-view="mobile" onclick="portalSetView('mobile')" aria-label="모바일 보기">${icon('smartphone')}<span>모바일</span></button></span>`;
   main.prepend(utilities);
   const mobileFavorites=side.querySelector('.ph-favorites').cloneNode(true);mobileFavorites.classList.add('ph-mobile-favorites');utilities.after(mobileFavorites);
   ['desktop','mobile'].forEach(mode=>{const button=$('portal-preview-'+mode);button.onclick=()=>window.portalSetView(mode);button.dataset.phView=mode;button.setAttribute('aria-label',mode==='desktop'?'PC 보기':'모바일 보기');});
   $('portal-layout-toggle').setAttribute('aria-label','화면 보기 전환');
   window.portalSetView=mode=>{
     setDashboardLayoutPreview(mode);
     document.body.classList.toggle('ph-force-desktop',mode==='desktop');
     if(typeof setHoursLayoutPreview==='function')setHoursLayoutPreview(mode);
     syncView();
   };
   function syncView(){const mobile=document.body.classList.contains('dashboard-mobile-preview')||(!document.body.classList.contains('ph-force-desktop')&&window.innerWidth<=767);document.querySelectorAll('[data-ph-view]').forEach(b=>{const active=b.dataset.phView===(mobile?'mobile':'desktop');b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});}
   new MutationObserver(syncView).observe(document.body,{attributes:true,attributeFilter:['class']});window.addEventListener('resize',syncView);syncView();
   const host=document.createElement('div');host.id='ph-page-host';host.hidden=true;main.append(host);
   const bar=document.createElement('div');bar.className='ph-page-bar';bar.innerHTML=`<button type="button" onclick="portalHomeNavigate('home')">${icon('arrow_back')}홈으로</button><span>강사 포털</span>`;host.append(bar);
   // Only primary workspaces become pages. Confirmations, editors and detail dialogs retain their focus/close behavior.
   const ids=['hours-modal','timetable-modal','homeroom-modal','info-modal','update-log-modal','student-stats-modal','student-monthly-stats-modal','student-stop-dashboard-modal','teacher-student-flow-modal','teacher-class-status-modal','total-class-analysis-modal','review-modal','classlog-audit-modal'];
   const pages=ids.map($).filter(Boolean);let active=null;
   function closePage(page,switching=false){
     if(page.id==='hours-modal')closeHoursModal();
     else if(page.id==='homeroom-modal')closeHomeroomModal();
     else if(page.id==='update-log-modal')closePortalUpdateLogModal();
     else if(page.classList.contains('admin-management-modal'))closeAdminScopedModal(page.id,{restoreScope:!switching});
     else page.style.display='none';
   }
   window.portalWorkspaceHome=()=>{pages.filter(p=>p.style.display!=='none').forEach(p=>closePage(p));};
   const observer=new MutationObserver(records=>{
     const opened=records.map(r=>r.target).filter(p=>p.style.display!=='none');
     const next=opened.at(-1)||pages.find(p=>p.style.display!=='none')||null;
     if(next===active)return;
     const toolbar=$('tt-workspace-toolbar'), timetable=$('timetable-modal');
     bar.classList.toggle('ph-timetable-bar',next?.id==='timetable-modal');
     if(toolbar){if(next?.id==='timetable-modal')bar.append(toolbar);else timetable.querySelector('.modal-sheet').prepend(toolbar);}
     active=next;pages.filter(p=>p!==next&&p.style.display!=='none').forEach(p=>closePage(p,!!next));
     host.hidden=!next;document.body.classList.toggle('ph-page-active',!!next);
     syncCurrentPage(next?.id||'home');
     if(next){setMenuOpen(false);main.scrollTop=0;window.scrollTo(0,0);next.tabIndex=-1;next.focus({preventScroll:true});}
   });
   pages.forEach(page=>{page.classList.add('ph-workspace-page');host.append(page);observer.observe(page,{attributes:true,attributeFilter:['style']});});
   window.registerPortalWorkspacePage=page=>{if(pages.includes(page))return;pages.push(page);page.classList.add('ph-workspace-page');host.append(page);observer.observe(page,{attributes:true,attributeFilter:['style']});};
 }
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('ph-menu-open')){e.preventDefault();setMenuOpen(false);}});
 install();
 if(typeof module!=='undefined')module.exports={effectiveHours,esc,clockText,deltaMarkup,hoursText,weeklyTotals,dayShift};
})();
