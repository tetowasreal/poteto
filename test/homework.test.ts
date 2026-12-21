import assert from 'node:assert/strict';
import { test } from 'node:test';
import { World } from './helpers.js';

const T = '10';

async function classroom() {
  const w = new World('2026-12-21T10:00');
  await w.run(T, '설정', { 브리핑: '끄기' });
  const code = (await w.run(T, '과제 학생')).match(/\*\*([A-Z2-9]{6})\*\*/)![1]!;
  await w.run('21', '참여', { 코드: code.toLowerCase(), 이름: '가영' });
  await w.run('22', '참여', { 코드: code, 이름: '나준' });
  w.dms = [];
  return { w, code };
}

test('과제를 내면 안내하고, 제출하지 않은 학생에게만 다시 알린다', async () => {
  const { w, code } = await classroom();
  assert.match(await w.run(T, '과제 등록', { 제목: '독후감', 마감: '12/25 18:00' }), /학생 2명에게/);
  const announced = await w.tick();
  assert.deepEqual(announced.map((d) => d.to), ['21', '22']);
  assert.match(announced[1]!.text, /<@22>/);
  assert.match(await w.press('21', 'hw:submit:1'), /제출을 기록/);

  const log = await w.advanceTo('2026-12-23T00:00');
  assert.deepEqual(log.map(([t, d]) => [t, d.to]), [['12-22 18:00', '22']]);

  // 늦게 참여한 학생에게도 진행 중인 과제가 안내된다.
  await w.run('23', '참여', { 코드: code, 이름: '다온' });
  assert.match((await w.tick())[0]!.text, /새 과제: 독후감/);

  const status = await w.run(T, '과제 현황', { 과제: '독후감' });
  assert.match(status, /1\/3/);
  assert.match(status, /미제출 2명\*\*\n▫️ 나준\n▫️ 다온/);
  w.dms = [];
  assert.match(await w.press(T, 'hw:remind:1'), /2명에게 보냈어요/);
  assert.deepEqual(w.dms.map((d) => d.to), ['22', '23']);

  const end = (await w.advanceTo('2026-12-26T00:00')).filter(([, d]) => d.to === T);
  assert.equal(end.length, 1);
  assert.equal(end[0]![0], '12-25 18:00');
  assert.match(end[0]![1].text, /마감 결과 1\/3/);
  assert.match(await w.press('22', 'hw:submit:1'), /마감 뒤 제출/);
  assert.match(await w.run(T, '과제 현황', { 과제: '#1' }), /나준 .*\(늦음\)/);
});

test('권한이 없는 사람은 과제를 다룰 수 없다', async () => {
  const { w } = await classroom();
  await w.run(T, '과제 등록', { 제목: '독후감', 마감: '12/25 18:00' });
  assert.match(await w.press('99', 'hw:submit:1'), /명단에 없어서/);
  assert.match(await w.press('21', 'hw:remind:1'), /선생님만/);
  assert.match(await w.run('21', '과제 삭제', { 과제: '#1' }), /찾지 못했어요/);
  assert.match(await w.run('99', '참여', { 코드: 'XXXXXX', 이름: '라' }), /맞지 않아요/);
  assert.equal(w.store.submissions(1).size, 0);
});

test('내보낸 학생과 지운 과제는 더 알리지 않는다', async () => {
  const { w } = await classroom();
  await w.run(T, '과제 등록', { 제목: '독후감', 마감: '12/25 18:00' });
  assert.match(await w.run(T, '과제 내보내기', { 학생: '22' }), /나준/);
  assert.deepEqual((await w.tick()).map((d) => d.to), ['21']);
  await w.run(T, '과제 삭제', { 과제: '독후감' });
  assert.deepEqual(await w.advanceTo('2026-12-26T00:00'), []);
  assert.match(await w.press('21', 'hw:submit:1'), /지운 과제/);
});

test('DM을 막은 학생이 있어도 나머지는 받고, 선생님에게 알려준다', async () => {
  const { w } = await classroom();
  await w.run(T, '과제 등록', { 제목: '독후감', 마감: '12/25 18:00' });
  w.dmError.set('21', { status: 403, code: 50007 });
  assert.deepEqual((await w.tick()).map((d) => d.to), ['22']);
  assert.match(await w.press(T, 'hw:remind:1'), /1명에게 보냈어요[\s\S]*가영/);
});
