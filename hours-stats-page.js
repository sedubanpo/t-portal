/* Monthly detail views share the calendar's teacher, month, and credited hours. */
(function () {
  'use strict';
  const titles = {
    total: '인정 시수', count: '수업 건수', regular: '개별정규', oneonone: '1:1수업',
    makeup: '보강/보충', cancel: '당일취소'
  };
  let active = '', cancelFilter = 'cancel', monthScope = '', relationData = null;
  let entryCard = '', scrollPositions = [];

  function isRelationPage() { return active === 'makeup' || active === 'cancel'; }
  function credited(row) { return getCalculatedHours(row); }
  function hours(value) { return formatRecognizedHours(value, 0) + 'H'; }
  function scope() { return JSON.stringify([viewTeacherName || currentUser.name, currentYear, currentMonth]); }

  function pageRows() {
    return monthlyData.filter(row => {
      if (active === 'cancel' && cancelFilter === 'absence') {
        return isAbsenceSource(row);
      }
      if (active === 'count') return credited(row) > 0;
      if (active === 'total') return credited(row) !== 0;
      return getHoursStatGroup(row) === active && (isRelationPage() || credited(row) !== 0);
    });
  }

  function dateLabel(dateKey) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey || '');
    if (!parts) return '';
    const year = Number(parts[1]) === currentYear ? '' : parts[1] + '년 ';
    return year + Number(parts[2]) + '월 ' + Number(parts[3]) + '일';
  }
  function rowInfo(row) {
    const {range} = getHoursTimelineTimes(row);
    return [row.status || getClassTypeLabel(row), range].filter(Boolean).map(escapeHtml_).join(' · ');
  }

  function chart(title, buckets, countUnit, extraClass = '') {
    const max = Math.max(1, ...buckets.map(b => Math.abs(b.value)));
    return `<section class="hsp-chart ${extraClass}"><h4>${title}</h4>
      <ul>${buckets.map(b => `<li><span>${b.label}</span><span class="hsp-track" aria-hidden="true"><i style="width:${100*Math.abs(b.value)/max}%"></i></span>
        <strong>${countUnit ? b.value + countUnit : hours(b.value)}</strong></li>`).join('')}</ul></section>`;
  }

  function isAbsenceSource(row) { return /결석\s*예고/.test(row.status || '') && HoursMakeupLinks.role(row) === 'source'; }
  function sourceCount() { return monthlyData.filter(isAbsenceSource).length; }
  function cancelCount() { return monthlyData.filter(row => getHoursStatGroup(row) === 'cancel').length; }

  const relationshipLabels = {linked:'연결 확인', referenced:'날짜만 기록', ambiguous:'연결 확인 필요', unconfirmed:'연결 미확인'};
  function relationStatus(row) {
    return relationData?.links.get(row) || {state:'unconfirmed', related:[], dates:[]};
  }
  function chartFor(rows) {
    if (isRelationPage()) {
      const states = Object.keys(relationshipLabels).map(key => ({
        label: relationshipLabels[key], value: rows.filter(r => relationStatus(r).state === key).length
      }));
      return chart('원수업·보강 연결 현황', states, '건', 'hsp-link-chart');
    }
    const last = new Date(currentYear, currentMonth + 1, 0).getDate();
    const buckets = [];
    for (let start = 1; start <= last; start += 7) {
      const end = Math.min(start + 6, last);
      const week = rows.filter(row => row.day >= start && row.day <= end);
      buckets.push({label:start === end ? start + '일' : start + '–' + end + '일',
        value:active === 'count' ? week.length : week.reduce((n,r) => n + credited(r),0)});
    }
    return chart(active === 'count' ? '기간별 수업 건수' : '기간별 인정 시수', buckets, active === 'count' ? '건' : '');
  }

  function renderPeer(relation, role) {
    const caption = role === 'source' ? '원수업' : '보강/보충';
    const dates = (relation.dates || []).map(dateLabel).filter(Boolean);
    let content;
    if (relation.state === 'linked' && relation.related?.length) {
      content = relation.related.map(row => `<strong>${escapeHtml_(dateLabel(row.dateKey))}</strong><span>${rowInfo(row)}</span>`).join('');
    } else if (dates.length) {
      content = `<strong>${dates.map(escapeHtml_).join(' · ')}</strong><span>${relationshipLabels[relation.state]}</span>`;
    } else {
      content = `<span>${relation.state === 'ambiguous' ? '연결 후보 확인 필요' : caption + ' 미확인'}</span>`;
    }
    return `<div class="hsp-leg hsp-peer"><small>${caption}</small>${content}</div>`;
  }

  function relationRow(row) {
    const relation = relationStatus(row);
    const isMakeup = active === 'makeup';
    const known = `<div class="hsp-leg"><small>${isMakeup ? '보강/보충' : '원수업'}</small>
      <strong>${escapeHtml_(dateLabel(row.dateKey))}</strong><span>${rowInfo(row)}</span></div>`;
    const peer = renderPeer(relation, isMakeup ? 'source' : 'makeup');
    const evidence = relation.evidence ? `<span class="hsp-evidence">${escapeHtml_(relation.evidence)}</span>` : '';
    const state = Object.hasOwn(relationshipLabels,relation.state) ? relation.state : 'unconfirmed';
    return `<li class="hsp-pair"><div class="hsp-pair-person"><b>${escapeHtml_(row.student || '학생 미등록')}</b>
      <span class="hsp-state" data-state="${state}" title="${escapeHtml_(relation.evidence || relationshipLabels[state])}">${relationshipLabels[state]}</span>${isMakeup ? `<span>${hours(credited(row))}</span>` : ''}</div>
      <div class="hsp-legs">${isMakeup ? peer : known}<span class="hsp-arrow" aria-hidden="true">→</span>${isMakeup ? known : peer}</div>${state === 'ambiguous' || state === 'linked' ? evidence : ''}</li>`;
  }

  function lessonRow(row) {
    const type = getStudentLessonTypeInfo(row);
    const range = getHoursTimelineTimes(row).range;
    return `<li class="hsp-lesson"><b>${escapeHtml_(row.student || '학생 미등록')}</b><span>${escapeHtml_(type.label)} · ${escapeHtml_(range || '시간 미등록')}</span><strong>${hours(credited(row))}</strong></li>`;
  }

  function rowList(rows) {
    if (!rows.length) return '<p class="hsp-empty">이달에 해당하는 수업이 없습니다.</p>';
    const days = new Map();
    for (const row of rows) {
      if (!days.has(row.day)) days.set(row.day, []);
      days.get(row.day).push(row);
    }
    return [...days.entries()].sort((a,b) => a[0]-b[0]).map(([day, lessons]) => {
      lessons.sort((a,b) => (getHoursTimelineTimes(a).start ?? Infinity) - (getHoursTimelineTimes(b).start ?? Infinity));
      return `<section class="hsp-day"><h5><button type="button" onclick="HoursStatsPage.openDay(${Number(day)})" aria-label="${currentMonth+1}월 ${Number(day)}일 시간표 보기">
        ${currentMonth+1}월 ${Number(day)}일 <span aria-hidden="true">›</span></button><small>${lessons.length}건</small></h5>
        <ul>${lessons.map(isRelationPage() ? relationRow : lessonRow).join('')}</ul></section>`;
    }).join('');
  }

  function setCardState() {
    document.querySelectorAll('#hours-modal [data-hours-stat]').forEach(button => {
      button.setAttribute('aria-pressed',String(button.dataset.hoursStat === active));
    });
  }

  function render() {
    if (!active) return;
    const root = document.getElementById('hours-stats-page');
    const rows = pageRows();
    const sum = rows.reduce((total,row) => total + credited(row),0);
    const title = active === 'cancel' ? '당일취소 · 결석예고' : titles[active];
    const caption = isRelationPage() || active === 'count' ? rows.length + '건' : hours(sum);
    const secondary = active === 'cancel' ? '' : isRelationPage() || active === 'count' ? '인정 ' + hours(sum) : rows.length + '건';
    const filters = active === 'cancel' ? `<div class="hsp-filters" role="group" aria-label="원수업 출결 구분">
      <button type="button" data-origin="cancel" onclick="HoursStatsPage.filter('cancel')" aria-pressed="${cancelFilter==='cancel'}">당일취소 ${cancelCount()}건</button>
      <button type="button" data-origin="absence" onclick="HoursStatsPage.filter('absence')" aria-pressed="${cancelFilter==='absence'}">결석예고 ${sourceCount()}건</button></div>` : '';
    root.innerHTML = `<header class="hsp-header"><div><button type="button" class="hsp-back" onclick="HoursStatsPage.close(true)"><span aria-hidden="true">←</span> 달력으로</button>
      <p>${escapeHtml_(viewTeacherName || currentUser.name)} · ${currentYear}년 ${currentMonth+1}월</p><h3 tabindex="-1" id="hours-stats-title">${title}</h3></div>
      <div class="hsp-metric"><strong>${caption}</strong><span>${secondary}</span></div></header>
      ${filters}<div class="hsp-note" role="status"></div><div class="hsp-body"><aside></aside>
      <section class="hsp-records"><h4>${isRelationPage() ? '원수업과 보강 내역' : '일자별 수업 내역'}</h4><div class="hsp-list"></div></section></div>`;
    renderData(root, rows);
    setCardState();
  }

  function renderData(root, rows) {
    const note = root.querySelector('.hsp-note');
    note.replaceChildren();
    if (isRelationPage() && relationData?.loading) {
      note.textContent = '관련 수업 기록을 확인하고 있습니다.';
    } else if (isRelationPage() && relationData?.partial) {
      note.innerHTML = '일부 기간의 연결 기록을 불러오지 못했습니다. <button type="button" onclick="HoursStatsPage.retry()">다시 조회</button>';
    }
    root.querySelector('.hsp-body aside').innerHTML = chartFor(rows);
    root.querySelector('.hsp-list').innerHTML = rowList(rows);
  }

  function refresh() {
    if (!active) return;
    const key = scope();
    if (key !== monthScope) {
      monthScope = key;
      cancelFilter = 'cancel';
      relationData = null;
      scrollPositions = [];
    }
    if (isRelationPage() && relationData?.rows !== monthlyData) {
      const rows = monthlyData;
      const teacher = viewTeacherName || currentUser.name;
      const state = {rows, links:HoursMakeupLinks.build(rows,teacher), loading:true, partial:false};
      relationData = state;
      loadHoursMakeupRelations(rows,teacher,currentYear,currentMonth).then(result => {
        state.links = result.links;
        state.partial = result.partial;
      }).catch(() => { state.partial = true; }).finally(() => {
        state.loading = false;
        if (relationData === state && monthScope === scope() && isRelationPage()) {
          // Refresh only data that changed, keeping navigation and filter buttons mounted.
          const root = document.getElementById('hours-stats-page');
          renderData(root, pageRows());
        }
      });
    }
    render();
  }

  function open(type) {
    if (!Object.hasOwn(titles,type)) return;
    const modal = document.getElementById('hours-modal');
    const card = modal.querySelector(`[data-hours-stat="${type}"]`);
    if (!active) {
      entryCard = type;
      const containers = new Set([document.scrollingElement]);
      for (let el = card; el; el = el.parentElement) if (el.scrollHeight > el.clientHeight) containers.add(el);
      scrollPositions = [...containers].filter(Boolean).map(el => [el,el.scrollTop]);
      monthScope = scope();
    }
    active = type;
    cancelFilter = 'cancel';
    modal.classList.add('hours-stats-open');
    document.getElementById('hours-stats-page').hidden = false;
    refresh();
    const heading = document.getElementById('hours-stats-title');
    heading.focus({preventScroll:true});
    document.getElementById('hours-stats-page').scrollIntoView({block:'start'});
  }

  function close(restore) {
    if (!active) return;
    const modal = document.getElementById('hours-modal');
    active = '';
    relationData = null;
    modal.classList.remove('hours-stats-open');
    const root = document.getElementById('hours-stats-page');
    root.hidden = true;
    root.replaceChildren();
    setCardState();
    if (restore) {
      modal.querySelector(`[data-hours-stat="${entryCard}"]`)?.focus({preventScroll:true});
      for (const [el,top] of scrollPositions) el.scrollTop = top;
    }
    scrollPositions = [];
  }

  function openDay(day) {
    if (!monthlyData.some(row => row.day === day)) return;
    close(false);
    const button = document.querySelector(`#cal-grid [data-day="${day}"]`);
    selectDate(day,button);
    const detail = document.getElementById('daily-detail');
    detail.focus({preventScroll:true});
    detail.closest('.hours-detail-panel').scrollIntoView({block:'start'});
  }

  function filter(value) {
    if (active !== 'cancel' || !['absence','cancel'].includes(value)) return;
    cancelFilter = value;
    render();
    document.querySelector(`#hours-stats-page [data-origin="${value}"]`)?.focus({preventScroll:true});
  }
  function retry() { relationData = null; refresh(); }

  window.HoursStatsPage = {open, close, refresh, filter, openDay, retry};
})();
