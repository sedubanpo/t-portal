const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evaluate,readRequest,makeHandler}=require('../portal-functions/hours-consent');
const teacher={user:{role:'INSTRUCTOR',status:'ACTIVE',name:'테스트'},claims:{uid:'me'},profile:{},access:{apps:{teacherPortal:true,sLms:true}},now:Date.parse('2027-01-03T00:00:00+09:00')};
const payload={action:'sign',date:'2027-01-01',revision:'a'.repeat(32),confirmed:true};
test('both apps only send verified identity and per-date confirmation to the RPC',async()=>{
 for(const app of ['teacher-portal','lms']){
  const request=readRequest({...payload,teacher:'다른',p_uid:'other',logStatus:'제출',dateOverride:'2026-12-01'});
  const res=await evaluate({...teacher,app,request,call:async(path,opts)=>{
    assert.equal(path,'rpc/portal_hours_consent');
    assert.deepEqual(opts.body,{p_uid:'me',p_name:'테스트',p_request:payload});
    return {success:true,days:[],blocked:false};
  }});
  assert.equal(res.blocked,false);
 }
});
test('KST cutover and exemptions never call the signing backend before start or for staff',async()=>{
 const args={...teacher,app:'lms',request:{action:'status'},call:()=>assert.fail('unexpected call')};
 assert.equal((await evaluate({...args,now:Date.parse('2026-12-31T14:59:59Z')})).blocked,false);
 for(const role of ['ADMIN','STAFF','COORDINATOR','SUPER_ADMIN']){
  assert.equal((await evaluate({...args,user:{role}})).exempt,true);
  await assert.rejects(evaluate({...args,user:{role},request:payload}),/access/);
 }
 await assert.rejects(evaluate({...args,user:{...teacher.user,active:false}}),/inactive/);
 await assert.rejects(evaluate({...args,access:{apps:{sLms:false}}}),/access/);
 await assert.rejects(evaluate({...args,claims:{uid:'me',teacherTest:true},request:payload}),/testMode/);
 await assert.rejects(evaluate({...args,call:async()=>({success:true,days:[{blocked:true}],blocked:false})}),/unavailable/);
 await assert.rejects(evaluate({...args,call:async()=>({code:'changed'})}),/changed/);
});
test('explicit confirm, dispute bounds and HTTPS entry',async()=>{
 assert.throws(()=>readRequest({...payload,confirmed:false}));
 assert.throws(()=>readRequest({...payload,action:'signAll'}));
 assert.throws(()=>readRequest({...payload,action:'report',lessonId:'b'.repeat(36),reason:' '}));
 assert.equal(readRequest({...payload,action:'report',lessonId:'b'.repeat(36),reason:'확인 요청'}).reason,'확인 요청');
 for(const [method,authorization,expected] of [['GET','',405],['POST','',401],['POST','Bearer invalid',401]]){
  const res={set(){},status(s){this.code=s;return this},json(){assert.equal(this.code,expected)}};
  await makeHandler({auth:()=>({verifyIdToken:async()=>{throw Error('reject')}})})({method,headers:{authorization}},res);
 }
});
