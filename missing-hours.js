(() => {
  'use strict';
  const dialog = document.getElementById('missing-hours');
  const form = document.getElementById('missing-hours-form');
  const field = name => form.elements.namedItem(name);
  const feedback = document.getElementById('mh-feedback');
  const total = document.getElementById('mh-total');
  const submit = form.querySelector('[type=submit]');
  const today = () => window.HoursUploadDays.today();
  const normalize = value => String(value || '').normalize('NFKC').trim().replace(/\s+/g,' ');
  const fingerprintName = value => normalize(value).replace(/\s+/g,'');
  let session = null;

  function minutes(value, end = false) {
    const match = String(value).trim().match(/^(\d{1,2})(?::?(\d{2}))?$/);
    if (!match) return NaN;
    const h = Number(match[1]), m = Number(match[2] || 0);
    if (end && h === 24 && m === 0) return 1440;
    return h < 24 && m < 60 ? h * 60 + m : NaN;
  }
  const clock = n => [Math.floor(n / 60), n % 60].map(x => String(x).padStart(2, '0')).join(':');
  function duration() {
    const delta = minutes(field('end').value,true) - minutes(field('start').value);
    total.textContent = delta > 0 ? [delta>=60 && Math.floor(delta/60)+'시간', delta%60 && delta%60+'분'].filter(Boolean).join(' ') : '';
    form.querySelectorAll('[data-duration]').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.duration) === delta));
    });
  }
  for (const name of ['start','end']) {
    field(name).addEventListener('blur', () => {
      const n = minutes(field(name).value, name === 'end');
      if (Number.isFinite(n)) field(name).value = clock(n);
    });
  }
  form.addEventListener('input', () => { feedback.textContent = ''; duration(); });
  form.querySelectorAll('[data-duration]').forEach(button => button.onclick = () => {
    const start = minutes(field('start').value);
    if (!Number.isFinite(start)) {
      feedback.textContent = '시작 시간을 먼저 입력하세요. 16 또는 1630처럼 입력할 수 있습니다.';
      field('start').focus();
      return;
    }
    const end = start + Number(button.dataset.duration);
    if (end > 1440) { feedback.textContent = '종료 시간은 당일 24:00까지 입력할 수 있습니다.'; return; }
    field('end').value = clock(end);
    feedback.textContent = '';
    duration();
  });

  function isCurrent(s) {
    if (!s || s !== session || teacherPortalFirebaseState.auth?.currentUser?.uid !== s.uid) return false;
    if (s.review) return !currentUser.uid || currentUser.uid === s.uid;
    return s.viewKey === currentHoursViewKey() && currentUser.uid === s.uid && !currentUser.staffReadOnly &&
      (s.admin ? isAdminMode && currentUser.isAdmin : !isAdminMode && normalizeTeacherName(currentUser.name) === normalizeTeacherName(s.teacher));
  }
  function close(success = false) {
    const s = session;
    session = null;
    dialog.close();
    form.reset();
    feedback.textContent = '';
    s?.resolve(success);
  }
  function show(s) {
    if (session || !s.uid || !s.teacher || !s.date || s.date > today()) return Promise.resolve(false);
    session = s;
    if (!isCurrent(s)) { session=null; return Promise.resolve(false); }
    form.reset();
    feedback.textContent = '';
    form.inert = submit.disabled = false;
    document.getElementById('mh-owner').textContent = [s.teacher + ' 선생님',s.subject].filter(Boolean).join(' · ');
    const date = field('lessonDate');
    date.readOnly = !!s.fixedDate;
    date.min = s.fixedDate ? s.date : s.date.slice(0,8)+'01';
    const last = toYmdKey(currentYear,currentMonth,new Date(currentYear,currentMonth+1,0).getDate());
    date.max = s.fixedDate ? s.date : (last < today() ? last : today());
    date.value = s.date;
    duration();
    const done = new Promise(resolve => {s.resolve = resolve;});
    dialog.showModal();
    dialog.scrollTop = 0;
    field('student').focus({preventScroll:true});
    return done;
  }
  function open(date, fixedDate = false) {
    const teacher = String(viewTeacherName || currentUser.name || '').replace(/\s*T$/i, '').trim();
    if (!currentUser.uid || currentUser.staffReadOnly || !selectedDay ||
        date !== toYmdKey(currentYear,currentMonth,selectedDay)) return Promise.resolve(false);
    const admin = isAdminMode && currentUser.isAdmin;
    const profile = admin ? teacherList.find(t => normalizeTeacherName(t.name) === normalizeTeacherName(teacher)) : currentUser;
    if (!profile) return Promise.resolve(false);
    return show({date,fixedDate,teacher,subject:profile.subject || '',uid:currentUser.uid,admin,viewKey:currentHoursViewKey()});
  }
  // The consent dialog can precede the dashboard. Bind to the same verified user
  // and server-selected date, never a retained dashboard teacher or calendar day.
  function fromConsent(date, teacher, login) {
    if (login.isAdmin || login.staffReadOnly || !teacher || normalizeTeacherName(teacher)!==normalizeTeacherName(login.name)) {
      return Promise.reject(Error('강사 계정과 수업의 담당 강사가 일치하지 않습니다.'));
    }
    return show({date,teacher,subject:login.subject||'',uid:login.firebaseUid,review:true,fixedDate:true});
  }
  window.PortalMissingHours = {open,fromConsent,cancelReview(){ if(session?.review) close(); }};
  document.getElementById('hours-issue-missing').onclick = async () => {
    const item = activeTeacherHoursIssueItem;
    if (!item || activeIssueViewKey !== currentHoursViewKey() || teacherHoursIssueSubmitPending) return;
    const sent = await open(item.dateKey,true);
    const text = document.getElementById('hours-issue-text');
    if (sent && item === activeTeacherHoursIssueItem && (text.readOnly || !text.value.trim())) closeHoursIssueModal();
  };
  form.querySelector('[data-dismiss]').onclick = () => { if (!session?.pending) close(); };
  dialog.addEventListener('cancel', e => { e.preventDefault(); if (!session?.pending) close(); });

  function duplicate(row, payload) {
    return isMissingStudentReport_(row) && ['received','held'].includes(row.workflowStatus) &&
      row.lessonDate === payload.lessonDate && fingerprintName(row.studentName) === fingerprintName(payload.studentName) &&
      row.startTime === payload.startTime && row.endTime === payload.endTime &&
      (!row.studentSchool || !payload.studentSchool || normalize(row.studentSchool) === payload.studentSchool) &&
      (!row.studentGrade || !payload.studentGrade || normalize(row.studentGrade) === payload.studentGrade);
  }
  form.onsubmit = async event => {
    event.preventDefault();
    const s = session;
    if (!s || s.pending) return;
    if (!isCurrent(s)) { feedback.textContent = '조회 계정이나 날짜가 바뀌었습니다. 닫은 뒤 다시 열어 주세요.'; return; }
    const data = Object.fromEntries(new FormData(form));
    const student = normalize(data.student), start = minutes(data.start), end = minutes(data.end,true);
    if (!data.lessonDate || data.lessonDate > today() || data.lessonDate.slice(0,7) !== s.date.slice(0,7) ||
        (s.fixedDate && data.lessonDate !== s.date)) {
      feedback.textContent = '선택한 달의 지난 수업 또는 오늘 수업만 요청할 수 있습니다.';
      return;
    }
    if (!student) { feedback.textContent = '학생 이름을 입력해 주세요.'; field('student').focus(); return; }
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      feedback.textContent = '시작과 종료 시간을 확인하세요. 종료 시간은 시작 시간보다 늦어야 합니다.';
      field(Number.isFinite(start)?'end':'start').focus();
      return;
    }
    const note = data.note.trim(), school = normalize(data.school), grade = normalize(data.grade);
    // Keep the original key for legacy requests without extra identity fields.
    const identity = [data.lessonDate,fingerprintName(student),start,end,data.lessonType];
    if (school || grade || s.admin) identity.push(school,grade,s.teacher);
    const payload = {
      teacherName:s.teacher, studentName:student, studentSchool:school, studentGrade:grade,
      lessonDate:data.lessonDate, subject:s.subject, lessonType:data.lessonType,
      attendanceStatus:data.attendanceStatus, startTime:clock(start), endTime:clock(end),
      hours:Number(((end-start)/60).toFixed(2)), issueCategory:'hours_time',
      lessonFingerprint:'missing:'+JSON.stringify(identity),
      issueText:['[누락 학생 추가 요청] '+student, [school,grade].filter(Boolean).join(' '),
        clock(start)+'–'+clock(end)+' · '+data.lessonType+' · '+data.attendanceStatus, note].filter(Boolean).join('\n'),
      sourceSnapshot:{requestKind:'missing_lesson',note,appVersion:APP_VERSION}
    };
    if (!s.review && teacherHoursIssueRows.some(row => duplicate(row,payload))) {
      feedback.textContent = '같은 시간의 추가 요청이 이미 접수되었습니다. 날짜별 내역을 확인해 주세요.';
      return;
    }
    const serialized = JSON.stringify(payload);
    if (serialized !== s.input) { s.requestId = createPortalUuid_(); s.input = serialized; }
    payload.clientRequestId = s.requestId;
    s.pending = true;
    form.inert = submit.disabled = true;
    feedback.textContent = '접수 중…';
    try {
      portalApi.setRoute('submitTeacherHoursIssueReport','supabase');
      const result = await portalApi.call('submitTeacherHoursIssueReport',payload,{timeoutMs:30000,retries:1});
      if (s !== session) return;
      if (!isCurrent(s)) { close(); return; }
      const report = normalizeTeacherHoursIssueReport_(result?.report);
      if (result?.success !== true || !report.id || report.lessonFingerprint !== payload.lessonFingerprint ||
          report.lessonDate !== data.lessonDate || normalizeTeacherName(report.teacherName)!==normalizeTeacherName(s.teacher)) {
        throw Error('접수 내용을 확인하지 못했습니다. 다시 시도해 주세요.');
      }
      close(true);
      if (s.review) return;
      teacherHoursIssueRows = teacherHoursIssueRows.filter(row => row.id !== report.id).concat(report);
      rebuildTeacherHoursIssueMap_();
      selectDate(Number(report.lessonDate.slice(8)));
      renderCalendar(currentYear,currentMonth);
      loadTeacherHoursIssueReports({render:true});
      showToast(result.duplicate ? '이미 접수된 추가 요청입니다.' : '누락 학생 추가 요청을 접수했습니다.');
    } catch (error) {
      if (s === session) feedback.textContent = error.message || '접수하지 못했습니다. 다시 시도해 주세요.';
    } finally {
      if (!session || session === s) form.inert = submit.disabled = false;
      s.pending = false;
    }
  };
})();
