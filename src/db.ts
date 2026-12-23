import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const CATEGORIES = ['수업', '과제', '시험', '평가', '행정', '상담', '기타'] as const;
export type Category = (typeof CATEGORIES)[number];

export interface User {
  id: string;
  /** 마감 몇 분 전에 알릴지. 큰 값부터 정렬되어 있다. */
  offsets: number[];
  /** 'HH:mm', 꺼져 있으면 null */
  briefing: string | null;
  /** 마지막으로 브리핑을 처리한 날짜(yyyy-MM-dd) */
  briefedOn: string | null;
  /** 이 시각 이전의 알림 시점은 지나간 것으로 본다 */
  alertFrom: number;
}

export interface Todo {
  id: number;
  userId: string;
  title: string;
  category: Category;
  dueAt: number;
  memo: string | null;
  weekly: boolean;
  doneAt: number | null;
  snoozeUntil: number | null;
  alertFrom: number;
}

export type NewTodo = Pick<Todo, 'title' | 'category' | 'dueAt' | 'memo' | 'weekly'>;

/** 처음 쓰는 사람의 알림 시점: 1달(30일), 하루, 1시간, 30분, 1분 전 */
export const DEFAULT_OFFSETS = [43200, 1440, 60, 30, 1];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  offsets    TEXT NOT NULL,
  briefing   TEXT DEFAULT '07:30',
  briefedOn  TEXT,
  alertFrom  INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS todos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  userId      TEXT NOT NULL REFERENCES users(id),
  title       TEXT NOT NULL,
  category    TEXT NOT NULL,
  dueAt       INTEGER NOT NULL,
  memo        TEXT,
  weekly      INTEGER NOT NULL DEFAULT 0,
  doneAt      INTEGER,
  snoozeUntil INTEGER,
  alertFrom   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS todosByUser ON todos(userId, doneAt, dueAt);
CREATE TABLE IF NOT EXISTS todo_alerts (
  todoId    INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
  offsetMin INTEGER NOT NULL,
  sentAt    INTEGER NOT NULL,
  PRIMARY KEY (todoId, offsetMin)
);
`;

type Row = Record<string, unknown>;

const toUser = (r: Row) => ({ ...r, offsets: JSON.parse(r.offsets as string) }) as User;
const toTodo = (r: Row) => ({ ...r, weekly: r.weekly === 1 }) as Todo;

export class Store {
  private db: Database.Database;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.exec(SCHEMA);
    this.migrate(Date.now());
  }

  /** 예전 버전에서 만든 DB를 지금 버전에 맞춘다. */
  private migrate(now: number) {
    if (this.db.pragma('user_version', { simple: true }) === 0) {
      // 예전 기본값(3일, 1일, 3시간 전)을 그대로 쓰던 사람만 새 기본값으로 바꾼다. 직접 고른 설정은 건드리지 않는다.
      this.run("UPDATE users SET offsets = ?, alertFrom = ? WHERE offsets = '[4320,1440,180]'", JSON.stringify(DEFAULT_OFFSETS), now);
      this.db.pragma('user_version = 1');
    }
  }

  close() {
    this.db.close();
  }

  private all(sql: string, ...args: unknown[]) {
    return this.db.prepare(sql).all(...args) as Row[];
  }
  private get(sql: string, ...args: unknown[]) {
    return this.db.prepare(sql).get(...args) as Row | undefined;
  }
  private run(sql: string, ...args: unknown[]) {
    return this.db.prepare(sql).run(...args);
  }

  // ── 사용자 ────────────────────────────────────────────

  findUser(id: string): User | undefined {
    const row = this.get('SELECT * FROM users WHERE id = ?', id);
    return row && toUser(row);
  }

  /** 처음 쓰는 사람이면 기본 설정으로 등록한다. */
  ensureUser(id: string): User {
    this.run('INSERT OR IGNORE INTO users (id, offsets) VALUES (?, ?)', id, JSON.stringify(DEFAULT_OFFSETS));
    return this.findUser(id)!;
  }

  users(): User[] {
    return this.all('SELECT * FROM users').map(toUser);
  }

  setOffsets(id: string, offsets: number[], now: number) {
    this.run('UPDATE users SET offsets = ?, alertFrom = ? WHERE id = ?', JSON.stringify(offsets), now, id);
  }

  setBriefing(id: string, briefing: string | null) {
    this.run('UPDATE users SET briefing = ? WHERE id = ?', briefing, id);
  }

  setBriefedOn(id: string, date: string | null) {
    this.run('UPDATE users SET briefedOn = ? WHERE id = ?', date, id);
  }

  // ── 일정 ──────────────────────────────────────────────

  addTodo(userId: string, t: NewTodo, now: number): Todo {
    const { lastInsertRowid } = this.run(
      'INSERT INTO todos (userId, title, category, dueAt, memo, weekly, alertFrom) VALUES (?, ?, ?, ?, ?, ?, ?)',
      userId, t.title, t.category, t.dueAt, t.memo, t.weekly ? 1 : 0, now,
    );
    return this.findTodo(userId, Number(lastInsertRowid))!;
  }

  /** 다른 사람의 일정은 찾을 수 없도록 항상 userId와 함께 조회한다. */
  findTodo(userId: string, id: number): Todo | undefined {
    const row = this.get('SELECT * FROM todos WHERE id = ? AND userId = ?', id, userId);
    return row && toTodo(row);
  }

  openTodos(userId: string, category?: Category | null): Todo[] {
    return this.all(
      'SELECT * FROM todos WHERE userId = ? AND doneAt IS NULL AND (? IS NULL OR category = ?) ORDER BY dueAt, id',
      userId, category ?? null, category ?? null,
    ).map(toTodo);
  }

  allOpenTodos(): Todo[] {
    return this.all('SELECT * FROM todos WHERE doneAt IS NULL ORDER BY dueAt, id').map(toTodo);
  }

  updateTodo(userId: string, id: number, t: NewTodo, now: number) {
    this.db.transaction(() => {
      const before = this.findTodo(userId, id);
      if (!before) return;
      this.run(
        'UPDATE todos SET title = ?, category = ?, dueAt = ?, memo = ?, weekly = ? WHERE id = ?',
        t.title, t.category, t.dueAt, t.memo, t.weekly ? 1 : 0, id,
      );
      // 마감이 바뀌면 알림도 처음부터 다시 계산한다.
      if (before.dueAt !== t.dueAt) {
        this.run('DELETE FROM todo_alerts WHERE todoId = ?', id);
        this.run('UPDATE todos SET alertFrom = ?, snoozeUntil = NULL WHERE id = ?', now, id);
      }
    })();
  }

  completeTodo(userId: string, id: number, now: number) {
    this.run('UPDATE todos SET doneAt = ?, snoozeUntil = NULL WHERE id = ? AND userId = ?', now, id, userId);
  }

  snoozeTodo(userId: string, id: number, until: number | null) {
    this.run('UPDATE todos SET snoozeUntil = ? WHERE id = ? AND userId = ?', until, id, userId);
  }

  deleteTodo(userId: string, id: number) {
    this.run('DELETE FROM todos WHERE id = ? AND userId = ?', id, userId);
  }

  sentOffsets(todoId: number): Set<number> {
    return new Set(this.all('SELECT offsetMin FROM todo_alerts WHERE todoId = ?', todoId).map((r) => r.offsetMin as number));
  }

  markSent(todoId: number, offsets: number[], now: number) {
    for (const o of offsets) this.run('INSERT OR IGNORE INTO todo_alerts VALUES (?, ?, ?)', todoId, o, now);
  }

  /** 마감이 지난 반복 일정. 완료했더라도 다음 주 일정은 필요하므로 완료 여부는 보지 않는다. */
  expiredWeekly(now: number): Todo[] {
    return this.all('SELECT * FROM todos WHERE weekly = 1 AND dueAt <= ?', now).map(toTodo);
  }

  /** 다음 회차를 만들고, 지난 회차는 반복을 꺼서 두 번 만들어지지 않게 한다. */
  rollWeekly(todo: Todo, nextDueAt: number, now: number): Todo {
    return this.db.transaction(() => {
      this.run('UPDATE todos SET weekly = 0 WHERE id = ?', todo.id);
      return this.addTodo(todo.userId, { ...todo, dueAt: nextDueAt, weekly: true }, now);
    })();
  }
}
