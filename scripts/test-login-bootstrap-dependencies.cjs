const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const html = read('index.html');
const login = html.slice(html.indexOf('function loadLoginBootstrapData('), html.indexOf('function normalizeStudentIdValue('));

async function enter({ home = true, authorized = true } = {}) {
  const events = [];
  let done;
  const ctx = {
    window: home ? { loadPortalLmsNotices() {} } : {},
    AbortController, setTimeout, clearTimeout, structuredClone,
    getPortalSupabaseRuntimeConfig_: () => ({}),
    getValidatedPortalSupabaseToken_: async () => ({ token: 'fixture' }),
    fetch: async (_, opts) => {
      const body = JSON.parse(opts.body);
      assert.equal(body.includeStudentList, true);
      assert.equal(body.includeStudentAliases, true);
      assert.equal(body.includeHomeroom, true);
      assert.equal(body.includeSlms, true);
      return { ok: authorized, json: async () => ({ success: authorized, studentList: ['fixture'] }) };
    },
    requestPortalSupabaseRows_: async (_, query) => {
      events.push(query.split('?')[0]);
      if (query.startsWith('portal_basic_info')) throw new Error('403');
      return [{ notice_type: 'general', content: 'fixture' }];
    },
    currentUser: { name: 'fixture' },
    isStudentAliasFixtureMode: () => false,
    runLoginBootstrapRequest_: (input, ok, fail) => {
      done = ctx.window.getPortalBootstrapDirect_(input).then(ok, fail);
    },
    applyStudentAliasBootstrap: () => events.push('aliases'),
    mergeStudentMetaList: rows => events.push('students:' + rows.length),
    applyHomeroomBootstrapResult_: () => events.push('homeroom'),
    document: { getElementById: id => id === 'notice-area' },
    finishStudentMetaLoad: () => events.push('finished'),
    renderNotices: rows => events.push('notices:' + rows.length),
    loadNotices: () => events.push('home-notices')
  };
  vm.runInNewContext(read('portal-direct-bootstrap.js') + '\n' + login +
    '\nloadLoginBootstrapData({includeStudentList:true});', ctx);
  await done;
  return events;
}

test('student and homeroom data do not depend on retired contact or notice queries', async () => {
  assert.deepEqual(await enter(), ['aliases','students:1','homeroom','finished','home-notices']);
});
test('a rejected scope check never exposes student data', async () => {
  assert.deepEqual(await enter({ authorized: false }), ['finished','home-notices']);
});
test('without the home module, keep the notice fallback independent of contacts', async () => {
  assert.deepEqual(await enter({ home: false }), ['portal_notices','aliases','students:1','homeroom','finished','notices:1']);
});
