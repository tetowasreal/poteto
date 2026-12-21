import { type ButtonInteraction, type ChatInputCommandInteraction, escapeMarkdown } from 'discord.js';
import { InputError, formatDue, parseDue } from '../time.js';
import { assignmentNotice, assignmentSaved, assignmentStatus, classView, notice } from '../views.js';
import { type Context, pick, required } from './context.js';

export async function homeworkCommand(i: ChatInputCommandInteraction, { store, now }: Context) {
  const teacherId = i.user.id;
  const at = now();
  const chosen = () => pick(store.assignments(teacherId), i.options.getString('과제', true), '과제');

  switch (i.options.getSubcommand()) {
    case '등록': {
      const assignment = store.addAssignment(teacherId, {
        title: required(i.options.getString('제목', true), '제목'),
        dueAt: parseDue(i.options.getString('마감', true), at),
        memo: i.options.getString('메모')?.trim() || null,
      }, at);
      // 실제 안내는 스케줄러가 보낸다. 실패하면 다시 시도하고, 나중에 참여한 학생에게도 가기 때문이다.
      return i.reply(assignmentSaved(assignment, store.members(teacherId).length, store.classCode(teacherId), at));
    }
    case '현황': {
      const a = chosen();
      return i.reply(assignmentStatus(a, store.members(teacherId), store.submissions(a.id), at));
    }
    case '삭제': {
      const a = chosen();
      store.deleteAssignment(teacherId, a.id);
      return i.reply(notice('🗑️ 과제를 지웠어요', `${escapeMarkdown(a.title)} · ${formatDue(a.dueAt, at)}`, 'muted'));
    }
    case '학생':
      return i.reply(classView(store.classCode(teacherId), store.members(teacherId)));
    case '내보내기': {
      const input = i.options.getString('학생', true);
      const members = store.members(teacherId);
      const byName = members.filter((m) => m.name === input.trim());
      const member = members.find((m) => m.studentId === input) ?? (byName.length === 1 ? byName[0] : undefined);
      if (!member) throw new InputError('그런 학생을 찾지 못했어요. 입력할 때 뜨는 목록에서 골라 주세요.');
      store.removeMember(teacherId, member.studentId);
      return i.reply(notice('👋 명단에서 뺐어요', `${escapeMarkdown(member.name)} 학생에게는 이제 과제 알림이 가지 않아요.`, 'muted'));
    }
  }
}

export async function joinCommand(i: ChatInputCommandInteraction, { store, now }: Context) {
  const teacher = store.teacherByCode(i.options.getString('코드', true).trim().toUpperCase());
  if (!teacher) throw new InputError('참여 코드가 맞지 않아요. 선생님께 받은 6자리 코드를 다시 확인해 주세요.');
  const name = required(i.options.getString('이름', true), '이름');
  store.joinClass(teacher.id, i.user.id, name, now());
  return i.reply(notice('🙌 참여했어요', `**${escapeMarkdown(name)}** 이름으로 <@${teacher.id}> 선생님의 과제 알림을 받아요.`, 'done'));
}

export async function homeworkButton(i: ButtonInteraction, action: string, id: number, { store, notifier, now }: Context) {
  const at = now();
  const a = store.findAssignment(id);
  if (!a) return i.update({ ...notice('선생님이 지운 과제예요', undefined, 'muted'), content: '' });

  if (action === 'submit') {
    if (!store.isMember(a.teacherId, i.user.id)) throw new InputError('이 선생님의 학생 명단에 없어서 제출을 기록할 수 없어요.');
    store.submit(id, i.user.id, at);
    const submittedAt = store.submissions(id).get(i.user.id)!;
    const late = submittedAt > a.dueAt ? ' (마감 뒤 제출)' : '';
    return i.update({ ...notice('✅ 제출을 기록했어요', `**${escapeMarkdown(a.title)}** · ${formatDue(submittedAt, at)}${late}`, 'done'), content: '' });
  }

  if (a.teacherId !== i.user.id) throw new InputError('과제를 낸 선생님만 쓸 수 있는 버튼이에요.');
  await i.deferReply(); // 학생이 많으면 디스코드의 응답 제한인 3초를 넘길 수 있다.
  const submitted = store.submissions(id);
  const missing = store.members(a.teacherId).filter((m) => !submitted.has(m.studentId));
  const unreachable: string[] = [];
  for (const m of missing) {
    if ((await notifier.send(m.studentId, assignmentNotice(a, false, now()))) !== 'sent') unreachable.push(m.name);
  }
  const problem = unreachable.length ? `\n⚠️ 메시지를 보내지 못한 학생: ${unreachable.map((n) => escapeMarkdown(n)).join(', ')}` : '';
  return i.editReply(notice('📨 다시 알렸어요', `미제출 학생 ${missing.length - unreachable.length}명에게 보냈어요.${problem}`, 'done'));
}
