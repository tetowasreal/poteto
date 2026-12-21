import { type ButtonInteraction, type ChatInputCommandInteraction, escapeMarkdown } from 'discord.js';
import type { Category, Todo } from '../db.js';
import { InputError, MINUTE, formatDue, kst, parseBriefing, parseDue, parseOffsets } from '../time.js';
import { helpView, notice, settingsView, todayView, todoDone, todoList, todoSaved, weekView } from '../views.js';
import { type Context, pick, required } from './context.js';

type Handler = (i: ChatInputCommandInteraction, ctx: Context) => Promise<unknown>;

const SNOOZE_MINUTES = 60;

const chosenTodo = (i: ChatInputCommandInteraction, { store }: Context): Todo =>
  pick(store.openTodos(i.user.id), i.options.getString('일정', true), '일정');

export const plannerCommands: Record<string, Handler> = {
  추가: (i, { store, now }) => {
    const at = now();
    const todo = store.addTodo(i.user.id, {
      title: required(i.options.getString('제목', true), '제목'),
      category: i.options.getString('분류', true) as Category,
      dueAt: parseDue(i.options.getString('마감', true), at),
      memo: i.options.getString('메모')?.trim() || null,
      weekly: i.options.getBoolean('반복') ?? false,
    }, at);
    return i.reply(todoSaved('🆕 일정을 등록했어요', todo, store.findUser(i.user.id)!, at));
  },

  목록: (i, { store, now }) => {
    const category = i.options.getString('분류') as Category | null;
    return i.reply(todoList(store.openTodos(i.user.id, category), category, now()));
  },

  오늘: (i, { store, now }) => i.reply(todayView(store.openTodos(i.user.id), now())),

  이번주: (i, { store, now }) => i.reply(weekView(store.openTodos(i.user.id), now())),

  완료: (i, ctx) => {
    const todo = chosenTodo(i, ctx);
    ctx.store.completeTodo(i.user.id, todo.id, ctx.now());
    return i.reply(todoDone(todo, ctx.now()));
  },

  수정: (i, ctx) => {
    const { store, now } = ctx;
    const at = now();
    const todo = chosenTodo(i, ctx);
    const title = i.options.getString('제목');
    const category = i.options.getString('분류') as Category | null;
    const due = i.options.getString('마감');
    const memo = i.options.getString('메모');
    const weekly = i.options.getBoolean('반복');
    if (title === null && category === null && due === null && memo === null && weekly === null) {
      throw new InputError('무엇을 고칠지 함께 입력해 주세요. 제목, 분류, 마감, 메모, 반복을 바꿀 수 있어요.');
    }
    store.updateTodo(i.user.id, todo.id, {
      title: title === null ? todo.title : required(title, '제목'),
      category: category ?? todo.category,
      dueAt: due === null ? todo.dueAt : parseDue(due, at),
      memo: memo === null ? todo.memo : memo.trim() === '-' ? null : memo.trim() || null,
      weekly: weekly ?? todo.weekly,
    }, at);
    return i.reply(todoSaved('✏️ 일정을 고쳤어요', store.findTodo(i.user.id, todo.id)!, store.findUser(i.user.id)!, at));
  },

  삭제: (i, ctx) => {
    const todo = chosenTodo(i, ctx);
    ctx.store.deleteTodo(i.user.id, todo.id);
    const repeat = todo.weekly ? '\n매주 반복도 함께 멈췄어요.' : '';
    return i.reply(notice('🗑️ 일정을 지웠어요', `${escapeMarkdown(todo.title)} · ${formatDue(todo.dueAt, ctx.now())}${repeat}`, 'muted'));
  },

  설정: (i, { store, now }) => {
    const id = i.user.id;
    const offsetsInput = i.options.getString('알림');
    const briefingInput = i.options.getString('브리핑');
    // 둘 중 하나라도 잘못 썼으면 아무것도 바꾸지 않도록 먼저 모두 해석한다.
    const offsets = offsetsInput === null ? undefined : parseOffsets(offsetsInput);
    const briefing = briefingInput === null ? undefined : parseBriefing(briefingInput);
    if (offsets) store.setOffsets(id, offsets, now());
    if (briefing !== undefined) {
      store.setBriefing(id, briefing);
      skipPassedBriefing(id, briefing, { store, now });
    }
    const changed = offsets !== undefined || briefing !== undefined;
    return i.reply(settingsView(store.findUser(id)!, changed ? '⚙️ 설정을 바꿨어요' : undefined));
  },

  도움말: (i) => i.reply(helpView()),
};

/** 오늘 브리핑 시각이 이미 지났으면 내일부터 보내고, 아직이면 오늘도 보낸다. */
export function skipPassedBriefing(userId: string, briefing: string | null, { store, now }: Pick<Context, 'store' | 'now'>) {
  const local = kst(now());
  const passed = briefing !== null && briefing <= local.toFormat('HH:mm');
  store.setBriefedOn(userId, passed ? local.toISODate() : null);
}

export async function todoButton(i: ButtonInteraction, action: string, id: number, { store, now }: Context) {
  const at = now();
  const todo = store.findTodo(i.user.id, id);
  if (!todo) return i.update({ ...notice('이미 지운 일정이에요', undefined, 'muted'), content: '' });
  if (todo.doneAt) return i.update({ ...notice('이미 완료한 일정이에요', escapeMarkdown(todo.title), 'muted'), content: '' });

  if (action === 'done') {
    store.completeTodo(i.user.id, id, at);
    return i.update({ ...todoDone(todo, at), content: '' });
  }

  const until = at + SNOOZE_MINUTES * MINUTE;
  if (todo.dueAt > at && todo.dueAt <= until) {
    return i.reply(notice('미룰 수 없어요', `마감이 1시간도 남지 않았어요. (${formatDue(todo.dueAt, at)})`, 'urgent'));
  }
  store.snoozeTodo(i.user.id, id, until);
  return i.update({
    ...notice('⏳ 알림을 미뤘어요', `**${escapeMarkdown(todo.title)}**\n${kst(until).toFormat('HH:mm')}에 다시 알려드릴게요. 마감은 ${formatDue(todo.dueAt, at)} 그대로예요.`),
    content: '',
  });
}
