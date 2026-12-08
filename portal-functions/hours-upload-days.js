// Return only the class dates covered by a completed attendance upload.
async function readHoursUploadDays(month, rest) {
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
    throw Object.assign(new Error('조회 월을 확인해 주세요.'), {statusCode: 400});
  }
  const [year, monthNumber] = month.split('-').map(Number);
  const dayCount = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const dates = Array.from({length: dayCount}, (_, i) => month + '-' + String(i + 1).padStart(2, '0'));
  const expected = new Set(dates);
  const uploaded = new Set();
  // A batch can span months or skip dates. Only explicit dates and recorded
  // endpoints are evidence of an upload, never the interval between endpoints.
  const filters = dates.map(date => 'metadata->sourceDates.cs.["' + date + '"]');
  filters.push('metadata->>minDate.like.' + month + '-*', 'metadata->>maxDate.like.' + month + '-*');
  const query = new URLSearchParams({
    select: 'dates:metadata->sourceDates,first:metadata->>minDate,last:metadata->>maxDate',
    source: 'in.(access-daily,access-monthly-hours,access-monthly,access-export,intranet)',
    status: 'eq.completed', or: '(' + filters.join(',') + ')', order: 'id.asc', limit: '250'
  });
  for (let offset = 0; ; offset += 250) {
    query.set('offset', String(offset));
    const batches = await rest('import_batches?' + query);
    if (!Array.isArray(batches)) throw new Error('출결 업로드 이력을 확인할 수 없습니다.');
    for (const batch of batches) {
      for (const date of [batch.first, batch.last, ...(Array.isArray(batch.dates) ? batch.dates : [])]) {
        if (expected.has(date)) uploaded.add(date);
      }
    }
    if (batches.length < 250 || uploaded.size === dayCount) break;
  }
  return {success: true, monthKey: month, uploadedDates: [...uploaded].sort()};
}
module.exports = {readHoursUploadDays};
