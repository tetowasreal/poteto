import { DateTime } from 'luxon';

export const ZONE = 'Asia/Seoul';
export const MINUTE = 60_000;
export const SNOOZE_MINUTES = 60;
const MONTH = 30 * 1440; // 분

const WEEKDAYS = '월화수목금토일';
const weekdayOf = (dt: DateTime) => WEEKDAYS[dt.weekday - 1];

/** 사용자에게 그대로 보여줄 수 있는 오류 */
export class InputError extends Error {}

export const kst = (ms: number) => DateTime.fromMillis(ms, { zone: ZONE });

// ── 표시 ────────────────────────────────────────────────

/** 12/24(목) 18:00. 올해가 아니면 연도도 붙인다. */
export function formatDue(ms: number, now: number): string {
  const dt = kst(ms);
  const year = dt.year === kst(now).year ? '' : `${dt.year}/`;
  return `${year}${dt.toFormat('M/d')}(${weekdayOf(dt)}) ${dt.toFormat('HH:mm')}`;
}

export function formatDay(dt: DateTime): string {
  return `${dt.toFormat('M/d')}(${weekdayOf(dt)})`;
}

/** 시각이 아니라 달력 날짜 차이로 센다. */
export function dDay(ms: number, now: number): string {
  const days = Math.round(kst(ms).startOf('day').diff(kst(now).startOf('day'), 'days').days);
  if (days === 0) return 'D-DAY';
  return days > 0 ? `D-${days}` : `D+${-days}`;
}

export function formatDuration(minutes: number): string {
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  const parts = [d && `${d}일`, h && `${h}시간`, m && `${m}분`].filter(Boolean);
  return parts.join(' ') || '0분';
}

/** 설정한 알림 시점. 30일은 1달로 센다. */
export function formatOffset(minutes: number): string {
  return minutes % MONTH === 0 ? `${minutes / MONTH}달` : formatDuration(minutes);
}

/** 미루면 1시간 뒤에 다시 알리므로, 그 전에 마감이 오면 미룰 수 없다. 이미 지난 마감은 미뤄도 된다. */
export const canSnooze = (dueAt: number, now: number) => dueAt <= now || dueAt > now + SNOOZE_MINUTES * MINUTE;

export function remaining(ms: number, now: number): string {
  // 1분 주기로 확인하느라 생기는 몇 초의 오차로 '2일 23시간 59분'이 되지 않도록 반올림한다.
  const minutes = Math.round((ms - now) / MINUTE);
  if (minutes === 0) return '지금 마감이에요';
  return minutes > 0 ? `${formatDuration(minutes)} 남았어요` : `마감이 ${formatDuration(-minutes)} 지났어요`;
}

// ── 입력 해석 ───────────────────────────────────────────

interface Clock {
  hour: number;
  minute: number;
}

const CLOCK = /(?:(오전|오후|아침|저녁)\s*)?(?:(\d{1,2}):(\d{2})(?!\d)|(\d{1,2})\s*시(?!간)(?:\s*(\d{1,2})\s*분|\s*(반))?)|정오/;

function readClock(m: RegExpMatchArray, guessAfternoon: boolean): Clock {
  if (m[0] === '정오') return { hour: 12, minute: 0 };
  const half = m[1];
  const digits = (m[2] ?? m[4])!;
  let hour = Number(digits);
  const minute = m[6] ? 30 : Number(m[3] ?? m[5] ?? 0);

  if (half) {
    if (hour < 1 || hour > 12) throw new InputError(`'${m[0]}'은(는) 올바른 시각이 아니에요.`);
    hour = (hour % 12) + (half === '오후' || half === '저녁' ? 12 : 0);
  } else if (guessAfternoon && digits.length === 1 && hour >= 1 && hour <= 6) {
    // 업무 마감을 '3시'라고 하면 보통 오후 3시다. 새벽이면 '오전 3시'나 '03:00'으로 쓴다.
    hour += 12;
  }
  if (minute > 59 || hour > 24 || (hour === 24 && minute > 0)) {
    throw new InputError(`'${m[0]}'은(는) 올바른 시각이 아니에요.`);
  }
  return { hour, minute };
}

function makeDate(year: number, month: number, day: number): DateTime {
  const dt = DateTime.fromObject({ year, month, day }, { zone: ZONE });
  if (!dt.isValid) throw new InputError(`${month}월 ${day}일은 없는 날짜예요.`);
  return dt;
}

function readDate(text: string, now: DateTime): DateTime | null {
  const today = now.startOf('day');
  let m: RegExpMatchArray | null;

  if (text === '' || text === '오늘') return today;
  if (text === '내일') return today.plus({ days: 1 });
  if (text === '모레') return today.plus({ days: 2 });

  if ((m = text.match(/^(\d{1,3})\s*(일|주)\s*(?:뒤|후)$/))) {
    return today.plus(m[2] === '일' ? { days: Number(m[1]) } : { weeks: Number(m[1]) });
  }
  if ((m = text.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[일.]?$/))) {
    return makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if ((m = text.match(/^(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[일.]?$/))) {
    const dt = makeDate(now.year, Number(m[1]), Number(m[2]));
    // 12월에 '1/5'라고 쓰면 내년이다. 며칠 전 날짜는 오타일 가능성이 커서 넘기지 않는다.
    return dt < today.minus({ days: 30 }) ? makeDate(now.year + 1, Number(m[1]), Number(m[2])) : dt;
  }
  if ((m = text.match(/^(\d{1,2})\s*일$/))) {
    const day = Number(m[1]);
    const base = day < now.day ? today.startOf('month').plus({ months: 1 }) : today;
    return makeDate(base.year, base.month, day);
  }
  if ((m = text.match(/^(?:(이번|다음|다다음)\s*주\s*([월화수목금토일])(?:요일)?|([월화수목금토일])요일)$/))) {
    const weekday = WEEKDAYS.indexOf((m[2] ?? m[3])!) + 1;
    if (m[3]) return today.plus({ days: (weekday - today.weekday + 7) % 7 });
    const weeks = { 이번: 0, 다음: 1, 다다음: 2 }[m[1] as '이번' | '다음' | '다다음'];
    return today.startOf('week').plus({ weeks, days: weekday - 1 });
  }
  return null;
}

/** '12/24 18:00', '내일 오후 3시', '다음주 월요일' 같은 입력을 시각(ms)으로 바꾼다. */
export function parseDue(input: string, nowMs: number): number {
  const now = kst(nowMs);
  const text = input
    .trim()
    .replace(/\s*\([월화수목금토일]\)\s*/, ' ')
    .replace(/\s*까지$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const unknown = new InputError(
    `'${input.slice(0, 50)}'을(를) 날짜로 알아듣지 못했어요. \`12/24 18:00\`, \`내일 오후 3시\`, \`다음주 월요일 9시\`, \`3일 뒤\`처럼 써 주세요.`,
  );
  if (!text) throw unknown;

  let due: DateTime;
  const relative = text.match(/^(\d{1,4})\s*(분|시간)\s*(?:뒤|후)$/);
  if (relative) {
    due = now.plus(relative[2] === '분' ? { minutes: Number(relative[1]) } : { hours: Number(relative[1]) }).startOf('minute');
  } else {
    const m = text.match(CLOCK);
    const dateText = m ? text.replace(m[0], ' ').replace(/\s+/g, ' ').trim() : text;
    const date = readDate(dateText, now);
    if (!date) throw unknown;
    const clock = m ? readClock(m, true) : { hour: 23, minute: 59 };
    due = date.plus({ hours: clock.hour, minutes: clock.minute });
    // 금요일 저녁에 '금요일 17시'라고 쓰면 오늘이 아니라 다음 주 금요일이다.
    if (due.toMillis() <= nowMs && /^[월화수목금토일]요일$/.test(dateText)) due = due.plus({ weeks: 1 });
  }

  if (due.toMillis() <= nowMs) {
    throw new InputError(`${formatDue(due.toMillis(), nowMs)}은(는) 이미 지난 시각이에요.`);
  }
  if (due > now.plus({ years: 3 })) throw new InputError('마감은 3년 안의 날짜로 정해 주세요.');
  return due.toMillis();
}

const isOff = (input: string) => /^(끄기|끔|off|없음)$/i.test(input.trim());

/** '1달, 하루, 1시간' -> [43200, 1440, 60] */
export function parseOffsets(input: string): number[] {
  if (isOff(input)) return [];
  const text = input.replace(/한\s*달/g, '1달').replace(/하루/g, '1일');
  const pattern = /(\d{1,6})\s*(달|개월|주|일|시간|분)(?:\s*전)?/g;
  const found = [...text.matchAll(pattern)];
  if (!found.length || text.replace(pattern, '').replace(/[,\s]/g, '')) {
    throw new InputError('알림 시점은 `1달, 하루, 1시간, 30분, 1분`처럼 쉼표로 나눠 써 주세요. 끄려면 `끄기`라고 써 주세요.');
  }
  const unit = { 달: MONTH, 개월: MONTH, 주: 7 * 1440, 일: 1440, 시간: 60, 분: 1 };
  const offsets = [...new Set(found.map((m) => Number(m[1]) * unit[m[2] as keyof typeof unit]))].sort((a, b) => b - a);
  if (offsets.some((o) => o < 1 || o > 12 * MONTH)) throw new InputError('알림 시점은 1분 전부터 12달 전까지 정할 수 있어요.');
  if (offsets.length > 10) throw new InputError('알림 시점은 10개까지 정할 수 있어요.');
  return offsets;
}

/** '07:30', '오전 7시 반' -> '07:30', '끄기' -> null */
export function parseBriefing(input: string): string | null {
  if (isOff(input)) return null;
  const text = input.trim();
  const m = text.match(CLOCK);
  if (!m || m[0] !== text) {
    throw new InputError('브리핑 시간은 `07:30`이나 `오전 7시 반`처럼 써 주세요. 끄려면 `끄기`라고 써 주세요.');
  }
  const { hour, minute } = readClock(m, false);
  return `${String(hour % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// ── 알림 시점 계산 ──────────────────────────────────────

/** 지금 보내야 하는 알림 시점들. from 이전에 지나간 시점은 제외한다. */
export function offsetsToSend(dueAt: number, offsets: number[], from: number, now: number, sent: Set<number>): number[] {
  return offsets.filter((o) => {
    const at = dueAt - o * MINUTE;
    return at > from && at <= now && !sent.has(o);
  });
}

/** 다음 회차 마감. 봇이 오래 꺼져 있었다면 지나간 주는 건너뛴다. */
export function nextWeekly(dueAt: number, now: number): number {
  let next = kst(dueAt);
  do next = next.plus({ weeks: 1 });
  while (next.toMillis() <= now);
  return next.toMillis();
}
