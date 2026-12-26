const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const root=process.env.PORTAL_TEST_ROOT||require('node:path').resolve(__dirname,'..');
const U=require(root+'/portal-checkout-insights.js');
const data={dayMap:{'2026-09-30':{teachers:[{teacher:'가상 A',hasClass:true,taughtCount:10,submittedCount:8,missingCount:7,hoursAgreementSigned:true},{teacher:'가상 B',hasClass:true,taughtCount:2,submittedCount:2},{teacher:'가상 제외',hasClass:false,taughtCount:20,submittedCount:20}]},'2026-10-01':{teachers:[{teacher:'가상 A',hasClass:true,taughtCount:5,submittedCount:0,status:'기록없음',missingCount:5},{teacher:'가상 C',hasClass:true,taughtCount:2,submittedCount:2},{teacher:'가상 정보없음',hasClass:true,taughtCount:1,submittedCount:0}]}}};
const teachers=[{name:'가상 A',subject:'수학'},{name:'가상 B',subject:'수학'},{name:'가상 C',subject:'영어'}];
test('weighted rates and remaining counts reconcile across month boundary without double counting no-log',()=>{const m=U.aggregate(data,teachers);assert.equal(m.target,20);assert.equal(m.submitted,12);assert.equal(m.missing,8);assert.equal(m.rate,60);assert.equal(m.rows.find(t=>t.teacher==='가상 A').missing,7);assert.equal(m.subjects.find(s=>s.name==='수학').target,17);assert.equal(m.subjects.find(s=>s.name==='수학').rate,10/17*100);assert.equal(m.agreementTargets,5);assert.equal(m.agreements,1);});
test('ties only marked for equal-rate teachers; unknown or ambiguous subjects fall back to 기타',()=>{const m=U.aggregate(data,teachers);assert.equal(m.rows[0].rank,1);assert.equal(m.rows[1].rank,1);assert.equal(m.rows[2].rank,3);assert.equal(m.rows[2].tied,false);assert.equal(m.rows.find(t=>t.teacher==='가상 정보없음').subject,'기타');const a=U.aggregate(data,[...teachers,{name:'가상 A',subject:'영어'}]);assert.equal(a.rows.find(t=>t.teacher==='가상 A').subject,'기타');});
test('empty, invalid and overreported counts never generate NaN or misleading zero percentage',()=>{const m=U.aggregate(null,[]);assert.equal(m.rate,null);assert.match(U.renderSummary(m),/—/);assert.match(U.renderRanking(m),/없습니다/);const x=U.aggregate({dayMap:{d:{teachers:[{teacher:'x',hasClass:true,taughtCount:2,submittedCount:7},{teacher:'y',hasClass:true,taughtCount:-2,submittedCount:3}]}}},[]);assert.equal(x.rate,100);assert.equal(x.missing,0);});
test('the copied survey summary uses the same title as teacher management',()=>{
 const m=U.aggregate(data,teachers);
 assert.match(U.report(m,'2026년 9–10월','summary'),/^시수동의 조사 \| 2026년 9–10월/);
});
test('sharing includes period, denominator and the same subject-weighted result as the chart',()=>{const m=U.aggregate(data,teachers),text=U.report(m,'2026년 9–10월','subject','수학');assert.match(text,/2026년 9–10월/);assert.match(text,/58.8%/);assert.match(text,/제출 10 \/ 대상 17건/);assert.match(text,/대표 과목/);assert.equal(U.report(m,'기간','teacher','없는 강사'),'');});
test('malicious names are escaped in HTML and do not become inline JS handlers',()=>{const m=U.aggregate({dayMap:{'2026-10-01':{teachers:[{teacher:'<img src=x onerror=alert(1)>',hasClass:true,taughtCount:1,submittedCount:0}]}}},[]),html=U.renderRanking(m);assert(!html.includes('<img'));assert.match(html,/&lt;img/);assert(!html.includes('onclick='));});
const source=fs.readFileSync(root+'/index.html','utf8');const extract=name=>{const a=source.indexOf('  function '+name+'('),b=source.indexOf('\n  function ',a+4);assert(a>=0);return source.slice(a,b);};
test('old hide timeout cannot hide a new loader and no made-up percentage is announced',()=>{const timers=[],els=new Map(),el=id=>{if(!els.has(id))els.set(id,{style:{},setAttribute(){}});return els.get(id);};const c={loadingUiState:{},loadingUiTimer:null,document:{getElementById:el},setTimeout:fn=>{timers.push(fn);return timers.length},clearInterval(){},Date};vm.createContext(c);['renderLoadingUi','stopLoadingUiTimer','startLoadingUiTimer','showLoading'].forEach(n=>vm.runInContext(extract(n),c));c.showLoading(true);c.showLoading(false);const hide=timers.at(-1);c.showLoading(true,{text:'새 조회'});hide();assert.equal(c.loadingUiState.visible,true);assert.equal(el('loading-text').textContent,'새 조회');assert(!el('loading-meta').textContent.includes('%'));});
function copyHarness(reject=false){
 const listeners={},writes=[],els={};let dialog=null;
 const doc={addEventListener:(type,fn)=>listeners[type]=fn,getElementById:id=>els[id]||null,body:{appendChild(el){dialog=el;}},createElement(){const textarea={select(){this.selected=true;}},close={};return {querySelector:s=>s==='textarea'?textarea:close,addEventListener(){},showModal(){this.open=true;},close(){},remove(){},textarea};}};
 els['ci-copy-status']={textContent:''};const sandbox={document:doc,navigator:{clipboard:{async writeText(text){if(reject)throw Error('denied');writes.push(text);}}},setTimeout:()=>0};vm.createContext(sandbox);vm.runInContext(fs.readFileSync(root+'/portal-checkout-insights.js','utf8'),sandbox);
 const api=sandbox.PortalCheckoutUI;let ready=true;api.install(()=>({ready}));api.update(data,teachers,'2026년 9–10월');
 const btn={dataset:{ciCopy:'teacher',ciKey:'가상 A'},innerHTML:'copy',disabled:false};
 return {writes,els,btn,get dialog(){return dialog;},setReady:v=>ready=v,click:()=>listeners.click({target:{closest:s=>s==='[data-ci-copy]'?btn:null}})};
}
test('copy action writes the exact selected teacher report and announces success',async()=>{const h=copyHarness();h.click();await new Promise(resolve=>setImmediate(resolve));assert.equal(h.writes.length,1);assert.match(h.writes[0],/가상 A 선생님 \| 2026년 9–10월/);assert.match(h.writes[0],/제출 8 \/ 대상 15건/);assert.match(h.els['ci-copy-status'].textContent,/복사했습니다/);assert.equal(h.btn.disabled,false);});
test('clipboard denial opens selected manual-copy text without falsely reporting success',async()=>{const h=copyHarness(true);h.click();await new Promise(resolve=>setImmediate(resolve));assert.equal(h.writes.length,0);assert(h.dialog.open);assert(h.dialog.textarea.selected);assert.match(h.dialog.textarea.value,/가상 A/);assert.equal(h.els['ci-copy-status'].textContent,'');});
test('copy is blocked when session or data is not ready',async()=>{const h=copyHarness();h.setReady(false);h.click();await new Promise(resolve=>setImmediate(resolve));assert.equal(h.writes.length,0);});

test('checkout copy installation is executable inline code, never hidden inside an external script tag',()=>{const scripts=[...source.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];const install=scripts.find(m=>m[2].includes('PortalCheckoutUI.install'));assert(install);assert(!/\bsrc\s*=/.test(install[1]));});

test('reminders use past KST dates, hold open reports independently of logs, escape names',()=>{
 const unsigned={teacher:'가<나>',hasClass:true,taughtCount:1,hoursAgreementSigned:false};
 const dayMap={};
 for(const d of ['11-30','12-01','12-02','12-03','12-04','12-05','12-06','12-07'])dayMap['2026-'+d]={teachers:[{...unsigned}]};
 dayMap['2026-12-01'].teachers[0].hoursAgreementSigned=true;
 dayMap['2026-12-02'].teachers[0].logCount=1;
 dayMap['2026-12-05'].teachers[0].hasClass=false;
 const reports=['received','held'].map((status,i)=>({teacher:unsigned.teacher,status,date:'2026-12-0'+(3+i)}));
 const groups=U.consentGroups({dayMap},reports,'2026-12-06');
 assert.deepEqual(groups.ready[0][1].map(x=>x.date),['2026-11-30','2026-12-02']);
 assert.deepEqual(groups.review[0][1].map(x=>x.date),['2026-12-03','2026-12-04']);
 const html=U.renderConsent({dayMap},reports,new Date('2026-12-05T15:00Z'));
 assert.match(html,/연락 대상 1명 · 미동의 2건/);
 assert.match(html,/가&lt;나&gt;/);
 assert.doesNotMatch(html,/12\/06/);
});
