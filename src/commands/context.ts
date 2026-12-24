import type { Store } from '../db.js';
import type { Notifier, Screens } from '../notifier.js';
import { InputError } from '../time.js';

export interface Context {
  store: Store;
  notifier: Notifier;
  screens: Screens;
  now: () => number;
  random: () => number;
  sleep: (ms: number) => Promise<unknown>;
}

/** 자동완성으로 고른 값('#12')이면 번호로, 직접 입력했으면 제목으로 찾는다. */
export function pick<T extends { id: number; title: string }>(items: T[], input: string, what: string): T {
  const text = input.trim();
  // 빈 입력은 모든 제목에 포함되므로, 하나뿐인 일정이 엉뚱하게 골라지지 않도록 막는다.
  if (!text) throw new InputError(`${what}을(를) 입력할 때 뜨는 목록에서 골라 주세요.`);
  const id = text.match(/^#(\d+)$/);
  const matches = id
    ? items.filter((i) => i.id === Number(id[1]))
    : items.filter((i) => i.title === text);
  const found = matches.length || id ? matches : items.filter((i) => i.title.includes(text));
  if (found.length === 1) return found[0]!;
  throw new InputError(
    found.length
      ? `'${text.slice(0, 50)}'에 맞는 ${what}이(가) 여러 개예요. 입력할 때 뜨는 목록에서 골라 주세요.`
      : `그런 ${what}을(를) 찾지 못했어요. 입력할 때 뜨는 목록에서 골라 주세요.`,
  );
}

export function required(text: string, what: string): string {
  const trimmed = text.trim();
  if (!trimmed) throw new InputError(`${what}을(를) 입력해 주세요.`);
  return trimmed;
}
