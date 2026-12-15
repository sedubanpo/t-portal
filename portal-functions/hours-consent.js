'use strict';
const {inactive}=require('./staff-access');
const {makePortalRest}=require('./identity');
const roles=new Set(['INSTRUCTOR','TEACHER']);
const staff=new Set(['ADMIN','SUPER_ADMIN','STAFF','COORDINATOR','DESK']);
const deny=(status,code)=>{throw Object.assign(new Error(code),{status,code});};

function readRequest(body) {
  const {action, date, revision, lessonId, reason}=body||{};
  if(action==='status' && date==null) return {action};
  if(typeof date!=='string'||!/^20\d\d-\d\d-\d\d$/.test(date))deny(400,'date');
  if(action==='status')return {action,date};
  if(typeof revision!=='string'||!/^[a-f0-9]{32}$/.test(revision))deny(400,'revision');
  if(action==='sign' && body.confirmed===true)return {action,date,revision,confirmed:true};
  if(action==='report' && typeof lessonId==='string' && /^[0-9a-f-]{36}$/.test(lessonId) &&
     typeof reason==='string' && reason.trim().length>=2 && reason.length<=1000)
    return {action,date,revision,lessonId,reason:reason.trim()};
  deny(400,'action');
}

// The app never supplies an identity, a deadline, a lesson total or a log status.
async function evaluate({user,profile,access,claims,app,request,call,now}) {
  const role=String(user?.role||'').toUpperCase();
  if(!user || user.disabled || [user,profile,access].some(inactive)) deny(403,'inactive');
  const read=request.action==='status';
  const today=new Date(now+9*3600000).toISOString().slice(0,10);
  const pass={success:true,today,days:[],blocked:false};
  if(staff.has(role) && read) return {...pass,exempt:true};
  if(!roles.has(role) || !(app==='teacher-portal'?access?.apps?.teacherPortal===true:
    app==='lms' && (access?.apps?.sLms ?? access?.apps?.slms)===true)) deny(403,'access');
  if(today<'2027-01-01' && read)return pass;
  if(claims.teacherTest || claims.impersonatedBy)deny(403,'testMode');
  const response=await call('rpc/portal_hours_consent',{method:'POST',representation:true,body:{
    p_uid:claims.uid,p_name:String(user.name||profile?.displayName||'').trim(),p_request:request
  }});
  if(response?.code==='changed')deny(409,'changed');
  if(response?.code==='identity')deny(409,'identity');
  if(response?.success!==true || !Array.isArray(response.days) ||
    response.blocked!==response.days.some(day=>day.blocked===true))deny(503,'unavailable');
  return response;
}

function makeHandler(admin) {
  return async (req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(req.method!=='POST')return res.status(405).json({success:false});
    try {
      const token=/^Bearer (\S+)$/.exec(req.headers.authorization||'')?.[1];
      if(!token)deny(401,'auth');
      const claims=await admin.auth().verifyIdToken(token,true).catch(()=>deny(401,'auth'));
      const request=readRequest(req.body);
      const db=admin.firestore();
      const [user,profile,access]=await db.getAll(...['users','userProfiles','userAppAccess'].map(c=>db.collection(c).doc(claims.uid)));
      const data=await evaluate({claims,user:user.data(),profile:profile.data(),access:access.data(),
        request,app:req.body.app,now:Date.now(),call:makePortalRest(process.env.INTRANET_PORTAL_SERVICE_KEY)});
      return res.json(data);
    } catch(e) {
      if(!e.status)console.error('hours-consent lookup failed',String(e.code||'database'));
      return res.status(e.status||503).json({success:false,code:e.status?e.code:'unavailable'});
    }
  };
}
module.exports={makeHandler,evaluate,readRequest};
