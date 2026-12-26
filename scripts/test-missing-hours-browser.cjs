// Real portal UI, intercepted network and synthetic accounts. No production writes.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium,webkit} = require('playwright');
const {fixture} = require('./test-portal-role-browser.cjs');

async function run(engine,width,role) {
  const browser = await engine.launch(engine===chromium ? {channel:process.env.CHROME_CHANNEL||'chrome'} : {});
  const mobile = width<768;
  const page = await browser.newPage({
    locale:'ko-KR',timezoneId:'Asia/Seoul',viewport:{width,height:mobile?780:930},
    hasTouch:mobile,serviceWorkers:'block'
  });
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(6500);
  const $=s=>page.locator(s);
  const hit=loc=>mobile?loc.tap():loc.click();
  const day=n=>$('#cal-grid [data-day="'+n+'"]');
  const form=$('#missing-hours[open]');
  const field=n=>form.locator('[name="'+n+'"]');
  const open=$('#missing-hours-open');
  const send=form.locator('[type=submit]');
  const existing=$('#hours-issue-modal');
  const notices=$('#hours-issue-notices');
  const shot=async name=>{
    if(process.env.PORTAL_QA_SHOTS){
      await page.evaluate(()=>Promise.allSettled(document.getAnimations()
        .filter(a=>a.effect.getTiming().iterations===1 && a.effect.getTiming().duration<=1000)
        .map(a=>a.finished)));
      await page.screenshot({path:path.join(process.env.PORTAL_QA_SHOTS,'mh-'+role+'-'+width+'-'+name+'.png')});
    }
  };
  const fit=async selector=>{
    const issues=await $(selector).evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length &&
      (n.scrollWidth>n.clientWidth+2 || n.getBoundingClientRect().right>innerWidth+2 ||
      n.getBoundingClientRect().left< -2)).map(n=>[n.id||n.className,n.scrollWidth,n.clientWidth]));
    assert.deepEqual(issues,[],selector+' overflow '+JSON.stringify(issues));
  };
  let stage='login';
  try{
    await fixture(page,role!=='teacher');
    await page.evaluate(role=>{
      if(role==='admin'){
        currentUser.staffReadOnly=false;
        document.body.classList.remove('staff-read-only');
      }
      if(role!=='teacher')changeTeacherView('가온');
      window.sent=[];window.reports=[];window.saved=[];
      const backend=portalApiBackends.supabase;
      portalApiBackends.supabase=async (action,payload)=>{
        if(action==='submitTeacherHoursIssueReport'){
          window.sent.push(payload);
          if(window.failReport) throw Error('일시 오류');
          if(window.holdReport) await new Promise(resolve=>{window.resumeReport=resolve;});
          const record={...payload,id:'receipt-'+window.sent.length,workflowStatus:'received',createdAt:'2026-12-26T00:02:01Z'};
          window.reports.push(record);
          return {success:true,report:record};
        }
        if(action==='getTeacherHoursIssueReports'){
          if(window.failRead) throw Error('list unavailable');
          return {success:true,rows:window.reports.filter(r=>r.teacherName===payload.teacherName&&
            r.lessonDate.startsWith(payload.year+'-'+String(payload.month).padStart(2,'0')))};
        }
        return backend(action,payload);
      };
      saveClassLogRowsDirect_=(data,ok,fail)=>{
        window.saved.push(data);
        if(window.failSign)fail(Error('save failed'));
        else ok({success:true,hoursAgreement:{signed:true,date:data.rows[0].date}});
      };
    },role);
    await hit($((mobile?'.ph-bottom':'#dashboard-sidebar')+' [data-ph-page=hours-modal]'));
    await day(26).locator('.hours-upload-tag').waitFor();
    await day(25).locator('.cal-hours-txt').waitFor();
    await $('#hours-panel-loading.active').waitFor({state:'hidden'});
    assert.equal(await day(25).getAttribute('aria-pressed'),'true');
    assert.equal(await $('#cal-grid .unsigned-pending').count(),3);
    assert.equal(await $('#hours-consent-progress progress').getAttribute('max'),'3');
    assert.equal(await $('#daily-detail .hours-regular-group article').count(),2);
    await hit($('#hours-consent-progress .pending'));
    assert.equal(await day(21).getAttribute('aria-pressed'),'true');
    await hit(day(25));
    await fit('#hours-modal,#hours-consent-progress,#daily-detail,.hours-timeline-lesson,.hours-slot-lessons,.day-summary-box');
    await shot('lessons');
    if(role==='staff'){
      assert.equal(await open.count(),0);
      assert.equal(await $('#daily-detail .log-btn.issue').count(),0);
      assert.equal(await $('#daily-detail .btn-log-submit').count(),0);
      assert.equal(await page.evaluate(()=>PortalMissingHours.open('2026-12-25')),false);
      await page.evaluate(()=>{
        window.reports=[{id:'report',lessonDate:'2026-12-25',teacherName:'가온',studentName:'미등록',lessonFingerprint:'missing:1',
          issueText:'추가 요청',workflowStatus:'held',staffMessage:'대조 중'}];
        return loadTeacherHoursIssueReports();
      });
      assert.match(await notices.innerText(),/누락 학생 추가 요청/);
      assert.match(await notices.innerText(),/대조 중/);
      assert.equal(await page.evaluate(()=>sent.length),0);
      await shot('view-only');
    }else{
      stage='nested';
      const issue=$('#daily-detail .log-btn.issue').first();
      await hit(issue);
      await existing.getByRole('button',{name:/누락 학생/}).waitFor();
      await fit('#hours-issue-modal .modal-sheet,#hours-issue-missing,.hours-issue-form,.hours-issue-meta strong');
      assert.match(await $('#hours-issue-lesson').innerText(),/15:00–17:00/);
      assert(await $('#hours-issue-category').evaluate(el=>el.getBoundingClientRect().height>=40));
      await shot('issue');
      await $('#hours-issue-text').fill('다른 건 작성 중');
      await hit($('#hours-issue-missing'));
      assert.equal(await field('lessonDate').inputValue(),'2026-12-25');
      assert.equal(await field('lessonDate').isEditable(),false);
      assert.match(await $('#mh-owner').innerText(),/가온 선생님 · 국어/);
      await page.keyboard.press('Escape');
      await form.waitFor({state:'hidden'});
      assert.equal(await $('#hours-issue-text').inputValue(),'다른 건 작성 중');
      await $('#hours-issue-text').fill('');
      await hit($('#hours-issue-missing'));
      await field('student').fill(' 예솔 ');
      await field('school').fill('다른고');
      await field('grade').fill('고1');
      await field('start').fill('15');
      await field('end').fill('14');
      await hit(send);
      assert.match(await $('#mh-feedback').innerText(),/늦어야/);
      assert.equal(await page.evaluate(()=>sent.length),0);
      await hit(form.locator('[data-duration="120"]'));
      assert.equal(await field('end').inputValue(),'17:00');
      assert.equal(await $('#mh-total').innerText(),'2시간');
      await field('note').fill('같은 이름의 학생이 있어 학교를 함께 적었습니다.');
      await fit('#missing-hours,.mh-body,.mh-who,.mh-pair,.mh-pair select,.mh-shortcuts');
      assert(await field('lessonType').evaluate(el=>el.getBoundingClientRect().height>=40));
      await form.evaluate(d=>d.scrollTop=0);
      await shot('form');
      stage='retry';
      await page.evaluate(()=>{window.failReport=true;});
      await hit(send);
      await $('#mh-feedback').getByText('일시 오류').waitFor();
      assert.equal(await field('student').inputValue(),' 예솔 ');
      await page.evaluate(()=>{window.failReport=false;window.holdReport=true;});
      await hit(send);
      await page.waitForFunction(()=>!!window.resumeReport);
      await page.evaluate(()=>document.getElementById('missing-hours-form').requestSubmit());
      await page.keyboard.press('Escape');
      assert(await form.isVisible());
      await page.evaluate(()=>{window.holdReport=false;window.resumeReport();});
      await form.waitFor({state:'hidden'});
      await existing.waitFor({state:'hidden'});
      const sent=await page.evaluate(()=>window.sent);
      assert.equal(sent.length,2);
      assert.equal(sent[0].clientRequestId,sent[1].clientRequestId);
      const report=sent[1];
      assert(!report.attendanceLogId);
      assert.equal(report.lessonDate,'2026-12-25');
      assert.equal(report.teacherName,'가온'); assert.equal(report.studentName,'예솔');
      assert.equal(report.studentSchool,'다른고');assert.equal(report.studentGrade,'고1');
      assert.equal(report.startTime,'15:00');assert.equal(report.endTime,'17:00');
      assert.equal(report.hours,2); assert.equal(report.lessonType,'개별정규');
      assert.equal(report.attendanceStatus,'출석');assert.equal(report.sourceSnapshot.requestKind,'missing_lesson');
      assert.match(report.lessonFingerprint,/^missing:/);
      assert.equal(await $('#daily-detail .day-total').innerText(),'4.0H');
      assert.equal(await $('#daily-detail .log-btn.issue.active').count(),0);
      assert.equal(await $('#daily-detail .hours-day-pill.reviewing').count(),1);
      assert.equal(await $('#daily-detail .awaiting-review').count(),1);
      assert.equal((await notices.innerText()).split('누락 학생 추가 요청').length,2);
      assert.match(await notices.innerText(),/누락 학생 추가 요청/);
      assert.equal(await day(25).locator('.hours-review-tag').count(),1);
      assert.equal(await day(25).locator('.hours-date-context').getByText('시수 미동의').count(),0);
      assert.equal(await $('#cal-grid .unsigned-pending').count(),2);
      await hit($('#daily-detail .hours-day-review'));
      await fit('#hours-modal,.hours-timeline-lesson,#hours-issue-notices,.hours-issue-notice,.hours-issue-notice-message,.hours-summary-footer');
      await shot('received');
      stage='duplicate';
      await hit(open);
      await field('student').fill('예솔');
      await field('start').fill('1500');
      await hit(form.locator('[data-duration="120"]'));
      await hit(send);
      assert.match(await $('#mh-feedback').innerText(),/이미 접수/);
      assert.equal(await page.evaluate(()=>sent.length),2);
      await hit(form.locator('[data-dismiss]'));
      stage='other dates';
      await hit(day(27));
      assert.equal(await open.count(),0);
      await hit(day(28));
      assert.equal(await $('#daily-detail :is(.btn-log-submit,.hours-day-pill.missing,.log-btn.issue,#missing-hours-open)').count(),0);
      await hit($('#hours-modal .hours-today'));
      await hit(open);
      assert.equal(await field('lessonDate').inputValue(),'2026-12-26');
      assert.equal(await field('lessonDate').getAttribute('max'),'2026-12-26');
      assert.equal(await field('lessonDate').isEditable(),true);
      await field('student').fill('명단밖');
      await field('lessonType').selectOption('1:1');
      await field('attendanceStatus').selectOption('결석보강');
      await field('note').fill('시간 <img src=x> 확인');
      await field('start').fill('2230');
      await hit(form.locator('[data-duration="120"]'));
      assert.match(await $('#mh-feedback').innerText(),/24:00/);
      await hit(form.locator('[data-duration="90"]'));
      assert.equal(await field('end').inputValue(),'24:00');
      await hit(send);
      await form.waitFor({state:'hidden'});
      assert.match(await $('#daily-detail').innerText(),/집계 대기/);
      assert.equal(await day(26).locator('.hours-upload-tag').count(),1);
      assert.equal(await day(26).locator('.hours-review-tag').count(),1);
      assert.equal(await page.evaluate(()=>sent.at(-1).lessonType),'1:1');
      assert.equal(await page.evaluate(()=>sent.at(-1).attendanceStatus),'결석보강');
      assert.equal(await notices.locator('img[src="x"]').count(),0);
      assert.match(await notices.innerText(),/시간 <img src=x> 확인/);
      await fit('#cal-grid, #cal-grid button, #daily-detail,.hours-issue-notice');
      await hit(day(24));
      assert.match(await $('#daily-detail').innerText(),/등록된 수업이 없습니다/);
      await hit(open);
      await field('student').fill('전환확인');
      await field('start').fill('1630');
      await field('end').fill('1730');
      await page.evaluate(()=>{teacherPortalFirebaseState.auth.currentUser.uid='other';});
      await hit(send);
      assert.match(await $('#mh-feedback').innerText(),/계정/);
      await page.evaluate(()=>{teacherPortalFirebaseState.auth.currentUser.uid=currentUser.uid;});
      await hit(form.locator('[data-dismiss]'));
      stage='regular';
      await hit(day(25));
      await hit(issue);
      await $('#hours-issue-text').fill('수업 시간 수정');
      await hit($('#hours-issue-submit'));
      await existing.waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>window.sent.length),4);
      assert.equal(await $('#daily-detail .log-btn.issue.active').count(),1);
      await page.evaluate(async()=>{
        window.reports[0].workflowStatus='applied'; window.reports[0].staffMessage='담당자 확인 완료';
        window.reports[2].workflowStatus='rejected';window.reports[2].staffMessage='현재 수업 시간 확인';
        await loadTeacherHoursIssueReports();
      });
      assert.match(await notices.innerText(),/담당자 확인 완료/);
      assert.equal(await day(25).locator('.hours-review-tag').count(),0);
      await page.evaluate(()=>{window.failRead=true;return loadTeacherHoursIssueReports();});
      await notices.getByText(/최신 신고 내역/).waitFor();
      assert.equal(await $('#cal-grid .unsigned-pending').count(),0);
      assert.match(await $('#hours-consent-progress').innerText(),/신고 내역 다시 조회/);
      await page.evaluate(()=>{window.failRead=false;});
      await hit(notices.getByRole('button',{name:'다시 조회'}));
      await notices.locator('.hours-issue-warning').waitFor({state:'hidden'});
      assert.equal(await $('#cal-grid .unsigned-pending').count(),3);
      stage='inbox';
      await page.evaluate(()=>{
        teacherHoursIssueInboxRows=reports.map(normalizeTeacherHoursIssueReport_);
        document.getElementById('supabase-issues-search').value='누락 학생';
        selectedTeacherHoursIssueId=teacherHoursIssueInboxRows[0].id;
        renderTeacherHoursIssueInbox();
      });
      assert.equal(await $('#supabase-issues-rows .issue-item').count(),2);
      assert.match(await $('#supabase-issues-editor').textContent(),/다른고 · 고1/);
      assert.match(await $('#supabase-issues-editor').textContent(),/인트라넷/);
      assert.equal(await page.evaluate(()=>window.saved.length),0);
      if(role==='teacher'){
        stage='signature';
        await hit(day(21));
        await page.evaluate(()=>{window.failSign=true;});
        await hit($('#daily-class-log-submit-21'));
        assert.doesNotMatch(await $('#daily-class-log-submit-21').innerText(),/drawdraw/);
        assert.equal(await $('#submit-stamp-21.signed').count(),0);
        await page.evaluate(()=>{
          window.failSign=false;window.stampPlayed=false;
          document.addEventListener('animationstart',e=>{
            if(e.animationName==='stampFlyIn') window.stampPlayed=true;
          });
        });
        await hit($('#daily-class-log-submit-21'));
        await $('#submit-stamp-21.signed').waitFor({state:'attached'});
        assert(await page.evaluate(()=>window.stampPlayed));
        assert.equal(await $('#hours-consent-progress progress').getAttribute('value'),'1');
        assert.equal(await $('#daily-detail .hours-day-pill.signed').count(),1);
        await shot('signed');
      }
    }
    stage='year boundary';
    await hit($('.hours-calendar-nav [aria-label="다음 달"]'));
    await $('#cal-title').getByText('2027. 01').waitFor();
    await $('#hours-panel-loading.active').waitFor({state:'hidden'});
    assert.equal(await notices.locator('.hours-issue-notice').count(),0);
    assert.equal(await $('#cal-grid .unsigned-pending,#daily-detail .btn-log-submit,#missing-hours-open').count(),0);
    await hit($('.hours-calendar-nav .hours-today'));
    await $('#cal-title').getByText('2026. 12').waitFor();
    await $('#hours-panel-loading.active').waitFor({state:'hidden'});
    assert.equal(await day(26).getAttribute('aria-pressed'),'true');
    await $('#cal-grid .hours-review-tag').first().waitFor({state:'attached'});
    await fit('#hours-modal,#hours-consent-progress,#daily-detail,#cal-grid button,.hours-review-info');
    assert.deepEqual(errors,[]);
    console.log('PASS',engine.name(),width,role,'requests, readback, access, layout',stage);
  }catch(e){
    await shot('failure');
    console.error('FAIL',engine.name(),width,role,stage,errors.slice(0,2),e.stack.slice(0,850));process.exitCode=1;
  }finally{await browser.close();}
}
(async()=>{
  const runs=[[chromium,1440,'teacher'],[webkit,320,'teacher'],[chromium,1600,'admin'],[webkit,390,'staff']];
  if(process.env.PORTAL_QA_EXTENDED)runs.push([webkit,390,'teacher'],[chromium,412,'teacher'],[chromium,1280,'staff'],[webkit,1024,'admin']);
  for(const [engine,width,role] of runs) if(!process.env.QA_VIEW||process.env.QA_VIEW===width+role[0])await run(engine,width,role);
})().catch(e=>{console.error(e.message);process.exitCode=1;});
