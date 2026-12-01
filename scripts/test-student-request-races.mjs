#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import PortalPeriod from '../portal-period.js';

// Execute the repository's functions, not reimplementations; no browser/network needed.
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function extract(name) {
  const start = html.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  const end = html.indexOf('\n  }', start);
  assert.ok(end > start, `missing end of ${name}`);
  return html.slice(start, end + 4);
}
function context(names, globals) {
  const ctx = vm.createContext(globals);
  vm.runInContext(names.map(extract).join('\n'), ctx);
  return ctx;
}
const noop = () => {};
// Exercise two overlapping monthly reads, including a delayed fallback.
function statsHarness() {
  const picker = {value:'2026-08'}, note = {}, list = {};
  const reads = [], fallbacks = [], renders = [], states = [], metadata = [], writes = [];
  const c = context(['ensureStudentStatsCacheState', 'refreshStudentStats'], {
    PortalPeriod, currentUser:{uid:'teacher'}, window:{appState:{}}, allStatsData:[], statsSelectedStudents:new Set(),
    document:{getElementById:id=>id === 'stats-month-picker' ? picker : id === 'stats-period-note' ? note : list},
    syncStatsMonthInputs:noop, showStudentStatsLoading:noop, isValidStudentStatsCache:Array.isArray,
    hydrateStudentMonthlyStatsMonth_:(month,force,done)=>reads.push({month,force,done}),
    fetchTeacherMonthlyEntriesDirect_:()=>new Promise(resolve=>fallbacks.push(resolve)),
    ensureStudentMetaReady:fn=>metadata.push(fn), buildStudentStatsDataFromRows:rows=>rows, parseTeacherDataEntries:rows=>rows,
    setStudentStatsMemoryCache:key=>writes.push(key), writeStudentStatsSessionCache:noop, writeStudentStatsLocalCache:noop,
    prepareStudentFiltersAndRender:()=>renders.push(picker.value), enrichStudentStatsRow:r=>r, escapeHtml_:String,
    setStudentStatsRefreshState_:(state,message)=>states.push({state,message})
  });
  return {c,picker,reads,fallbacks,renders,states,metadata,writes};
}
for (const nextMonth of ['2026-08','2026-09']) {
  const h=statsHarness(), old=h.c.refreshStudentStats(true);
  h.picker.value=nextMonth;
  const current=h.c.refreshStudentStats(false);
  h.reads.slice(2).forEach(r=>r.done(true,[])); await current;
  h.reads.slice(0,2).forEach(r=>r.done(true,[])); await old;
  assert.deepEqual(h.renders,[nextMonth]);
  assert.equal(h.states[0].state,'ready');
}
{
  const h=statsHarness(),old=h.c.refreshStudentStats(true);
  h.reads[0].done(false); h.reads[1].done(true,[]); h.fallbacks[0]([]);
  await new Promise(r=>setImmediate(r));
  h.picker.value='2026-09'; const current=h.c.refreshStudentStats(true);
  h.reads.slice(2).forEach(r=>r.done(true,[])); await current;
  h.metadata[0](); await old;
  assert.deepEqual(h.writes,[], 'obsolete fallback cannot populate the cache after metadata arrives');
  assert.deepEqual(h.renders,['2026-09']);
}
{
  const h=statsHarness(),pending=h.c.refreshStudentStats(true);
  h.reads[1].done(true,[]);h.reads[0].done(false);h.fallbacks[0]([]);
  await new Promise(r=>setImmediate(r));h.metadata[0]();await pending;
  assert.deepEqual(h.writes,['2026-07']);assert.equal(h.states[0].state,'ready');
}
for (const failures of [1,2]) {
  const h=statsHarness();h.c.currentUser.staffReadOnly=true;
  const pending=h.c.refreshStudentStats(true);
  h.reads.forEach((r,i)=>r.done(i>=failures,[]));await pending;
  assert.equal(h.states[0].state,'stale');
  assert.match(h.states[0].message, failures===1 ? /일부 집계/ : /조회 실패/);
  assert.equal(h.fallbacks.length,0);
}

// Use actual scoped-cache TTL logic and loader, including authoritative empty rows.
for (const rows of [[{ id: 'fresh', dateKey: '2026-08-01' }], []]) {
  const renders = [];
  const ctx = context(['ensureStudentStatsCacheState', 'getStudentCalendarMonthRows',
    'hasStudentCalendarMonthCache', 'getStudentCalendarCacheKey', 'restoreStudentCalendarRowDate_', 'getStudentCalendarScopedCache',
    'loadStudentCalendarScopeAndRender', 'resetStudentStatsCache', 'clearStudentCalendarMemoryCache'], {
    window: { appState: { teacherRowsByMonth: { '2026-08': [{ id: 'old' }], '2026-09': [] },
      studentCalendarByMonth: { 'v1|2026-08|Kim': { at: Date.now(), rows, projectedRows: [] } } } },
    APP_VERSION: 'v1', cleanStudentName: x => x,
    getStatsMonthKey: (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`,
    getStudentCalendarCacheTtl: () => 60000, readStudentCalendarSessionCache: () => null,
    document: { getElementById: () => null }, scLoadToken: 0, scYear: 2026, scMonth: 7,
    scStudentName: 'Kim', scData: [], scProjectedData: [], scDataScoped: false,
    scAnalysisEntries: [], scActiveAnalysisId: '', scTeacherMonthMap: {},
    refreshStudentPeriodSummary_:noop, setStudentCalendarLoadingState:noop, renderStudentCalendar: () => renders.push({ scoped: ctx.scDataScoped, rows: ctx.scData }),
    showLoading: noop, preloadStudentCalendarRecentMonths: noop,
    clearStudentStatsSessionCache: noop, clearStudentStatsLocalCache: noop,
    clearStudentCalendarSessionCache: noop,
  });
  ctx.loadStudentCalendarScopeAndRender();
  assert.equal(renders[0].scoped, true);
  assert.deepEqual(Array.from(renders[0].rows, row=>row.id),rows.map(row=>row.id));
  if (rows.length) assert.equal(renders[0].rows[0].dateObj.getDate(),1);
  ctx.window.appState.studentCalendarByMonth['v1|2026-08|Kim'].at = 1;
  ctx.loadStudentCalendarScopeAndRender();
  assert.equal(renders[1].scoped, false, 'expired scoped cache permits full-month fallback');
  ctx.resetStudentStatsCache('2026-08');
  assert.equal(ctx.getStudentCalendarMonthRows(2026, 7), null);
  assert.ok(Array.isArray(ctx.getStudentCalendarMonthRows(2026, 8)));
  assert.equal(ctx.getStudentCalendarScopedCache(2026, 7, 'Kim'), null);
  ctx.window.appState.studentCalendarByMonth['v1|2026-09|Kim'] = { at: Date.now(), rows: [], projectedRows: [] };
  ctx.resetStudentStatsCache();
  assert.equal(ctx.getStudentCalendarMonthRows(2026, 8), null);
  assert.equal(ctx.getStudentCalendarScopedCache(2026, 8, 'Kim'), null);
}

const flush = () => new Promise(resolve => setImmediate(resolve));
function weekHarness(forceRefresh, legacy = false) {
  const requests = [{ year: 2026, month0: 7, teacherName: 'T' }, { year: 2026, month0: 8, teacherName: 'T' }];
  const pending = [], rendered = [];
  const ctx = context(['loadWeekTimetableData', 'getWeekTimetableCachedRows', 'mergeWeekTimetableRows'], {
    window: { appState: { rawRowsScope: '7', rawRows: [{ student: 'old raw', dateKey: '2026-08-31' }] } },
    getTeacherDataScopeKey: req => String(req.month0), getTeacherScopeCacheForRequest: () => null,
    parseTeacherDataEntries: rows => rows, normalizeTeacherName: x => x || '', cleanStudentName: x => x || '',
    parseFlexibleTimeToMinutes: () => 0,
    getWeekTimetableMonthRequests: () => requests, weekTimetableLoadToken: 0, weekTimetableData: [],
    performance: { now: () => 0 }, document: { body: { dataset: {} }, getElementById: () => null },
    renderWeekTimetable: () => rendered.push([...ctx.weekTimetableData]), renderWeekTimetableLoading: noop,
    fetchWeekTimetableMonthDirect: req => legacy ? Promise.reject(new Error('offline fallback')) : new Promise(resolve => pending.push({ req, resolve })),
    fetchWeekTimetableMonthLegacy: req => new Promise(resolve => pending.push({ req, resolve })),
    console: { warn: noop, error: noop }, showToast: noop, studentMetaReady: true, studentMetaMap: new Map([['Kim', {}]]),
  });
  ctx.loadWeekTimetableData(forceRefresh);
  return { ctx, pending, rendered };
}
for (const legacy of [false]) {
  const h = weekHarness(true, legacy);
  await flush();
  // Resolve a cross-month week in reverse order, with an authoritative empty first month.
  h.pending[1].resolve([{ student: 'fresh', dateKey: '2026-09-01' }]);
  h.pending[0].resolve([]);
  await flush();
  assert.deepEqual(h.rendered.at(-1).map(x => x.student), ['fresh']);
  assert.equal(h.ctx.document.body.dataset.teacherTimetableLoadSource, legacy ? 'apps-script-fallback' : 'supabase-direct');
}
{
  const h = weekHarness(true, true);
  await flush();
  assert.equal(h.pending.length, 0, 'outage must not call legacy backend');
  assert.equal(h.ctx.weekTimetableData.length, 0);
}
{
  const h = weekHarness(false);
  assert.equal(h.pending.length, 1);
  h.pending[0].resolve([{ student: 'fresh', dateKey: '2026-09-01' }]);
  await flush();
  assert.deepEqual(h.rendered.at(-1).map(x => x.student), ['old raw', 'fresh']);
}
{
  const h = weekHarness(true);
  h.ctx.loadWeekTimetableData(true);
  h.pending[2].resolve([]);
  h.pending[3].resolve([{ student: 'newest', dateKey: '2026-09-01' }]);
  await flush();
  h.pending[0].resolve([{ student: 'stale', dateKey: '2026-08-31' }]);
  h.pending[1].resolve([]);
  await flush();
  assert.equal(h.rendered.length, 1);
  assert.deepEqual(h.rendered[0].map(x => x.student), ['newest']);
}
{
  const ctx = context(['applyTeacherDataEntries'], {
    window: { appState: { teacherRowsByMonth: {} } }, allTeacherData: [],
    dedupeTeacherDataEntries: rows => rows, parseTeacherDataEntries: rows => rows,
    getMonthKeyFromScope: () => '2026-09',
    resetStudentStatsCache: () => { ctx.window.appState.teacherRowsByMonth = {}; },
    syncTeacherMonthRowsForScope: rows => { ctx.window.appState.teacherRowsByMonth['2026-09'] = rows; },
    updateDashboard: noop
  });
  ctx.applyTeacherDataEntries([{ student: 'fresh' }], '2026-09|all', { invalidateStudentStats: true });
  assert.equal(ctx.window.appState.teacherRowsByMonth['2026-09'][0].student, 'fresh', 'invalidation must precede indexing the fresh response');
}
{
  const ctx = context(['getWeekTimetableCachedRows'], {
    window: { appState: { rawRowsScope: 'scope', rawRows: [{ student: 'stale' }] } },
    getTeacherDataScopeKey: () => 'scope',
    getTeacherScopeCacheForRequest: () => [{ student: 'fresh' }],
    parseTeacherDataEntries: rows => rows
  });
  assert.equal(ctx.getWeekTimetableCachedRows({ teacherName: 'T' })[0].student, 'fresh', 'reopening the weekly view must retain refreshed cache');
  ctx.getTeacherScopeCacheForRequest = () => [];
  assert.equal(ctx.getWeekTimetableCachedRows({ teacherName: 'T' }).length, 0, 'fresh empty cache must not revive removed lessons');
}
console.log('student request race behavior passed (offline extracted-function VM tests)');
