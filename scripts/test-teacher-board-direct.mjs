import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const home = fs.readFileSync(new URL('../portal-home.js', import.meta.url), 'utf8');
const reports = fs.readFileSync(new URL('../portal-checkout-insights.js', import.meta.url), 'utf8');
for (const removed of ['teacher-class-status-modal', 'total-class-analysis-modal', 'review-modal',
  'tcs-teacher-students-modal', '과목 스케줄 보드', '전체 수업 분석', '출결 검토', '클래스 체크아웃',
  'openTeacherClassStatusModal(', 'openTotalClassAnalysisModal(', 'openAttendanceReviewModal(', 'openAdminTeacherManagement(']) {
  assert(!(source + home + reports).includes(removed), removed);
}
assert.match(source, /class="admin-primary-btn teacher"[^>]*onclick="openClassLogAuditModal\(\)"/);
assert.match(source, /aria-label="시수동의 조사 보기"/);
assert.equal((source.match(/class="admin-ops-chip"[^>]*onclick="openClassLogAuditModal\(\)"/g) || []).length, 1);
assert.match(source, /onclick="openClassLogAuditModal\(\)">시수동의 조사<\/button>/);
assert.match(source, /aria-label="시수동의 조사 새로고침" onclick="loadClassLogAuditData\(true\)"/);
const extract = name => {
  const start = source.indexOf('  function ' + name + '(');
  assert(start >= 0, name);
  return source.slice(start, source.indexOf('\n  function ', start + 1));
};
const requests = [], opened = [];
const c = vm.createContext({
  currentYear:2026, currentMonth:11, isAdminMode:false,
  setupClassLogAuditTabs:()=>{}, setClassLogAuditTab:tab=>opened.push(tab),
  showAdminManagementModal:id=>opened.push(id), loadClassLogAuditData:force=>opened.push(force),
  getPortalSupabaseRuntimeConfig_:()=>({url:'test'}),
  getValidatedPortalSupabaseToken_:async()=>({token:'session'}),
  reuseSupabaseAccessRead_:(_c,_t,_k,_f,read)=>read(),
  requestPortalSupabasePagedRows_:async(_c,path)=>{requests.push(path);return [{class_date:'2026-12-01',sourceSystem:'intranet',intranetStudentId:'canonical',student_id:'other',student_name:'test',hours:2}];}
});
vm.runInContext(['normalizeStudentStatsAttendanceRow_','fetchTeacherMonthlyEntriesDirect_','openClassLogAuditModal'].map(extract).join('\n'),c);
const req = {year:2026,month0:11,teacherName:''};
c.openClassLogAuditModal();
assert.deepEqual(opened,[]);
await assert.rejects(c.fetchTeacherMonthlyEntriesDirect_(req,false));
assert.equal(requests.length,0);
c.isAdminMode = true;
c.openClassLogAuditModal();
assert.deepEqual(opened,['overview','classlog-audit-modal',true]);
assert.equal(c.classLogAuditMonth,11);
const rows=await c.fetchTeacherMonthlyEntriesDirect_(req,false);
assert.equal(rows[0].studentId,'canonical');
assert.match(requests[0],/class_date=gte.2026-12-01&class_date=lt.2027-01-01/);
assert.match(requests[0],/order=class_date.asc,id.asc/);
assert(!requests[0].includes(',raw_row,'));
await assert.rejects(c.fetchTeacherMonthlyEntriesDirect_({...req,month0:12},false));
for(const match of source.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
console.log('PASS survey-only teacher management, permissions, shared monthly scope and inline syntax');
