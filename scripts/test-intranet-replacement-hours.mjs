import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const source=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const start=source.indexOf('  function getCalculatedHours(');const end=source.indexOf('  function getNameColorStyle(',start);assert.ok(start>0&&end>start);
const ctx={calculateDuration:()=>2};vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);
for (const name of ['getHoursStatGroup', 'getStudentLessonStatusKind']) {
  const begin = source.indexOf('  function ' + name + '(');
  assert.ok(begin >= 0);
  vm.runInContext(source.slice(begin, source.indexOf('\n  }', begin) + 4), ctx);
}
assert.equal(ctx.getCalculatedHours({status:'결석예고',hours:2}),0);
assert.equal(ctx.getCalculatedHours({status:'당일취소',hours:2}),0);
assert.equal(ctx.getCalculatedHours({status:'결석예고 · 실제 대체수업',hours:2}),2);


assert.equal(ctx.getCalculatedHours({status:'보충',hours:0.5}),0.5);
assert.equal(ctx.getCalculatedHours({status:'프리',hours:0.25}),0.25);
// A credited replacement must open under the makeup card and remain outside group regular lessons.
const replacement = {status:'결석예고 · 실제 대체수업', hours:2, className:'개별정규'};
assert.equal(ctx.getHoursStatGroup(replacement), 'makeup');
assert.equal(ctx.getStudentLessonStatusKind(replacement), 'supplement');
assert.equal(ctx.getStudentLessonStatusKind({status:'결석예고'}), 'absent');
assert.equal(ctx.getHoursStatGroup({status:'직보', className:'개별정규'}), 'makeup');
for (const status of ['당취', '당일 취소']) {
  assert.equal(ctx.getHoursStatGroup({status}), 'cancel');
  assert.equal(ctx.getCalculatedHours({status,hours:2}), 0);
}
console.log('Intranet absence/replacement hours: 13 checks passed');
