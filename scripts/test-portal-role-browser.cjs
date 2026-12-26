// Browser acceptance checks for the portal. All network requests are intercepted.
// Run with Node + Playwright, Chrome and WebKit. No credentials or live records.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, webkit} = require('playwright');
const root = path.resolve(__dirname, '..');
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const teachers = [
  {uid:'instructor-a',name:'가온',subject:'국어',phone:'01000000001'},
  {uid:'instructor-b',name:'나래',subject:'영어',phone:'01000000002'},
  {uid:'no-journal',name:'다온',subject:'수학',phone:'01000000003'}
];
const staffAccount = {uid:'staff',name:'검토자',subject:'운영'};
const roster = [
  {studentId:'s1',studentName:'예솔',school:'가상고',grade:'2',instructorId:'010-0000-0001',subject:'국어'},
  {studentId:'s2',studentName:'은별',school:'가상중',grade:'1',instructorId:'instructor-a',subject:'문학'},
  {studentId:'s3',studentName:'다슬',school:'가상고',grade:'1',instructorId:'instructor-b',subject:'영어'}
];
const lessons = [
  ['2026-12-21',0,0],['2026-12-23',1,0],['2026-12-25',0,0],['2026-12-25',1,0],
  ['2026-12-28',0,0],['2027-01-01',1,0],['2026-12-25',2,1]
].map(([dateKey,i,t],n) => ({
  attendanceLogId:'42222222-2222-4222-8222-'+String(n+1).padStart(12,'0'),
  dateKey,studentId:roster[i].studentId,student:roster[i].studentName,school:roster[i].school,grade:roster[i].grade,
  teacher:teachers[t].name,category:'개별정규',className:'개별정규',status:'출석',hours:2,start:'15:00',end:'17:00'
}));
async function fixture(page,staff) {
  const actor = staff ? staffAccount : teachers[0];
  await page.addInitScript(({actor,staff,roster,teachers}) => {
    // Let the real reminder use the same read and role paths as the portal.
    window.calls = [];
    window.lessonLogTestAdapter = {uid:actor.uid, linked:false, api:async function(action,payload) {
      calls.push({action,...payload});
      if (action==='init') {
        if (this.linked==='error') throw Error('simulated outage');
        return {actor:{...actor,admin:false,trackingOnly:staff},teacherLinked:staff?undefined:this.linked,
          teachers:staff?teachers.slice(0,2):[], deletedIds:[],lessonTypes:['개별정규'],
          students:staff?[]:roster.map(s=>({...s,name:s.studentName}))};
      }
      if (action==='create'&&!staff) return {revision:0};
      if (action==='save'&&!staff) return {revision:(payload.revision||0)+1};
      if (action==='studentLink'&&!staff) {
        if (this.deferCheck) return new Promise(resolve=>{window.completeHint=()=>resolve({status:'missing'});});
        return {status:this.studentStatus||'missing'};
      }
      if (action==='tracking'||action==='list') return {
        rows:action==='tracking'&&!staff?[{classDate:'2026-12-25',minutes:120,status:'missing',studentName:'예솔',studentId:'s1'}]:[],
        deletedIds:[],source:'connected',staff
      };
      throw Error('unexpected journal action '+action);
    }};
  },{actor,staff,roster,teachers});
  await page.route('**/*', async route=>{
    const req=route.request(),url=new URL(req.url());
    const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*'};
    if (url.origin==='https://localhost') {
      const file=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
      if (!file.startsWith(root+path.sep)||!mime[path.extname(file)]||!fs.existsSync(file)) return route.fulfill({status:404,body:''});
      return route.fulfill({contentType:mime[path.extname(file)],body:fs.readFileSync(file)});
    }
    if (url.hostname==='fonts.googleapis.com') {
      const body=process.env.PORTAL_ICON_FONT
        ? '@font-face{font-family:Round;src:url("https://fonts.gstatic.com/icons.otf")}.material-icons-round{font:normal 24px/1 Round;white-space:nowrap;display:inline-block;font-feature-settings:"liga";}'
        : '.material-icons-round{display:inline-block;width:1em;height:1em;line-height:1;overflow:hidden;white-space:nowrap;}';
      return route.fulfill({headers,body,contentType:'text/css'});
    }
    if (url.hostname==='fonts.gstatic.com'&&process.env.PORTAL_ICON_FONT) return route.fulfill({headers,contentType:'font/otf',body:fs.readFileSync(process.env.PORTAL_ICON_FONT)});
    if (req.method()==='OPTIONS') return route.fulfill({headers,body:''});
    if (url.pathname.endsWith('/teacherHoursConsent')) return route.fulfill({headers,json:{success:true,today:'2026-12-26',days:[],blocked:false}});
    if (url.pathname.endsWith('/teacherPortalBootstrap')&&req.method()==='POST') {
      const {mode,teacherName,monthKey}=req.postDataJSON();
      const rows=lessons.filter(r=>r.teacher===teacherName&&r.dateKey==='2026-12-25');
      const result=mode==='homeLatestHours'?{date:rows.length?'2026-12-25':'',rows,signed:false}
        :mode==='hoursUploadDays'?{monthKey,uploadedDates:Array.from({length:25},(_,i)=>'2026-12-'+String(i+1).padStart(2,'0'))}:{rows:[]};
      return route.fulfill({headers,json:{success:true,...result}});
    }
    return route.fulfill({headers,contentType:mime[path.extname(url.pathname)]||'text/plain',body:''});
  });
  await page.clock.setFixedTime(new Date('2026-12-26T00:00:00Z'));
  await page.goto('https://localhost/');
  await page.evaluate(({actor,teachers,staff,roster,lessons})=>{
    const {uid,name,subject}=actor;
    const auth={currentUser:{uid,getIdToken:async()=>'synthetic-token'}};
    teacherPortalFirebaseState.auth=auth;
    initializeTeacherPortalFirebaseAuth_=async()=>({auth,firestore:{collection:()=>({
      where(){return this;},onSnapshot(){return ()=>{};},get:async()=>({docs:[]})
    })}});
    getTeacherPortalFirebaseIdToken_=async()=>'synthetic-token';
    preparePortalSupabaseCanary_=async()=>({enabled:false});
    startStudentManagementWarmup=()=>{};
    const monthRows=(teacher,year,month)=>lessons.filter(r=>r.teacher===teacher&&r.dateKey.startsWith(year+'-'+String(month).padStart(2,'0')));
    fetchTeacherMonthlyEntriesDirect_=async req=>monthRows(req.teacherName,req.year,req.month0+1);
    const cachedWeek=getWeekTimetableCachedRows;
    getWeekTimetableCachedRows=req=>window.weekFailure&&req.year===2027?null:cachedWeek(req);
    fetchWeekTimetableMonthDirect=async req=>{
      if(window.weekFailure&&req.year===2027)throw Error('month failure');
      return parseTeacherDataEntries(await fetchTeacherMonthlyEntriesDirect_(req));
    };
    const backend=async(action,payload={})=>{
      const {year,month,teacherName}=payload;
      if(action==='getTeacherHoursDashboardData'){
        calls.push({action,year,month,teacherName});
        if(window.blockPeriod)await new Promise(resolve=>{window.releasePeriod=resolve;});
        if(window.periodFailure)return {success:false};
      }
      return {success:true,data:[],rows:[],dayMap:{},state:{teacherName,rows:monthRows(teacherName,year,month),auxiliary:{signedDateMap:{'2026-12-25':false},fetchedAt:Date.now()}}};
    };
    portalApiBackends.gas=portalApiBackends.supabase=backend;
    const homeroomStudents=staff?roster:roster.slice(0,2);
    runLoginBootstrapRequest_=(_payload,ok)=>ok({success:true,studentList:[],homeroomStudents,slmsTeacherMap:{}});
    return onLogin({success:true,firebaseUid:uid,loginId:actor.phone||uid,name,subject,
      profileSource:'firestore-direct',isAdmin:staff,staffReadOnly:staff,teacherList:staff?[actor,...teachers]:[actor],
      studentList:[],slmsTeacherMap:{},homeroomStudents:[],links:{task:'https://example.invalid/teacher'},common:[]});
  },{actor,teachers,staff,roster,lessons});
  await page.locator('#dashboard-main').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  // The mock blocks external Firebase scripts, including the initial session restore.
  await page.evaluate(()=>document.querySelectorAll('.toast-msg').forEach(t=>t.remove()));
}

async function run(engine,width,staff) {
  const mobile=width<768,role=staff?'staff':'teacher';
  const browser=await engine.launch(engine===chromium?{channel:process.env.CHROME_CHANNEL||'chrome'}:{});
  const page=await browser.newPage({viewport:{width,height:mobile?800:930},timezoneId:'Asia/Seoul',locale:'ko-KR',hasTouch:mobile,serviceWorkers:'block'});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  let stage='login';
  const pick=selector=>page.locator(selector);
  const hit=loc=>mobile?loc.tap():loc.click();
  const shot=async name=>{
    if(process.env.PORTAL_QA_SHOTS)await page.screenshot({path:path.join(process.env.PORTAL_QA_SHOTS,role+'-'+width+'-'+name+'.png')});
  };
  const home=async()=>{
    await hit(pick((mobile?'.ph-bottom':'#dashboard-sidebar')+' [data-ph-page="home"]'));
    await pick('#ph-sign').waitFor();
  };
  const quick=async label=>hit(pick('.ph-quick').getByRole('button',{name:label}));
  const fit=async selector=>{
    const overflow=await pick(selector).evaluate(el=>({inside:el.scrollWidth-el.clientWidth,body:document.documentElement.scrollWidth-innerWidth}));
    assert(overflow.inside<=2&&overflow.body<=2,selector+' overflow '+JSON.stringify(overflow));
  };
  const choose=async name=>{
    if(mobile)await hit(pick('.ph-bottom [aria-controls="dashboard-sidebar"]'));
    await hit(pick('#portal-teacher-picker'));
    await pick('#teacher-picker-search').fill(name);
    await hit(pick('#teacher-picker-list [data-teacher-index]').filter({hasText:name}));
  };
  try {
    await fixture(page,staff);
    if(staff) await choose('가온');
    else {
      if(mobile)await hit(pick('.ph-bottom [aria-controls="dashboard-sidebar"]'));
      assert.equal(await pick('#portal-teacher-picker').isVisible(),false);
      if(mobile)await hit(pick('.ph-menu-close'));
    }
    await pick('.ph-lesson').first().waitFor();
    assert.match(await pick('#ph-recent').innerText(),/예솔/);
    await fit('#dashboard-main');
    if (mobile) {
      const collisions = await page.evaluate(()=>{
        const hours=[];
        for (const hour of [5,8,11,13,15,18,20,23,9]) {
          updateGreetingCard(hour);
          const text=document.querySelector('.greeting-content').getBoundingClientRect();
          const clock=document.querySelector('.ph-clock').getBoundingClientRect();
          if(text.bottom>clock.top && text.right>clock.left)hours.push(hour);
        }
        return hours;
      });
      assert.deepEqual(collisions,[]);
    }
    await page.evaluate(()=>{document.querySelectorAll('.toast-msg').forEach(t=>t.remove());document.querySelector('#dashboard-main').scrollTop=0;});
    if(!staff){
      stage='reminder';
      await pick('#portal-lesson-check [data-check="hours"]').waitFor();
      await fit('#portal-lesson-check .pc-panel');
      const reminder=pick('#portal-lesson-check');
      const assertReachable=async locator=>{
        assert(await locator.evaluate(button=>{
          const r=button.getBoundingClientRect();
          return button.contains(document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2));
        }), 'navigation or clipping hid the checklist action');
      };
      await assertReachable(reminder.locator('[data-check="hours"]'));
      await assertReachable(reminder.locator('footer button'));
      await shot('reminder');
      await hit(reminder.locator('footer button'));
      await assertReachable(reminder.locator('.pc-launch'));
      await hit(reminder.locator('.pc-launch'));
      await reminder.locator('[data-check="hours"]').waitFor();
      if(mobile){
        await page.setViewportSize({width,height:514});
        await hit(reminder.locator('[data-date="2026-12-25"]'));
        await assertReachable(reminder.locator('[data-check="hours"]'));
        await page.setViewportSize({width,height:800});
      }else{
        await page.keyboard.press('Escape');
        await hit(reminder.locator('.pc-launch'));
        await reminder.locator('[data-check="hours"]').waitFor();
      }
      await hit(reminder.locator('[data-date="2026-12-25"]'));
      await assertReachable(reminder.locator('[data-check="journal"]'));
      const count=await page.evaluate(()=>calls.filter(c=>c.action==='getTeacherHoursDashboardData').length);
      await hit(pick('#portal-lesson-check [data-check="hours"]'));
      await pick('#cal-grid [data-day="25"][aria-pressed="true"]').waitFor();
      assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='getTeacherHoursDashboardData').length),count+1);
      await home();
      await hit(reminder.locator('.pc-launch'));
      await hit(reminder.locator('[data-check="journal"]'));
      await pick('#lesson-log-page .ll-overview-heading').waitFor();
      assert.equal(await pick('[data-tracking="start"]').inputValue(),'2026-12-25');
      assert.equal(await pick('[data-tracking="end"]').inputValue(),'2026-12-25');
      assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='tracking').at(-1).ownerUid),'instructor-a');
      await home();
    }else assert.equal(await pick('#portal-lesson-check').isVisible(),false);
    await shot('home');
    stage='grade';
    for (const area of ['#dashboard-sidebar','.ph-quick']) {
      const gradeLink=pick(area+' a.ph-grade-link');
      assert.equal(await gradeLink.getAttribute('href'),'https://sedubanpo.github.io/sso/workspace/?app=lms');
      assert.equal(await gradeLink.getAttribute('target'),'_blank');
      assert.match(await gradeLink.getAttribute('rel'),/noopener/);
      assert.match(await gradeLink.textContent(),/성적 제출.*S-LMS/);
    }
    assert.match(await pick('.ph-grade-path').innerText(),/학생 관리 → 성적 관리 → 성적 입력/);
    await fit('.ph-quick');
    stage='recent';
    const before=await page.evaluate(()=>calls.filter(c=>c.action==='getTeacherHoursDashboardData').length);
    await hit(pick('.ph-lesson').first());
    await pick('#cal-grid [data-day="25"][aria-pressed="true"]').waitFor();
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='getTeacherHoursDashboardData').length),before+1);
    await page.waitForFunction(()=>HoursUploadDays.status('2026-12')==='ready');
    assert.equal(await pick('#cal-grid [data-day="26"] .hours-upload-tag').count(),1);
    assert.equal(await pick('#cal-grid [data-day="25"] .hours-upload-tag').count(),0);
    await fit('#hours-modal');
    assert.equal(await pick('#daily-detail .btn-log-submit').first().isVisible(),!staff);
    if(staff)assert.equal(await pick('#daily-detail .log-btn.submit').first().isVisible(),false);
    assert.equal(await pick('#daily-detail .hours-slot-time').count(),1);
    await shot('hours');
    await home();
    stage='weekly search';
    await quick('주간 시간표');
    const search=pick('#tt-search');
    await search.waitFor();
    await search.fill('은별');
    await pick('#tt-grid').getByText('은별',{exact:false}).first().waitFor({state:'attached'});
    if(mobile)await pick('.pt-mobile-week').getByText(/은별/).first().waitFor();
    await fit('#timetable-modal');
    await fit('.ph-timetable-bar');
    assert.match(await pick('#tt-selected-meta').innerText(),/이미지.*모든 학생/);
    assert(await pick('#tt-selected-meta').isVisible());
    assert.match(await pick('#tt-teacher-meta').innerText(),/국어/);
    await shot('week');
    // Render real canvas images in memory. Never write to the user's clipboard.
    await page.evaluate(()=>{
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{write:async function(items){
        if(window.denyClipboard)throw new Error('denied');
        const blob=await items[0].getType('image/png');
        const image=await createImageBitmap(blob);
        window.copied={type:blob.type,width:image.width,height:image.height};
        image.close();
      }}});
    });
    await hit(pick('#tt-copy-button'));
    await pick('#tt-copy-status').getByText(/복사했습니다/).waitFor();
    const week=await page.evaluate(()=>window.copied);
    assert.equal(week.type,'image/png');
    assert(week.width>0&&week.height>0);
    await pick('#tt-copy-day').selectOption('2');
    await hit(pick('#tt-copy-button'));
    await pick('#tt-copy-status').getByText(/수요일.*복사했습니다/).waitFor();
    assert((await page.evaluate(()=>window.copied.width))<week.width);
    await page.evaluate(()=>window.denyClipboard=true);
    await hit(pick('#tt-copy-button'));
    await pick('#tt-copy-status').getByText(/클립보드 권한/).waitFor();
    await fit('.ph-timetable-bar');
    await pick('#tt-copy-day').selectOption('all');
    await search.fill('없는학생QC');
    await hit(pick('#tt-grid').getByRole('button',{name:'검색 지우기'}));
    assert.equal(await search.inputValue(),'');
    assert.equal(await page.evaluate(()=>getWeekTimetableVisibleRows().length),4);
    stage='year boundary failure';
    await page.evaluate(()=>window.weekFailure=true);
    await hit(pick('button[aria-label="다음 주"]').filter({visible:true}).first());
    const retry=pick('#tt-grid').getByRole('button',{name:'다시 시도'});
    await retry.waitFor();
    await fit('.ph-timetable-bar');
    await shot('week-retry');
    assert.match(await pick('#week-range-text').innerText(),/2026.*12\/28.*2027.*1\/3/);
    assert(await pick('#tt-copy-button').isDisabled());
    await search.fill('예솔');
    await retry.waitFor();
    await search.fill('');
    await page.evaluate(()=>window.weekFailure=false);
    await hit(retry);
    await page.waitForFunction(()=>!document.querySelector('#tt-copy-button').disabled);
    await fit('.ph-timetable-bar');
    await shot('new-year');
    assert.deepEqual(await page.evaluate(()=>getWeekTimetableVisibleRows().map(r=>r.student).sort()),['예솔','은별']);
    await home();
    stage='homeroom';
    await quick('담임 업무');
    const cards=pick('#hrm-student-list [data-student-key]');
    await cards.first().waitFor();
    assert.equal(await cards.count(),2);
    await fit('#homeroom-modal');
    if(mobile)await hit(cards.nth(1));else await cards.nth(1).press('Enter');
    assert.equal(await cards.nth(1).getAttribute('aria-pressed'),'true');
    if(!mobile)assert(await cards.nth(1).evaluate(el=>document.activeElement===el));
    assert.equal(await pick('#hrm-detail a').first().getAttribute('href'),'https://sedubanpo.github.io/sso/workspace/?app=lms');
    assert.equal(await pick('#hrm-detail a').count(),staff?1:2);
    await shot('homeroom');
    await pick('#hrm-search-input').fill('없는담임QC');
    assert.match(await pick('#hrm-student-list').innerText(),/검색과 일치/);
    assert.equal(await pick('#hrm-detail').innerText(),'');
    await pick('#hrm-search-input').fill('');
    if(staff){
      await choose('나래');
      await cards.filter({hasText:'다슬'}).waitFor();
      assert.equal(await cards.count(),1);
      await choose('가온');
      await cards.filter({hasText:'예솔'}).waitFor();
    }
    await home();
    stage='journal';
    await quick('수업일지');
    const journal=pick('#lesson-log-page');
    if(staff){
      await journal.locator('.ll-overview-heading').getByText(/가온/).waitFor();
      assert.equal(await journal.locator('[data-action="new"]').count(),0);
      await choose('나래');
      await journal.locator('.ll-overview-heading').getByText(/나래/).waitFor();
      await choose('다온');
      await journal.getByText(/일지 계정을 확인할 수 없습니다/).waitFor();
      assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.action==='tracking').map(c=>c.ownerUid)),['instructor-a','instructor-b']);
      await hit(journal.locator('[data-action="teacher-picker"]'));
      await hit(journal.locator('[data-action="teacher-select"][data-id="instructor-a"]'));
      await journal.locator('.ll-overview-heading').getByText(/가온/).waitFor();
      assert(await pick('#lesson-log-page [data-id="overview"]').getByText('강사별 현황').count());
      assert(await pick('#toast-container [data-notice-key="teacher-view"]').count()<=1);
      await shot('tracking');
      await home();
      stage='teacher KPI';
      await page.evaluate(()=>{ window.blockPeriod=true; window.periodFailure=true;});
      await choose('가온');
      await page.waitForFunction(()=>!!window.releasePeriod);
      assert(await page.evaluate(()=>window.portalHoursPeriodProjection.pending&&!window.portalHoursPeriodProjection.rows.length));
      await page.evaluate(()=>{window.blockPeriod=false;window.releasePeriod();});
      await pick('#ph-period-retry').waitFor();
      await page.evaluate(()=>window.periodFailure=false);
      await hit(pick('#ph-period-retry button'));
      await page.waitForFunction(()=>window.portalHoursPeriodProjection?.rows?.length>0&&!window.portalHoursPeriodProjection.error);
      assert.equal(await pick('#ph-period-retry').isVisible(),false);
    }else{
      const link=journal.locator('[data-link-status]');
      await link.waitFor();
      assert.equal(await journal.locator('[data-action="legacy"]').count(),0);
      await fit('#lesson-log-page');
      await shot('link');
      await hit(journal.locator('[data-action="new"]'));
      const title=journal.locator('[data-field="title"]');
      await title.fill('기말고사 복습');
      await journal.locator('[data-student-search]').fill('예솔');
      await journal.getByText(/예솔.*선택됨/).waitFor();
      await page.evaluate(()=>lessonLogTestAdapter.linked='error');
      await hit(link.locator('button'));
      await link.getByText(/확인하지 못했습니다/).waitFor();
      assert.equal(await title.inputValue(),'기말고사 복습');
      await page.evaluate(()=>lessonLogTestAdapter.linked=true);
      await hit(link.locator('button'));
      await link.getByText(/연결되었습니다/).waitFor();
      await page.waitForFunction(()=>calls.some(c=>c.action==='save'&&c.content.title==='기말고사 복습'));
      const hint=journal.locator('[data-student-link]');
      await hint.getByText(/학생의 일지 제출 연결이 필요합니다/).waitFor();
      await hint.scrollIntoViewIfNeeded();
      await shot('student-link');
      await page.evaluate(()=>lessonLogTestAdapter.studentStatus='available');
      await hit(hint.locator('button'));
      await hint.waitFor({state:'hidden'});
      assert.equal(await title.inputValue(),'기말고사 복습');
      const student=journal.locator('[data-student-search]');
      await page.evaluate(()=>lessonLogTestAdapter.deferCheck=true);
      await student.fill('은별');
      await title.focus();
      await page.waitForFunction(()=>!!window.completeHint);
      await student.fill('예솔');
      await page.evaluate(()=>{lessonLogTestAdapter.deferCheck=false;window.completeHint();});
      await title.focus();
      await page.waitForFunction(()=>calls.filter(c=>c.action==='studentLink'&&c.studentId==='s1').length>=3);
      await hint.waitFor({state:'hidden'});
      await fit('#lesson-log-page');
      await shot('editor');
      await home();
      await quick('수업일지');
      assert.equal(await title.inputValue(),'기말고사 복습');
      assert.equal(await journal.locator('[data-action="teacher-picker"]').count(),0);
    }
    assert.equal(await page.evaluate(()=>calls.some(c=>['submit','archive','delete','retryBatch'].includes(c.action))),false);
    assert.deepEqual(errors,[]);
    console.log('PASS',engine.name(),width,role,stage);
  } catch(e) {
    console.error('FAIL',engine.name(),width,role,stage,errors.slice(0,3),e.stack.slice(0,690));
    await shot('fail');
    process.exitCode=1;
  } finally {await browser.close();}
}
module.exports={fixture};
if(require.main===module)(async()=>{
  const screens=[[chromium,1440,false],[webkit,375,false],[webkit,320,false],[chromium,1440,true],[webkit,320,true]];
  if(process.env.PORTAL_QA_EXTENDED)screens.push([chromium,412,false],[chromium,768,true],[webkit,1024,false],[chromium,412,true]);
  for(const [engine,width,staff] of screens){
    if(!process.env.QA_VIEW||process.env.QA_VIEW===width+(staff?'s':'t'))await run(engine,width,staff);
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
