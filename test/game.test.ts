import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Action, Game, ITEM_KEYS, type Seat, dealerAction } from '../src/game.js';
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

/** 원하는 상황에서 0번 자리 차례로 시작하는 게임 */
function setup(solo: boolean, shells: boolean[], change: (g: Game) => void = () => {}): Game {
  const g = new Game(solo, seeded(1));
  g.shells = [...shells];
  g.turn = 0;
  g.maxHp = 6;
  for (const p of g.players) p.hp = 6;
  change(g);
  return g;
}
const texts = (g: Game, seat: Seat = 0) => g.frames.map((f) => f.texts[seat]).join('\n');
const hp = (g: Game) => g.players.map((p) => p.hp);

test('나에게 쏜 공포탄은 차례를 지키고, 실탄은 체력을 깎고 차례를 넘긴다', () => {
  const g = setup(true, [false, true, false, false, false]);
  g.act(0, 'self');
  assert.deepEqual([...hp(g), g.shells.length, g.turn], [6, 6, 4, 0]);
  g.act(0, 'self'); // 실탄을 맞은 뒤 남은 탄이 모두 공포탄이라, 딜러는 자기에게만 쏘다가 새로 장전된다
  assert.equal(g.players[0].hp, 5);
  assert.match(texts(g), /딜러가 자기 머리에/);
  assert.match(texts(g), /장전했다/);
  assert.equal(g.turn, 0);
});

test('쇠톱은 다음 한 발만 두 배로 만든다', () => {
  const g = setup(true, [true, false, false], (g) => { g.players[0].items.saw = 1; });
  g.act(0, 'saw');
  assert.equal(g.canUse(0, 'saw'), false);
  g.act(0, 'foe');
  assert.equal(g.players[1].hp, 4);
  assert.equal(g.sawed, false);
});

test('수갑을 채우면 상대가 한 번 쉬고, 연달아 채울 수 없다', () => {
  for (const solo of [true, false]) {
    const g = setup(solo, [false, false, true, true, false], (g) => { g.players[0].items.cuffs = 2; });
    g.act(0, 'cuffs');
    g.act(0, 'foe');
    assert.deepEqual([g.shells.length, g.turn], [4, 0]);
    assert.match(texts(g), /다시 내 차례/);
    assert.equal(g.canUse(0, 'cuffs'), false);
  }
});

test('담배와 맥주', () => {
  const g = setup(true, [true, false, true], (g) => { g.players[0].hp = 5; g.players[0].items = { ...none, cigarette: 2, beer: 1 }; });
  g.act(0, 'cigarette');
  assert.equal(g.players[0].hp, 6);
  assert.equal(g.act(0, 'cigarette'), false); // 체력이 가득 차면 낭비되지 않는다
  g.act(0, 'beer');
  assert.equal(g.shells.length, 2);
  assert.match(texts(g), /실탄/);
});

test('돋보기로 본 탄은 본 사람만 안다', () => {
  const g = setup(false, [true, false, true], (g) => { g.players[0].items = { ...none, magnifier: 1 }; });
  g.act(0, 'magnifier');
  assert.deepEqual(g.known, [true, null]);
  assert.match(texts(g, 0), /실탄/);
  assert.doesNotMatch(texts(g, 1), /실탄|공포탄/);
});

test('딜러는 돋보기로 본 것 말고는 총 안의 순서를 모른다', () => {
  const base = { hp: 2, maxHp: 2, sawed: false, targetCuffed: false, items: none };
  assert.equal(dealerAction({ ...base, live: 1, blank: 3, known: null }, () => 0), 'foe'); // 모르면 동전 던지기
  assert.equal(dealerAction({ ...base, live: 3, blank: 1, known: null }, () => 0.9), 'self');
  assert.equal(dealerAction({ ...base, live: 0, blank: 2, known: null }, () => 0), 'self'); // 탄을 세면 알 수 있는 경우
  assert.equal(dealerAction({ ...base, live: 1, blank: 3, known: true }, () => 0), 'foe');
  assert.equal(dealerAction({ ...base, live: 3, blank: 1, known: false }, () => 0), 'self');
});

test('친구와 하면 자기 차례에만 움직이고, 두 라운드를 먼저 이긴 사람이 승리한다', () => {
  const g = setup(false, [false, true, true]);
  assert.equal(g.act(1, 'foe'), false);
  g.act(0, 'foe');
  assert.equal(g.turn, 1);
  assert.match(texts(g, 0), /상대를 겨누고/);
  assert.match(texts(g, 1), /상대가 나를 겨눈다/);

  g.players[0].hp = 1;
  g.act(1, 'foe');
  assert.deepEqual([g.wins, g.round, g.turn, g.winner], [[0, 1], 2, 0, null]); // 진 사람이 다음 라운드를 먼저 시작한다
  assert.match(texts(g, 0), /1라운드 패배/);
  g.shells = [true, false];
  g.players[0].hp = 1;
  g.act(0, 'self');
  assert.equal(g.winner, 1);
  assert.match(texts(g, 0), /상대의 승리/);
  assert.match(texts(g, 1), /내가 이겼다/);
});

test('무작위로 3000판씩 해도 규칙이 깨지지 않고 끝난다', () => {
  for (const solo of [true, false]) {
    const won = [0, 0];
    for (let seed = 0; seed < 3000; seed++) {
      const random = seeded(seed);
      const g = new Game(solo, random);
      let steps = 0;
      while (g.winner === null) {
        assert.ok(++steps < 1000, `씨앗 ${seed}: 게임이 끝나지 않음`);
        const seat = g.turn;
        if (solo) assert.equal(seat, 0);
        const options: Action[] = ['foe', 'self', ...ITEM_KEYS.filter((k) => g.canUse(seat, k))];
        assert.ok(g.act(seat, options[Math.floor(random() * options.length)]!));
        assert.ok(g.frames.length > 0);
        for (const f of g.frames) assert.ok(f.hp.every((n) => n >= 0 && n <= f.maxHp));
        if (g.winner !== null) break;
        assert.ok(g.shells.length >= 1 && g.shells.length <= 8);
        assert.equal(g.shells.length + g.spent.length, g.loaded.live + g.loaded.blank);
        assert.equal([...g.shells, ...g.spent].filter(Boolean).length, g.loaded.live);
        for (const side of g.players) {
          const counts = Object.values(side.items);
          assert.ok(counts.every((n) => n >= 0) && counts.reduce((a, b) => a + b, 0) <= 8);
        }
      }
      won[g.winner!]!++;
    }
    // 두 사람이 똑같이 하면 자리에 따른 유불리가 없어야 한다.
    if (!solo) assert.ok(Math.abs(won[0]! / 3000 - 0.5) < 0.04, `자리별 승리: ${won}`);
  }
});

// ── 디스코드 ────────────────────────────────────────────

const id = (buttons: string[], action: string) => buttons.find((b) => b.startsWith(`game:${action}:`))!;

test('딜러와 한 판을 끝까지 하고 다시 시작한다', async () => {
  const w = new World('2026-12-21T10:00');
  w.random = seeded(7);
  assert.match(await w.run('901', '게임'), /딜러와 하기[\s\S]*친구와 하기/);
  assert.match(await w.press('901', id(w.buttons, 'solo')), /1\/3라운드[\s\S]*내 차례/);

  let text = '';
  for (let n = 0; n < 300 && !id(w.buttons, 'again'); n++) text = await w.press('901', id(w.buttons, n % 2 ? 'self' : 'foe'));
  assert.match(text, /딜러의 승리|내가 이겼다/);
  assert.match(await w.press('901', id(w.buttons, 'again')), /1\/3라운드/);
  assert.match(await w.press('901', id(w.buttons, 'quit')), /딜러와 하기/);
});

test('같은 버튼을 두 번 눌러도 총은 한 번만 나간다', async () => {
  const w = new World('2026-12-21T10:00');
  w.random = seeded(3);
  await w.press('902', 'game:solo:0');
  const button = id(w.buttons, 'self');
  await w.press('902', button);
  const after = [...w.buttons];
  await w.press('902', button);
  assert.deepEqual(w.buttons, after);
  assert.match(await w.press('903', button), /사라진 게임/);
});

async function duel(w: World, a: string, b: string) {
  const code = (await w.press(a, 'game:room:0')).match(/방 코드: (\w{4})/)![1]!;
  assert.match(await w.run(a, '게임', { 코드: code }), /내가 만든 방/);
  assert.match(await w.run(b, '게임', { 코드: code.toLowerCase() }), new RegExp(`u${a}.*1대1`));
  return code;
}

test('방 코드로 들어온 친구와 두 화면에서 끝까지 겨룬다', async () => {
  const w = new World('2026-12-21T10:00');
  w.random = seeded(11);
  const [a, b] = ['911', '912'];
  const code = await duel(w, a, b);
  assert.match(w.screen.get(a)!.text, new RegExp(`u${b} 님이 방에 들어왔어요! <@${a}>`));
  assert.match(await w.run('913', '게임', { 코드: code }), /그런 방이 없어요/); // 시작한 방에는 더 들어올 수 없다

  const turnOf = () => [a, b].find((p) => id(w.screen.get(p)!.buttons, 'foe'));
  let turns = 0;
  for (; turns < 500 && turnOf(); turns++) {
    const now = turnOf()!;
    const rest = now === a ? b : a;
    const waiting = w.screen.get(rest)!;
    assert.match(waiting.text, new RegExp(`u${now}\\*\\* 차례`));
    assert.deepEqual(waiting.buttons.map((x) => x.split(':')[1]), ['quit']);
    // 차례가 아닌 사람이 상대의 버튼 번호를 알아내 눌러도 움직이지 않는다.
    const shoot = id(w.screen.get(now)!.buttons, turns % 2 ? 'self' : 'foe');
    await w.press(rest, shoot);
    assert.equal(turnOf(), now);
    await w.press(now, shoot);
  }
  assert.ok(turns > 3 && turns < 500);
  const results = [a, b].map((p) => w.screen.get(p)!.text);
  assert.equal(results.filter((t) => /내가 이겼다/.test(t)).length, 1);
  assert.equal(results.filter((t) => /상대의 승리/.test(t)).length, 1);

  // 둘 중 한 명이 누르면 두 화면에서 새 판이 시작된다.
  await w.press(b, id(w.screen.get(b)!.buttons, 'again'));
  for (const p of [a, b]) assert.match(w.screen.get(p)!.text, /1\/3라운드 · 0:0/);
  await w.press(a, id(w.screen.get(a)!.buttons, 'quit'));
  assert.match(w.screen.get(b)!.text, /나갔다[\s\S]*내가 이겼다/);
  await w.press(a, 'game:menu:0');
  assert.match(await w.press(b, id(w.screen.get(b)!.buttons, 'again')), /상대가 이미 나갔어요/);
});

test('친구와 하는 중에 /게임을 치면 새 화면으로 이어지고, 다른 방에는 들어갈 수 없다', async () => {
  const w = new World('2026-12-21T10:00');
  w.random = seeded(5);
  await duel(w, '921', '922');
  await w.press('923', 'game:room:0');
  const other = (await w.run('923', '게임')).match(/방 코드: (\w{4})/)![1]!;
  assert.match(await w.run('921', '게임', { 코드: other }), /아직 끝나지 않았어요/);

  const before = w.dms.length;
  await w.run('921', '게임');
  assert.deepEqual(w.dms.slice(before).map((d) => d.to), ['921']);
  await w.press('922', id(w.screen.get('922')!.buttons, 'quit'));
  assert.match(w.screen.get('921')!.text, /내가 이겼다/);
  await w.press('923', 'game:cancel:0');
  assert.match(await w.run('922', '게임', { 코드: other }), /그런 방이 없어요/);
});

test('한 사람에게 화면을 보낼 수 없으면 시작하지 않고 둘 다 풀려난다', async () => {
  const w = new World('2026-12-21T10:00');
  const code = (await w.press('931', 'game:room:0')).match(/방 코드: (\w{4})/)![1]!;
  w.dmError.set('932', { status: 403, code: 50278 });
  assert.match(await w.run('932', '게임', { 코드: code }), /시작하지 못했어요[\s\S]*u932/);
  assert.match(w.screen.get('931')!.text, /시작하지 못했어요/);
  for (const p of ['931', '932']) assert.match(await w.run(p, '게임'), /딜러와 하기/);
});

test('/도움말에는 게임이 없고, 게임만 한 사람에게는 브리핑이 가지 않는다', async () => {
  const w = new World('2026-12-21T10:00');
  assert.doesNotMatch(await w.run('941', '도움말'), /게임/);
  await w.run('942', '게임');
  assert.equal(w.store.findUser('942'), undefined);
});
