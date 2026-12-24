import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Action, Game, ITEM_KEYS, dealerAction } from '../src/game.js';
import { World } from './helpers.js';

/** 같은 씨앗이면 언제나 같은 게임이 나오는 난수 */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const none = { magnifier: 0, cigarette: 0, beer: 0, saw: 0, cuffs: 0 };

/** 원하는 상황에서 시작하는 게임 */
function setup(shells: boolean[], change: (g: Game) => void = () => {}): Game {
  const g = new Game(seeded(1));
  g.shells = [...shells];
  change(g);
  return g;
}
const texts = (g: Game) => g.frames.map((f) => f.text).join('\n');

test('나에게 쏜 공포탄은 차례를 지키고, 실탄은 체력을 깎고 차례를 넘긴다', () => {
  const g = setup([false, true, false, false, false], (g) => { g.you.hp = g.maxHp = 4; });
  g.act('self');
  assert.deepEqual([g.you.hp, g.dealer.hp, g.shells.length], [4, 2, 4]);
  g.act('self'); // 실탄을 맞은 뒤 남은 탄이 모두 공포탄이라, 딜러는 자기에게만 쏘다가 새로 장전된다
  assert.equal(g.you.hp, 3);
  assert.match(texts(g), /딜러가 자기 머리에/);
  assert.match(texts(g), /장전했다/);
});

test('쇠톱은 다음 한 발만 두 배로 만든다', () => {
  const g = setup([true, false, false], (g) => { g.dealer.hp = g.maxHp = 6; g.you.items.saw = 1; });
  g.act('saw');
  assert.equal(g.canUse('saw'), false);
  g.act('dealer');
  assert.equal(g.dealer.hp, 4);
  assert.equal(g.sawed, false);
});

test('수갑을 채우면 딜러가 한 번 쉬고, 연달아 채울 수 없다', () => {
  const g = setup([false, false, true, true, false], (g) => { g.dealer.hp = g.maxHp = 6; g.you.items.cuffs = 2; });
  g.act('cuffs');
  g.act('dealer');
  assert.equal(g.shells.length, 4);
  assert.match(texts(g), /다시 내 차례/);
  assert.equal(g.canUse('cuffs'), false);
});

test('돋보기, 담배, 맥주', () => {
  const g = setup([true, false, true], (g) => { g.maxHp = 4; g.you.hp = 3; g.you.items = { ...none, magnifier: 1, cigarette: 2, beer: 1 }; });
  g.act('magnifier');
  assert.equal(g.known, true);
  g.act('cigarette');
  assert.equal(g.you.hp, 4);
  assert.equal(g.act('cigarette'), false); // 체력이 가득 차면 낭비되지 않는다
  g.act('beer');
  assert.deepEqual([g.shells.length, g.known], [2, null]);
  assert.match(texts(g), /실탄/);
});

test('딜러는 돋보기로 본 것 말고는 총 안의 순서를 모른다', () => {
  const base = { hp: 2, maxHp: 2, sawed: false, targetCuffed: false, items: none };
  assert.equal(dealerAction({ ...base, live: 1, blank: 3, known: null }, () => 0), 'dealer'); // 모르면 동전 던지기
  assert.equal(dealerAction({ ...base, live: 3, blank: 1, known: null }, () => 0.9), 'self');
  assert.equal(dealerAction({ ...base, live: 0, blank: 2, known: null }, () => 0), 'self'); // 탄을 세면 알 수 있는 경우
  assert.equal(dealerAction({ ...base, live: 1, blank: 3, known: true }, () => 0), 'dealer');
  assert.equal(dealerAction({ ...base, live: 3, blank: 1, known: false }, () => 0), 'self');
});

test('무작위로 3000판을 해도 규칙이 깨지지 않고 끝난다', () => {
  let reachedLast = 0;
  for (let seed = 0; seed < 3000; seed++) {
    const random = seeded(seed);
    const g = new Game(random);
    let steps = 0;
    while (!g.result) {
      assert.ok(++steps < 500, `씨앗 ${seed}: 게임이 끝나지 않음`);
      const options: Action[] = ['dealer', 'self', ...ITEM_KEYS.filter((k) => g.canUse(k))];
      assert.ok(g.act(options[Math.floor(random() * options.length)]!));
      assert.ok(g.frames.length > 0);
      for (const f of g.frames) assert.ok(f.you >= 0 && f.you <= f.maxHp && f.dealer >= 0 && f.dealer <= f.maxHp);
      if (g.result) break;
      assert.ok(g.shells.length >= 1 && g.shells.length <= 8);
      assert.equal(g.shells.length + g.spent.length, g.loaded.live + g.loaded.blank);
      assert.equal([...g.shells, ...g.spent].filter(Boolean).length, g.loaded.live);
      for (const side of [g.you, g.dealer]) {
        const counts = Object.values(side.items);
        assert.ok(counts.every((n) => n >= 0) && counts.reduce((a, b) => a + b, 0) <= 8);
      }
    }
    if (g.round === 3) reachedLast++;
  }
  assert.ok(reachedLast > 0);
});

test('디스코드에서 버튼으로 한 판을 끝까지 하고 다시 시작한다', async () => {
  const w = new World('2026-12-21T10:00');
  w.random = seeded(7);
  assert.match(await w.run('901', '게임'), /벅샷 룰렛 · 1\/3라운드[\s\S]*내 차례/);
  assert.deepEqual(w.buttons.map((b) => b.split(':')[1]), ['dealer', 'self']);

  let text = '';
  for (let n = 0; n < 300 && !w.buttons[0]!.startsWith('game:again'); n++) {
    text = await w.press('901', w.buttons[n % 2]!);
    assert.ok(w.buttons.length >= 1);
  }
  assert.match(text, /딜러의 승리|내가 이겼다/);
  assert.match(await w.press('901', w.buttons[0]!), /1\/3라운드/);
});

test('같은 버튼을 두 번 눌러도 총은 한 번만 나간다', async () => {
  const w = new World('2026-12-21T10:00');
  w.random = seeded(3);
  await w.run('902', '게임');
  const button = w.buttons[1]!;
  await w.press('902', button);
  const after = [...w.buttons];
  await w.press('902', button);
  assert.deepEqual(w.buttons, after);
  assert.match(await w.run('902', '게임'), /내 차례|승리/);
  assert.match(await w.press('903', button), /사라진 게임/); // 남의 게임이나 사라진 게임
});

test('/도움말에는 게임이 나오지 않는다', async () => {
  const w = new World('2026-12-21T10:00');
  assert.doesNotMatch(await w.run('904', '도움말'), /게임/);
});
