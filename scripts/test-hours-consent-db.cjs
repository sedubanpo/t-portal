// Run with @electric-sql/pglite on NODE_PATH. All accounts and rows are fictitious.
const {PGlite}=require('@electric-sql/pglite');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sql=fs.readFileSync(__dirname+'/../supabase/migrations/20261215062817_teacher_hours_consent_access.sql','utf8');
assert(!sql.includes('class_log_rows'));
(async()=>{
 const db=new PGlite();
 const migration=name=>fs.readFileSync(__dirname+'/../supabase/migrations/'+name+'.sql','utf8');
 const baseline=migration('202604290001_initial_academy_portal');
 const helpers=baseline.slice(baseline.indexOf('create or replace function public.normalize_portal_name('),baseline.indexOf('drop trigger if exists teachers_touch_updated_at'));
 await db.exec(`
 create role service_role; create role anon; create role authenticated;
 create table teachers(id int,display_name text,active bool);
 create table portal_identities(firebase_uid text,teacher_id int,teacher_name text,role text,active bool);
 create table attendance_logs(id uuid primary key default gen_random_uuid(),teacher_name text,class_date date,student_name text default '예시',start_time_text text default '15:00',end_time_text text default '17:00',lesson_type text,category text,status text,hours numeric,raw_row jsonb,import_batch_id int,student_school text,student_grade text,subject text);
 create table import_batches(id int,status text,source text,metadata jsonb,imported_at timestamptz default now(),row_count int);
 create table signatures(id uuid default gen_random_uuid(),teacher_name text,class_date date,signed bool,signed_by text,signed_at timestamptz,payload jsonb,constraint signatures_class_date_teacher_name_key unique(class_date,teacher_name));
 create table audit_events(actor text,event_type text,entity_table text,entity_id uuid,after_data jsonb);
 create table teacher_hours_monthly_summaries(teacher_name text,month_key text);
 create table class_log_rows(class_date date, status text,reason text);
 create schema auth; create schema private;
 create function auth.jwt() returns jsonb language sql as $$
   select jsonb_build_object('role','authenticated','sub',current_setting('test.uid'),'iss','https://securetoken.google.com/fir-lms-prod','aud','fir-lms-prod');
 $$;
 ${helpers}
 ${migration('202608260001_teacher_hours_issue_reports')}
 ${migration('202608260003_teacher_hours_issue_identity_compat')}
 alter role service_role bypassrls;
 insert into teachers values (1,'가상',true),(2,'다른',true);
 insert into portal_identities values('uid',1,'가상','teacher',true),('other',2,'다른','teacher',true);
 insert into import_batches values(1,'completed','intranet','{"sourceDates":["2026-12-31","2027-01-01","2027-01-02","2027-01-03","2027-01-04"]}',now(),10),(2,'pending','intranet','{"sourceDates":["2027-01-01"]}',now(),1);
 insert into attendance_logs(teacher_name,class_date,status,hours,import_batch_id) values
 ('가상','2026-12-31','출석',2,1),('가상','2027-01-01','출석',2,1),('가상','2027-01-01','결석예고 · 실제 대체수업',1.5,1),
 ('가상','2027-01-01','결석예고',1,1),('가상','2027-01-01','당일취소',2,1),('가상','2027-01-01','출석',3,2),
 ('가상','2027-01-02','보충',1,1),('가상','2027-01-03','출석',1,1),('가상','2027-01-04','출석',1,1),
 ('다른','2027-01-01','출석',1,1);
 insert into class_log_rows values ('2027-01-01','제출',''),('2027-01-02','미제출','전화상담');
 grant all on all tables in schema public to service_role;
 `);
 const rows=async query=>(await db.query(query)).rows;
 const diaries=await rows('select * from class_log_rows order by class_date');
 await db.exec(sql);
 for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);
   await assert.rejects(rows("select portal_hours_consent('uid','가상','{}')"),/permission denied/);
   await db.exec('reset role');
 }
 const time=async utc=>{
   await db.exec("reset role;"+sql.replace('statement_timestamp()', "timestamptz '"+utc+"+00'")+"set role service_role;");
 };
 const run=async(request={},name='가상',uid='uid')=>(await db.query("select portal_hours_consent($1,$2,$3) x",[uid,name,JSON.stringify(request)])).rows[0].x;
 await time('2027-01-01 14:59:59');
 assert.deepEqual((await run()).days,[]);
 assert.equal((await run({date:'2027-01-01'})).days[0].total,3.5);
 await time('2027-01-02 14:59:59');
 let r=await run();assert.equal(r.blocked,false);assert.equal(r.days.length,1);assert.equal(r.days[0].due,'2027-01-03');
 await time('2027-01-02 15:00:00');
 r=await run();assert.equal(r.blocked,true);assert.equal(r.days.length,2);
 assert.deepEqual(r.days.map(d=>d.blocked),[true,false]);assert.equal(r.days[0].lessons.length,2);
 assert.equal((await run({},'다른')).code,'identity');
 assert.equal((await run({},'가상','other')).code,'identity');
 const sign=d=>({action:'sign',date:d.date,revision:d.revision,confirmed:true});
 await assert.rejects(run({...sign(r.days[0]),confirmed:false}));
 await assert.rejects(run({...sign(r.days[0]),date:'2026-12-31'}));
 await db.exec("update attendance_logs set hours=2.5 where hours=2 and status='출석'");
 assert.equal((await run(sign(r.days[0]))).code,'changed');
 r=await run();
 const signed=await run(sign(r.days[0]));
 assert.equal(signed.signedDate,'2027-01-01');assert.equal(signed.blocked,false);
 assert.equal((await run(sign(r.days[0]))).code,'changed');
 assert.equal((await rows('select * from signatures')).length,1);
 await time('2027-01-03 15:00:00');
 assert.equal((await run()).blocked,true);
 const d=r.days[1];
 const report={action:'report',date:d.date,revision:d.revision,lessonId:d.lessons[0].id,reason:'시간 확인 요청'};
 await assert.rejects(run({...report,lessonId:r.days[0].lessons[0].id}));
 assert.equal((await run(report)).blocked,false);
 assert.equal((await rows('select * from signatures')).length,1);
 await db.exec("update teacher_hours_issue_reports set workflow_status='held'");
 assert.equal((await run()).blocked,false);
 await db.exec("update teacher_hours_issue_reports set workflow_status='applied'");
 assert.equal((await run()).blocked,true);
 await run(sign(d));assert.equal((await run()).blocked,false);
 await db.exec("delete from class_log_rows where status='제출'");
 assert.equal((await run()).blocked,false);
 assert.deepEqual(await rows('select * from class_log_rows'),[diaries[1]]);
 await time('2027-03-01 00:00:00');
 assert.deepEqual((await run()).days.map(d=>d.date),['2027-01-03','2027-01-04']);
 await db.exec("update attendance_logs set import_batch_id=null where class_date='2027-01-03';update attendance_logs set hours=0 where class_date='2027-01-04'");
 assert.deepEqual((await run()).days,[]);
 await db.exec(`insert into import_batches values(3,'completed','access-daily','{"sourceDates":["2027-01-03"]}',now(),2);
 update attendance_logs set import_batch_id=3 where class_date='2027-01-03'`);
 assert.equal((await run()).blocked,false);
 await db.exec('update import_batches set row_count=1 where id=3');
 assert.equal((await run()).blocked,true);
 // An addition is independent of both existing attendance rows and signatures.
 await db.exec("reset role;insert into portal_identities values('desk',null,'운영','admin',true);");
 const before=await rows('select count(*) as lessons,(select count(*) from signatures) as signatures from attendance_logs');
 const rpc=async(user,verb,params)=>{
   await db.exec("reset role;set role authenticated;set test.uid='"+user+"'");
   return (await db.query('select portal_'+verb+'_teacher_hours_issue'+(verb==='list'?'s':'')+'($1::jsonb) as data',[JSON.stringify(params)])).rows[0].data;
 };
 const missing={clientRequestId:'00000000-0000-4000-8000-000000000001',teacherName:'가상',studentName:'학생가',
   studentSchool:'테스트고',studentGrade:'고2',lessonDate:'2027-01-03',lessonType:'개별정규',attendanceStatus:'출석',
   startTime:'16:30',endTime:'18:00',hours:1.5,issueCategory:'hours_time',issueText:'누락 학생 추가 요청',
   lessonFingerprint:'missing:["2027-01-03","학생가",990,1080,"개별정규","테스트고","고2","가상"]',
   sourceSnapshot:{requestKind:'missing_lesson'}};
 const submitted=await rpc('uid','submit',missing);
 const id=submitted.report.id;
 assert(id);assert.equal(submitted.report.attendance_log_id,null);assert.equal(submitted.report.student_grade,'고2');
 assert.equal((await rpc('uid','submit',missing)).report.id,id);
 const again=await rpc('uid','submit',{...missing,clientRequestId:'00000000-0000-4000-8000-000000000002'});
 assert(again.duplicate);assert.equal(again.report.id,id);
 const find=async user=>(await rpc(user,'list',{teacherName:'가상',year:2027,month:1})).rows.find(r=>r.id===id);
 assert.equal((await find('uid')).workflow_status,'received');
 assert.equal((await find('desk')).hours,1.5);
 assert.equal(await find('other'),undefined);
 await assert.rejects(rpc('uid','review',{id,status:'applied'}),/관리자/);
 const blocked=async()=>{
   await db.exec('reset role;set role service_role');
   return (await run()).blocked;
 };
 assert.equal(await blocked(),false);
 await rpc('desk','review',{id,status:'held',staffMessage:'일정 확인 중'});
 assert.equal((await find('uid')).staff_message,'일정 확인 중');
 assert.equal(await blocked(),false);
 await rpc('desk','review',{id,status:'applied',staffMessage:'반영 확인'});
 assert.equal((await find('uid')).workflow_status,'applied');
 assert.equal(await blocked(),true);
 assert.deepEqual(await rows('select count(*) as lessons,(select count(*) from signatures) as signatures from attendance_logs'),before);
 assert.deepEqual(await rows('select * from class_log_rows'),[diaries[1]]);
 console.log('PASS missing student request, duplicate, teacher + admin inbox, staff reply, hold and release without editing lessons or signatures');
 await db.close(); console.log('PASS isolated PostgreSQL: actor, grants, KST boundary, prior year, independent signatures, consultation, dispute, stale/duplicate, missing/partial upload and carryover');
})().catch(e=>{console.error(e.message,e.where,e.position,e.detail);process.exitCode=1;});
