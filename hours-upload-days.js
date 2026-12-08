(function(global) {
  'use strict';
  const seoulDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit'});
  const today = () => seoulDate.format(new Date());
  let current = {month:'', status:'idle'};
  async function load(month, redraw) {
    if (current.month === month && current.status === 'loading') return;
    const request = {month, status:'loading'};
    current = request;
    try {
      const token = await getTeacherPortalFirebaseIdToken_(false);
      const response = await fetch('https://asia-northeast3-fir-lms-prod.cloudfunctions.net/teacherPortalBootstrap', {
        method:'POST', headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
        body:JSON.stringify({mode:'hoursUploadDays', monthKey:month}), signal:AbortSignal.timeout(20000)
      });
      const result = await response.json();
      if (!response.ok || result.success !== true || result.monthKey !== month || !Array.isArray(result.uploadedDates)) {
        throw new Error('출결 업로드 이력 조회 실패');
      }
      request.dates = new Set(result.uploadedDates);
      request.status = 'ready';
    } catch {
      request.status = 'error';
    }
    if (current === request) redraw();
  }
  function status(month) { return current.month === month ? current.status : 'idle'; }
  function missing(date, asOf = today()) {
    return date <= asOf && status(date.slice(0,7)) === 'ready' && !current.dates.has(date);
  }
  global.HoursUploadDays = {load, status, missing, today};
})(window);
