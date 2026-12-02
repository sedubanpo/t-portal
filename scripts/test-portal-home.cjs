const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {projectNotices,projectLatestHours}=require('../portal-functions/home-data');
const src=fs.readFileSync(require('node:path').join(__dirname,'../portal-home.js'),'utf8');
const ctx={window:{},document:{getElementById:()=>null,addEventListener:()=>{}},module:{exports:{}}};
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
function loadPortalFunction(name, target) {
 const match=html.match(new RegExp('  function '+name+'\\([\\s\\S]+?\\n  }'));
 assert(match,name);
 vm.runInNewContext(match[0],target);
}
for(const name of ['formatRecognizedHours','getStudentLessonStatusKind','getCalculatedHours','calculateDuration','parseFlexibleTimeToMinutes','getClassTypeLabel']){
 loadPortalFunction(name,ctx);
}
vm.runInNewContext(src,ctx);
const {effectiveHours,esc}=ctx.module.exports;
assert.equal(ctx.module.exports.clockText('17:00'),'오후 5:00');
assert.equal(ctx.module.exports.clockText('00:30'),'오전 12:30');
assert.match(ctx.module.exports.deltaMarkup(4.5,'H'),/trending_up.*\+4.5H/);
assert.match(ctx.module.exports.deltaMarkup(-2,'건'),/trending_down.*-2건/);
assert.match(ctx.module.exports.deltaMarkup(0,'H'),/trending_flat/);
vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../portal-release-notes.js'),'utf8'),ctx);
const appVersion=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8').match(/const APP_VERSION = '(v\d+)'/)[1];
assert.equal(ctx.window.PortalReleaseNotes[0].version,appVersion);
assert(ctx.window.PortalReleaseNotes.some(p=>p.version==='v534'));
assert.equal(effectiveHours({status:'당일취소',hours:3}),0);
assert.equal(effectiveHours({status:'결석예고',hours:3}),0);
assert.equal(effectiveHours({status:'결석예고 · 실제 대체수업',hours:3}),3);
assert.equal(effectiveHours({status:'출석',hours:'2.5'}),2.5);
assert.equal(effectiveHours({status:'보강',hours:0,start:'오후 5:00',end:'오후 7:30'}),2.5);
assert.equal(esc('<script>'), '&lt;script&gt;');
const {weeklyTotals,dayShift,hoursText}=ctx.module.exports;
assert.equal(hoursText(1.97),'1.97시간');assert.equal(hoursText(2),'2시간');assert.equal(hoursText(2.5),'2.5시간');
assert.equal(dayShift('2026-01-03',-13),'2025-12-21');
const weekly=weeklyTotals([
 {dateKey:'2025-12-21',hours:2},{dateKey:'2025-12-27',hours:3},
 {dateKey:'2025-12-28',hours:4},{dateKey:'2026-01-03',hours:2.5},
 {dateKey:'2026-01-03',hours:4,status:'당일취소'},
 {dateKey:'2026-01-04',hours:9},{dateKey:'2025-12-20',hours:9}
],'2026-01-03');
assert.equal(weekly.recent.count,2);assert.equal(weekly.recent.hours,6.5);
assert.equal(weekly.previous.count,2);assert.equal(weekly.previous.hours,5);
assert.equal(weekly.start,'2025-12-28');
assert(src.includes('request!==comparisonRequest'),'weekly response must respect newer requests');
assert(src.includes("window.portalSetView=mode=>"));
assert(!src.includes('지난달 전체 대비'));
assert.deepEqual(projectNotices({items:[{content:'비공개',active:false},{content:' '},null,{content:'공지',updatedAt:'2026-09-20',updatedByUid:'private'}]}),[{content:'공지',updatedAt:'2026-09-20'}]);
assert.deepEqual(projectNotices({content:'숨긴 옛 공지',active:false}),[]);
const date='2026-09-20';
const result=projectLatestHours({success:true,attendanceRows:[{class_date:date,student_name:'가상학생',hours:2,privateField:'private'},{class_date:'2026-09-19',student_name:'이전 수업'}],signatureRows:[{class_date:date,signed:true}]},date);
assert.equal(result.rows.length,1);assert.equal(result.signed,true);assert(!('privateField' in result.rows[0]));
assert.throws(()=>projectLatestHours({success:false},date));
assert(src.includes('summary.after(sign)'));assert(src.includes('sign.after(lower)'));
assert(src.includes("i<2?openHoursModal()"));
assert(!src.includes('submitDailyClassLogs('),'home CTA must only open review, never submit');
assert(src.includes('id!==latestRequest||scope()!==key'),'late response must not cross teacher scope');
console.log('PASS home projection, notices visibility, actual hours, escaping, review-first signing, stale teacher guard');

async function testHomeStates(){
 const elements=new Map(['ph-sign','ph-recent'].map(id=>[id,{
   innerHTML:'',setAttribute(name,value){this[name]=value;}
 }]));
 ctx.document.getElementById=id=>elements.get(id)||null;
 Object.assign(ctx,{currentUser:{uid:'teacher-fixture',name:'검증강사'},viewTeacherName:'',normalizeTeacherName:String,
   renderPortalStudentName_:esc,getTeacherPortalFirebaseIdToken_:async()=>'fixture',AbortSignal});
 const sign=elements.get('ph-sign'),recent=elements.get('ph-recent');
 let data={success:true,date:null,rows:[]},fetches=0;
 ctx.fetch=async()=>{fetches++;return {ok:data.success,json:async()=>data};};
 const first=ctx.window.refreshPortalHomeData(true);
 assert.equal(sign['aria-busy'],'true');
 assert.match(sign.innerHTML,/최근 수업 조회 중/);
 assert.doesNotMatch(sign.innerHTML+recent.innerHTML,/<button/);
 await first;
 assert.equal(sign['aria-busy'],'false');
 assert.match(sign.innerHTML,/결산할 수업이 없습니다/);
 assert.doesNotMatch(sign.innerHTML+recent.innerHTML,/조회 중|불러오고|<button/);
 data={success:false};
 await ctx.window.refreshPortalHomeData(true);
 assert.match(sign.innerHTML,/다시 시도/);
 assert.match(recent.innerHTML,/불러오지 못했습니다/);
 const failedCount=fetches;
 await ctx.window.refreshPortalHomeData();
 assert.equal(fetches,failedCount,'ordinary rerenders must not retry a failed request in a loop');
 data={success:true,date:'2026-11-01',rows:[
   {student:'가상학생',status:'보강',className:'수학 2:1',start:'17:00',end:'19:30',hours:0},
   {student:'가상학생2',status:'당일취소',hours:3}
 ],signed:false};
 await ctx.window.refreshPortalHomeData(true);
 assert.match(sign.innerHTML,/2.5시간 · 시수 동의 필요/);
 assert.match(sign.innerHTML,/확인 후 서명하기/);
 assert.match(recent.innerHTML,/2:1/);
 assert.match(recent.innerHTML,/동의 대상 아님/);
 ctx.currentUser.staffReadOnly=true;
 await ctx.window.refreshPortalHomeData(true);
 assert.match(sign.innerHTML,/결산 내역 조회/);
 assert.doesNotMatch(sign.innerHTML,/서명하기/);
 ctx.currentUser.staffReadOnly=false;
 data.rows=data.rows.slice(1);
 await ctx.window.refreshPortalHomeData(true);
 assert.match(sign.innerHTML,/동의 대상 없음/);
 assert.doesNotMatch(sign.innerHTML,/서명하기/);
 console.log('PASS home loading, empty, failure, retry, teacher/staff actions and non-payable lessons');
}
async function testHomeKpiDetails(){
 const context={
   currentYear:2026,currentMonth:10,currentUser:{uid:'fixture',name:'강사',staffReadOnly:true},
   viewTeacherName:'강사',desktopPeriodLoadId_:0,window:{},document:{getElementById:()=>null},
   PortalPeriod:require('../portal-period'),dashboardKpiDetail:{},normalizeTeacherName:String,
   parseTeacherDataEntries:rows=>rows,escapeHtml_:esc,renderPortalStudentName_:esc,
   getCalculatedHours:effectiveHours,formatRecognizedHours:String,buildHoursKpiDetail(){},
   renderDesktopKpi(){},renderKpiMissingStudentsHtml:()=>'',isSignedLocal:()=>false,SIGN_STAMP_URL:'',
   fetchTeacherPeriodEntries_:async()=>[
     {dateKey:'2026-10-30',teacher:'강사',student:'가상학생1',status:'직보',hours:2},
     {dateKey:'2026-11-25',teacher:'강사',student:'가상학생2',status:'보강',hours:1},
     {dateKey:'2026-11-26',teacher:'강사',student:'가상학생3',status:'출석',hours:2}
   ],
   getLogOverviewMonth:(y,m,done)=>done({success:true,dayMap:m===10?{'2026-11-25':{
     teachers:[{teacher:'강사',status:'미제출',missingCount:1}]
   }}:{}})
 };
 for(const name of ['updateDesktopKpiCards','paintDesktopPeriodKpis_','agreeMissingKpiDate'])loadPortalFunction(name,context);
 context.updateDesktopKpiCards({});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(context.dashboardKpiDetail.makeup.html,/2026-10-30/);
 assert.match(context.dashboardKpiDetail.makeup.html,/2026-11-25/);
 assert.doesNotMatch(context.dashboardKpiDetail.makeup.html,/가상학생3/);
 assert.match(context.dashboardKpiDetail.missing.html,/미동의/);
 assert.doesNotMatch(context.dashboardKpiDetail.missing.html,/onclick="agreeMissingKpiDate/);
 assert.doesNotThrow(()=>context.agreeMissingKpiDate('2026-11-25'));
 context.currentUser.staffReadOnly=false;
 context.updateDesktopKpiCards({});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(context.dashboardKpiDetail.missing.html,/onclick="agreeMissingKpiDate/);
 console.log('PASS makeup detail matches its two-month scope, missing-log consent respects staff and teacher roles');
}
Promise.all([testHomeStates(),testHomeKpiDetails()]).catch(error=>{console.error(error);process.exitCode=1;});
