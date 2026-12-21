import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown,
} from 'discord.js';
import type { Assignment, Category, Member, Todo, User } from './db.js';
import { MINUTE, dDay, formatDay, formatDue, formatDuration, kst, remaining } from './time.js';

/** 봇이 보내는 모든 메시지의 모양. 명령어 응답과 알림에 똑같이 쓴다. */
export interface Message {
  content?: string;
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
}

const COLOR = { normal: 0x4f7cff, urgent: 0xe5484d, done: 0x30a46c, muted: 0x8b8d98 };
const ICON: Record<Category, string> = { 수업: '📘', 평가: '📝', 행정: '🗂️', 상담: '💬', 기타: '📌' };

const button = (id: string, label: string, style: ButtonStyle) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const row = (...buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
const message = (embed: EmbedBuilder, ...components: ActionRowBuilder<ButtonBuilder>[]): Message => ({ embeds: [embed], components });

export function notice(title: string, body?: string, kind: keyof typeof COLOR = 'normal'): Message {
  const embed = new EmbedBuilder().setColor(COLOR[kind]).setTitle(title);
  if (body) embed.setDescription(body);
  return message(embed);
}

/** 임베드 길이 제한(4096자)을 넘으면 자르고, 몇 개가 빠졌는지 알려준다. */
function joinLines(lines: string[], isItem: (line: string) => boolean = () => true, limit = 3900, unit = '개'): string {
  let text = '';
  for (const [i, line] of lines.entries()) {
    if (text.length + line.length + 1 > limit) {
      return `${text}\n…외 ${lines.slice(i).filter(isItem).length}${unit}`;
    }
    text += (i ? '\n' : '') + line;
  }
  return text;
}

const todoTitle = (t: Todo) => `${ICON[t.category]} **${escapeMarkdown(t.title)}**${t.weekly ? ' 🔁' : ''}`;

function todoLine(t: Todo, now: number): string {
  const memo = t.memo ? `\n> ${escapeMarkdown(t.memo.replace(/\s+/g, ' ').slice(0, 80))}` : '';
  return `\`${dDay(t.dueAt, now)}\` ${todoTitle(t)} · ${formatDue(t.dueAt, now)}${memo}`;
}

function todoDetail(t: Todo, now: number): string {
  return [
    `${todoTitle(t)} (${t.category})`,
    `⏰ ${formatDue(t.dueAt, now)} · **${dDay(t.dueAt, now)}**`,
    ...(t.weekly ? ['🔁 매주 반복'] : []),
    ...(t.memo ? [`> ${escapeMarkdown(t.memo).replace(/\n/g, '\n> ')}`] : []),
  ].join('\n');
}

// ── 플래너 ──────────────────────────────────────────────

export function todoSaved(title: string, t: Todo, user: User, now: number): Message {
  const from = Math.max(now, t.alertFrom, user.alertFrom);
  const upcoming = user.offsets.map((o) => t.dueAt - o * MINUTE).filter((at) => at > from);
  const alerts = upcoming.length
    ? `🔔 알림 예정: ${upcoming.map((at) => formatDue(at, now)).join(', ')}`
    : '🔕 설정한 알림 시점이 이미 모두 지나서 이 일정은 알림이 가지 않아요. `/설정`에서 더 가까운 시점을 추가할 수 있어요.';
  return notice(title, `${todoDetail(t, now)}\n\n${alerts}`, 'done');
}

export function todoList(todos: Todo[], category: Category | null, now: number): Message {
  const title = category ? `${ICON[category]} 남은 ${category} 일정` : '📋 남은 일정';
  if (!todos.length) return notice(title, '남은 일정이 없어요. `/추가`로 등록해 보세요.');
  return notice(`${title} ${todos.length}개`, joinLines(todos.map((t) => todoLine(t, now))));
}

export function splitToday(todos: Todo[], now: number) {
  const start = kst(now).startOf('day').toMillis();
  const end = kst(now).endOf('day').toMillis();
  return {
    overdue: todos.filter((t) => t.dueAt < start),
    today: todos.filter((t) => t.dueAt >= start && t.dueAt <= end),
  };
}

export function todayView(todos: Todo[], now: number, title = '☀️ 오늘 할 일'): Message {
  const { overdue, today } = splitToday(todos, now);
  const lines = today.length ? today.map((t) => todoLine(t, now)) : ['오늘 마감인 일정이 없어요.'];
  if (overdue.length) lines.push('', '**⚠️ 마감이 지난 일정**', ...overdue.map((t) => todoLine(t, now)));
  return notice(`${title} · ${formatDay(kst(now))}`, joinLines(lines, (l) => l.startsWith('`')));
}

export function weekView(todos: Todo[], now: number): Message {
  const start = kst(now).startOf('week');
  const end = start.endOf('week');
  const lines: string[] = [];
  const before = todos.filter((t) => t.dueAt < start.toMillis());
  if (before.length) lines.push('**⚠️ 지난주까지 끝내지 못한 일정**', ...before.map((t) => todoLine(t, now)), '');
  for (let i = 0; i < 7; i++) {
    const day = start.plus({ days: i });
    const items = todos.filter((t) => kst(t.dueAt).hasSame(day, 'day'));
    if (items.length) lines.push(`**${formatDay(day)}**`, ...items.map((t) => todoLine(t, now)), '');
  }
  if (!lines.length) lines.push('이번 주에 남은 일정이 없어요.');
  return notice(`🗓️ 이번 주 일정 · ${formatDay(start)} ~ ${formatDay(end)}`, joinLines(lines, (l) => l.startsWith('`')));
}

export function todoDone(t: Todo, now: number): Message {
  const next = t.weekly ? '\n\n다음 주 일정은 이번 마감이 지나면 자동으로 만들어져요.' : '';
  return notice('✅ 완료했어요', `~~${escapeMarkdown(t.title)}~~ · ${formatDue(t.dueAt, now)}${next}`, 'done');
}

export function todoAlert(t: Todo, now: number): Message {
  const urgent = t.dueAt - now <= 180 * MINUTE;
  return {
    // 휴대폰 알림에는 임베드가 아니라 본문만 보이므로 핵심을 본문에 적는다.
    content: `🔔 ${escapeMarkdown(t.title)} · ${remaining(t.dueAt, now)}`,
    embeds: [new EmbedBuilder().setColor(urgent ? COLOR.urgent : COLOR.normal).setDescription(todoDetail(t, now))],
    components: [row(
      button(`todo:done:${t.id}`, '완료', ButtonStyle.Success),
      button(`todo:snooze:${t.id}`, '미루기 (1시간 뒤 다시 알림)', ButtonStyle.Secondary),
    )],
  };
}

export function settingsView(user: User, title = '⚙️ 알림 설정'): Message {
  const offsets = user.offsets.length ? user.offsets.map((o) => `${formatDuration(o)} 전`).join(', ') : '꺼짐';
  return notice(title, [
    `🔔 마감 알림: **${offsets}**`,
    `☀️ 아침 브리핑: **${user.briefing ?? '꺼짐'}**`,
    '',
    '바꾸려면 `/설정 알림:3일, 1일, 3시간` 또는 `/설정 브리핑:07:30`처럼 입력하세요.',
  ].join('\n'));
}

export const helpView = () => notice('📖 마감 알리미 사용법', [
  '**일정**',
  '`/추가` 일정 등록 (제목, 분류, 마감, 메모, 매주 반복)',
  '`/목록` 남은 일정을 마감이 가까운 순서로 보기',
  '`/오늘` `/이번주` 오늘 할 일, 이번 주 일정 보기',
  '`/완료` `/수정` `/삭제` 등록한 일정 관리',
  '`/설정` 알림 시점과 아침 브리핑 시간 바꾸기',
  '',
  '**학생 과제**',
  '`/과제 학생` 참여 코드와 참여한 학생 보기',
  '`/과제 등록` 과제를 내고 학생들에게 자동으로 안내하기',
  '`/과제 현황` 누가 제출했는지 보기',
  '`/과제 삭제` `/과제 내보내기` 과제나 학생 지우기',
  '`/참여` (학생용) 선생님께 받은 코드로 참여하기',
  '',
  '**마감 쓰는 법**',
  '`12/24 18:00` · `내일 오후 3시` · `금요일 17시` · `다음주 월요일 9시` · `3일 뒤`',
  '시각을 빼면 그날 23:59로 등록돼요.',
].join('\n'));

// ── 과제 ────────────────────────────────────────────────

const assignmentDetail = (a: Assignment, now: number) => [
  `**${escapeMarkdown(a.title)}**`,
  `⏰ ${formatDue(a.dueAt, now)} · **${dDay(a.dueAt, now)}**`,
  ...(a.memo ? [`> ${escapeMarkdown(a.memo).replace(/\n/g, '\n> ')}`] : []),
].join('\n');

export function assignmentSaved(a: Assignment, students: number, code: string, now: number): Message {
  const who = students
    ? `참여한 학생 ${students}명에게 1분 안에 안내가 가고, 마감 전에도 자동으로 다시 알려요.`
    : `아직 참여한 학생이 없어요. 학생들에게 참여 코드 **${code}**를 알려주고 봇에게 \`/참여\`를 입력하게 하세요. 참여하면 이 과제도 바로 안내돼요.`;
  return notice('📚 과제를 등록했어요', `${assignmentDetail(a, now)}\n\n${who}`, 'done');
}

export function assignmentNotice(a: Assignment, isNew: boolean, now: number): Message {
  const head = isNew ? '📚 새 과제' : '🔔 아직 제출하지 않은 과제';
  return {
    content: `${head}: ${escapeMarkdown(a.title)} · ${remaining(a.dueAt, now)}`,
    embeds: [new EmbedBuilder()
      .setColor(isNew ? COLOR.normal : COLOR.urgent)
      .setDescription(`${assignmentDetail(a, now)}\n\n<@${a.teacherId}> 선생님 과제예요. 제출한 뒤에 아래 버튼을 눌러 주세요.`)],
    components: [row(button(`hw:submit:${a.id}`, '제출했어요', ButtonStyle.Success))],
  };
}

export function assignmentStatus(
  a: Assignment, members: Member[], submissions: Map<string, number>, now: number, title = '📊 제출 현황',
): Message {
  const done = members.filter((m) => submissions.has(m.studentId));
  const missing = members.filter((m) => !submissions.has(m.studentId));
  const name = (m: Member) => escapeMarkdown(m.name);
  const lines = [
    assignmentDetail(a, now),
    '',
    `**미제출 ${missing.length}명**`,
    joinLines(missing.map((m) => `▫️ ${name(m)}`), undefined, 1700, '명') || '없음',
    '',
    `**제출 ${done.length}명**`,
    joinLines(done.map((m) => {
      const at = submissions.get(m.studentId)!;
      return `✅ ${name(m)} · ${formatDue(at, now)}${at > a.dueAt ? ' (늦음)' : ''}`;
    }), undefined, 1200, '명') || '없음',
  ];
  const embed = new EmbedBuilder()
    .setColor(missing.length ? COLOR.normal : COLOR.done)
    .setTitle(`${title} ${done.length}/${members.length}`)
    .setDescription(lines.join('\n').slice(0, 4096))
    .setFooter({ text: '학생이 직접 누른 "제출했어요" 버튼 기준이에요.' });
  return missing.length
    ? message(embed, row(button(`hw:remind:${a.id}`, '미제출 학생에게 지금 알리기', ButtonStyle.Primary)))
    : message(embed);
}

export function classView(code: string, members: Member[]): Message {
  return notice(`👥 참여한 학생 ${members.length}명`, [
    `참여 코드: **${code}**`,
    `학생이 이 봇을 자기 계정에 추가한 뒤, 봇과의 개인 메시지에서 \`/참여 코드:${code} 이름:홍길동\`을 입력하면 돼요.`,
    '',
    joinLines(members.map((m) => `• ${escapeMarkdown(m.name)}`), undefined, 3500, '명') || '아직 참여한 학생이 없어요.',
  ].join('\n'));
}
