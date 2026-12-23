import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InputError, dDay, kst, nextWeekly, parseBriefing, parseDue, parseOffsets, remaining } from '../src/time.js';
import { at } from './helpers.js';

const NOW = at('2026-12-21T10:00'); // 월요일
const due = (s: string, now = NOW) => kst(parseDue(s, now)).toFormat('yyyy-MM-dd HH:mm');

test('마감 입력을 해석한다', () => {
  const cases: Record<string, string> = {
    '2026-12-24 18:00': '2026-12-24 18:00',
    '2026-12-24 03:00': '2026-12-24 03:00',
    '12/24 18:00': '2026-12-24 18:00',
    '12.24. 18:00': '2026-12-24 18:00',
    '12월 24일 오후 6시 30분': '2026-12-24 18:30',
    '12월 24일(목) 18시까지': '2026-12-24 18:00',
    '24일 9시 반': '2026-12-24 09:30',
    '5일': '2027-01-05 23:59',
    '1/5 9시': '2027-01-05 09:00',
    '2027년 3월 2일': '2027-03-02 23:59',
    '오늘 18:00': '2026-12-21 18:00',
    '3시': '2026-12-21 15:00',
    '3:30': '2026-12-21 15:30',
    '내일 오전 3시': '2026-12-22 03:00',
    '내일 정오': '2026-12-22 12:00',
    '내일 오후 12시': '2026-12-22 12:00',
    '내일 오전 12시': '2026-12-22 00:00',
    '내일 24시': '2026-12-23 00:00',
    '모레': '2026-12-23 23:59',
    '월요일 17시': '2026-12-21 17:00',
    '월요일 9시': '2026-12-28 09:00',
    '금요일 17시': '2026-12-25 17:00',
    '이번 주 금요일': '2026-12-25 23:59',
    '다음주 월요일 9시': '2026-12-28 09:00',
    '다음 주 월 9시': '2026-12-28 09:00',
    '다다음주 화요일': '2027-01-05 23:59',
    '3일 뒤 오후 2시': '2026-12-24 14:00',
    '2주 후': '2027-01-04 23:59',
    '2시간 뒤': '2026-12-21 12:00',
    '30분 뒤': '2026-12-21 10:30',
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(due(input), expected, input);
});

test('잘못된 마감은 거절한다', () => {
  for (const s of ['', '언젠가', '2/30', '13/1', '25:00', '오후 13시', '12:70', '오늘 9시', '어제', '12/20', '2020-01-01', '2040-01-01', '12/24 18:00 회의']) {
    assert.throws(() => due(s), InputError, s);
  }
});

test('한국 시간 자정 기준으로 D-Day를 센다', () => {
  assert.equal(dDay(at('2026-12-22T00:10'), at('2026-12-21T23:50')), 'D-1');
  assert.equal(dDay(at('2026-12-21T23:59'), at('2026-12-21T00:00')), 'D-DAY');
  assert.equal(dDay(at('2026-12-19T23:59'), at('2026-12-21T00:00')), 'D+2');
  assert.equal(remaining(NOW + 3 * 86400_000 - 4000, NOW), '3일 남았어요');
});

test('알림 시점과 브리핑 시간을 해석한다', () => {
  assert.deepEqual(parseOffsets('3시간 전, 1일, 3일 1일'), [4320, 1440, 180]);
  assert.deepEqual(parseOffsets('1달, 하루, 1시간, 30분, 1분'), [43200, 1440, 60, 30, 1]);
  assert.deepEqual(parseOffsets('한 달 전, 2개월, 1주 전'), [86400, 43200, 10080]);
  assert.deepEqual(parseOffsets('끄기'), []);
  for (const s of ['내일', '3', '3일, 아무때나', '0분', '13달']) assert.throws(() => parseOffsets(s), InputError, s);
  assert.equal(parseBriefing('7:30'), '07:30');
  assert.equal(parseBriefing('6시'), '06:00');
  assert.equal(parseBriefing('오전 7시 반'), '07:30');
  assert.equal(parseBriefing('끄기'), null);
  for (const s of ['아침', '25:00', '내일 7시']) assert.throws(() => parseBriefing(s), InputError, s);
});

test('반복 일정은 지나간 주를 건너뛴다', () => {
  assert.equal(nextWeekly(at('2026-12-21T09:00'), NOW), at('2026-12-28T09:00'));
  assert.equal(nextWeekly(at('2026-11-30T09:00'), NOW), at('2026-12-28T09:00'));
});
