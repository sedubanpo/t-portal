// Exercise the shipped HTML, JS and CSS together. All backend requests are intercepted.
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const { fixture } = require('./test-portal-role-browser.cjs');
const out = process.argv[2] || process.env.PORTAL_QA_SHOTS;
if (out) fs.mkdirSync(out,{recursive:true});

function seed() {
  const schools = ['새빛고','한솔중','푸른초','가상국제대학사범대학부설고','가온여고'];
  const teachers = ['이수학','한국어','송영어','윤과학','정사회'];
  const students = ['김가람','송하늘','한여름','최바다','김이든','이초롱','박나봄','정서우','류지호','백은별','신은호','황시온','진다솔','고산하','이아름','석단비','심한별','신가온','안윤호','유보람','이예린','김새벽','방산들','이온유','고사랑','김누리','한빛나'];
  const subjects = ['수학','국어','영어','과탐','사탐'];
  const rowsFor = (year,month) => students.flatMap((student,i)=>{
    const maxDay = i===0 ? 25 : (i%4===1?13:Math.max(4,26-i));
    return Array.from({length:maxDay},(_,offset)=>{
      const day=offset+1;
      const n=i===0?2+(day%4):1+(day+i)%3;
      return Array.from({length:n},(_,j)=>{
        const k=(day+i+j)%subjects.length, lessonType=(day+j)%4===0?'1:1':'개별';
        const status=(day%6===0 && j===0)?'당일취소':(j===n-1 && (i%3===0||day%7===0))?'결석예고':day%9===0?'보강':'출석';
        const category=subjects[k]+'-'+lessonType;
        return {student,studentId:'qa-'+i,school:schools[i%schools.length],grade:String(i%3+1),year,month,day,
          dateKey:PortalPeriod.key(year,month)+'-'+String(day).padStart(2,'0'),status,teacher:teachers[k],
          start:(11+2*j)+':00',end:(13+2*j)+':00',hours:2,lessonType,category,className:category,note:day===2&&j===0?'과제 확인 & 단원 복습':''};
      });
    }).flat();
  });
  hydrateStudentMonthlyStatsMonth_ = (target,force,done)=>{
    const {year,month0,monthKey}=target;
    if(window.failMonth===monthKey||window.failMonth==='all') return done(false,[]);
    const rows = buildStudentStatsDataFromRows(rowsFor(year,month0),monthKey);
    done(true,rows);
  };
  fetchStudentCalendarScopedData=(year,month,student,opts,done)=>{
    done({success:true,rows:rowsFor(year,month).filter(r=>r.student===student)});
  };
  requestClassLogPeriod_ = async (year,month0)=>{
    if(window.failSurvey)throw new Error('incomplete snapshot');
    const dayMap={};
    for (const m of PortalPeriod.months(year,month0)) for(let i=1;i<=25;i++) {
      const date=m.monthKey+'-'+String(i).padStart(2,'0');
      dayMap[date]={dateKey:date,teachers:teachers.slice(0,2+i%4).map((teacher,j)=>({
        teacher,hasClass:true,taughtCount:6,submittedCount:6-(j%2),hoursAgreementSigned:i%3!==j,missingCount:j%2
      }))};
    }
    return {success:true,dayMap};
  };
  readClassLogConsentIssues=async()=>[];
  fetchTeacherStudentFlowExclusions = (force,done)=>done();
  fetchTeacherStudentFlowDashboardData = (force,done)=>{
    teacherStudentFlowState=buildTeacherStudentFlowState();
    done(true);
  };
  fetchStudentStopDashboardData=(force,done)=>{
    studentStopDashboardState={source:'supabase-direct-rpc',records:[],summary:{}};
    done(true);
  };
}
async function run(engine,width,height) {
  const browser=await engine.launch(engine===chromium?{channel:process.env.CHROME_CHANNEL||'chrome'}:{});
  const mobile=width<768;
  const page=await browser.newPage({viewport:{width,height},hasTouch:mobile,locale:'ko-KR',timezoneId:'Asia/Seoul',serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(4800);
  const name=engine.name()+'-'+width;
  const errors=[];
  const $=s=>page.locator(s);
  const hit=loc=>mobile?loc.tap():loc.click();
  const tap=selector=>hit($(selector));
  const admin=async kind=>{
    if(!await $('.admin-primary-btn.'+kind).isVisible() || (mobile && !await $('body.ph-menu-open').count())) {
      await tap('.ph-bottom [aria-controls="dashboard-sidebar"]');
    }
    await tap('#dashboard-sidebar .admin-primary-btn.'+kind);
  };
  const shot=async label=>{
    if(!out)return;
    await page.evaluate(()=>Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1&&a.effect?.getTiming().duration<1200).map(a=>a.finished)));
    await page.screenshot({path:path.join(out,name+'-'+label+'.png')});
  };
  const issues=[];
  const fit=async selector=>{
    const overflow=await $(selector).evaluateAll(all=>all.filter(e=>e.getClientRects().length&&e.clientWidth>0&&
      (e.scrollWidth>e.clientWidth+2||e.getBoundingClientRect().right>innerWidth+2||e.getBoundingClientRect().left< -2))
      .map(e=>[e.id||e.className,e.clientWidth,e.scrollWidth,Math.round(e.getBoundingClientRect().right)]));
    if(overflow.length)issues.push([stage,...overflow.slice(0,5)]);
  };
  let stage='login';
  page.on('pageerror',e=>errors.push(e.message));
  try{
    await fixture(page,true);
    await page.evaluate(seed);
    stage='list';
    await admin('student');
    const firstName=$('#stats-list-container button.sdb-student-name').first();
    await firstName.waitFor();
    await shot('list');
    if(mobile) {
      const rect = await $('.sdb-row').first().boundingBox();
      assert.ok(rect.y < (width<350?650:620),'first row is too low at '+width+': '+rect.y);
    }
    assert.equal(await $('#stats-kpi-students').textContent(),'27');
    assert.equal(await $('.sdb-row').count(),20);
    assert.equal(await $('.sdb-row>div.sdb-actions button').count(),20);
    assert.equal(await $('#student-stats-modal input[type=month]').count(),1);
    assert.equal(await $('#stats-filter-toggle').getAttribute('aria-expanded'),'false');
    await fit('#student-stats-modal>.modal-sheet,#student-stats-modal .sdb-tabs,.sdb-topbar,.sdb-top-actions,.sdb-kpis,.sdb-kpi,.sdb-filter-row,.sdb-results,.sdb-main,.sdb-table-head,.sdb-row,.sdb-row>div,.sdb-footer,.sdb-actions button');
    stage='calendar';
    await hit(firstName);
    const dialog=$('#student-calendar-modal');
    await dialog.waitFor();
    await $('#sc-grid button[data-day="2"]').waitFor();
    await shot('calendar');
    assert.equal(await $('#sc-grid [data-day]').count(),31);
    assert.equal(await $('#sc-grid [tabindex="0"]').count(),1);
    assert.equal(await $('#sc-analysis .sc-mini-legend').count(),1);
    assert.match(await $('#sc-period-note').textContent(),/11월 .*12월/);
    await fit('#student-calendar-modal .modal-sheet,.sc-detail-header,.sc-toolbar,.sc-calendar-tools,#sc-grid,#sc-grid .cal-day,.sc-day-lesson-row,.sc-detail-table,.sc-detail-row,#sc-analysis,.sc-analysis-tabs');
    stage='date';
    await tap('#sc-grid [data-day="2"]');
    await shot('date');
    assert.match(await $('#student-daily-detail').textContent(),/과제 확인 & 단원 복습/);
    if (await $('.sc-back-to-day').isVisible()) await tap('.sc-back-to-day');
    await $('#sc-grid [data-day="2"]').press('ArrowRight');
    assert.equal(await $('#sc-grid [aria-pressed="true"]').getAttribute('data-day'),'3');
    await tap('#sc-show-time-toggle');
    assert.ok(await $('.sc-day-clock').first().isVisible());
    assert.equal(await $('.sc-day-clock').first().textContent(),'11:00–13:00');
    await fit('#sc-grid .cal-day,.sc-day-lesson-row');
    await tap('#sc-show-time-toggle');
    await tap('#sc-filter-cancel-toggle');
    assert.ok(await $('.sc-day-lesson.status-cancel').count()>0);
    assert.equal(await $('.sc-day-lesson:not(.status-cancel)').count(),0);
    await tap('#sc-filter-cancel-toggle');
    await $('#sc-calendar-search').fill('영어');
    assert.ok(await $('.sc-day-lesson').count()>0);
    assert.equal(await $('.sc-day-lesson:not(.sub-english)').count(),0);
    await tap('.sc-search-clear');
    await tap('#sc-period-note button');
    assert.equal(await $('#sc-grid [data-day]').count(),30);
    await tap('.sc-month-nav [aria-label="다음 달"]');
    assert.equal(await $('#sc-grid [data-day]').count(),31);
    stage='tabs';
    await tap('#sc-detail-tab-weekly');
    assert.ok(await $('#sc-detail-panel-weekly').isVisible());
    await $('#sc-detail-tab-weekly').press('ArrowLeft');
    assert.equal(await $('#sc-detail-tab-lessons').getAttribute('aria-selected'),'true');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    stage='filters';
    await tap('#stats-filter-toggle');
    assert.equal(await $('#stats-detail-filters .pau-filter-trigger:visible').count(),8);
    await shot('filters');
    await fit('#stats-detail-filters,#stats-detail-filters .pau-filter-trigger');
    await tap('#filter-school-trigger');
    await hit($('.pau-choice-option').filter({hasText:'새빛고'}));
    await hit($('.pau-choice-option').filter({hasText:'한솔중'}));
    await tap('.pau-choice-dialog [data-apply]');
    assert.equal(await $('#stats-active-filters [data-pau-remove-school]').count(),2);
    assert.equal(await $('#stats-detail-filter-count').textContent(),'2개');
    await tap('#stats-filter-toggle');
    assert.ok(!await $('#stats-detail-filters').isVisible());
    await hit($('#stats-active-filters [data-pau-remove-school]').last());
    assert.equal(await $('#stats-detail-filter-count').textContent(),'1개');
    await tap('#stats-filter-toggle');
    assert.equal(await $('#filter-school option:checked').count(),1);
    await tap('#stats-filter-reset');
    assert.equal(await $('#stats-detail-filter-count').textContent(),'');
    await tap('#filter-level-trigger');
    await hit($('.pau-choice-option').filter({hasText:'고등'}));
    assert.equal(await $('#filter-level').inputValue(),'고등');
    await tap('#stats-filter-toggle');
    assert.match(await $('#stats-active-filters').innerText(),/학교급: 고등/);
    await tap('#stats-filter-toggle');
    assert.equal(await $('#filter-level').inputValue(),'고등');
    await fit('.sdb-filter-row,#stats-detail-filters,.pau-filter-trigger,#stats-active-filters,#stats-filter-toggle');
    await $('#student-search').fill('김가람');
    assert.equal(await $('.sdb-row').count(),1);
    if(await $('#stats-summary-toggle').isVisible())await tap('#stats-summary-toggle');
    await tap('.sdb-edit-filters');
    assert.equal(await $('#student-search').inputValue(),'김가람');
    assert.equal(await $('.sdb-row').count(),1);
    await tap('#stats-filter-reset');
    assert.equal(await $('.sdb-row').count(),20);
    await hit($('#stats-list-container .sdb-check').first());
    assert.ok(await $('#stats-table-head .sdb-check').evaluate(e=>e.indeterminate));
    await tap('#stats-table-head .sdb-check');
    assert.equal(await $('#stats-list-container .sdb-check:checked').count(),20);
    if(engine===chromium && width===1712){
      for(const [key,expected] of [['stats-export-selected',20],['stats-export',27]]) {
        const [download]=await Promise.all([page.waitForEvent('download'),tap('#'+key)]);
        assert.match(download.suggestedFilename(),/\.csv$/);
        const csv=fs.readFileSync(await download.path(),'utf8');
        assert.equal(csv.trim().split(/\r?\n/).length,expected+1);
      }
    }
    await tap('#stats-table-head .sdb-check');
    assert.equal(await $('#stats-list-container .sdb-check:checked').count(),0);
    await hit($('#stats-pagination button').filter({hasText:/^2$/}));
    assert.equal(await $('.sdb-row').count(),7);
    await $('#stats-sort-order').selectOption('name');
    assert.equal(await $('.sdb-row').count(),20);
    for (const mode of ['lessons','attendance','gap','students']) {
      stage='stats '+mode;
      await tap('.sdb-kpi[data-stats-mode="'+mode+'"]');
      await $('.sdb-row').first().waitFor();
      assert.equal(await $('.sdb-kpi[aria-pressed="true"]').getAttribute('data-stats-mode'),mode);
      await fit('.sdb-row,.sdb-row>div,.sdb-actions button,.sdb-table-head,#stats-footer-total');
    }
    stage='empty';
    await $('#student-search').fill('없는학생');
    assert.equal(await $('.sdb-row').count(),0);
    assert.ok(await $('#stats-export').isDisabled());
    await tap('.sdb-empty .sdb-btn');
    assert.equal(await $('.sdb-row').count(),20);
    await page.evaluate(()=>{window.failMonth='2026-11';return refreshStudentStats(true);});
    assert.match(await $('#student-stats-refresh-state').textContent(),/일부 집계/);
    assert.equal(await $('.sdb-row').count(),20);
    await page.evaluate(()=>{window.failMonth='all';return refreshStudentStats(true);});
    assert.match(await $('#student-stats-refresh-state').textContent(),/조회 실패/);
    assert.ok(await $('#stats-export').isDisabled());
    await page.evaluate(()=>{window.failMonth='';return refreshStudentStats(true);});
    for (const [id,target] of [['teacher-student-flow-modal','flow'],['student-stop-dashboard-modal','stopped'],['student-monthly-stats-modal','monthly'],['student-stats-modal','stats']]){
      stage=id;
      const modal=page.locator('#'+id);
      await tap(`.student-admin-modal:visible .sdb-tabs [onclick*="'${target}'"]`);
      await modal.waitFor();
      await modal.locator('.sdb-tabs button[aria-current="page"]').waitFor();
      await shot(id);
      await fit('#'+id+'>.modal-sheet,#'+id+' .sdb-topbar,#'+id+' .sdb-tabs,#'+id+' .sdb-top-actions');
      await fit('.tsf-summary-grid,.tsf-summary-card,.sem-kpis,.sem-kpi,.ssd-kpis,.ssd-kpi,.ssd-filter-row');
      if(target==='stopped'||target==='flow'){
        const choices=modal.locator(target==='stopped'?'.ssd-kpi':'.tsf-summary-card');
        assert.equal(await choices.count(),5);
        for(const i of [1,2,3,4]){
          await hit(choices.nth(i));
          assert.equal(await choices.nth(i).getAttribute('aria-pressed'),'true');
        }
        if(target==='stopped'){
          await $('#ssd-search-input').fill('가람');
          await tap('.ssd-filter-row button');
          assert.equal(await $('#ssd-search-input').inputValue(),'');
        }else await hit(choices.first());
        assert.equal(await choices.first().getAttribute('aria-pressed'),'true');
      }
    }
    stage='survey';
    await admin('teacher');
    await $('#cla-grid [data-date]').first().waitFor();
    await shot('survey');
    assert.equal(await $('#cla-grid [data-date]').count(),61);
    assert.match(await $('#classlog-audit-modal .cla-head h3').textContent(),/시수동의 조사/);
    assert.equal(await $('#cla-tabbar .cla-tab:visible').count(),4);
    assert.equal(await $('#review-modal,#total-class-analysis-modal,#teacher-class-status-modal').count(),0);
    await fit('#classlog-audit-modal>.modal-sheet,.cla-head,.cla-controls,.cla-toolbar');
    for (const id of ['ranking','missing','consent','overview']) {
      await tap('#cla-tab-'+id);
      assert.ok(await $('#cla-panel-'+id).isVisible());
    }
    await $('#cla-tab-overview').press('ArrowRight');
    assert.equal(await $('#cla-tab-ranking').getAttribute('aria-selected'),'true');
    await $('#cla-tab-ranking').press('Home');
    assert.equal(await $('#cla-tab-overview').getAttribute('aria-selected'),'true');
    await page.evaluate(()=>{window.failSurvey=true;});
    await tap('.cla-toolbar [aria-label="시수동의 조사 새로고침"]');
    await $('#cla-read-status button').waitFor();
    assert.match(await $('#cla-read-status').textContent(),/조회 실패/);
    assert.equal(await $('#cla-grid [data-date]').count(),0);
    await page.evaluate(()=>{window.failSurvey=false;});
    await tap('#cla-read-status button');
    await $('#cla-grid [data-date]').first().waitFor();
    assert.match(await $('#cla-read-status').textContent(),/두 달 조회 완료/);
    await tap('.cla-toolbar [aria-label="이전 달"]');
    assert.match(await $('#cla-month-title').textContent(),/10–11월/);
    assert.deepEqual(errors,[]);
    assert.deepEqual(issues,[]);
    console.log('PASS',name);
  }catch(e){
    console.error('FAIL',name,stage,e.message.slice(0,600),errors,JSON.stringify(issues).slice(0,1200));
    await shot('error');
    process.exitCode=1;
  }finally{await browser.close();}
}
(async()=>{
  for(const args of [[chromium,1712,818],[chromium,1280,850],[chromium,1024,768],[chromium,768,1024],[chromium,767,950],[chromium,390,844],[webkit,390,844],[webkit,320,700]]){
    if(!process.env.QA_VIEW||process.env.QA_VIEW.split(',').includes(args[0].name()+'-'+args[1]))await run(...args);
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
