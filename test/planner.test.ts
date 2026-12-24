import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { definitions } from '../src/commands/definitions.js';
import { Store } from '../src/db.js';
import { World, at } from './helpers.js';

const T = '10';
const OLD = '3일, 1일, 3시간';
const add = (w: World, title: string, due: string, extra = {}, user = T) =>
  w.run(user, '추가', { 제목: title, 분류: '행정', 마감: due, ...extra });

test('명령어 정의가 디스코드 규칙에 맞는다', () => {
  const json = definitions.map((d) => d.toJSON());
  assert.equal(json.length, 10);
  for (const c of json) assert.deepEqual(c.contexts, [1]);
});

test('3일, 1일, 3시간 전에 한 번씩 알리고 아침마다 브리핑한다', async () => {
  const w = new World('2026-12-21T10:00');
  await w.run(T, '설정', { 알림: OLD });
  const reply = await add(w, '공문 회신', '12/25 18:00', { 메모: '교육청' });
  assert.match(reply, /공문 회신/);
  assert.match(reply, /D-4/);
  assert.match(reply, /12\/22\(화\) 18:00, 12\/24\(목\) 18:00, 12\/25\(금\) 15:00/);
  assert.match(w.dms[0]!.text, /알림 연결 확인/);

  const log = await w.advanceTo('2026-12-26T00:00');
  const alerts = log.filter(([, d]) => d.text.startsWith('🔔'));
  assert.deepEqual(alerts.map(([t]) => t), ['12-22 18:00', '12-24 18:00', '12-25 15:00']);
  assert.match(alerts[0]![1].text, /공문 회신 · 3일 남았어요 <@10>/);
  assert.deepEqual(alerts[0]![1].buttons, ['todo:done:1', 'todo:snooze:1']);
  const briefings = log.filter(([, d]) => d.text.includes('브리핑'));
  assert.deepEqual(briefings.map(([t]) => t), ['12-22 07:30', '12-23 07:30', '12-24 07:30', '12-25 07:30']);
  assert.match(briefings[0]![1].text, /^<@10>\n[\s\S]*오늘 마감인 일정이 없어요/);
  assert.match(briefings[3]![1].text, /공문 회신/);
});

test('기본 설정은 1달, 하루, 1시간, 30분, 1분 전에 알린다', async () => {
  const w = new World('2026-12-01T10:00');
  const reply = await add(w, '기말고사', '2027-01-15 09:00', { 분류: '시험' });
  assert.match(reply, /12\/16\(수\) 09:00, 2027\/1\/14\(목\) 09:00, 2027\/1\/15\(금\) 08:00, 2027\/1\/15\(금\) 08:30, 2027\/1\/15\(금\) 08:59/);
  assert.match(await w.run(T, '설정', { 브리핑: '끄기' }), /1달 전, 1일 전, 1시간 전, 30분 전, 1분 전/);
  const log = [];
  for (const [from, to] of [['2026-12-16T08:58', '2026-12-16T09:05'], ['2027-01-14T08:58', '2027-01-14T09:05'], ['2027-01-15T07:58', '2027-01-15T09:10']] as const) {
    w.time = at(from);
    log.push(...(await w.advanceTo(to)));
  }
  assert.deepEqual(log.map(([t]) => t), ['12-16 09:00', '01-14 09:00', '01-15 08:00', '01-15 08:30', '01-15 08:59']);
  assert.match(log[4]![1].text, /기말고사 · 1분 남았어요/);
  // 1시간 안에 마감이면 미룰 수 없으니 미루기 버튼도 보이지 않는다.
  assert.deepEqual(log.map(([, d]) => d.buttons.length), [2, 2, 1, 1, 1]);
});

test('예전 DB를 열면 예전 기본 알림만 새 기본값으로 바꾸고, 일정은 그대로 둔다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deadline-bot-'));
  const path = join(dir, 'old.db');
  const db = new Database(path);
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, offsets TEXT NOT NULL DEFAULT '[4320,1440,180]', briefing TEXT DEFAULT '07:30',
      briefedOn TEXT, alertFrom INTEGER NOT NULL DEFAULT 0, classCode TEXT UNIQUE);
    INSERT INTO users (id) VALUES ('1');
    INSERT INTO users (id, offsets) VALUES ('2', '[1]');`);
  db.close();
  for (let i = 0; i < 2; i++) {
    const store = new Store(path);
    if (i === 0) store.addTodo('1', { title: '공문', category: '행정', dueAt: at('2030-01-01T09:00'), memo: null, weekly: false }, 0);
    assert.deepEqual(store.findUser('1')!.offsets, [43200, 1440, 60, 30, 1]);
    assert.ok(store.findUser('1')!.alertFrom > 0);
    assert.deepEqual(store.findUser('2')!.offsets, [1]);
    assert.deepEqual(store.ensureUser('3').offsets, [43200, 1440, 60, 30, 1]);
    assert.equal(store.openTodos('1').length, 1);
    store.close();
  }
  rmSync(dir, { recursive: true });
});

test('없어진 과제 기능의 버튼을 눌러도 안내한다', async () => {
  const w = new World('2026-12-21T10:00');
  assert.match(await w.press(T, 'hw:submit:1'), /쓸 수 없는 버튼/);
});

test('완료하면 알림이 멈춘다', async () => {
  const w = new World('2026-12-21T10:00');
  await w.run(T, '설정', { 알림: OLD });
  await add(w, '성적 입력', '12/24 18:00');
  await w.run(T, '설정', { 브리핑: '끄기' });
  await w.advanceTo('2026-12-23T18:00');
  assert.match(await w.press(T, 'todo:done:1'), /완료했어요/);
  assert.deepEqual(await w.advanceTo('2026-12-24T18:00'), []);
  assert.match(await w.run(T, '목록'), /남은 일정이 없어요/);
  assert.match(await w.press(T, 'todo:done:1'), /이미 완료/);
});

test('미루면 1시간 뒤 다시 알리고, 마감이 임박하면 미룰 수 없다', async () => {
  const w = new World('2026-12-24T10:00');
  await w.run(T, '설정', { 알림: OLD });
  await add(w, '상담', '18:00');
  await w.advanceTo('2026-12-24T15:10');
  assert.match(await w.press(T, 'todo:snooze:1'), /16:10에 다시/);
  assert.deepEqual((await w.advanceTo('2026-12-24T17:30')).map(([t]) => t), ['12-24 16:10']);
  assert.match(await w.press(T, 'todo:snooze:1'), /미룰 수 없어요/);
});

test('미뤄 둔 동안에는 다른 알림 시점이 와도 알리지 않고, 끝날 때 한 번만 알린다', async () => {
  const w = new World('2026-12-24T10:00');
  await w.run(T, '설정', { 알림: '3시간, 2시간', 브리핑: '끄기' });
  await add(w, '상담', '18:00');
  await w.advanceTo('2026-12-24T15:10');
  await w.press(T, 'todo:snooze:1');
  assert.deepEqual((await w.advanceTo('2026-12-24T17:30')).map(([t]) => t), ['12-24 16:10']);
  assert.deepEqual([...w.store.sentOffsets(1)].sort(), [120, 180]);
});

test('봇이 꺼져 있던 동안 밀린 알림은 한 번만 보낸다', async () => {
  const w = new World('2026-12-20T10:00');
  await w.run(T, '설정', { 알림: OLD });
  await add(w, '생기부', '12/24 18:00');
  await w.run(T, '설정', { 브리핑: '끄기' });
  w.time = at('2026-12-24T16:00');
  const dms = await w.tick();
  assert.equal(dms.length, 1);
  assert.match(dms[0]!.text, /2시간 남았어요/);
  assert.equal((await w.tick()).length, 0);
});

test('전송에 실패하면 다음 주기에 다시 보내고, 차단이면 그만둔다', async () => {
  const w = new World('2026-12-24T10:00');
  await w.run(T, '설정', { 알림: OLD });
  await add(w, '상담', '18:00');
  w.dmError.set(T, { status: 500, code: 0 });
  assert.equal((await w.advanceTo('2026-12-24T15:03')).length, 0);
  w.dmError.delete(T);
  assert.deepEqual((await w.advanceTo('2026-12-24T15:10')).map(([t]) => t), ['12-24 15:04']);

  const b = new World('2026-12-24T10:00');
  b.dmError.set(T, { status: 403, code: 50278 });
  assert.match(await add(b, '상담', '18:00'), /알림을 보낼 수 없어요/);
  await b.run(T, '설정', { 알림: OLD });
  await b.advanceTo('2026-12-24T15:01');
  assert.deepEqual([...b.store.sentOffsets(1)], [180]);
});

test('반복 일정은 완료 여부와 상관없이 다음 주에 한 번만 만들어진다', async () => {
  const w = new World('2026-12-21T10:00');
  await add(w, '주간 계획', '12/25 17:00', { 반복: true });
  await w.run(T, '완료', { 일정: '#1' });
  await w.advanceTo('2026-12-25T17:05');
  const open = w.store.openTodos(T);
  assert.deepEqual(open.map((t) => [t.dueAt, t.weekly]), [[at('2027-01-01T17:00'), true]]);
  await w.run(T, '삭제', { 일정: '주간 계획' });
  await w.advanceTo('2027-01-01T17:05');
  assert.equal(w.store.openTodos(T).length, 0);
});

test('마감을 고치면 알림을 다시 계산하고, 다른 값은 그대로 둔다', async () => {
  const w = new World('2026-12-21T10:00');
  await w.run(T, '설정', { 알림: OLD });
  await add(w, '공문', '12/22 18:00', { 메모: '중요' });
  await w.run(T, '설정', { 브리핑: '끄기' });
  await w.advanceTo('2026-12-22T15:00');
  const reply = await w.run(T, '수정', { 일정: '공문', 마감: '12/24 18:00' });
  assert.match(reply, /중요/);
  assert.deepEqual((await w.advanceTo('2026-12-25T00:00')).map(([t]) => t), ['12-23 18:00', '12-24 15:00']);
  assert.doesNotMatch(await w.run(T, '수정', { 일정: '공문', 메모: '-' }), /중요/);
  assert.match(await w.run(T, '수정', { 일정: '공문' }), /무엇을 고칠지/);
});

test('설정을 바꿔도 지나간 시점의 알림이 쏟아지지 않는다', async () => {
  const w = new World('2026-12-20T10:00');
  await add(w, '공문', '12/24 18:00');
  w.time = at('2026-12-21T10:00');
  assert.match(await w.run(T, '설정', { 알림: '7일, 5일, 1시간', 브리핑: '10:05' }), /7일 전, 5일 전, 1시간 전/);
  const log = await w.advanceTo('2026-12-21T12:00');
  assert.deepEqual(log.map(([t]) => t), ['12-21 10:05']);
  assert.match(await w.run(T, '설정', { 알림: '1일', 브리핑: '아무때나' }), /확인해 주세요/);
  assert.deepEqual(w.store.findUser(T)!.offsets, [10080, 7200, 60]);
});

test('목록, 오늘, 이번주가 알맞은 일정만 보여준다', async () => {
  const w = new World('2026-12-18T10:00'); // 금
  await add(w, '지난일', '12/19 9:00');
  w.time = at('2026-12-21T10:00');
  await add(w, '금요일일', '12/25 9:00');
  await add(w, '오늘일', '오늘 18:00', { 분류: '수업' });
  await add(w, '다음주일', '12/28 9:00');
  const list = await w.run(T, '목록');
  assert.ok(list.indexOf('지난일') < list.indexOf('오늘일') && list.indexOf('오늘일') < list.indexOf('금요일일'));
  assert.match(list, /D\+2/);
  const lesson = await w.run(T, '목록', { 분류: '수업' });
  assert.ok(lesson.includes('오늘일') && !lesson.includes('금요일일'));
  const today = await w.run(T, '오늘');
  assert.ok(today.includes('오늘일') && today.includes('지난일') && !today.includes('금요일일'));
  const week = await w.run(T, '이번주');
  assert.ok(week.includes('금요일일') && week.includes('지난일') && !week.includes('다음주일'));
});

test('일정이 아주 많아도 디스코드 길이 제한을 넘지 않는다', async () => {
  const w = new World('2026-12-21T10:00');
  for (let i = 0; i < 80; i++) await add(w, `${i}`.padEnd(100, '_'), '12/24 18:00', { 메모: '*'.repeat(500) });
  for (const c of ['목록', '이번주']) assert.match(await w.run(T, c), /…외 \d+개/);
  assert.equal((await w.complete(T, '완료', '일정', '')).length, 25);
});

test('다른 사람의 일정은 보거나 건드릴 수 없다', async () => {
  const w = new World('2026-12-21T10:00');
  await add(w, '비밀', '12/24 18:00');
  assert.doesNotMatch(await w.run('20', '목록'), /비밀/);
  assert.match(await w.run('20', '완료', { 일정: '#1' }), /찾지 못했어요/);
  assert.match(await w.press('20', 'todo:done:1'), /이미 지운/);
  assert.equal(w.store.findTodo(T, 1)!.doneAt, null);
});

test('마감을 입력하는 동안 해석 결과를 보여준다', async () => {
  const w = new World('2026-12-21T10:00');
  assert.deepEqual(await w.complete(T, '추가', '마감', '내일 3시'), [{ name: '12/22(화) 15:00 · D-1', value: '2026-12-22 15:00' }]);
  assert.deepEqual(await w.complete(T, '추가', '마감', '글쎄'), []);
  assert.equal((await w.complete(T, '추가', '마감', '')).length, 4);
});

test('모든 명령어에 응답한다', async () => {
  const w = new World('2026-12-21T10:00');
  for (const c of ['도움말', '설정', '오늘', '이번주', '목록']) assert.ok(await w.run(T, c), c);
});

test('처음 쓴 명령어가 입력 오류로 끝나도 알림 연결을 확인한다', async () => {
  const w = new World('2026-12-21T10:00');
  assert.match(await add(w, '공문', '언젠가'), /확인해 주세요/);
  assert.match(w.dms[0]!.text, /알림 연결 확인/);

  const b = new World('2026-12-21T10:00');
  b.dmError.set(T, { status: 403, code: 50278 });
  const reply = await add(b, '공문', '언젠가');
  assert.match(reply, /확인해 주세요[\s\S]*알림을 보낼 수 없어요/);
});

test('없는 명령어와 빈 입력에도 안내한다', async () => {
  const w = new World('2026-12-21T10:00');
  await add(w, '공문', '12/24 18:00');
  assert.match(await w.run(T, '없는명령'), /쓸 수 없는 명령어/);
  assert.match(await w.run(T, '삭제', { 일정: '  ' }), /목록에서 골라/);
  assert.equal(w.store.openTodos(T).length, 1);
});
