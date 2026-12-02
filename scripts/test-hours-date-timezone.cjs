const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{spawnSync}=require('node:child_process');
const source=fs.readFileSync(process.env.PORTAL_HTML||path.join(__dirname,'../index.html'),'utf8');
function extract(name){const start=source.indexOf('  function '+name+'('),end=source.indexOf('\n  function ',start+4);assert(start>=0,name);return source.slice(start,end<0?undefined:end);}
if(process.env.DATE_TEST_CHILD){
 const c={currentYear:2026,studentMetaMap:new Map(),cleanStudentName:String,resolveCanonicalStudentId:String};
 for(const n of ['parseDateSafe','toDateKey','parseLessonType','getClassTypeLabel','getStudentLessonStatusKind','getCalculatedHours','parseTeacherDataEntries','normalizeTeacherHoursDashboardEntry'])vm.runInNewContext(extract(n),c);
 // Synthetic lessons matching the reported daily totals and 39-row monthly total.
 const days=[[1,[3,3,3,2]],[2,[2.5]],[4,[3,3,3,3]],[5,[4]],[6,[2,2,2,2,2]],[8,[3,3,3,2]],[9,[2.5]],[11,[3,3,3,3]],[12,[4]],[13,[2,2,2,2]],[15,[3,3,3,2]],[16,[2.5]],[17,[2]],[18,[2,3]],[22,[2]],[25,[2]]];
 const entries=days.flatMap(([day,hours])=>hours.map((hours,i)=>({date:`2026-11-${String(day).padStart(2,'0')}`,student:`검증학생${i}`,teacher:'검증강사',category:'국어 개별',status:'출석',hours})));
 assert.equal(c.parseTeacherDataEntries([{...entries[0],date:'2026-10-31T15:00:00Z',dateKey:'2026-11-01'}])[0].dateKey,'2026-11-01');
 const staff=c.parseTeacherDataEntries(entries),teacher=c.parseTeacherDataEntries(entries.map(c.normalizeTeacherHoursDashboardEntry));
 const month=teacher.filter(r=>r.year===2026&&r.month===10);
 const daily=Object.fromEntries(days.map(([d])=>[d,month.filter(r=>r.day===d).reduce((s,r)=>s+r.hours,0)]));
 const key=v=>{const d=c.parseDateSafe(v,2026);return d?c.toDateKey(d):null;};
 console.log(JSON.stringify({count:month.length,total:month.reduce((s,r)=>s+r.hours,0),daily,staffKeys:staff.map(r=>r.dateKey),teacherKeys:teacher.map(r=>r.dateKey),dates:['2026-11-01','2026-12-01','2024-02-29','11/25','2026/11/25','2026-02-30','2026-13-01','2026-10-31T15:00:00Z','2026-11-01T00:00:00+09:00'].map(key)}));
}else{
 for(const TZ of ['Asia/Seoul','UTC','America/Los_Angeles','America/New_York','Pacific/Honolulu','Pacific/Kiritimati'])test(`lesson dates and monthly totals are stable in ${TZ}`,()=>{
  const run=spawnSync(process.execPath,[__filename],{env:{...process.env,TZ,DATE_TEST_CHILD:'1'},encoding:'utf8'});assert.equal(run.status,0,run.stderr);const r=JSON.parse(run.stdout);
  assert.equal(r.count,39);assert.equal(r.total,101.5);assert.equal(r.daily[1],11);assert.equal(r.daily[25],2);assert.deepEqual(r.staffKeys,r.teacherKeys);
  assert.deepEqual(r.dates,['2026-11-01','2026-12-01','2024-02-29','2026-11-25','2026-11-25',null,null,'2026-11-01','2026-11-01']);
 });
}
