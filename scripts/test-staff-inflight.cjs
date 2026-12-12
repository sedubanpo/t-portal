const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const block=html.slice(html.indexOf('  const portalStaffChecks_'),html.indexOf('  function getTeacherPortalFirebaseIdToken_('));
const pending=[];
const user={uid:'work'};
const context={currentUser:user,teacherPortalFirebaseState:{auth:{currentUser:user}},getPortalSupabaseRuntimeConfig_:()=>({url:'test',publishableKey:'fixture'}),requestPortalSupabaseRows_:()=>new Promise(resolve=>pending.push(resolve))};
vm.createContext(context);vm.runInContext(block,context);
(async()=>{
  const verify=token=>context.verifyActivePortalStaff_(user,token);
  const together=Promise.all(Array.from({length:8},()=>verify('same')));
  assert.equal(pending.length,1);
  const changed=verify('renewed');assert.equal(pending.length,2);
  pending[0]([{}]);pending[1]([{}]);assert.equal((await together).length,8);assert.equal(await changed,'renewed');
  const denied=verify('same');assert.equal(pending.length,3);pending[2]([]);await assert.rejects(denied,/확인하지/);
  const stale=verify('same');assert.equal(pending.length,4);context.teacherPortalFirebaseState.auth.currentUser={uid:'new'};pending[3]([{}]);
  await assert.rejects(stale,/다른 계정/);
  console.log('PASS 8 concurrent checks shared, changed token, denied and switched identities isolated');
})().catch(err=>{console.error(err);process.exitCode=1;});
