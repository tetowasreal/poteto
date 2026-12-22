import type { AutocompleteInteraction, ButtonInteraction, ChatInputCommandInteraction, Interaction } from 'discord.js';
import { InputError, dDay, formatDue, kst, parseDue } from '../time.js';
import { notice } from '../views.js';
import type { Context } from './context.js';
import { homeworkButton, homeworkCommand, joinCommand } from './homework.js';
import { plannerCommands, skipPassedBriefing, todoButton } from './planner.js';

/** 명령어 처리부: 디스코드에서 온 명령어, 버튼, 자동완성을 담당 함수로 넘긴다. */
export async function handleInteraction(i: Interaction, ctx: Context) {
  try {
    if (i.isAutocomplete()) await autocomplete(i, ctx);
    else if (i.isChatInputCommand()) await command(i, ctx);
    else if (i.isButton()) await button(i, ctx);
  } catch (error) {
    await replyError(i, error);
  }
}

async function replyError(i: Interaction, error: unknown) {
  const known = error instanceof InputError;
  if (!known) console.error('명령 처리 중 오류:', error);
  if (i.isAutocomplete() || !i.isRepliable()) return;
  const reply = known
    ? notice('확인해 주세요', error.message, 'urgent')
    : notice('문제가 생겼어요', '잠시 뒤 다시 시도해 주세요.', 'urgent');
  await (i.deferred || i.replied ? i.followUp(reply) : i.reply(reply)).catch((e) => console.error('오류 안내 실패:', e));
}

async function command(i: ChatInputCommandInteraction, ctx: Context) {
  const { store, notifier } = ctx;
  if (i.commandName === '참여') {
    await joinCommand(i, ctx);
    return checkReachable();
  }

  const isNew = !store.findUser(i.user.id);
  const user = store.ensureUser(i.user.id);
  if (isNew) skipPassedBriefing(user.id, user.briefing, ctx);

  // 처음 쓴 명령어가 입력 오류로 끝나도 연결 확인은 해야 한다. 다음부터는 처음 쓰는 사람이 아니기 때문이다.
  try {
    if (i.commandName === '과제') await homeworkCommand(i, ctx);
    else {
      const handler = plannerCommands[i.commandName];
      if (!handler) throw new InputError('지금은 쓸 수 없는 명령어예요. 디스코드를 껐다 켠 뒤 `/도움말`을 확인해 주세요.');
      await handler(i, ctx);
    }
  } catch (error) {
    if (!isNew) throw error;
    await replyError(i, error);
  }
  if (isNew) await checkReachable();

  // 명령어 응답은 되는데 봇이 먼저 보내는 DM은 막힌 경우가 있다. 마감을 놓치기 전에 처음 쓸 때 확인한다.
  async function checkReachable() {
    const result = await notifier.send(i.user.id, notice('👋 알림 연결 확인', '앞으로 알림은 이렇게 개인 메시지로 와요. 사용법은 `/도움말`에서 볼 수 있어요.'));
    if (result === 'sent') return;
    const warning = notice(
      '⚠️ 알림을 보낼 수 없어요',
      '명령어는 쓸 수 있지만 봇이 먼저 메시지를 보내지 못해서 마감 알림이 오지 않아요. 봇을 차단하지 않았는지 확인하고, 봇과 같은 서버에 들어가서 서버의 개인정보 설정에서 다이렉트 메시지를 허용해 주세요.',
      'urgent',
    );
    await (i.deferred || i.replied ? i.followUp(warning) : i.reply(warning));
  }
}

async function button(i: ButtonInteraction, ctx: Context) {
  const [area, action, id] = i.customId.split(':');
  if (area === 'todo') await todoButton(i, action!, Number(id), ctx);
  else if (area === 'hw') await homeworkButton(i, action!, Number(id), ctx);
}

async function autocomplete(i: AutocompleteInteraction, { store, now }: Context) {
  const { name, value } = i.options.getFocused(true);
  const at = now();
  const text = value.trim();
  const choices: { name: string; value: string }[] = [];
  const add = (label: string, v: string) => choices.push({ name: label.length > 100 ? `${label.slice(0, 99)}…` : label, value: v });

  if (name === '마감') {
    // 입력이 어떤 날짜로 해석되는지 등록하기 전에 보여준다.
    for (const candidate of text ? [text] : ['오늘 17:00', '내일 17:00', '금요일 17:00', '다음주 월요일 9:00']) {
      try {
        const due = parseDue(candidate, at);
        const label = `${formatDue(due, at)} · ${dDay(due, at)}`;
        add(text ? label : `${candidate} → ${label}`, kst(due).toFormat('yyyy-MM-dd HH:mm'));
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
      }
    }
  } else if (name === '일정') {
    for (const t of store.openTodos(i.user.id)) {
      if (t.title.includes(text)) add(`${dDay(t.dueAt, at)} · ${t.title}`, `#${t.id}`);
    }
  } else if (name === '과제') {
    for (const a of store.assignments(i.user.id)) {
      if (a.title.includes(text)) add(`${dDay(a.dueAt, at)} · ${a.title}`, `#${a.id}`);
    }
  } else if (name === '학생') {
    for (const m of store.members(i.user.id)) if (m.name.includes(text)) add(m.name, m.studentId);
  }
  await i.respond(choices.slice(0, 25));
}
