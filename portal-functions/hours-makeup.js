// Return only published attendance rows that the caller can read for the selected teacher.
const base = 'https://wfgtqajdkwzuqkwygcft.supabase.co/rest/v1/';
const publishable = 'sb_publishable_Dge9XbPdumlwXeaGWVEFZA_ol9FBXE8';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const validMonth = /^20\d{2}-(?:0[1-9]|1[0-2])$/;
const validDate = /^20\d{2}-\d\d-\d\d$/;
const fail = (statusCode, message) => { throw Object.assign(new Error(message), {statusCode}); };
function role(row) {
  const kind = row.raw_row?.kind, status = String(row.status || '');
  if (kind === 'absenceMakeup' || status === '결석예고 · 실제 대체수업' || status === '직보' || /보강|보충/.test(status)) return 'makeup';
  return /당일\s*취소|당취|결석\s*예고/.test(status) ? 'source' : '';
}
function sameStudent(a,b) {
  if (a.raw_row?.sourceSystem === 'intranet' && b.raw_row?.sourceSystem === 'intranet') {
    return !!a.raw_row.studentId && a.raw_row.studentId === b.raw_row.studentId;
  }
  if (a.student_id && b.student_id) return a.student_id === b.student_id;
  return !!a.student_name && a.student_name === b.student_name &&
    !!a.student_school && a.student_school === b.student_school && !!a.student_grade && a.student_grade === b.student_grade;
}
function published(row) {
  return {attendanceLogId:row.id,dateKey:row.class_date,teacher:row.teacher_name,
    student:row.student_name,studentId:row.raw_row?.studentId || row.student_id || '',
    school:row.student_school || '',grade:row.student_grade || '',status:row.status,start:row.start_time_text || '',end:row.end_time_text || '',
    className:row.category || '',hours:Number(row.hours) || 0};
}
function evidenceMatches(evidence,row) {
  if (!evidence) return true; // Older manual links carry IDs and dates only.
  try {
    const [id,studentId,date,start,end,kind,teacher,course,deleted] = JSON.parse(evidence);
    const compact = value => String(value || '').replace(/\s/g,'').replace(/T$/i,'');
    return !deleted && id === row.raw_row.lessonId && studentId === row.raw_row.studentId && date === row.class_date &&
      start === row.start_time_text && end === row.end_time_text && kind === row.raw_row.kind &&
      compact(teacher) === compact(row.teacher_name) && String(course || '').trim() === String(row.category || '').trim();
  } catch { return false; }
}

async function readHoursMakeup(payload,{monthRows,studentLinks,attendanceLinks,otherDates,currentLessons}) {
  const teacher = String(payload.teacherName || '').trim(), month = String(payload.monthKey || '');
  if (!teacher || teacher.length > 80 || !validMonth.test(month)) fail(400,'조회할 강사와 연월을 확인해 주세요.');
  const current = (await monthRows(month,teacher)).filter(r => r.teacher_name === teacher && r.class_date?.startsWith(month+'-') && role(r));
  const currentIds = new Set(current.map(r=>r.id)), all = new Map(current.map(r=>[r.id,r]));
  const intranet = current.filter(r=>r.raw_row?.sourceSystem === 'intranet' && r.raw_row.lessonId && r.raw_row.studentId);
  let partial = false;
  const tryRead = async fn => {try { return await fn(); } catch { partial=true; return []; }};
  const [registered,stored] = await Promise.all([
    tryRead(()=>attendanceLinks([...currentIds].filter(id=>uuid.test(id)))),
    tryRead(()=>studentLinks([...new Set(intranet.map(r=>r.raw_row.studentId))].filter(id=>typeof id==='string' && id.length<=180 && !id.includes('/'))))
  ]);
  const pairs = [], otherIds = new Set(), months = new Set();
  for (const link of registered) {
    if (!['linked','recognized'].includes(link.status)) continue;
    const {original_attendance_id:a,makeup_attendance_id:b} = link;
    if (!uuid.test(a) || !uuid.test(b) || (!currentIds.has(a) && !currentIds.has(b))) continue;
    pairs.push({a,b});
    if (!currentIds.has(a)) otherIds.add(a);
    if (!currentIds.has(b)) otherIds.add(b);
  }
  if (otherIds.size) {
    for (const row of await tryRead(()=>otherDates([...otherIds],teacher))) if (validDate.test(row.class_date)) months.add(row.class_date.slice(0,7));
  }
  const storedPairs = [];
  for (const {studentId,links} of stored) {
    const inScope = new Set(intranet.filter(r=>r.raw_row.studentId===studentId).map(r=>r.raw_row.lessonId));
    for (const link of links) {
      if (!inScope.has(link.originalId) && !inScope.has(link.makeupId)) continue;
      if (!validDate.test(link.originalDate) || !validDate.test(link.makeupDate)) continue;
      storedPairs.push({studentId,link});
      months.add(link.originalDate.slice(0,7)); months.add(link.makeupDate.slice(0,7));
    }
  }
  months.delete(month);
  // A corrupt link document must not turn a monthly read into a full-history scan.
  const requested = [...months].sort((a,b)=>Math.abs(Date.parse(a+'-01')-Date.parse(month+'-01'))-Math.abs(Date.parse(b+'-01')-Date.parse(month+'-01')));
  if (requested.length>12) partial=true;
  for (const key of requested.slice(0,12)) {
    const rows=await tryRead(()=>monthRows(key,teacher));
    for (const row of rows) if (row.teacher_name===teacher && row.class_date?.startsWith(key+'-') && role(row)) all.set(row.id,row);
  }
  const intranetById = new Map();
  for (const row of all.values()) {
    const raw=row.raw_row;
    if (raw?.sourceSystem!=='intranet') continue;
    const key=JSON.stringify([raw.studentId,raw.lessonId,row.class_date]);
    // Duplicated import identities require review.
    intranetById.set(key,intranetById.has(key)?null:row);
  }
  const publishedPairs = [];
  for (const {studentId,link} of storedPairs) {
    const a=intranetById.get(JSON.stringify([studentId,link.originalId,link.originalDate]));
    const b=intranetById.get(JSON.stringify([studentId,link.makeupId,link.makeupDate]));
    if (!a || !b || !evidenceMatches(link.originalEvidence,a) || !evidenceMatches(link.makeupEvidence,b)) continue;
    if (!(a.raw_row.kind==='cancel' && b.raw_row.kind==='cancelMakeup' || a.raw_row.kind==='absence' && b.raw_row.kind==='absenceMakeup')) continue;
    if (a.raw_row.kind === 'cancel' && (a.class_date > b.class_date ||
        a.class_date === b.class_date && a.start_time_text > b.start_time_text)) continue;
    publishedPairs.push({a,b,link});
  }
  if (publishedPairs.length) {
    const projected = await tryRead(() => currentLessons([...new Set(publishedPairs.flatMap(p => [p.a,p.b]))]));
    const currentById = new Map(projected.map(lesson => [lesson.attendanceId,lesson]));
    for (const {a,b,link} of publishedPairs) {
      const x = currentById.get(a.id), y = currentById.get(b.id);
      if (!x || !y || !evidenceMatches(x.evidence,a) || !evidenceMatches(y.evidence,b)) continue;
      if ((link.originalEvidence && x.evidence !== link.originalEvidence) ||
          (link.makeupEvidence && y.evidence !== link.makeupEvidence) ||
          (link.automatic && y.note !== link.note)) continue;
      pairs.push({a:a.id,b:b.id});
    }
  }
  const confirmed=new Map();
  for (const {a,b} of pairs) {
    const source=all.get(a), makeup=all.get(b);
    if (!source || !makeup || (!currentIds.has(a) && !currentIds.has(b)) || role(source)!=='source' || role(makeup)!=='makeup' || !sameStudent(source,makeup)) continue;
    confirmed.set(a+'|'+b,{source:published(source),makeup:published(makeup)});
  }
  // A source can have several split makeups. Each makeup can belong to only one source.
  // Check *all* registrations of a visible makeup even when this request started in the source month.
  const records = [...confirmed.values()];
  const origins = new Map();
  function addOrigin(makeup, source) {
    if (!origins.has(makeup.id)) origins.set(makeup.id,new Set());
    origins.get(makeup.id).add(source);
  }
  for (const pair of records) addOrigin(all.get(pair.makeup.attendanceLogId),pair.source.attendanceLogId);
  const visibleMakeups = [...origins.keys()];
  const remoteMakeups = visibleMakeups.filter(id => !currentIds.has(id));
  let otherRegistrations = [];
  if (remoteMakeups.length) {
    try { otherRegistrations = await attendanceLinks(remoteMakeups); }
    catch { partial = true; for (const id of remoteMakeups) origins.get(id).add('unverified'); }
  }
  for (const link of [...registered,...otherRegistrations]) {
    if (origins.has(link.makeup_attendance_id) && ['linked','recognized'].includes(link.status))
      addOrigin(all.get(link.makeup_attendance_id),link.original_attendance_id);
  }
  for (const {studentId,links} of stored) for (const id of visibleMakeups) {
    const makeup = all.get(id);
    if (makeup.raw_row?.studentId !== studentId || makeup.raw_row?.sourceSystem !== 'intranet') continue;
    for (const link of links.filter(l => l.makeupId === makeup.raw_row.lessonId)) {
      const row = intranetById.get(JSON.stringify([studentId,link.originalId,link.originalDate]));
      addOrigin(makeup, row?.id || 'unverified');
    }
  }
  const reviewIds = new Set();
  const safe = records.filter(pair => {
    if (origins.get(pair.makeup.attendanceLogId).size === 1) return true;
    for (const row of [pair.source,pair.makeup]) if (currentIds.has(row.attendanceLogId)) reviewIds.add(row.attendanceLogId);
    return false;
  });
  return {success:true,partial,links:safe,reviewIds:[...reviewIds]};
}

function storage(db,token,registeredRead,fetcher=fetch) {
  const headers={apikey:publishable,Authorization:'Bearer '+token,'Content-Type':'application/json'};
  async function scoped(path,init={}) {
    const res=await fetcher(base+path,{...init,headers,signal:AbortSignal.timeout(12000)});
    if (!res.ok) fail([401,403].includes(res.status)?403:503,'요청한 강사의 연결 기록을 조회할 수 없습니다.');
    return res.json();
  }
  async function batches(ids,fn) {
    const rows=[];
    for (let i=0;i<ids.length;i+=50) rows.push(...await fn(ids.slice(i,i+50)));
    return rows;
  }
  return {
    async monthRows(month,teacher) {
      const [year,m]=month.split('-').map(Number);
      const data=await scoped('rpc/portal_get_teacher_hours_live',{method:'POST',body:JSON.stringify({payload:{year,month:m,teacherName:teacher}})});
      if (!data.success || data.fallbackRequired || !Array.isArray(data.attendanceRows)) fail(503,'최신 출결 자료를 확인할 수 없습니다.');
      return data.attendanceRows;
    },
    async currentLessons(rows) {
      // Verify desk-side changes only after both published endpoints passed the teacher scope.
      // Draft notes are compared in memory; no notes, fees or private document fields are returned to callers.
      const hash = input => require('node:crypto').createHash('sha256').update(input).digest('hex');
      const keys = new Map();
      for (const row of rows) {
        const {studentId,lessonId} = row.raw_row;
        const period = hash(studentId+'|'+row.class_date.slice(0,7));
        for (const path of ['intranetStudentPeriods/'+period,'intranetLegacyPeriods/'+period,
              'intranetLessonDrafts/'+hash(studentId+'|'+lessonId)]) keys.set(path,db.doc(path));
      }
      const docs = new Map((await batches([...keys.values()],group=>db.getAll(...group))).map(d=>[d.ref.path,d.data()]));
      return rows.flatMap(row => {
        const {studentId,lessonId} = row.raw_row;
        const period = hash(studentId+'|'+row.class_date.slice(0,7));
        const current = docs.get('intranetStudentPeriods/'+period), past = docs.get('intranetLegacyPeriods/'+period);
        const draft = docs.get('intranetLessonDrafts/'+hash(studentId+'|'+lessonId));
        const find = period => period?.studentId === studentId && period.lessons?.find(l => l.id === lessonId);
        const published = find(current), previous = find(past);
        const draftOlder = published && !draft?.lesson?.deletedAt &&
          !['teacher-portal-history','access-history'].includes(draft?.lesson?.source) &&
          (current.updatedAt?.toMillis?.() || 0) > Date.parse(draft?.updatedAt);
        const lesson = draft?.lesson && !draftOlder ? draft.lesson : published || previous;
        if (!lesson || lesson.deletedAt || (lesson.studentId && lesson.studentId !== studentId)) return [];
        const evidence = JSON.stringify([lesson.id,studentId,lesson.date,lesson.start,lesson.end,lesson.kind,
          lesson.teacher,lesson.className,lesson.deletedAt].map(v => v ?? null));
        return [{attendanceId:row.id,evidence,note:lesson.note}];
      });
    },
    studentLinks(ids) {
      return batches(ids,async group => (await db.getAll(...group.map(id=>db.collection('intranetMakeupLinks').doc(id)))).map(doc=>({studentId:doc.id,links:doc.data()?.links || []})));
    },
    attendanceLinks(ids) {
      return batches(ids,group=>{
        const set='in.('+group.join(',')+')';
        return registeredRead('makeup_links?'+new URLSearchParams({select:'original_attendance_id,makeup_attendance_id,status',or:'(original_attendance_id.'+set+',makeup_attendance_id.'+set+')',status:'in.(linked,recognized)'}));
      });
    },
    otherDates(ids,teacher) {
      return batches(ids,group=>scoped('attendance_logs?'+new URLSearchParams({select:'class_date',teacher_name:'eq.'+teacher,id:'in.('+group.join(',')+')'})));
    }
  };
}
module.exports={readHoursMakeup,storage};
