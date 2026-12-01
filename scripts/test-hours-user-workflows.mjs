import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import PortalPeriod from '../portal-period.js';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function harness(names, globals) {
  const ctx = vm.createContext(globals);
  for (const name of names) {
    const start = source.indexOf('  function ' + name + '(');
    assert.notEqual(start, -1, name);
    const end = source.indexOf('\n  }', start);
    vm.runInContext(source.slice(start, end + 4), ctx);
  }
  return ctx;
}

// Both the per-day summary and raw lesson export must print the academy weekday.
const rows = [{dateKey:'2026-11-01', year:2026, month:10, day:1, teacher:'강사', student:'학생', category:'국어', hours:1.97, status:'출석'}];
let capturedCsv;
const noop = () => {};
const exportsCtx = harness([
  'exportTeacherClassStatusCsv','buildTeacherClassStatusXlsxData','buildTotalClassAnalysisXlsxData',
  'buildTotalClassAnalysisModel','makeTcaBucket','addTcaMetric','roundTcaHours','getTcaTopSubject',
  'getTcaSubjectGroup','getTcaSubjectSourceKey','convertTcsSubjectToTca','getTcsTypeKey',
  'getTcsSubjectGroup','getTcsTopSubject','makeTcsMetricBucket','addTcsMetric','formatTcsObjectKeys',
  'formatTcsWeekdayCounts','formatRecognizedHours','getCalculatedHours','getClassTypeLabel','getWeekdayKor','parseDateSafe','toYmdKey'
], {
  PortalPeriod, tcsYear:2026, tcsMonth:10, tcaYear:2026, tcaMonth:10,
  tcsTeacherSearchQuery:'', tcaSearchQuery:'', tcaSubjectOverrides:{},
  TCS_SUBJECT_ORDER:['국어'], TCA_SUBJECT_ORDER:['국어'], TCS_WEEKDAY_ORDER:[1,2,3,4,5,6,0],
  TCS_WEEKDAY_LABELS:['일','월','화','수','목','금','토'],
  getTeacherClassStatusFilteredRows:()=>rows, getTotalClassAnalysisFilteredRows:()=>rows,
  document:{getElementById:()=>null, createElement:()=>({click:noop}), body:{appendChild:noop,removeChild:noop}},
  Blob, URL:{createObjectURL(blob){capturedCsv=blob;return 'fixture';}}, setTimeout:noop, showToast:noop
});
for (const timezone of ['Asia/Seoul','America/Los_Angeles','Pacific/Honolulu']) {
  process.env.TZ=timezone;
  exportsCtx.exportTeacherClassStatusCsv();
  const csv = await capturedCsv.text();
  assert.ok(csv.includes('"1.97"'));
  for (const section of ['일자별요약','원본수업목록']) {
    assert.ok(csv.includes('"'+section+'","2026-11-01","일"'), timezone+' '+section);
  }
  for (const build of ['buildTeacherClassStatusXlsxData','buildTotalClassAnalysisXlsxData']) {
    const {sheets} = exportsCtx[build]();
    const check = name => sheets.find(sheet=>sheet.name===name).rows.find(row=>row[0]==='2026-11-01');
    const raw = check('원본수업목록');
    assert.equal(raw[1],'일');
    assert(raw.includes(1.97),'exported lesson preserves the original hours');
    assert.equal(check(build==='buildTeacherClassStatusXlsxData'?'일자별요약':'일자별시수캘린더')[1],'일');
  }
}

// A slower request for the previous teacher, month, or login must not replace notices.
const pending=[];
const c=harness(['loadTeacherHoursIssueReports','currentHoursViewKey','normalizeTeacherHoursIssueReport_'],{
  currentUser:{uid:'staff',name:'실무자'},viewTeacherName:'가강사',isAdminMode:true,currentYear:2026,currentMonth:10,
  selectedDay:null,hoursIssueReadSequence:0,hoursIssueListViewKey:'',teacherHoursIssueRows:[],
  portalApi:{setRoute:noop,call:()=>new Promise(resolve=>pending.push(resolve))},rebuildTeacherHoursIssueMap_:noop
});
for (const switchView of [()=>{c.viewTeacherName='나강사';},()=>{c.currentMonth=11;},()=>{c.currentUser.uid='other';},noop]) {
  const older=c.loadTeacherHoursIssueReports();
  switchView();
  const newer=c.loadTeacherHoursIssueReports();
  const [oldResult,newResult]=pending.splice(0);
  newResult({rows:[{id:'new'}]});await newer;
  oldResult({rows:[{id:'old'}]});await older;
  assert.equal(c.teacherHoursIssueRows[0].id,'new');
}
console.log('PASS exported weekdays in CSV and two XLSX reports, stale issue reads on teacher/month/account changes');
