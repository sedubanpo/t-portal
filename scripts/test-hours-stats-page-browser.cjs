// node scripts/test-hours-stats-page-browser.cjs (Playwright, Chrome and WebKit required).
// Every request is intercepted. This test uses synthetic students and requires no account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const root = path.resolve(__dirname, '..');
const teacher = '검증강사';
const month = '2026-11';
const records = [
  [1, '개별학생', '출석', 2], [1, '개인학생', '출석', 2.5, '', '1:1수업'],
  [2, '등록학생', '당일취소', 0], [3, '비고학생', '결석예고', 0],
  [4, '동일학생', '결석예고', 0], [4, '동일학생', '결석예고', 0],
  [6, '등록학생', '보강', 2], [7, '비고학생', '보충', 2, '11/3 결석예고 보충'],
  [8, '동일학생', '보강', 2, '11/4 결석예고 보강'],
  [9, '날짜학생', '결석예고 · 실제 대체수업', 2, '10/22 결석예고 보강'],
  [10, '미상학생', '직보', 2], [11, '약칭학생', '당취', 3], [12, '띄어쓰기학생', '당일 취소', 2]
].map(([day, student, status, hours, note = '', category = '개별정규'], index) => ({
  attendanceLogId: '32222222-2222-4222-8222-' + String(index + 1).padStart(12, '0'),
  dateKey: month + '-' + String(day).padStart(2, '0'), teacher, student, school:'예시고', grade:'2',
  status, hours, note, category, className: category, start: index === 5 ? '17:00' : '15:00', end: '19:00'
}));
const registered = [{source:records[2], makeup:records[6]}];
const types = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'};

async function test(engine, mobile) {
  const browser = await engine.launch(mobile ? {} : {channel: process.env.CHROME_CHANNEL || 'chrome'});
  try {
    const page = await browser.newPage({
      viewport: mobile ? {width:320,height:720} : {width:1440,height:900},
      hasTouch:mobile, timezoneId:'Asia/Seoul', locale:'ko-KR', serviceWorkers:'block'
    });
    page.setDefaultTimeout(9000);
    const errors = [];
    let partial = false, lookups = 0, uploadUnavailable = false;
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.portalReminderTestAdapter = {user:() => null};
      window.lessonLogTestAdapter = {uid:'qa', api:async action => action === 'init' ?
        {actor:{uid:'qa',name:'검증강사'},teachers:[],students:[],deletedIds:[]} : {rows:[],deletedIds:[]}};
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      const headers = {'access-control-allow-origin':'*', 'access-control-allow-headers':'*'};
      if (url.hostname === 'portal.test') {
        const file = path.join(root, decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html');
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({status:404,body:''});
        return route.fulfill({contentType:types[path.extname(file)] || 'application/octet-stream',body:fs.readFileSync(file)});
      }
      if (url.pathname.endsWith('/teacherHoursConsent')) {
        return route.fulfill({headers,json:{success:true,today:'2026-12-08',days:[],blocked:false}});
      }
      if (url.pathname.endsWith('teacherPortalBootstrap') && route.request().method() === 'POST') {
        const req = route.request().postDataJSON();
        if (req.mode === 'hoursUploadDays') {
          if (uploadUnavailable) return route.fulfill({status:503,headers,json:{success:false}});
          const uploadedDates = req.monthKey === '2026-12' ? [1,2,3,4,5,6].map(d=>'2026-12-0'+d) : records.map(r=>r.dateKey);
          return route.fulfill({headers,json:{success:true,monthKey:req.monthKey,uploadedDates}});
        }
        if (req.mode === 'hoursMakeupLinks') {
          assert.equal(req.teacherName, teacher);
          assert.equal(req.monthKey, month);
          lookups++;
          return route.fulfill({headers,json:{success:true,links:registered,partial}});
        }
      }
      const ext = path.extname(url.pathname);
      return route.fulfill({headers,contentType:types[ext] || 'text/plain',body:ext === '.js' || ext === '.mjs' ? '' : '{}'});
    });
    await page.clock.setFixedTime(new Date('2026-12-08T00:01:00Z'));
    await page.goto('https://portal.test/',{waitUntil:'load'});
    await page.evaluate(({teacher,records,month}) => {
      const uid = 'qa';
      teacherPortalFirebaseState.auth = {currentUser:{uid,getIdToken:async ()=>'synthetic-test'}};
      initializeTeacherPortalFirebaseAuth_ = async () => ({auth:{currentUser:{uid}},firestore:{collection:()=>({
        where(){return this;}, get:async () => ({docs:[]})
      })}});
      getTeacherPortalFirebaseIdToken_ = async () => 'synthetic-test';
      preparePortalSupabaseCanary_ = async () => ({enabled:false});
      startStudentManagementWarmup = () => {};
      const fixture = (year,month0) => (year + '-' + String(month0+1).padStart(2,'0') === month) ? records : [];
      fetchTeacherMonthlyEntriesDirect_ = async req => fixture(req.year,req.month0);
      fetchWeekTimetableMonthDirect = async () => [];
      const backend = async (action,payload) => ({success:true,rows:[],data:[],dayMap:{},state:{
        teacherName:teacher, rows:fixture(payload.year,payload.month-1),
        auxiliary:{signedDateMap:{},fetchedAt:Date.now()}
      }});
      portalApiBackends.gas = backend;
      portalApiBackends.supabase = backend;
      runLoginBootstrapRequest_ = (_payload,ok) => ok({success:true,studentList:[],homeroomStudents:[],slmsTeacherMap:{}});
      return onLogin({success:true,firebaseUid:uid,name:teacher,loginId:uid,isAdmin:false,links:{},subject:'국어',studentList:[],
        teacherList:[{name:teacher,subject:'국어'}],homeroomStudents:[],slmsTeacherMap:{},common:[]});
    }, {teacher,records,month});
    const activate = locator => mobile ? locator.tap({timeout:6000}) : locator.click({timeout:6000});
    const nav = page.locator(mobile ? '.ph-bottom' : '#dashboard-sidebar');
    await activate(nav.getByRole('button',{name:/시수 조회/}).first());
    const modal = page.locator('#hours-modal');
    const dateCell = d => modal.locator('#cal-grid [data-day="'+d+'"]');
    await dateCell(8).locator('.hours-upload-tag').waitFor();
    assert.equal(await dateCell(6).locator('.hours-upload-tag').count(),0);
    assert.equal(await dateCell(9).locator('.hours-upload-tag').count(),0);
    await activate(dateCell(8));
    assert.match(await modal.locator('#daily-detail').innerText(), /집계 대기/);
    assert.match(await modal.locator('#daily-detail').innerText(), /출결을 업로드한 이력이 없습니다/);
    const markerFits = await dateCell(8).evaluate(el=>{
      const marker=el.querySelector('.hours-upload-tag').getBoundingClientRect(), box=el.getBoundingClientRect();
      return marker.left>=box.left && marker.right<=box.right+1 && marker.bottom<=box.bottom+1;
    });
    assert.ok(markerFits);
    uploadUnavailable = true;
    await activate(modal.getByRole('button',{name:'시수 새로고침'}));
    await page.waitForFunction(()=>document.querySelector('#hours-upload-note')?.textContent.includes('확인하지 못했습니다'));
    assert.equal(await modal.locator('.hours-upload-tag').count(),0);
    uploadUnavailable = false;
    await activate(modal.getByRole('button',{name:'시수 새로고침'}));
    await dateCell(8).locator('.hours-upload-tag').waitFor();
    await activate(modal.getByRole('button',{name:'이전 달',exact:true}));
    const day = day => modal.locator('#cal-grid [data-day="'+day+'"]');
    await page.waitForFunction(() => document.querySelector('#cal-grid [data-day="1"]')?.textContent.includes('4.5H'));
    await activate(day(1));
    const stats = modal.locator('#hours-stats-page');
    const card = key => modal.locator('[data-hours-stat="'+key+'"]');
    const pair = name => stats.locator('.hsp-pair').filter({has:page.getByText(name,{exact:true})}).first();
    const back = () => activate(stats.getByRole('button',{name:'달력으로'}));
    for (const [key,metric] of [['total','14.5H'],['count','7건'],['regular','2H'],['oneonone','2.5H'],['makeup','5건'],['cancel','3건']]) {
      if (key === 'cancel') {
        assert.match(await card(key).innerText(), /3회/);
        assert.match(await day(11).innerText(), /취소/);
      }
      await activate(card(key));
      assert.equal(await stats.locator('.hsp-metric strong').innerText(),metric);
      assert.ok(await stats.locator('.hsp-chart li').count() >= 4);
      if (key === 'makeup' || key === 'cancel') {
        await pair('등록학생').locator('[data-state="linked"]').waitFor();
        assert.match(await pair('등록학생').innerText(), /11월 2일/);
        assert.match(await pair('등록학생').innerText(), /11월 6일/);
        assert.match(await pair('등록학생').innerText(), /등록된 연결/);
        if (key === 'makeup') {
          assert.match(await pair('비고학생').innerText(), /11월 3일/);
          assert.match(await pair('비고학생').innerText(), /비고의 날짜와 출결 대조/);
          assert.equal(await pair('동일학생').locator('.hsp-state').getAttribute('data-state'),'ambiguous');
          assert.equal(await pair('날짜학생').locator('.hsp-state').getAttribute('data-state'),'referenced');
          assert.equal(await pair('미상학생').locator('.hsp-state').getAttribute('data-state'),'unconfirmed');
        } else {
          await activate(stats.locator('[data-origin="absence"]'));
          assert.equal(await stats.locator('.hsp-metric strong').innerText(),'3건');
          assert.match(await pair('비고학생').innerText(), /11월 7일/);
        }
      }
      assert.equal(await stats.evaluate(node => node.scrollWidth <= node.clientWidth + 1),true);
      await back();
      assert.equal(await day(1).getAttribute('aria-pressed'),'true');
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.hoursStat),key);
    }
    partial = true;
    await activate(card('makeup'));
    await stats.getByRole('button',{name:'다시 조회'}).waitFor();
    partial = false;
    await activate(stats.getByRole('button',{name:'다시 조회'}));
    await page.waitForFunction(() => !document.querySelector('#hours-stats-page .hsp-note')?.textContent);
    assert.ok(lookups >= 4);
    await activate(stats.getByRole('button',{name:'11월 7일 시간표 보기'}));
    assert.equal(await day(7).getAttribute('aria-pressed'),'true');
    assert.match(await page.locator('#daily-detail').innerText(), /비고학생/);
    // Run the actual submit path against an isolated transport, then read from
    // the simulated server again after clearing the local signature cache.
    await activate(day(9));
    await page.evaluate(() => {
      const read = portalApiBackends.supabase;
      window.testSaves = [];
      portalApiBackends.gas = portalApiBackends.supabase = async (action,payload,opts) => {
        if (action === 'saveClassLogRows') {
          const row = payload.rows[0];
          window.testSaves.push(row);
          return {success:true,supabaseSynced:true,hoursAgreement:{signed:true,
            date: window.testSaves.length===1 ? '2026-11-08' : row.date, teacher:row.teacher}};
        }
        const result = await read(action,payload,opts);
        if (action === 'getTeacherHoursDashboardData' && window.testSaves.length===2 && payload.month===11) {
          result.state.auxiliary.signedDateMap={'2026-11-09':true};
        }
        return result;
      };
    });
    const submit = page.locator('#daily-class-log-submit-9');
    await submit.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await activate(submit);
    await page.waitForFunction(()=>window.testSaves.length===1 && !document.getElementById('daily-class-log-submit-9').disabled);
    await page.locator('#daily-detail .hours-day-pill.missing').waitFor({timeout:4000});
    await submit.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await activate(submit);
    await page.locator('#daily-detail .hours-day-pill.signed').waitFor({timeout:4000});
    assert.deepEqual(await page.evaluate(()=>window.testSaves.map(r=>r.date)),['2026-11-09','2026-11-09']);
    await page.evaluate(()=>{localStorage.clear(); signedDateMap={};});
    await activate(modal.getByRole('button',{name:'시수 새로고침'}));
    await page.waitForFunction(()=>signedDateMap['2026-11-09']===true,null,{timeout:6000});
    await page.locator('#daily-detail .hours-day-pill.signed').waitFor({timeout:4000});

    await page.evaluate(() => {
      closeHoursModal();
      currentUser.isAdmin=true;
      isAdminMode=true;
      currentYear=2026;
      currentMonth=11;
      window.issueOffline=false;
      window.testCopies=[];
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.testCopies.push(text)}});
      portalApiBackends.gas = portalApiBackends.supabase = async (action,req) => {
        if (action==='getTeacherHoursIssueReports') {
          if(window.issueOffline) throw Error('offline');
          return {success:true,isAdmin:true,rows:req.month===11?[{lesson_date:'2026-11-10',teacher_name:'김예시',workflow_status:'held'}]:[]};
        }
        if (action!=='getClassCheckoutDashboardData') throw Error(action);
        const raw = req.month===11 ? [1,9,10].map(d=>({class_date:'2026-11-'+String(d).padStart(2,'0'),teacher_name:'김예시',
          student_name:'예시학생',category:'개별',status:'결석예고 · 실제 대체수업',hours:2})) : [];
        return window.PortalClassLogOverviewEngine.build(raw,[],[{class_date:'2026-11-09',teacher_name:'김예시',signed:true}],2026,req.month,{compact:true,calculateHours:getCalculatedHours});
      };
      openClassLogAuditModal();
    });
    const consent = page.locator('#cla-tab-consent');
    await activate(consent);
    const panel = page.locator('#cla-panel-consent');
    await panel.getByText(/연락 대상 1명/).waitFor({timeout:6000});
    assert.match(await panel.innerText(),/확인 후 연락 · 1건/);
    assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await page.locator("#toast-container .toast-msg").first().waitFor({state:"hidden"});
    await page.waitForFunction(()=>!document.querySelector("#toast-container .toast-msg"));
    await panel.screenshot({path:'/tmp/tp581-'+(mobile?'mobile':'pc')+'.png'});
    await activate(panel.getByRole('button',{name:'연락 대상 명단 복사'}));
    const copied=await page.evaluate(()=>window.testCopies[0]);
    assert.match(copied,/11\/01/);
    assert.doesNotMatch(copied,/11\/(09|10)/);
    await page.evaluate(()=>{window.issueOffline=true;});
    await activate(consent);
    await panel.getByRole('alert').waitFor({timeout:4000});
    assert.equal(await panel.locator('button').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS',mobile ? 'WebKit mobile 320px' : 'Chrome desktop 1440px','— six cards, registered/note/ambiguous/unconfirmed records, retry, signature proof, refresh, contact list and open issues');
  } finally {
    await browser.close();
  }
}
Promise.allSettled([test(chromium,false),test(webkit,true)]).then(results=>{
  for (const result of results) if(result.status==='rejected'){
    console.error(result.reason.stack?.slice(0,1000),result.reason.stack?.split('\n').slice(-3));
    process.exitCode=1;
  }
});
