const assert = require('node:assert/strict');
const {readHoursUploadDays} = require('../portal-functions/hours-upload-days');
(async () => {
  let pages = 0;
  const result = await readHoursUploadDays('2026-12', async path => {
    const query = new URL(path, 'https://portal.test/').searchParams;
    assert.equal(query.get('status'), 'eq.completed');
    assert.match(query.get('source'), /access-monthly-hours/);
    assert.match(query.get('source'), /intranet/);
    assert.match(query.get('or'), /2026-12-31/);
    assert.equal(query.get('offset'), String(250 * pages++));
    return pages === 1 ? Array(250).fill({dates:['2026-12-01','2026-12-03','2027-01-01']})
      : [{first:'2026-12-05',last:'2026-12-08'}];
  });
  assert.deepEqual(result.uploadedDates,['2026-12-01','2026-12-03','2026-12-05','2026-12-08']);
  await assert.rejects(readHoursUploadDays('2026-13', async () => []));
  await assert.rejects(readHoursUploadDays('2026-12', async () => null));
  console.log('PASS completed attendance uploads, skipped dates, cross-month batch, pagination and read errors');
})();
