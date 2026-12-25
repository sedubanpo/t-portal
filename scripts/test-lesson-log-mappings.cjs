const test=require('node:test'),assert=require('node:assert/strict');
const {resolveStudentMapping,studentPageVerifier}=require('../portal-functions/lesson-logs/mappings');
const sid='11111111-1111-4111-8111-111111111111',pid='22222222-2222-4222-8222-222222222222';
function fixture({existing,binding,duplicate=false}={}){
 const rows=new Map();if(existing)rows.set('portalLessonNotionMappings/student:'+sid,existing);
 rows.set('notionStudentBindings/'+sid,binding===undefined?{confirmedAt:'today',studentDocId:sid,publicPageId:pid}:binding);
 const snap=k=>({exists:rows.has(k),data:()=>rows.get(k)});
 const db={collection:c=>({doc:id=>({key:c+'/'+id,get:async()=>snap(c+'/'+id)}),where:()=>({query:true})}),runTransaction:async fn=>fn({get:async ref=>ref.query?{empty:!duplicate}:snap(ref.key),create:(ref,v)=>rows.set(ref.key,v)})};
 return {db,rows,student:{studentId:sid,name:'학생'},dataSourceId:'destination',stamp:()=>123,verifyPage:async()=>{}};
}
test('confirmed student binding fills absent mapping once',async()=>{const f=fixture();let n=0;f.verifyPage=async(p,name,d)=>{n++;assert.equal(p,pid);assert.equal(name,'학생');assert.equal(d,'destination')};assert.equal((await resolveStudentMapping(f)).pageId,pid);await resolveStudentMapping(f);assert.equal(n,1)});
test('unconfirmed or mismatched binding cannot authorize submission',async()=>{for(const binding of [null,{publicPageId:pid},{confirmedAt:'today',studentDocId:'wrong',publicPageId:pid}])await assert.rejects(resolveStudentMapping(fixture({binding})),{code:'NOTION_STUDENT_MAPPING_REQUIRED'})});
test('existing unverified mapping is never overwritten',async()=>{const f=fixture({existing:{verified:false}});f.verifyPage=()=>assert.fail();assert.equal((await resolveStudentMapping(f)).verified,false)});
test('duplicate student relation is rejected',async()=>assert.rejects(resolveStudentMapping(fixture({duplicate:true})),{code:'NOTION_STUDENT_MAPPING_REQUIRED'}));
test('changed binding during verification is rejected',async()=>{const f=fixture();f.verifyPage=async()=>f.rows.set('notionStudentBindings/'+sid,{confirmedAt:'changed',studentDocId:sid,publicPageId:pid});await assert.rejects(resolveStudentMapping(f),{code:'NOTION_STUDENT_MAPPING_REQUIRED'})});
test('Notion failure does not create mapping',async()=>{const f=fixture();f.verifyPage=async()=>{throw Error('unavailable')};await assert.rejects(resolveStudentMapping(f));assert(!f.rows.has('portalLessonNotionMappings/student:'+sid))});
test('Notion title, relation source and archived state must match',async()=>{const schema={properties:{학생명:{relation:{data_source_id:'students'}}}},good={parent:{data_source_id:'students'},properties:{name:{type:'title',title:[{plain_text:'학생 '}]}},archived:false};for(const change of [null,{archived:true},{in_trash:true},{parent:{data_source_id:'other'}},{properties:{name:{type:'title',title:[{plain_text:'다른학생'}]}}}]){const page={...good,...change};const verify=studentPageVerifier({token:'test',fetcher:async url=>({ok:true,json:async()=>url.includes('/pages/')?page:schema})});if(change)await assert.rejects(verify(pid,'학생','destination'),{code:'NOTION_STUDENT_MAPPING_REQUIRED'});else await verify(pid,'학생','destination');}});
const {teacherLinkStatus}=require('../portal-functions/lesson-logs/http');
test('submission readiness is limited to the authenticated writer and the verified destination',async()=>{
  const a={uid:'writer'},cfg={notionDataSourceId:'target'},link={verified:true,dataSourceId:'target',pageId:pid};
  const calls=[];
  let row;
  const db={collection:name=>({doc:key=>({get:async()=>{calls.push([name,key]);return {data:()=>row};}})})};
  for (row of [undefined,{...link,verified:false},{...link,dataSourceId:'old'},{...link,pageId:'invalid'}]){
    assert.equal(await teacherLinkStatus(db,a,cfg),false);
  }
  row=link;
  assert.equal(await teacherLinkStatus(db,a,cfg),true);
  assert.equal(await teacherLinkStatus(db,{...a,trackingOnly:true},cfg),undefined);
  assert.equal(await teacherLinkStatus(db,a,cfg,{notionTeacherId:pid}),true);
  assert.equal(calls.length,5);
  for(const call of calls)assert.deepEqual(call,['portalLessonNotionMappings','teacher:writer']);
  assert.equal(await teacherLinkStatus({collection:()=>{throw Error('offline');}},a,cfg),null);
});
test('init returns a boolean for the signed-in author, never a Notion ID or another account',async()=>{
  const {makeHandler}=require('../portal-functions/lesson-logs/http');
  const entries={
    'users/writer':{name:'강사',status:'ACTIVE',role:'INSTRUCTOR'},
    'userProfiles/writer':{},'userAppAccess/writer':{apps:{teacherPortal:true}},
    'portalLessonLogConfig/runtime':{enabled:true,notionDataSourceId:'target',bucket:'bucket'},
    'portalLessonNotionMappings/teacher:writer':{verified:true,dataSourceId:'target',pageId:pid}
  };
  const calls=[];
  const db={collection(name){
    return {doc(id){ const path=name+'/'+id; calls.push(path); return {get:async()=>({exists:!!entries[path],data:()=>entries[path]})}; },
      limit(){return this;},where(){return this;},get:async()=>({docs:[],size:0})};
  }};
  const run=makeHandler({auth:()=>({verifyIdToken:async()=>({uid:'writer'})}),firestore:()=>db,storage:()=>({bucket:()=>({})})});
  async function init(){
    let output;
    const res={set(){},status(code){throw Error('unexpected status '+code);},json(value){output=value;}};
    await run({method:'POST',headers:{authorization:'Bearer fixture'},body:{action:'init',ownerUid:'other',teacherLinked:true}},res);
    assert(output.success);assert.equal(output.data.actor.uid,'writer');
    assert(!JSON.stringify(output).includes(pid));
    assert(!calls.some(key=>key.endsWith('other')));
    return output.data;
  }
  assert.equal((await init()).teacherLinked,true);
  delete entries['portalLessonNotionMappings/teacher:writer'];
  assert.equal((await init()).teacherLinked,false);
  entries['users/writer'].role='STAFF';
  calls.length=0;
  const staff=await init();
  assert.equal(staff.actor.trackingOnly,true);
  assert.equal(staff.teacherLinked,undefined);
  assert(!calls.some(key=>key.startsWith('portalLessonNotionMappings/')));
});
const {studentLinkHint}=require('../portal-functions/lesson-logs/http');
test('only the owner can check the student already saved in a draft',async()=>{
  const actor={uid:'me'},draft={ownerUid:'me',status:'draft',content:{studentId:sid}},cfg={notionDataSourceId:'target'};
  const noReads={collection:()=>assert.fail('no mapping read allowed')};
  await assert.rejects(studentLinkHint(noReads,{uid:'other'},draft,sid,cfg),{code:'NOT_FOUND'});
  await assert.rejects(studentLinkHint(noReads,{uid:'admin',admin:true},draft,sid,cfg),{code:'OWNER_ONLY'});
  assert.equal(await studentLinkHint(noReads,actor,draft,'different',cfg),'unknown');
  assert.equal(await studentLinkHint(noReads,actor,{...draft,status:'submitted'},sid,cfg),'unknown');
  assert.equal(await studentLinkHint(noReads,actor,draft,sid,cfg,{studentId:sid}),'available');
});
test('student preflight reports missing links without modifying or exposing any Notion record',async()=>{
  const a={uid:'me'},d={ownerUid:'me',status:'draft',content:{studentId:sid}},cfg={notionDataSourceId:'target'};
  const existing={verified:true,dataSourceId:'target',pageId:pid};
  for(const [input,status] of [
    [{existing},'available'],[{existing:{...existing,verified:false}},'missing'],
    [{existing:{...existing,dataSourceId:'different'}},'missing'],
    [{existing:{...existing,pageId:'invalid'}},'missing'],
    [{},'verifyOnSubmit'],[{binding:null},'missing'],
    [{binding:{confirmedAt:'today',studentDocId:sid,publicPageId:'invalid'}},'missing'],
    [{binding:{confirmedAt:'today',studentDocId:'other',publicPageId:pid}},'missing']
  ]){
    const f=fixture(input),before=structuredClone(f.rows);
    assert.equal(await studentLinkHint(f.db,a,d,sid,cfg),status);
    assert.deepEqual(f.rows,before);
  }
});
