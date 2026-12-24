import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type ButtonInteraction, type ChatInputCommandInteraction,
} from 'discord.js';
import { type Action, type Frame, Game, ITEMS, ITEM_KEYS, ROUND_COUNT, type Side } from '../game.js';
import type { Message } from '../views.js';
import type { Context } from './context.js';

/** 장면 사이 간격. 결과가 바로 나오면 긴장감이 없다. */
const FRAME_MS = 1300;

/** 하던 게임은 메모리에만 둔다. 봇을 다시 켜면 사라진다. */
const games = new Map<string, { game: Game; token: number; playing: boolean }>();

/**
 * 버튼마다 붙는 번호. 화면을 새로 그릴 때마다 바뀌므로 같은 버튼을 두 번 누르거나 예전 메시지를 눌러도 총이 나가지 않는다.
 * 봇을 다시 켠 뒤에도 예전 번호와 겹치지 않게 현재 시각부터 센다.
 */
let lastToken = Date.now();

const itemList = (side: Side) =>
  ITEM_KEYS.filter((k) => side.items[k]).map((k) => `${ITEMS[k].icon}${side.items[k] > 1 ? `×${side.items[k]}` : ''}`).join(' ') || '없음';
const hearts = (hp: number, max: number) => '⚡'.repeat(hp) + '▫️'.repeat(max - hp);

/** frames[0..shown]까지만 보여준다. 마지막 장면일 때만 버튼이 나온다. */
function gameView(userId: string, shown: number): Message {
  const { game, token } = games.get(userId)!;
  const frame: Frame = game.frames[shown]!;
  const last = shown === game.frames.length - 1;

  const lines = [
    `**나** ${hearts(frame.you, frame.maxHp)}`,
    `**딜러** ${hearts(frame.dealer, frame.maxHp)}`,
    '',
    `남은 탄 **${frame.shellsLeft}발** (장전: 실탄 ${frame.loaded.live} · 공포탄 ${frame.loaded.blank})`,
    `나온 탄: ${frame.spent.map((live) => (live ? '🔴' : '🔵')).join('') || '아직 없음'}`,
    '',
    ...game.frames.slice(0, shown + 1).map((f) => f.text),
  ];
  if (last && !game.result) {
    lines.push('');
    if (game.round > 1) lines.push(`내 아이템: ${itemList(game.you)}`, `딜러 아이템: ${itemList(game.dealer)}`);
    if (game.known !== null) lines.push(`🔍 지금 탄: **${game.known ? '실탄' : '공포탄'}**`);
    if (game.sawed) lines.push('🪚 다음 한 발은 피해 2');
    lines.push('**내 차례.** 나에게 쏴서 공포탄이면 한 번 더 할 수 있다.');
  }

  const embed = new EmbedBuilder()
    .setColor(game.result === 'win' && last ? 0x30a46c : 0xb3261e)
    .setTitle(`🔫 벅샷 룰렛 · ${frame.round}/${ROUND_COUNT}라운드`)
    .setDescription(lines.join('\n').slice(0, 4096));
  return { content: '', embeds: [embed], components: last ? controls(game, token) : [] };
}

function controls(game: Game, token: number): Message['components'] {
  const button = (action: string, label: string, style: ButtonStyle) =>
    new ButtonBuilder().setCustomId(`game:${action}:${token}`).setLabel(label).setStyle(style);
  const row = (buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);

  if (game.result) return [row([button('again', '한 판 더', ButtonStyle.Primary)])];
  const rows = [row([button('dealer', '딜러에게 쏘기', ButtonStyle.Danger), button('self', '나에게 쏘기', ButtonStyle.Secondary)])];
  const items = ITEM_KEYS.filter((k) => game.you.items[k]);
  if (items.length) {
    rows.push(row(items.map((k) =>
      button(k, `${ITEMS[k].name} ×${game.you.items[k]}`, ButtonStyle.Primary).setEmoji(ITEMS[k].icon).setDisabled(!game.canUse(k)))));
  }
  return rows;
}

function start(userId: string, random: () => number) {
  games.set(userId, { game: new Game(random), token: ++lastToken, playing: false });
}

const lastFrame = (userId: string) => games.get(userId)!.game.frames.length - 1;

/** 하던 게임이 있으면 이어서 보여준다. 알림에 밀려 위로 올라간 게임을 다시 꺼낼 때도 쓴다. */
export async function gameCommand(i: ChatInputCommandInteraction, { random }: Context) {
  const current = games.get(i.user.id);
  if (!current || current.game.result) start(i.user.id, random);
  return i.reply(gameView(i.user.id, lastFrame(i.user.id)));
}

export async function gameButton(i: ButtonInteraction, action: string, token: number, { random, sleep }: Context) {
  const userId = i.user.id;
  const current = games.get(userId);
  if (action === 'again') {
    if (!current || current.game.result) start(userId, random);
    return i.update(gameView(userId, lastFrame(userId)));
  }
  if (!current) {
    return i.update({
      content: '', components: [],
      embeds: [new EmbedBuilder().setColor(0x8b8d98).setTitle('사라진 게임이에요').setDescription('봇이 다시 켜지면서 게임이 지워졌어요. `/게임`으로 새로 시작하세요.')],
    });
  }
  // 장면을 보여주는 중에 또 누르면 무시한다. 그게 아니라면 예전 메시지의 버튼이니 지금 상태를 다시 그린다.
  if (current.playing) return i.deferUpdate();
  if (current.token !== token || !current.game.act(action as Action)) return i.update(gameView(userId, lastFrame(userId)));

  current.token = ++lastToken;
  current.playing = true;
  try {
    await i.update(gameView(userId, 0));
    for (let shown = 1; shown < current.game.frames.length; shown++) {
      await sleep(FRAME_MS);
      await i.editReply(gameView(userId, shown));
    }
  } finally {
    current.playing = false;
  }
}
