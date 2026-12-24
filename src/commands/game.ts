import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown,
  type ButtonInteraction, type ChatInputCommandInteraction, type User,
} from 'discord.js';
import { type Action, Game, ITEMS, ITEM_KEYS, ROUND_COUNT, type Seat, type Side } from '../game.js';
import type { Screen } from '../notifier.js';
import { InputError } from '../time.js';
import { type Message, notice } from '../views.js';
import type { Context } from './context.js';

/** 장면 사이 간격. 결과가 바로 나오면 긴장감이 없다. */
const FRAME_MS = 1300;

interface Player {
  id: string;
  name: string;
  /** 친구와 할 때 봇이 보내 둔 게임 화면. 상대가 움직여도 이 메시지를 고쳐서 보여준다. */
  screen: Screen | null;
}

interface Session {
  game: Game;
  /** 혼자 하면 한 명, 친구와 하면 두 명. 순서가 곧 게임의 자리다. */
  players: Player[];
  /**
   * 버튼마다 붙는 번호. 한 번 움직일 때마다 바뀌므로 같은 버튼을 두 번 누르거나 예전 메시지를 눌러도 총이 나가지 않는다.
   * 봇을 다시 켠 뒤에도 예전 번호와 겹치지 않게 현재 시각부터 센다.
   */
  token: number;
  /** 장면을 보여주는 중. 이때 누른 버튼은 무시한다. */
  playing: boolean;
}

/** 게임과 방은 메모리에만 둔다. 봇을 다시 켜면 사라진다. */
const sessions = new Map<string, Session>();
/** 방 코드 -> 방을 만들고 기다리는 사람 */
const rooms = new Map<string, Player>();
let lastToken = Date.now();

const active = (userId: string) => {
  const s = sessions.get(userId);
  return s && s.game.winner === null ? s : undefined;
};
const roomOf = (userId: string) => [...rooms].find(([, host]) => host.id === userId)?.[0];
const player = (user: User): Player => ({ id: user.id, name: escapeMarkdown(user.displayName), screen: null });
const seatOf = (s: Session, userId: string) => (s.players[0]!.id === userId ? 0 : 1) as Seat;

function closeRoom(userId: string) {
  const code = roomOf(userId);
  if (code) rooms.delete(code);
}

function begin(players: Player[], random: () => number): Session {
  const session: Session = { game: new Game(players.length === 1, random), players, token: ++lastToken, playing: false };
  for (const p of players) {
    closeRoom(p.id);
    sessions.set(p.id, session);
  }
  return session;
}

// ── 화면 ────────────────────────────────────────────────

const button = (id: string, label: string, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(`game:${id}`).setLabel(label).setStyle(style);
const row = (...buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
const itemList = (side: Side) =>
  ITEM_KEYS.filter((k) => side.items[k]).map((k) => `${ITEMS[k].icon}${side.items[k] > 1 ? `×${side.items[k]}` : ''}`).join(' ') || '없음';
const hearts = (hp: number, max: number) => '⚡'.repeat(hp) + '▫️'.repeat(max - hp);

function menuView(): Message {
  return {
    ...notice('🔫 벅샷 룰렛', [
      '실탄과 공포탄이 섞인 총을 번갈아 쏜다. **나에게 쏴서 공포탄이면 한 번 더** 할 수 있다.',
      '',
      '**딜러와 하기** 세 라운드를 모두 이기면 승리',
      '**친구와 하기** 방을 만들어 1대1, 두 라운드를 먼저 이기면 승리',
      '',
      '친구에게 코드를 받았다면 `/게임 코드:`에 넣으면 된다.',
    ].join('\n'), 'urgent'),
    content: '',
    components: [row(button('solo:0', '딜러와 하기', ButtonStyle.Danger), button('room:0', '친구와 하기', ButtonStyle.Primary))],
  };
}

function roomView(code: string): Message {
  return {
    ...notice(`🚪 방 코드: ${code}`, [
      `친구에게 코드를 알려주고, 친구가 이 봇과의 개인 메시지에서 \`/게임 코드:${code}\`를 입력하면 시작한다.`,
      '친구가 들어오면 새 메시지로 게임 화면이 온다.',
    ].join('\n')),
    content: '',
    components: [row(button('cancel:0', '방 없애기'))],
  };
}

/** 한 자리에서 본 게임 화면. shown번째 장면까지만 보여주고, 마지막 장면일 때만 버튼이 나온다. */
function boardView(s: Session, seat: Seat, shown = s.game.frames.length - 1): Message {
  const { game } = s;
  const { foe, solo } = game;
  const frame = game.frames[shown]!;
  const last = shown === game.frames.length - 1;
  const across: Seat = seat === 0 ? 1 : 0;
  const foeName = solo ? foe : s.players[across]!.name;
  const myTurn = game.turn === seat;

  const lines = [
    `**나** ${hearts(frame.hp[seat], frame.maxHp)}`,
    `**${foeName}** ${hearts(frame.hp[across], frame.maxHp)}`,
    '',
    `남은 탄 **${frame.shellsLeft}발** (장전: 실탄 ${frame.loaded.live} · 공포탄 ${frame.loaded.blank})`,
    `나온 탄: ${frame.spent.map((live) => (live ? '🔴' : '🔵')).join('') || '아직 없음'}`,
    '',
    ...game.frames.slice(0, shown + 1).map((f) => f.texts[seat]),
  ];
  if (last && game.winner === null) {
    lines.push('');
    if (game.round > 1) lines.push(`내 아이템: ${itemList(game.players[seat])}`, `${foe} 아이템: ${itemList(game.players[across])}`);
    if (game.known[seat] !== null) lines.push(`🔍 지금 탄: **${game.known[seat] ? '실탄' : '공포탄'}**`);
    if (game.sawed) lines.push('🪚 다음 한 발은 피해 2');
    lines.push(myTurn ? '👉 **내 차례.**' : `⏳ **${foeName}** 차례. 기다리는 중…`);
  }

  const score = solo ? '' : ` · ${frame.wins[seat]}:${frame.wins[across]}`;
  const embed = new EmbedBuilder()
    .setColor(last && game.winner === seat ? 0x30a46c : last && game.winner === null && !myTurn ? 0x8b8d98 : 0xb3261e)
    .setTitle(`🔫 벅샷 룰렛 · ${frame.round}/${ROUND_COUNT}라운드${score}`)
    .setDescription(lines.join('\n').slice(0, 4096));
  return { content: '', embeds: [embed], components: last ? controls(s, seat) : [] };
}

function controls({ game, token }: Session, seat: Seat): Message['components'] {
  if (game.winner !== null) return [row(button(`again:${token}`, '한 판 더', ButtonStyle.Primary), button('menu:0', '메뉴로'))];

  const quit = row(button(`quit:${token}`, game.solo ? '그만두기' : '기권하기'));
  if (game.turn !== seat) return [quit];
  const rows = [row(button(`foe:${token}`, `${game.foe}에게 쏘기`, ButtonStyle.Danger), button(`self:${token}`, '나에게 쏘기'))];
  const items = ITEM_KEYS.filter((k) => game.players[seat].items[k]);
  if (items.length) {
    rows.push(row(...items.map((k) =>
      button(`${k}:${token}`, `${ITEMS[k].name} ×${game.players[seat].items[k]}`, ButtonStyle.Primary)
        .setEmoji(ITEMS[k].icon).setDisabled(!game.canUse(seat, k)))));
  }
  return [...rows, quit];
}

/** 지금 이 사람이 봐야 할 화면 */
function home(userId: string): Message {
  const session = active(userId);
  if (session) return boardView(session, seatOf(session, userId));
  const code = roomOf(userId);
  return code ? roomView(code) : menuView();
}

// ── 명령어와 버튼 ───────────────────────────────────────

export async function gameCommand(i: ChatInputCommandInteraction, ctx: Context) {
  const code = i.options.getString('코드')?.trim().toUpperCase();
  if (code) return join(i, code, ctx);

  const session = active(i.user.id);
  if (!session || session.game.solo) return i.reply(home(i.user.id));

  // 친구와 하는 중이면 화면을 아래에 다시 띄운다. 상대가 움직일 때 고쳐야 하므로 답장이 아니라 봇이 보낸 메시지여야 한다.
  await i.reply(notice('🔫 하던 게임을 다시 띄웠어요', '이제 아래 화면에서 이어 하면 돼요.'));
  const seat = seatOf(session, i.user.id);
  const screen = await ctx.screens.post(i.user.id, boardView(session, seat));
  if (screen) session.players[seat]!.screen = screen;
}

async function join(i: ChatInputCommandInteraction, code: string, { screens, random }: Context) {
  const current = active(i.user.id);
  if (current && !current.game.solo) throw new InputError('친구와 하던 게임이 아직 끝나지 않았어요. `/게임`으로 이어 하거나 기권하세요.');
  const host = rooms.get(code);
  if (!host) throw new InputError('그런 방이 없어요. 코드를 다시 확인하거나 친구에게 방을 새로 만들어 달라고 하세요.');
  if (host.id === i.user.id) throw new InputError('내가 만든 방이에요. 이 코드는 친구가 입력해야 해요.');

  const me = player(i.user);
  const session = begin([host, me], random);
  session.playing = true; // 두 사람 화면이 다 뜰 때까지 버튼을 막는다
  await i.reply(notice('🚪 방에 들어왔어요', `**${host.name}** 님과 1대1! 아래에 게임 화면이 떠요.`, 'done'));
  const views = session.players.map((_, seat) => boardView(session, seat as Seat));
  views[0]!.content = `🔫 ${me.name} 님이 방에 들어왔어요! <@${host.id}>`;
  const posted = await Promise.all(session.players.map((p, seat) => screens.post(p.id, views[seat]!)));
  session.players.forEach((p, seat) => { p.screen = posted[seat]!; });
  session.playing = false;
  if (posted.every(Boolean)) return;

  for (const p of session.players) sessions.delete(p.id);
  const failed = session.players.filter((p) => !p.screen).map((p) => `**${p.name}**`).join(', ');
  const problem = notice('게임을 시작하지 못했어요', `${failed} 님에게 봇이 메시지를 보낼 수 없어요. 봇을 차단하지 않았는지, 봇과 같은 서버에 있는지 확인해 주세요.`, 'urgent');
  await host.screen?.edit({ ...problem, content: '' });
  await me.screen?.edit({ ...problem, content: '' });
  if (!me.screen) await i.followUp(problem);
}

export async function gameButton(i: ButtonInteraction, action: string, token: number, ctx: Context) {
  const userId = i.user.id;

  if (action === 'solo' || action === 'room' || action === 'cancel' || action === 'menu') {
    // 예전 메뉴를 눌렀을 수도 있으니, 하던 게임이 있으면 그 화면을 보여준다.
    if (!active(userId)) {
      closeRoom(userId);
      if (action === 'solo') begin([player(i.user)], ctx.random);
      else sessions.delete(userId);
      if (action === 'room') rooms.set(newCode(ctx.random), player(i.user));
    }
    return i.update(home(userId));
  }

  const session = sessions.get(userId);
  if (!session) {
    return i.update({ ...notice('사라진 게임이에요', '봇이 다시 켜졌거나 이미 나온 게임이에요. `/게임`으로 새로 시작하세요.', 'muted'), content: '' });
  }
  if (session.playing) return i.deferUpdate();
  const { game } = session;
  const seat = seatOf(session, userId);
  if (session.token !== token) return i.update(boardView(session, seat)); // 예전 메시지의 버튼이면 지금 상태를 다시 그린다

  if (action === 'again') {
    if (session.players.some((p) => sessions.get(p.id) !== session)) throw new InputError('상대가 이미 나갔어요. `/게임`으로 새 방을 만들어 주세요.');
    const next = begin(session.players, ctx.random);
    return next.game.solo ? i.update(boardView(next, seat)) : play(i, next, ctx);
  }
  if (action === 'quit' && game.solo) {
    sessions.delete(userId);
    return i.update(menuView());
  }
  if (!(action === 'quit' ? game.resign(seat) : game.act(seat, action as Action))) return i.update(boardView(session, seat));
  session.token = ++lastToken;
  return play(i, session, ctx);
}

/** 방금 일어난 일을 한 장면씩 보여준다. 친구와 하면 두 사람의 화면을 함께 고친다. */
async function play(i: ButtonInteraction, session: Session, { sleep }: Context) {
  const { game, players } = session;
  session.playing = true;
  try {
    if (!game.solo) await i.deferUpdate();
    for (let shown = 0; shown < game.frames.length; shown++) {
      if (shown) await sleep(FRAME_MS);
      if (!game.solo) await Promise.all(players.map((p, seat) => p.screen?.edit(boardView(session, seat as Seat, shown))));
      else if (shown) await i.editReply(boardView(session, 0, shown));
      else await i.update(boardView(session, 0, 0));
    }
  } finally {
    session.playing = false;
  }
}

function newCode(random: () => number): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 0/O, 1/I처럼 헷갈리는 글자는 뺐다
  for (;;) {
    const code = Array.from({ length: 4 }, () => letters[Math.floor(random() * letters.length)]).join('');
    if (!rooms.has(code)) return code;
  }
}
