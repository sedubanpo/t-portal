import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import PortalPeriod from '../portal-period.js';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function harness(names, globals) {
  const ctx = vm.createContext({window:{}, ...globals});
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
  'formatTcsWeekdayCounts','formatRecognizedHours','getStudentLessonStatusKind','getCalculatedHours','getClassTypeLabel','getWeekdayKor','parseDateSafe','toYmdKey'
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
  selectedDay:null,hoursIssueReadSequence:0,hoursIssueListViewKey:'',teacherHoursIssueRows:[],hoursPanelLoading:false,
  renderCalendar:noop,renderTeacherHoursIssueNotices_:noop,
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

// The visible day total and breakdown must use each recognized lesson exactly once.
const grid = {innerHTML:'', contains:()=>false};
const cal = harness(['toYmdKey','renderCalendar','getStudentLessonStatusKind','getCalculatedHours','getClassTypeLabel','getHoursStatGroup','formatRecognizedHours','hasHoursToSign_','hasUnsignedHoursAgreement','pendingHoursIssue_'], {
  document:{getElementById:()=>grid, activeElement:null},
  monthlyData:[
    {day:1, className:'국어 1:1', hours:1.97},
    {day:1, className:'국어 1:1', hours:1.5},
    {day:1, className:'개별정규', hours:2},
    {day:1, className:'2:1', hours:3},
    {day:1, className:'1:1', status:'보충', hours:0, start:'15:00', end:'16:15'},
    {day:1, className:'개별정규', status:'결석예고', hours:5},
    {day:2, className:'1:1', status:'당일취소', hours:5},
    {day:3, className:'1:1', status:'결석예고', hours:7}
  ],
  calculateDuration:(a,b)=>{assert.equal(a,'15:00');assert.equal(b,'16:15');return 1.25;},
  toDateKey:()=> '2026-11-30', hoursFocusedStudentName:'', selectedDay:1, hoursAgreementSyncing:false,
  isHoursAgreementSigned:()=>false, teacherHoursIssueRows:[], hoursIssueReadState:'ready',
  renderHoursConsentProgress_:(amount,signed,pending,reviewing)=>{cal.progress={amount,signed,pending:[...pending],reviewing:[...reviewing]};},
  buildHoursChangeMarkerHtml:()=>''
});
cal.renderCalendar(2026,10);
const cell = d => grid.innerHTML.match(new RegExp('<button[^>]*data-day="'+d+'"[\\s\\S]*?</button>'))[0];
const plainHours = html => html.replaceAll('<span class="hours-cal-unit">H</span>','H');
const first = plainHours(cell(1));
assert.match(first,/aria-pressed="true"/);
assert.match(first,/class="cal-hours-txt">.*9\.72H/);
for (const [type,hours] of [['1:1','3.47'],['개별','2'],['2:1','3'],['보강/보충','1.25']]) {
  const part=first.split('data-type="'+type+'"')[1].split('</strong>')[0];
  assert.ok(part.includes('class="hours-cal-value">'+hours+'H'),type);
}
assert.match(plainHours(cell(2)),/0H[\s\S]*취소/);
assert.match(plainHours(cell(3)),/0H[\s\S]*인정 없음/);
assert.doesNotMatch(cell(4),/cal-hours-txt|hours-cal-type/);
assert.deepEqual(cal.progress,{amount:1,signed:0,pending:[1],reviewing:[]});
for(const state of ['loading','failed']){
  cal.hoursIssueReadState=state;
  cal.renderCalendar(2026,10);
  assert.deepEqual(cal.progress.pending,[]);
  assert.doesNotMatch(cell(1),/시수 미동의/);
}
cal.hoursIssueReadState='ready';
cal.teacherHoursIssueRows=[{lessonDate:'2026-11-01',workflowStatus:'held'},{lessonDate:'2026-11-04',workflowStatus:'received'}];
cal.renderCalendar(2026,10);
assert.deepEqual(cal.progress,{amount:1,signed:0,pending:[],reviewing:[1,4]});
assert.match(cell(4),/처리 중/);
assert.doesNotMatch(cell(1),/시수 미동의/);
console.log('PASS calendar amounts for overlapping lessons, fractional hours, makeup, cancellations and empty dates');

// Changing display order must keep every action attached to its original lesson.
const timeline = harness([
  'getHoursTimelineTimes', 'parseFlexibleTimeToMinutes', 'formatSupabaseReviewMinutesTime',
  'buildDailyDetailHtml', 'hasHoursToSign_', 'renderHoursTimeSlot', 'renderHoursTimelineLesson', 'getCalculatedHours', 'formatRecognizedHours',
  'getClassTypeLabel', 'getStudentLessonTypeInfo', 'getStudentLessonStatusKind', 'getClassRowKey',
  'ensureLogDraft', 'toYmdKey', 'getWeekdayKor', 'escapeHtml_'
], {
  window:{HoursUploadDays:{today:()=>'2026-11-30',missing:()=>false}},
  currentYear:2026, currentMonth:10, viewTeacherName:'강사', currentUser:{name:'강사'}, classLogDraft:{},
  isHoursAgreementSigned:()=>false, hasUnsignedHoursAgreement:list=>list.length > 0, pendingHoursIssue_:()=>false,
  renderPortalStudentName_:name=>name, getTeacherHoursIssueForItem_:item=>item.report,
  buildTeacherHoursIssueStateHtml_:()=>'', SIGN_STAMP_URL:'fixture'
});
const lessons = [
  {student:'종료만', end:'21:00', hours:2},
  {student:'오후수업', start:'오후 3:15', end:'오후 5:15', hours:1.97, attendanceLogId:'amended-id'},
  {student:'오전수업', time:'09:00~10:00', hours:1},
  {student:'동시수업', start:'15:15:00', end:'16:15', hours:1},
  {student:'취소수업', start:'19:00', status:'당일취소', hours:2}
].map(item => ({dateKey:'2026-11-01', teacher:'강사', className:'1:1', ...item}));
timeline.classLogDraft[timeline.getClassRowKey(lessons[1])] = {logStatus:'미제출', reason:'추가 "확인"'};
const detail = timeline.buildDailyDetailHtml(1, lessons);
assert.deepEqual([...detail.matchAll(/class="hours-slot-time">([^<]+)/g)].map(match=>match[1]),
  ['09:00','15:15','19:00','시간 미등록']);
assert.deepEqual([...detail.matchAll(/class="class-student">([^<]+)/g)].map(match=>match[1]),
  ['오전수업','오후수업','동시수업','취소수업','종료만']);
assert.match(detail,/09:00–10:00/);
assert.match(detail,/21:00 종료/);
assert.match(detail,/class="day-total">5\.97H/);
const amended = detail.split('오후수업</span>')[1].split('</article>')[0];
assert.match(amended,/1\.97<small>H/);
assert.match(amended,/miss active" aria-pressed="true"/);
assert.match(amended,/data-attendance-id="amended-id"/);
assert.match(amended,/value="추가 &quot;확인&quot;"/);
const cancelled = detail.split('취소수업</span>')[1].split('</article>')[0];
assert.match(cancelled,/당일취소/);
assert.doesNotMatch(cancelled,/setClassLogStatus/);
assert.match(cancelled,/시수 오류 신고/);
assert.doesNotMatch(timeline.buildDailyDetailHtml(1, []),/hours-time-slot|btn-log-submit/);
const simultaneous = [
  {student:'개별A', end:'17:00', hours:2, attendanceLogId:'id-a'},
  {student:'과외', className:'1:1'},
  {student:'개별B', end:'18:00', hours:3, attendanceLogId:'id-b', report:{workflowStatus:'received'}},
  {student:'결석', status:'결석예고'},
  {student:'취소', status:'당일취소'},
  {student:'보강', status:'결석보강', report:{workflowStatus:'applied'}},
  {student:'시간미정A', start:''}, {student:'시간미정B', start:''}
].map(item=>({dateKey:'2026-11-01', teacher:'강사', start:'15:00', end:'18:00', hours:1, className:'개별정규', ...item}));
const together = timeline.buildDailyDetailHtml(1, simultaneous);
const groups = [...together.matchAll(/<section class="hours-regular-group"[\s\S]*?<\/section>/g)];
assert.equal(groups.length,1);
assert.match(groups[0][0],/개별정규 <span>2명/);
assert.deepEqual([...groups[0][0].matchAll(/class="class-student">([^<]+)/g)].map(match=>match[1]),['개별A','개별B']);
for (const [student,id,range,action] of [['개별A','id-a','15:00–17:00','시수 오류 신고'],['개별B','id-b','15:00–18:00','신고 확인']]) {
  const row = groups[0][0].split(student + '</span>')[1].split('</article>')[0];
  assert.ok(row.includes(range));
  assert.ok(row.includes('data-attendance-id="' + id + '"'));
  assert.ok(row.includes('>' + action + '</button>'));
  assert.ok(row.includes('setClassLogStatus('));
}
assert.match(together,/다시 신고<\/button>/);
assert.equal([...together.matchAll(/class="hours-timeline-lesson"/g)].length, simultaneous.length);
console.log('PASS grouped regular lessons, chronological slots, separately actionable records and report states');
