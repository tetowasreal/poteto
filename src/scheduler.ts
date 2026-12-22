import cron, { type ScheduledTask } from 'node-cron';
import { ANNOUNCE, type Assignment, type Member, type Store, type Todo } from './db.js';
import type { Notifier } from './notifier.js';
import { ZONE, kst, nextWeekly, offsetsToSend } from './time.js';
import { assignmentNotice, assignmentStatus, todayView, todoAlert } from './views.js';

/** 봇이 늦게 켜졌을 때 아침 브리핑을 뒤늦게라도 보내는 한도 */
const BRIEFING_GRACE_MINUTES = 180;

/** 스케줄러: 보낼 것을 DB에서 찾아 알림 전송부에 넘긴다. */
export class Scheduler {
  constructor(
    private store: Store,
    private notifier: Notifier,
    private now: () => number = Date.now,
  ) {}

  private tasks: ScheduledTask[] = [];
  private running = new Set<Promise<void>>();

  start() {
    const options = { timezone: ZONE, noOverlap: true };
    this.tasks = [
      cron.schedule('* * * * *', () => this.track(this.checkDeadlines()), options),
      cron.schedule('* * * * *', () => this.track(this.checkBriefings()), options),
    ];
  }

  /** 새 작업을 막고, 하던 작업이 끝날 때까지 기다린다. DB를 닫기 전에 불러야 한다. */
  async stop() {
    await Promise.all(this.tasks.map((t) => t.stop()));
    await Promise.all(this.running);
  }

  private async track(job: Promise<void>) {
    this.running.add(job);
    try {
      await job;
    } finally {
      this.running.delete(job);
    }
  }

  async checkDeadlines() {
    for (const todo of this.store.allOpenTodos()) await this.guard(`일정 ${todo.id}`, () => this.alertTodo(todo));
    for (const todo of this.store.expiredWeekly(this.now())) {
      await this.guard(`반복 일정 ${todo.id}`, async () => {
        const next = this.store.rollWeekly(todo, nextWeekly(todo.dueAt, this.now()), this.now());
        console.log(`반복 일정 ${todo.id}의 다음 회차 ${next.id}을(를) 만들었습니다.`);
      });
    }
    for (const a of this.store.openAssignments()) await this.guard(`과제 ${a.id}`, () => this.handleAssignment(a));
  }

  async checkBriefings() {
    for (const user of this.store.users()) {
      await this.guard(`브리핑 ${user.id}`, async () => {
        const now = this.now();
        const today = kst(now).toISODate()!;
        if (!user.briefing || user.briefedOn === today) return;
        const [hour, minute] = user.briefing.split(':').map(Number);
        const late = kst(now).diff(kst(now).startOf('day').plus({ hours: hour, minutes: minute }), 'minutes').minutes;
        if (late < 0 || late > BRIEFING_GRACE_MINUTES) return;
        const result = await this.notifier.send(user.id, todayView(this.store.openTodos(user.id), now, '☀️ 아침 브리핑'));
        if (result !== 'failed') this.store.setBriefedOn(user.id, today);
      });
    }
  }

  /** 하나가 실패해도 나머지 알림은 계속 나가야 한다. */
  private async guard(what: string, job: () => Promise<void>) {
    try {
      await job();
    } catch (error) {
      console.error(`${what} 처리 중 오류:`, error);
    }
  }

  private async alertTodo({ id, userId }: Todo) {
    const now = this.now();
    // 앞선 알림을 보내는 사이에 완료하거나 고쳤을 수 있으니 다시 읽는다.
    const todo = this.store.findTodo(userId, id);
    const user = this.store.findUser(userId);
    if (!todo || todo.doneAt || !user) return;

    // 미뤄 둔 동안에는 알리지 않는다. 그사이 지나간 시점은 미루기가 끝날 때 한 번에 묶여 나간다.
    if (todo.snoozeUntil !== null && todo.snoozeUntil > now) return;
    const from = Math.max(todo.alertFrom, user.alertFrom);
    const offsets = offsetsToSend(todo.dueAt, user.offsets, from, now, this.store.sentOffsets(id));
    const snoozed = todo.snoozeUntil !== null;
    if (!offsets.length && !snoozed) return;

    // 봇이 꺼진 사이 여러 시점이 밀렸어도 알림은 한 번만 보낸다.
    if ((await this.notifier.send(userId, todoAlert(todo, now))) === 'failed') return;
    this.store.markSent(id, offsets, now);
    if (snoozed) this.store.snoozeTodo(userId, id, null);
  }

  private async handleAssignment(a: Assignment) {
    const members = this.store.members(a.teacherId);
    if (a.dueAt <= this.now()) {
      if (members.length) {
        const status = assignmentStatus(a, members, this.store.submissions(a.id), this.now(), '📊 과제 마감 결과');
        if ((await this.notifier.send(a.teacherId, status)) === 'failed') return;
      }
      this.store.closeAssignment(a.id, this.now());
      return;
    }
    for (const member of members) await this.guard(`과제 ${a.id} 안내`, () => this.alertStudent(a, member));
  }

  private async alertStudent(a: Assignment, member: Member) {
    const now = this.now();
    const teacher = this.store.findUser(a.teacherId);
    if (!teacher || !this.store.findAssignment(a.id) || this.store.submissions(a.id).has(member.studentId)) return;

    const sent = this.store.sentAssignmentOffsets(a.id, member.studentId);
    const from = Math.max(a.alertFrom, member.joinedAt, teacher.alertFrom);
    const offsets = offsetsToSend(a.dueAt, teacher.offsets, from, now, sent);
    const isNew = !sent.has(ANNOUNCE);
    if (!isNew && !offsets.length) return;

    if ((await this.notifier.send(member.studentId, assignmentNotice(a, isNew, now))) === 'failed') return;
    this.store.markAssignmentSent(a.id, member.studentId, [ANNOUNCE, ...offsets], now);
  }
}
