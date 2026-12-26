const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const repo=path.resolve(__dirname,'..'),out=path.resolve(process.argv[2]||'/tmp/portal-period-preview');
execFileSync(process.execPath,[path.join(__dirname,'build-admin-ui-preview.cjs'),out]);
const source=fs.readFileSync(path.join(repo,'index.html'),'utf8');
const extract=name=>{const a=source.indexOf('  function '+name+'('),b=source.indexOf('\n  function ',a+4);if(a<0)throw Error(name);return source.slice(a,b<0?undefined:b)};
let html=fs.readFileSync(path.join(out,'index.html'),'utf8');
const functions=['refreshStudentStats','getStudentStatsGapDays','getStudentStatsRisk','enrichStudentStatsRow'].map(extract).join('\n');
const fixture=`<script>
currentUser={uid:'preview'};window.appState={studentStatsByMonth:{},studentStatsSnapshotMetaByMonth:{}};let fixtureFailure=false;
const fixtureRows=allStatsData.map((r,i)=>({...r,canonicalStudentId:'fixture-'+i,latestRow:{dateKey:'2026-09-28',category:'수학',hours:2},latestDateKey:'2026-09-28'}));
const STUDENT_STATS_SCHEMA_VERSION='v291';function getTcsSubjectGroup(){return '수학'}
function ensureStudentStatsCacheState(){}
const TCS_SUBJECT_ORDER=['국어','영어','수학','사탐','과탐'];
function isValidStudentStatsCache(v){return Array.isArray(v)}function isFreshStudentStatsMemoryCache(){return true;}
function showStudentStatsLoading(a,b){document.getElementById('stats-list-container').textContent=a;}
function setStudentStatsRefreshState_(state,text){document.getElementById('student-stats-refresh-state').textContent=text;}
function hydrateStudentMonthlyStatsMonth_(target,force,done){const end=document.getElementById('stats-month-picker').value,prev=PortalPeriod.fromKey(end)[0].monthKey;done(!(fixtureFailure&&target.monthKey===end),target.monthKey===prev?fixtureRows.map(r=>({...r,latestRow:{...r.latestRow,dateKey:prev+'-28'},latestDateKey:prev+'-28'})):[]);}
function fetchTeacherMonthlyEntriesDirect_(){return Promise.reject(Error('검증용 조회 실패'));}
function formatStatsShortDate(v){return v.slice(5).replace('-','/')}function formatStatsGradeShort(v){return v+'학년'}function formatStatsSchoolName(v){return v}function getCalculatedHours(r){return Number(r.hours||0)}
${functions}
document.getElementById('stats-month-picker').value='2026-10';refreshStudentStats();
const controls=document.querySelector('.preview-controls');controls.innerHTML='가상 데이터 · 이번 달 0건 / 지난달 6명 <button type="button" onclick="fixtureFailure=!fixtureFailure;refreshStudentStats()">일부 조회 실패 전환</button><a href="calendars.html">두 달 달력 검증</a>';
</script>`;
html=html.replace('</body>',fixture+'</body>');fs.writeFileSync(path.join(out,'index.html'),html);
// Verify that the same day number in two months has independent survey details.
const css=source.match(/<style>[\s\S]*?<\/style>/g).join('');
const calendarFunctions=['renderClassLogAuditCalendar','selectClassLogAuditDate'].map(extract).join('\n');
const calendars=`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>시수동의 조사 · 가상 데이터 검증</title>${css}<link rel="stylesheet" href="portal-period.css">
<style>body{padding:18px;background:#f8fafc;overflow:auto}main{width:100%;max-width:1440px;margin:auto}section{margin:20px 0;background:white;padding:16px;overflow:auto}h1{font-size:22px}#cla-grid{min-width:700px}</style>
<main><h1>시수동의 조사 · 가상 데이터 검증</h1><p>9월과 10월의 1일을 각각 선택해 확인하세요.</p>
<section id="cla"><div id="cla-detail"></div><div id="cla-grid" class="cla-grid"></div><div id="cla-ranking"></div><div id="cla-summary-cards"></div><div id="cla-bottom-table-wrap"></div></section></main>
<script src="portal-period.js"></script><script>
let classLogAuditYear=2026,classLogAuditMonth=9,classLogAuditSelectedKey='',classLogAuditTeacherQuery='';
const escapeHtml_=v=>String(v||'').replace(/</g,'&lt;');
const toYmdKey=(y,m,d)=>PortalPeriod.key(y,m)+'-'+String(d).padStart(2,'0'),toDateKey=()=> '2026-10-01';
function getAuditDayStats(day){return {teachers:day.teachers||[]}}
function isClassLogDayUnentered(){return false}
function renderClassLogAgreementTeacherChips(key,day){return day.teachers.length?'가상 강사 · 시수 동의 필요':''}
function renderClassLogAuditDetail(key){document.getElementById('cla-detail').textContent='선택 일자 '+key}
function renderClassLogAuditSummaryCards(){}
function renderClassLogAuditRanking(){}
function renderClassLogAuditBottomTable(){}
function renderClassLogAuditTeacherSearch(){}
const classLogAuditData={dayMap:Object.fromEntries(['2026-09-01','2026-10-01'].map(date=>[date,{teachers:[{teacher:'가상 강사',hasClass:true,taughtCount:1,hoursAgreementSigned:false}]}]))};
${calendarFunctions}
renderClassLogAuditCalendar();
</script></html>`;
fs.writeFileSync(path.join(out,'calendars.html'),calendars);console.log('Period preview generated (synthetic data only)');
