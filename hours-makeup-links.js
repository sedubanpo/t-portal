/* Relate a cancellation or announced absence to published replacement lessons. */
(function (root) {
  'use strict';
  function role(row) {
    const status = String(row.status || '');
    if (status === '결석예고 · 실제 대체수업' || status === '직보' || /보강|보충/.test(status)) return 'makeup';
    return /당일\s*취소|당취|결석\s*예고/.test(status) ? 'source' : '';
  }
  const dateOf = row => String(row.dateKey || row.date || '').slice(0, 10);
  const str = value => String(value || '').trim();
  const teacherKey = value => str(value).replace(/\s+/g, '').replace(/T$/i, '');
  function known(value) { return !!value && !/확인\s*필요|미상|미확인/.test(value); }
  function sameStudent(left, right) {
    const leftId = left.canonicalStudentId || left.studentId, rightId = right.canonicalStudentId || right.studentId;
    if (leftId && rightId) return leftId === rightId;
    if (!str(left.student) || str(left.student) !== str(right.student)) return false;
    // Only use school and grade from the original attendance, never name-based enrichment.
    return ['School','Grade'].every(field => {
      const a = str(left['attendance'+field] ?? left[field.toLowerCase()]);
      const b = str(right['attendance'+field] ?? right[field.toLowerCase()]);
      return known(a) && a === b;
    });
  }

  function sameCourse(left, right) {
    const course = row => {
      const text = str(row.className || row.category);
      const subject = str(row.subject || text.split(/[-·(]/)[0]).replace(/\s/g, '');
      const type = /(?:1:1|2:1|개별)/.exec(text)?.[0] || '';
      return {subject,type};
    };
    const a = course(left), b = course(right);
    return (!a.subject || !b.subject || a.subject === b.subject) && (!a.type || !b.type || a.type === b.type);
  }
  const matchesKind = (reference, source) => !reference.expected ||
    (reference.expected === 'cancel') === /당일\s*취소|당취/.test(source.status);
  const pattern = /(?:(?:(20\d\d)\s*[.\/-년]\s*)?(\d{1,2})\s*(?:[.\/월]|-(?=\d{1,2}(?![:\d])))\s*(\d{1,2})(?![:\d])\s*일?|(\d{1,2})\s*일)(?:\s*\(([월화수목금토일])\))?/g;
  function noteReferences(row) {
    const type = role(row), base = dateOf(row), note = str(row.note);
    if (!type || !/^20\d{2}-\d\d-\d\d$/.test(base) || !note ||
        /아님|아니|미정|예정|추후|문의|취소됨|보[강충]\s*(?:취소|없|여부)|별도\s*청구/.test(note)) return [];
    // A chain mixes the cancelled makeup with its replacements; the last date is not necessarily its origin.
    if (/=>|→|->/.test(note) && [...note.matchAll(pattern)].length > 1) return [];
    const refs = new Map();
    for (const match of note.matchAll(pattern)) {
      if (match.index && /[\d:]/.test(note[match.index-1])) continue;
      const before = note.slice(0, match.index), after = note.slice(match.index + match[0].length);
      const kind = after.match(/^\s*(당일\s*취소|당취|결석(?:\s*예고)?|결예)/)?.[1];
      const makeupWord = /^\s*(?:분\s*|에\s*대한\s*)?(?:사전\s*|선\s*|미리\s*)?(?:보강|보충|대체수업)/.test(after);
      const sourcePrefix = /(?:원수업(?:일)?|결석일|당취일|취소일)\s*[:：]?\s*$/.test(before);
      const makeupPrefix = /(?:보강일|보충일|대체일|보강|보충|대체수업)\s*[:：]?\s*$/.test(before);
      if (!(type === 'makeup' ? kind || makeupWord || sourcePrefix : !kind && (makeupWord || makeupPrefix))) continue;
      const [baseYear, baseMonth, baseDay] = base.split('-').map(Number);
      let year = Number(match[1] || baseYear), month = Number(match[2] || baseMonth);
      const day = Number(match[3] || match[4]);
      const advance = /(?:사전|미리|선)\s*(?:보강|보충)/.test(note);
      const backwards = (type === 'makeup') !== advance;
      if (!match[2]) {
        if (backwards && day > baseDay) month--;
        if (!backwards && day < baseDay) month++;
        if (month === 0) { month = 12; year--; }
        if (month === 13) { month = 1; year++; }
      } else if (!match[1]) {
        // A replacement for a cancelled class follows it, including across January.
        // For an original absence, an explicitly marked advance replacement runs the other way.
        const compare = (month - baseMonth) * 32 + day - baseDay;
        const absence = /결석|결예/.test(kind || row.status);
        if (absence && !advance) {
          if (month - baseMonth > 6) year--;
          if (month - baseMonth < -6) year++;
        } else {
          if (backwards && compare > 0) year--;
          if (!backwards && compare < 0) year++;
        }
      }
      const date = [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
      const dt = new Date(date+'T00:00:00Z');
      if (!Number.isFinite(+dt) || dt.toISOString().slice(0,10) !== date ||
          (match[5] && '일월화수목금토'[dt.getUTCDay()] !== match[5])) continue;
      // An announced absence may be made up in advance; a same-day cancellation cannot.
      const cancelled = /당취|당일\s*취소/.test(kind || row.status);
      if (cancelled && (type === 'makeup' ? date > base : date < base)) continue;
      const expected = kind ? (/당/.test(kind) ? 'cancel' : 'absence') : '';
      refs.set(date + expected, {date, expected});
    }
    return [...refs.values()];
  }
  function build(rows, teacher, pairs = [], reviewIds = []) {
    const key = teacherKey(teacher);
    const scoped = rows.filter(row => key && teacherKey(row.teacher) === key && role(row));
    const byId = new Map(scoped.filter(row => row.attendanceLogId).map(row => [row.attendanceLogId,row]));
    const links = new Map(scoped.map(row => [row, {role:role(row),state:'unconfirmed',related:[],dates:[],evidence:''}]));
    const locked = new Set();
    function join(left, right, evidence) {
      const info = links.get(left);
      if (!info) return;
      info.state = 'linked';
      if (!info.related.includes(right)) info.related.push(right);
      if (!info.dates.includes(dateOf(right))) info.dates.push(dateOf(right));
      if (info.evidence !== '등록된 연결') info.evidence = evidence;
    }
    // Older monthly snapshots occasionally omit the attendance UUID. Accept a single exact
    // attendance fingerprint, including the student identity from the published endpoint.
    function endpoint(peer) {
      if (byId.has(peer.attendanceLogId)) return byId.get(peer.attendanceLogId);
      const matches = scoped.filter(row => !row.attendanceLogId && role(row) === role(peer) &&
        sameStudent(row,peer) && dateOf(row) === dateOf(peer) && str(row.status) === str(peer.status) &&
        str(row.className || row.category) === str(peer.className) && str(row.start) === str(peer.start) && str(row.end) === str(peer.end));
      return matches.length === 1 ? matches[0] : peer;
    }
    // One makeup row may not have two competing registered origins.
    const registered = new Map();
    for (const pair of pairs) {
      const {source, makeup} = pair;
      if (!source?.attendanceLogId || !makeup?.attendanceLogId || role(source) !== 'source' ||
          role(makeup) !== 'makeup' || [source, makeup].some(row => teacherKey(row.teacher) !== key)) continue;
      if (!registered.has(makeup.attendanceLogId)) registered.set(makeup.attendanceLogId,new Map());
      registered.get(makeup.attendanceLogId).set(source.attendanceLogId, pair);
    }
    for (const origins of registered.values()) for (const pair of origins.values()) {
      const source = endpoint(pair.source);
      const makeup = endpoint(pair.makeup);
      locked.add(makeup);
      if (origins.size > 1) {
        for (const [row,peer] of [[source,makeup],[makeup,source]]) if (links.has(row)) {
          Object.assign(links.get(row),{state:'ambiguous',evidence:'등록된 원수업이 여러 건'});
          links.get(row).dates.push(dateOf(peer));
        }
      } else {
        join(source,makeup,'등록된 연결'); join(makeup,source,'등록된 연결');
      }
    }
    for (const id of reviewIds) {
      const row = byId.get(id);
      if (!row) continue;
      locked.add(row);
      Object.assign(links.get(row),{state:'ambiguous',evidence:'등록된 원수업 확인 필요'});
    }
    const notes = new Map(scoped.map(row => [row,noteReferences(row)]));
    const edges = new Map();
    for (const [row, refs] of notes) {
      const info = links.get(row);
      if (locked.has(row) || !refs.length) continue;
      for (const ref of refs) if (!info.dates.includes(ref.date)) info.dates.push(ref.date);
      if (info.state === 'unconfirmed') Object.assign(info,{state:'referenced',evidence:'비고에 기록된 날짜'});
      if (role(row) === 'makeup' && refs.length > 1) {
        Object.assign(info,{state:'ambiguous',evidence:'비고에 원수업 날짜가 여러 개'});
        continue;
      }
      for (const ref of refs) {
        const candidates = scoped.filter(peer => role(peer) !== role(row) && dateOf(peer) === ref.date &&
          sameStudent(row,peer) && sameCourse(row,peer) && matchesKind(ref,peer));
        if (candidates.length > 1) {
          if (info.state !== 'linked') Object.assign(info,{state:'ambiguous',evidence:'같은 날짜에 여러 출결 기록'});
          continue;
        }
        if (candidates.length === 1) {
          const peer = candidates[0], source = role(row) === 'source' ? row : peer, makeup = source === row ? peer : row;
          if (locked.has(makeup) || locked.has(source)) continue;
          if (!edges.has(makeup)) edges.set(makeup,new Set());
          edges.get(makeup).add(source);
        }
      }
    }
    for (const [makeup,sources] of edges) {
      const makeupRefs = notes.get(makeup), info = links.get(makeup);
      if (sources.size > 1 || info.state === 'ambiguous') {
        for (const row of [makeup,...sources]) if (links.get(row).state !== 'linked') {
          Object.assign(links.get(row),{state:'ambiguous',evidence:'원수업을 한 건으로 특정할 수 없음'});
        }
        continue;
      }
      const source = [...sources][0], sourceRefs = notes.get(source);
      if ((makeupRefs.length && !makeupRefs.some(ref => ref.date === dateOf(source) && matchesKind(ref,source))) ||
          (sourceRefs.length && !sourceRefs.some(ref => ref.date === dateOf(makeup)))) {
        for (const row of [makeup,source]) if (links.get(row).state !== 'linked') {
          Object.assign(links.get(row),{state:'ambiguous',evidence:'두 비고의 날짜가 서로 다름'});
        }
        continue;
      }
      join(makeup,source,'비고의 날짜와 출결 대조');
      join(source,makeup,'비고의 날짜와 출결 대조');
    }
    return links;
  }
  root.HoursMakeupLinks = {role,build,noteReferences};
  if (typeof module === 'object' && module.exports) module.exports = root.HoursMakeupLinks;
})(globalThis);

async function loadHoursMakeupRelations(monthRows, teacher, year, month0) {
  const {build,noteReferences,role} = globalThis.HoursMakeupLinks;
  const uid = currentUser.uid;
  const monthKey = (y,m) => y+'-'+String(m+1).padStart(2,'0');
  const current = monthKey(year,month0);
  if (!monthRows.some(row => role(row))) return {links:build(monthRows,teacher),partial:false};
  const lookupMonths = new Set();
  for (const shift of [-1,1]) {
    const date = new Date(year,month0+shift,1);
    lookupMonths.add(monthKey(date.getFullYear(),date.getMonth()));
  }
  for (const row of monthRows) for (const ref of noteReferences(row)) lookupMonths.add(ref.date.slice(0,7));
  lookupMonths.delete(current);

  async function scopedRows(key) {
    const [y,m] = key.split('-').map(Number);
    const req = {year:y,month0:m-1,teacherName:teacher};
    const cache = getTeacherScopeCacheForRequest(req);
    if (Array.isArray(cache)) return parseTeacherDataEntries(cache);
    const result = await requestTeacherHoursDashboardOnce_(req,teacher,false);
    if (!result?.success || !Array.isArray(result.state?.rows)) throw new Error('출결을 불러올 수 없습니다.');
    return parseTeacherDataEntries(result.state.rows.map(normalizeTeacherHoursDashboardEntry));
  }
  async function registered() {
    const token = await getTeacherPortalFirebaseIdToken_(false);
    const response = await fetch('https://asia-northeast3-fir-lms-prod.cloudfunctions.net/teacherPortalBootstrap', {
      method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({mode:'hoursMakeupLinks',teacherName:teacher,monthKey:current}),
      signal:AbortSignal.timeout(30000)
    });
    if (!response.ok) throw new Error('등록된 보강 연결을 확인할 수 없습니다.');
    const result = await response.json();
    if (!result.success || !Array.isArray(result.links)) throw new Error('보강 연결 응답을 확인할 수 없습니다.');
    return result;
  }
  const wanted = [...lookupMonths].slice(0,12);
  const [official,...outside] = await Promise.allSettled([registered(),...wanted.map(scopedRows)]);
  if (uid !== currentUser.uid || teacher !== (viewTeacherName || currentUser.name)) throw new Error('조회 강사가 변경되었습니다.');
  const rows = monthRows.concat(...outside.filter(r => r.status === 'fulfilled').map(r => r.value));
  const partial = wanted.length !== lookupMonths.size || outside.some(r => r.status === 'rejected') ||
    official.status === 'rejected' || official.value?.partial === true;
  return {links:build(rows,teacher,official.value?.links,official.value?.reviewIds),partial};
}
