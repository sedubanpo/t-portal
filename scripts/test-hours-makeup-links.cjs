const assert = require('node:assert/strict');
const {build, noteReferences, role} = require('../hours-makeup-links');
const {readHoursMakeup,storage} = require('../portal-functions/hours-makeup');
const {test} = require('node:test');
const school = {teacher:'김강사', student:'이학생', school:'예시중',grade:'2',className:'국어-개별'};
const source = {...school,dateKey:'2026-10-29',status:'당일취소',attendanceLogId:'00000000-0000-0000-0000-000000000001'};
const makeup = {...school,dateKey:'2026-11-03',status:'보충',note:'29일 당취에 대한 보충',attendanceLogId:'00000000-0000-0000-0000-000000000002'};
function rel(...rows) {return build(rows,'김강사');}
test('published and legacy note roles, cross-month short forms, January and leap dates',() => {
  assert.equal(role({status:'결석예고 · 실제 대체수업'}),'makeup');
  assert.equal(role({status:'결석예고'}),'source');
  assert.equal(role({status:'직보'}),'makeup');
  assert.equal(noteReferences({...makeup,note:'11/7 결석예고에 대한 보강'})[0].date,'2026-11-07');
  assert.deepEqual(noteReferences(makeup),[{date:'2026-10-29',expected:'cancel'}]);
  assert.equal(noteReferences({...makeup,dateKey:'2027-01-01',note:'12/29 당취 보충'})[0].date,'2026-12-29');
  for (const note of ['3/1 보강 예정','3/1 수납 완료','2/30 당취 보충','10/29(금) 당취 보충','8/23 당취=>8/28 보충 당취','1:29일 보충']) {
    assert.equal(noteReferences({...makeup,note}).length,0,note);
  }
});
test('unique date reference connects in both directions, split makeups stay distinct',() => {
  const second = {...makeup,dateKey:'2026-11-04',attendanceLogId:'other'};
  const links = rel(source,makeup,second);
  assert.deepEqual(links.get(source).related,[makeup,second]);
  assert.deepEqual(links.get(second).related,[source]);
  assert.equal(links.get(makeup).state,'linked');
});
test('no guessed pairing, duplicate absences, contradictory statuses, subjects and namesakes',() => {
  const blank = {...makeup,note:''};
  assert.equal(rel(source,blank).get(source).state,'unconfirmed');
  for (const other of [{school:'다른중'},{grade:'1'},{attendanceSchool:'',attendanceGrade:''},{className:'영어-1:1'},{className:'국어-1:1'},{status:'결석예고'},{teacher:'박강사'}]) {
    assert.equal(rel({...source,...other},makeup).get(makeup).state,'referenced',JSON.stringify(other));
  }
  assert.equal(rel(source,{...source,attendanceLogId:'second'},makeup).get(makeup).state,'ambiguous');
  const outgoing = {...source,note:'11/3 보충'}, contradictory = {...makeup,note:'10/29 결석예고 보강'};
  assert.equal(rel(outgoing,contradictory).get(contradictory).state,'ambiguous');
  assert.deepEqual(rel(outgoing,contradictory).get(outgoing).related,[]);
});
test('registered pairs take priority, even outside neighboring months',() => {
  const officialSource={...source,dateKey:'2026-03-15',attendanceLogId:'official-source'};
  const map=build([source,makeup],makeup.teacher,[{source:officialSource,makeup}]);
  assert.deepEqual(map.get(makeup).related,[officialSource]);
  assert.equal(map.get(makeup).evidence,'등록된 연결');
  assert.equal(map.get(source).state,'unconfirmed');
  const disputed=build([source,makeup],makeup.teacher,[{source,makeup},{source:officialSource,makeup}]);
  assert.equal(disputed.get(makeup).state,'ambiguous');
  assert.equal(build([source,makeup],makeup.teacher,[],[makeup.attendanceLogId]).get(makeup).state,'ambiguous');
});
const A={id:source.attendanceLogId,student_id:'stu',teacher_name:'김강사',student_name:'이학생',student_school:'예시중',
  student_grade:'2',category:'국어-개별',status:'당일취소',class_date:'2026-03-15',start_time_text:'15:00',end_time_text:'17:00',hours:0};
const B={...A,id:makeup.attendanceLogId,status:'보충',class_date:'2026-11-03',hours:2};
const entry={status:'linked',original_attendance_id:A.id,makeup_attendance_id:B.id};
const payload={teacherName:A.teacher_name,monthKey:'2026-11'};
const readers=(rows=[],registrations=[])=>({
  monthRows:async (key,teacher)=>rows.filter(r=>r.class_date.startsWith(key)&&r.teacher_name===teacher),
  attendanceLinks:async ids=>registrations.filter(l=>ids.includes(l.original_attendance_id)||ids.includes(l.makeup_attendance_id)),
  otherDates:async (ids,teacher)=>rows.filter(r=>ids.includes(r.id)&&r.teacher_name===teacher).map(r=>({class_date:r.class_date})),
  studentLinks:async()=>[],currentLessons:async()=>[]
});
test('only authorized endpoints become relation results in either month, even for a dated link more than a month away',async()=>{
  for (const monthKey of ['2026-03','2026-11']) {
    const result=await readHoursMakeup({...payload,monthKey},readers([A,B],[entry]));
    assert.equal(result.links.length,1);
    assert.equal(result.links[0].source.dateKey,'2026-03-15');
    assert.equal(result.links[0].makeup.dateKey,'2026-11-03');
    assert.equal(result.partial,false);
  }
  for(const row of [{teacher_name:'다른강사'},{student_id:'another'},{status:'출석'}]) {
    assert.equal((await readHoursMakeup(payload,readers([{...A,...row},B],[entry]))).links.length,0);
  }
  for(const state of ['ignored','unresolved']) assert.equal((await readHoursMakeup(payload,readers([A,B],[{...entry,status:state}]))).links.length,0);
});
test('cross-month competing official origins require review consistently from either direction',async()=>{
  const other={...A,id:'00000000-0000-0000-0000-000000000003',class_date:'2026-04-01'};
  for (const monthKey of ['2026-03','2026-04','2026-11']) {
    const r=await readHoursMakeup({...payload,monthKey},readers([A,B,other],[entry,{...entry,original_attendance_id:other.id}]));
    assert.deepEqual(r.links,[]);
    assert.equal(r.reviewIds.length,1);
  }
});
test('access errors propagate before private reads, and missing registry reads are labeled partial',async()=>{
  let privateRead=false;
  await assert.rejects(readHoursMakeup(payload,{monthRows:async()=>{throw Error('access denied');},studentLinks:()=>{privateRead=true;}}));
  assert.equal(privateRead,false);
  const r=await readHoursMakeup(payload,{...readers([B]),attendanceLinks:async()=>{throw Error('offline');}});
  assert.equal(r.partial,true);
  await assert.rejects(readHoursMakeup({...payload,monthKey:'2026-13'},{}));
});
test('automatic intranet link must still match original lesson, makeup lesson and latest confidential note',async()=>{
  const raw = (lessonId,kind)=>({sourceSystem:'intranet',studentId:'stu',lessonId,kind});
  const a={...A,raw_row:raw('a','cancel')},b={...B,raw_row:raw('b','cancelMakeup')};
  const evidence=row=>JSON.stringify([row.raw_row.lessonId,'stu',row.class_date,'15:00','17:00',row.raw_row.kind,'김강사','국어-개별',null]);
  const link={originalId:'a',makeupId:'b',originalDate:a.class_date,makeupDate:b.class_date,originalEvidence:evidence(a),makeupEvidence:evidence(b),automatic:true,note:'원본 메모'};
  const store={...readers([a,b]),studentLinks:async()=>[{studentId:'stu',links:[link]}],
    currentLessons:async rows=>rows.map(row=>({attendanceId:row.id,evidence:evidence(row),note:'원본 메모'}))};
  const success=await readHoursMakeup(payload,store);
  assert.equal(success.links.length,1);
  assert.equal(JSON.stringify(success).includes('원본 메모'),false);
  assert.equal((await readHoursMakeup(payload,{...store,
    currentLessons:async rows=>rows.map(row=>({attendanceId:row.id,evidence:evidence(row),note:'원본 메모 변경'}))})).links.length,0);
  assert.equal((await readHoursMakeup(payload,{...store,currentLessons:async()=>[]})).links.length,0);
});
test('caller JWT verifies the target teacher in live RPC, private query IDs are server-derived and strictly scoped',async()=>{
  let path,headers,body;
  const responses=storage(null,'user-token',async query=>{path=query;return [];},async (url,init)=>{
    path=url;headers=init.headers;body=JSON.parse(init.body);return {ok:true,json:async()=>({success:true,attendanceRows:[]})};
  });
  await responses.monthRows('2026-11','김강사');
  assert.equal(headers.Authorization,'Bearer user-token');
  assert.equal(body.payload.teacherName,'김강사');
  assert.equal(body.payload.month,11);
  assert.ok(path.endsWith('/rpc/portal_get_teacher_hours_live'));
  await responses.attendanceLinks([A.id]);
  assert.match(decodeURIComponent(path),/original_attendance_id\.in\./);
  assert.ok(!path.includes('reason'));
});
test('read current intranet lesson with draft precedence, suppress deleted or superseded records',async()=>{
  const {createHash}=require('node:crypto');
  const hash=s=>createHash('sha256').update(s).digest('hex');
  const row={...B,raw_row:{studentId:'stu',lessonId:'b',kind:'cancelMakeup'}};
  const lesson={id:'b',studentId:'stu',date:row.class_date,start:'15:00',end:'17:00',kind:'cancelMakeup',teacher:'김강사',className:'국어-개별',note:'수정 완료'};
  const published='intranetStudentPeriods/'+hash('stu|2026-11'),draft='intranetLessonDrafts/'+hash('stu|b');
  const data=new Map([[published,{studentId:'stu',updatedAt:{toMillis:()=>3000},lessons:[lesson]}],
    [draft,{lesson:{...lesson,note:'이전 메모'},updatedAt:new Date(1000).toISOString()}]]);
  const db={doc:path=>({path}),getAll:async (...refs)=>refs.map(ref=>({ref,data:()=>data.get(ref.path)}))};
  const store=storage(db,'test',()=>[]);
  assert.equal((await store.currentLessons([row]))[0].note,'수정 완료');
  data.get(draft).updatedAt=new Date(6000).toISOString();
  assert.equal((await store.currentLessons([row]))[0].note,'이전 메모');
  data.get(draft).lesson.deletedAt='2026-12-01';
  assert.equal((await store.currentLessons([row])).length,0);
});
test('loader limits all requests to selected teacher, supports explicit distant dates and preserves original row references',async()=>{
  const vm=require('node:vm');
  const file=require('node:fs').readFileSync(require.resolve('../hours-makeup-links'),'utf8');
  const remote={...source,dateKey:'2026-03-15'}, row={...makeup,note:'3/15 당취에 대한 보충'};
  const calls=[], authenticated=[];
  const ctx={currentUser:{uid:'verified',name:'김강사'},viewTeacherName:'김강사',AbortSignal,
    getTeacherPortalFirebaseIdToken_:async()=> 'token',fetch:async (url,options)=>{
      authenticated.push(JSON.parse(options.body));
      return {ok:true,json:async()=>({success:true,links:[],partial:false})};
    },
    getTeacherScopeCacheForRequest:req=>{calls.push(req); return req.month0===2 ? null : [];},
    parseTeacherDataEntries:r=>r,normalizeTeacherHoursDashboardEntry:r=>r,
    requestTeacherHoursDashboardOnce_:async req=>({success:true,state:{rows:[remote]}})};
  vm.runInNewContext(file,ctx);
  const result=await ctx.loadHoursMakeupRelations([row],'김강사',2026,10);
  assert.equal(result.partial,false);
  assert.equal(result.links.get(row).related[0],remote);
  assert.deepEqual(authenticated,[{mode:'hoursMakeupLinks',teacherName:'김강사',monthKey:'2026-11'}]);
  assert.deepEqual(calls.map(x=>x.month0),[9,11,2]);
  assert.ok(calls.every(x=>x.teacherName==='김강사'));
  ctx.getTeacherPortalFirebaseIdToken_=async()=>{throw Error('expired');};
  assert.equal((await ctx.loadHoursMakeupRelations([row],'김강사',2026,10)).partial,true);
  ctx.viewTeacherName='다른강사';
  await assert.rejects(ctx.loadHoursMakeupRelations([row],'김강사',2026,10));
});
