// Synthetic fixtures only. Navigation, scripts, authentication and API calls are all intercepted.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const root=path.join(__dirname,'..');
const first={date:'2027-01-01',due:'2027-01-03',revision:'a'.repeat(32),total:4.5,blocked:true,
  lessons:[{id:'1'.repeat(36),student:'예시 학생',type:'개별정규',hours:2,start:'오후 4:00',end:'오후 6:00'},
  {id:'2'.repeat(36),student:'테스트',type:'1:1수업',hours:2.5,start:'10:30',end:'13:00'}]};
const second={...first,date:'2027-01-02',due:'2027-01-04'};
const grace={...first,date:'2027-01-03',due:'2027-01-05',blocked:false};
async function run(engine,width){
 const browser=await engine.launch(engine===chromium?{channel:'chrome'}:{});
 const page=await browser.newPage({timezoneId:'Asia/Seoul',locale:'ko-KR',viewport:{width,height:width>500?850:720},serviceWorkers:'block'});
 page.setDefaultTimeout(5000);
 const errors=[],writes=[];
 let days=[first,second,grace],fail=false;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type'};
   if(url.hostname==='fixture.test'){
     const file=path.resolve(root,url.pathname.slice(1)||'index.html');
     if(file.startsWith(root+path.sep) && fs.existsSync(file) && fs.statSync(file).isFile())
       return route.fulfill({path:file});
   }
   if(url.pathname.endsWith('/teacherHoursConsent')){
     if(route.request().method()==='OPTIONS')return route.fulfill({headers,status:204});
     const req=route.request().postDataJSON();
     assert.equal(req.app,'teacher-portal');
     if(fail)return route.fulfill({headers,status:503,json:{code:'unavailable'}});
     let proof={};
     if(req.action!=='status'){
       writes.push(req);
       assert.equal(req.revision,first.revision);
       assert(!('logStatus' in req || 'rows' in req || 'teacher' in req));
       if(req.action==='sign'){assert.equal(req.confirmed,true);proof.signedDate=req.date;}
       else{assert.equal(req.action,'report');assert.equal(req.lessonId,'2'.repeat(36));proof.reportedDate=req.date;}
       days=days.filter(d=>d.date!==req.date);
     }
     return route.fulfill({headers,json:{success:true,teacher:'검증',today:'2027-01-04',blocked:days.some(d=>d.blocked),days,...proof}});
   }
   return route.fulfill({headers,body:'',contentType:'text/javascript'});
 });
 try{
   await page.clock.install({time:new Date('2027-01-04T03:00:00Z')});
   await page.goto('https://fixture.test/');
   await page.evaluate(()=>{
     window.entered=0;
     teacherPortalFirebaseState.auth={currentUser:{uid:'demo',getIdToken:async()=>'demo'}};
     openTeacherDashboard_=()=>{window.entered++};
     window.loginTest=()=>{onLogin({success:true,firebaseUid:'demo',name:'검증',isAdmin:false});};
     loginTest();
   });
   const dialog=page.locator('#sedu-hours-consent dialog[open]');
   const act=name=>dialog.locator('[data-act="'+name+'"]').click();
   await dialog.locator('[data-act=sign]').waitFor();
   assert.equal(await page.evaluate(()=>entered),0);
   await page.keyboard.press('Escape');
   assert(await dialog.isVisible());
   assert.equal(await dialog.locator('[data-act=later]').count(),0);
   assert.equal(await dialog.locator('select option').count(),2);
   assert.match(await dialog.locator('li').first().innerText(),/10:30/);
   if(process.env.SCREEN_DIR)console.log(await dialog.evaluate(d=>[d.scrollWidth,d.clientWidth,innerWidth,...[...d.querySelectorAll('*')].filter(n=>n.getBoundingClientRect().right>d.getBoundingClientRect().right+1).map(n=>[n.tagName,n.clientWidth]).slice(0,12)]));
   if(process.env.SCREEN_DIR) await dialog.screenshot({path:path.join(process.env.SCREEN_DIR,'consent-'+width+'.png')});
   assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().width<=innerWidth));
   await dialog.locator('#date').selectOption(second.date);
   await act('sign');
   await dialog.getByText('2027년 1월 2일 시수에 동의했습니다.').waitFor();
   assert.equal(await page.evaluate(()=>entered),0);
   assert.equal(writes.length,1);assert.equal(writes[0].date,second.date);
   await act('report');
   await dialog.locator('textarea').fill('기존 수업 확인');
   await act('missing');
   const missing=page.locator('#missing-hours[open]');
   await missing.waitFor();
   assert.equal(await missing.locator('[name=lessonDate]').inputValue(),first.date);
   assert.equal(await missing.locator('[name=lessonDate]').isEditable(),false);
   assert.equal(await page.evaluate(()=>SeduHoursConsent.pending()),true);
   await page.keyboard.press('Escape');
   await missing.waitFor({state:'hidden'});
   assert.equal(await dialog.locator('textarea').inputValue(),'기존 수업 확인');
   await dialog.locator('textarea').fill('');
   await act('send');
   assert.match(await dialog.locator('[role=alert]').innerText(),/두 글자/);
   await dialog.locator('textarea').fill('시간 확인 요청');await act('send');
   await page.waitForFunction(()=>entered===1);
   assert.equal(writes.length,2);assert.equal(writes[1].action,'report');assert(!await dialog.isVisible());
   await page.evaluate(()=>loginTest());
   await act('later');await page.waitForFunction(()=>entered===2);
   assert.equal(writes.length,2);
   // A missing student has no lesson id. A successful report alone cannot
   // dismiss a login gate until a separate status read confirms the change.
   days=[first];
   await page.evaluate(()=>{
     portalApiBackends.supabase=async(action,request)=>{
       if(action!=='submitTeacherHoursIssueReport') throw Error('unexpected request');
       window.added=request;
       return {success:true,report:{...request,id:'synthetic-id'}};
     };
     loginTest();
   });
   await act('report');await act('missing');
   await missing.locator('[name=student]').fill('수업누락');
   await missing.locator('[name=start]').fill('1630');
   await missing.locator('[data-duration="90"]').click();
   await missing.locator('[type=submit]').click();
   await dialog.getByText(/누락 학생 추가 요청이 접수/).waitFor();
   assert.equal(await page.evaluate(()=>entered),2);
   assert.equal(await page.evaluate(()=>SeduHoursConsent.pending()),true);
   const added=await page.evaluate(()=>window.added);
   assert.equal(added.lessonDate,first.date); assert.equal(added.teacherName,'검증');
   assert.equal(added.sourceSnapshot.requestKind,'missing_lesson');
   assert(!added.attendanceLogId&&!added.logStatus&&!added.rows);
   assert.equal(added.hours,1.5);
   assert.equal(writes.length,2);
   days=[first];fail=true;
   await page.evaluate(()=>loginTest());
   await dialog.getByText(/시수 조회가 지연/).waitFor();
   assert.equal(await page.evaluate(()=>entered),2);
   fail=false;await act('refresh');
   await dialog.locator('[data-act=sign]').waitFor();
   // Releasing in another app is reflected on focus, without a local write.
   days=[];
   await page.clock.fastForward(17000);
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await page.waitForFunction(()=>entered===3);
   assert.equal(writes.length,2);
   // The same live session must block again when another date becomes due.
   days=[second];
   await page.clock.fastForward(305000);
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await dialog.locator('[data-act=sign]').waitFor();
   assert.equal(await page.evaluate(()=>SeduHoursConsent.pending()),true);
   await page.evaluate(()=>document.querySelector('#sedu-hours-consent').shadowRoot.querySelector('dialog').close());
   await dialog.waitFor();
   days=[];await act('refresh');
   await page.waitForFunction(()=>!SeduHoursConsent.pending());
   assert.equal(await page.evaluate(()=>entered),3);
   days=[grace];
   await page.evaluate(()=>{
     currentUser={uid:'demo',name:'검증',isAdmin:false};
     viewTeacherName='검증';currentYear=2027;currentMonth=0;selectedDay=3;
     window.refreshPortalHomeData=()=>{};
     const item={dateKey:'2027-01-03',day:3,teacher:'검증',student:'예시',status:'출석',start:'15:00',end:'17:00',hours:2,category:'개별정규'};
     monthlyData=[item];
     const draft=ensureLogDraft(item);
     draft.logStatus='미제출';draft.reason='전화상담';
     rerenderSelectedHoursDetail();
     window.stampSeen=false;
     new MutationObserver(()=>{
       if(document.querySelector('#submit-stamp-3.stamp-anim'))window.stampSeen=true;
     }).observe(document.getElementById('daily-detail'),{subtree:true,childList:true,attributes:true});
     window.testDraft=draft;
     document.querySelector('#daily-detail .consent-only').click();
   });
   await act('sign');
   await dialog.waitFor({state:'hidden'});
   assert.equal(writes.at(-1).date,grace.date);
   await page.locator('#submit-stamp-3.signed').waitFor({state:'attached'});
   assert(await page.evaluate(()=>window.stampSeen && isHoursAgreementSigned('2027-01-03')));
   assert.deepEqual(await page.evaluate(()=>window.testDraft),{logStatus:'미제출',reason:'전화상담'});
   assert.deepEqual(errors,[]);
   console.log('PASS',engine.name(),width,'login, lock, two dates, signing, report, grace, failure, verified release');
 }finally{await browser.close();}
}
(async()=>{await run(chromium,1280);await run(webkit,320);})().catch(e=>{console.error(e);process.exitCode=1;});
