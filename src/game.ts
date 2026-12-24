/** 벅샷 룰렛 규칙. 디스코드와 상관없는 순수한 게임 로직만 둔다. */

export const ITEMS = {
  magnifier: { icon: '🔍', name: '돋보기' },
  cigarette: { icon: '🚬', name: '담배' },
  beer: { icon: '🍺', name: '맥주' },
  saw: { icon: '🪚', name: '쇠톱' },
  cuffs: { icon: '⛓️', name: '수갑' },
} as const;
export type Item = keyof typeof ITEMS;
export const ITEM_KEYS = Object.keys(ITEMS) as Item[];
/** foe: 상대에게 쏘기, self: 나에게 쏘기, 나머지는 아이템 쓰기 */
export type Action = 'foe' | 'self' | Item;
/** 0번과 1번 자리. 혼자 할 때는 1번이 딜러다. */
export type Seat = 0 | 1;
const other = (seat: Seat): Seat => (seat === 0 ? 1 : 0);

/** 라운드마다 시작 체력과, 장전할 때마다 받는 아이템 수 */
const ROUNDS = [{ hp: 2, items: 0 }, { hp: 4, items: 2 }, { hp: 6, items: 4 }];
export const ROUND_COUNT = ROUNDS.length;
const MAX_ITEMS = 8;
/** 친구와 할 때는 세 라운드 중 두 번 먼저 이기면 승리 */
const WINS_NEEDED = 2;

export interface Side {
  hp: number;
  items: Record<Item, number>;
  /** 2: 다음 차례를 쉰다, 1: 이미 쉬었고 자기 차례가 올 때까지 다시 채울 수 없다, 0: 풀림 */
  cuffed: 0 | 1 | 2;
}

/** 한 장면. 화면에는 장면을 하나씩 차례로 보여준다. */
export interface Frame {
  /** 자리마다 보이는 글이 다르다. 예를 들어 돋보기로 본 탄은 본 사람에게만 알려준다. */
  texts: [string, string];
  round: number;
  maxHp: number;
  hp: [number, number];
  wins: [number, number];
  shellsLeft: number;
  loaded: { live: number; blank: number };
  /** 이번 장전에서 이미 나온 탄. true가 실탄 */
  spent: boolean[];
}

const emptyItems = (): Record<Item, number> => ({ magnifier: 0, cigarette: 0, beer: 0, saw: 0, cuffs: 0 });

/** 딜러가 알 수 있는 정보만으로 다음 행동을 정한다. 총 안의 순서는 넘겨주지 않으므로 속임수를 쓸 수 없다. */
export function dealerAction(
  s: { live: number; blank: number; known: boolean | null; items: Record<Item, number>; hp: number; maxHp: number; sawed: boolean; targetCuffed: boolean },
  random: () => number,
): Action {
  const total = s.live + s.blank;
  const chance = s.known === null ? s.live / total : Number(s.known);
  const sure = chance === 0 || chance === 1;

  if (s.items.cigarette && s.hp < s.maxHp) return 'cigarette';
  if (s.items.magnifier && !sure) return 'magnifier';
  if (s.items.beer && !sure && chance <= 0.5 && total > 1) return 'beer';
  if (s.sawed) return 'foe'; // 톱질한 총은 반드시 상대에게 쏜다
  if (chance >= 0.5) {
    if (s.items.cuffs && !s.targetCuffed && total > 1) return 'cuffs';
    if (s.items.saw && chance > 0.5) return 'saw';
  }
  // 확실하지 않으면 딜러는 원작처럼 동전을 던진다. 탄을 세는 사람이 유리해야 재미있다.
  if (!sure) return random() < 0.5 ? 'foe' : 'self';
  return chance === 1 ? 'foe' : 'self';
}

export class Game {
  round = 0;
  maxHp = 0;
  players!: [Side, Side];
  turn: Seat = 0;
  wins: [number, number] = [0, 0];
  winner: Seat | null = null;
  shells: boolean[] = [];
  spent: boolean[] = [];
  loaded = { live: 0, blank: 0 };
  sawed = false;
  /** 자리마다 돋보기로 확인한 지금 탄. 모르면 null */
  known: [boolean | null, boolean | null] = [null, null];
  /** 마지막 행동부터 지금까지의 장면들 */
  frames: Frame[] = [];
  /** 상대를 부르는 말 */
  readonly foe: string;

  /** solo면 딜러와, 아니면 사람끼리 겨룬다. */
  constructor(readonly solo: boolean, private random: () => number = Math.random) {
    this.foe = solo ? '딜러' : '상대';
    // 딜러와 할 때는 언제나 내가 먼저, 친구와 할 때는 첫 순서를 뽑는다.
    this.startRound(solo ? 0 : (this.int(0, 1) as Seat));
  }

  canUse(seat: Seat, item: Item): boolean {
    const me = this.players[seat];
    if (this.winner !== null || this.turn !== seat || !me.items[item]) return false;
    if (item === 'cigarette') return me.hp < this.maxHp;
    if (item === 'magnifier') return this.known[seat] === null;
    if (item === 'saw') return !this.sawed;
    if (item === 'cuffs') return this.players[other(seat)].cuffed === 0;
    return true;
  }

  /** 행동 하나를 하고, 딜러의 차례가 되면 그것까지 진행한다. 할 수 없는 행동이면 아무 일도 없이 false. */
  act(seat: Seat, action: Action): boolean {
    const shot = action === 'foe' || action === 'self';
    if (this.winner !== null || this.turn !== seat || (!shot && !this.canUse(seat, action))) return false;
    this.frames = [];
    this.step(seat, action);
    while (this.solo && this.winner === null && this.turn === 1) this.step(1, this.dealerChoice());
    return true;
  }

  /** 판을 포기한다. 상대가 이긴다. */
  resign(seat: Seat): boolean {
    if (this.winner !== null) return false;
    this.frames = [];
    this.winner = other(seat);
    this.say(seat, '🏳️ 총을 내려놓고 나갔다. **상대의 승리.**', '🏳️ 상대가 총을 내려놓고 나갔다. **내가 이겼다!**');
    return true;
  }

  /** 장면을 하나 남긴다. seat 자리의 사람에게는 mine을, 맞은편에게는 theirs를 보여준다. */
  private say(seat: Seat, mine: string, theirs: string) {
    this.frames.push({
      texts: seat === 0 ? [mine, theirs] : [theirs, mine],
      round: this.round, maxHp: this.maxHp, hp: [this.players[0].hp, this.players[1].hp], wins: [...this.wins],
      shellsLeft: this.shells.length, loaded: { ...this.loaded }, spent: [...this.spent],
    });
  }

  private int(min: number, max: number) {
    return min + Math.floor(this.random() * (max - min + 1));
  }

  private startRound(first: Seat) {
    this.round++;
    this.turn = first;
    this.maxHp = ROUNDS[this.round - 1]!.hp;
    const side = (): Side => ({ hp: this.maxHp, items: emptyItems(), cuffed: 0 });
    this.players = [side(), side()];
    this.reload();
  }

  private reload() {
    const total = this.int(2, 8);
    const live = Math.floor(total / 2) + (total % 2 ? this.int(0, 1) : 0);
    this.shells = Array.from({ length: total }, (_, i) => i < live);
    for (let i = total - 1; i > 0; i--) {
      const j = this.int(0, i);
      [this.shells[i], this.shells[j]] = [this.shells[j]!, this.shells[i]!];
    }
    this.loaded = { live, blank: total - live };
    this.spent = [];
    this.sawed = false;
    this.known = [null, null];

    const count = ROUNDS[this.round - 1]!.items;
    for (const side of this.players) {
      side.cuffed = 0;
      for (let i = 0; i < count; i++) {
        if (ITEM_KEYS.reduce((sum, k) => sum + side.items[k], 0) >= MAX_ITEMS) break;
        side.items[ITEM_KEYS[this.int(0, ITEM_KEYS.length - 1)]!]++;
      }
    }
    const text = `🔄 총을 장전했다. **실탄 ${live}발, 공포탄 ${total - live}발.** 순서는 아무도 모른다.${count ? ` 아이템도 ${count}개씩 받았다.` : ''}`;
    this.say(0, text, text);
  }

  private step(seat: Seat, action: Action) {
    if (action === 'foe' || action === 'self') this.fire(seat, action === 'self' ? seat : other(seat));
    else this.use(seat, action);
  }

  private fire(seat: Seat, target: Seat) {
    const { foe } = this;
    const self = seat === target;
    if (self) this.say(seat, '🔫 총구를 나에게 돌리고 방아쇠를 당긴다…', `🔫 ${foe}가 자기 머리에 총구를 댄다…`);
    else this.say(seat, `🔫 ${foe}를 겨누고 방아쇠를 당긴다…`, `🔫 ${foe}가 나를 겨눈다…`);

    const live = this.takeShell();
    const again = self && !live;
    if (live) {
      const damage = this.sawed ? 2 : 1;
      this.players[target].hp = Math.max(0, this.players[target].hp - damage);
      this.sawed = false;
      this.say(target, `💥 **탕!** 내가 맞았다. 체력 -${damage}`, `💥 **탕!** ${foe}가 맞았다. 체력 -${damage}`);
    } else {
      this.sawed = false;
      const more = again && this.shells.length > 0;
      this.say(seat, `💨 *틱.* 공포탄이다.${more ? ' 내가 한 번 더 한다.' : ''}`, `💨 *틱.* 공포탄이다.${more ? ` ${foe}가 한 번 더 한다.` : ''}`);
    }

    if (this.players[target].hp <= 0) return this.finishRound(other(target));
    if (!this.shells.length && this.solo) {
      this.turn = 0; // 딜러와 할 때는 새로 장전하면 언제나 내 차례부터다
      return this.reload();
    }
    if (!again) this.passTurn(other(seat));
    if (!this.shells.length) this.reload();
  }

  private takeShell(): boolean {
    const live = this.shells.shift()!;
    this.spent.push(live);
    this.known = [null, null];
    return live;
  }

  private finishRound(winner: Seat) {
    const { foe, solo } = this;
    this.wins[winner]++;
    // 딜러에게는 한 번만 져도 끝이고, 이기려면 모든 라운드를 이겨야 한다.
    if (solo ? winner === 1 || this.round === ROUND_COUNT : this.wins[winner] === WINS_NEEDED) {
      this.winner = winner;
      this.say(winner,
        `🏆 ${foe}가 쓰러졌다. **내가 이겼다!** 돈가방을 챙겨 나간다. 💰`,
        `☠️ 눈앞이 캄캄해진다. **${foe}의 승리.**`);
      return;
    }
    this.say(winner,
      `✅ **${this.round}라운드 승리!** ${foe}가 다시 일어난다…`,
      `💀 **${this.round}라운드 패배.** 정신을 차리고 다시 일어난다…`);
    this.startRound(solo ? 0 : other(winner)); // 친구와 할 때는 진 사람이 먼저 한다
  }

  /** next에게 차례를 넘긴다. next가 수갑을 차고 있으면 지금 사람이 한 번 더 한다. */
  private passTurn(next: Seat) {
    const side = this.players[next];
    if (side.cuffed === 2) {
      side.cuffed = 1;
      this.say(next, '⛓️ 수갑 때문에 내 차례를 건너뛴다.', `⛓️ ${this.foe}는 수갑 때문에 움직이지 못한다. 다시 내 차례다.`);
      return;
    }
    side.cuffed = 0;
    this.turn = next;
  }

  private use(seat: Seat, item: Item) {
    const { foe } = this;
    const { icon } = ITEMS[item];
    const me = this.players[seat];
    const say = (mine: string, theirs: string) => this.say(seat, `${icon} ${mine}`, `${icon} ${theirs}`);
    me.items[item]--;
    switch (item) {
      case 'magnifier': {
        const live = this.shells[0]!;
        this.known[seat] = live;
        say(`약실을 들여다봤다. 지금 탄은 **${live ? '실탄' : '공포탄'}**이다.`, `${foe}가 약실을 들여다보더니 씩 웃는다.`);
        break;
      }
      case 'cigarette':
        me.hp = Math.min(this.maxHp, me.hp + 1);
        say('담배를 피웠다. 체력 +1', `${foe}가 담배를 피웠다. 체력 +1`);
        break;
      case 'beer': {
        const shell = this.takeShell() ? '실탄' : '공포탄';
        say(`맥주를 마시고 탄을 하나 빼냈다. **${shell}**이었다.`, `${foe}가 맥주를 마시고 탄을 하나 빼냈다. **${shell}**이었다.`);
        if (!this.shells.length) this.reload();
        break;
      }
      case 'saw':
        this.sawed = true;
        say('총열을 잘라냈다. 다음 한 발은 피해가 두 배다.', `${foe}가 총열을 잘라냈다. 다음 한 발은 피해가 두 배다.`);
        break;
      case 'cuffs':
        this.players[other(seat)].cuffed = 2;
        say(`${foe}에게 수갑을 채웠다. 다음 차례를 쉰다.`, `${foe}가 나에게 수갑을 채웠다. 다음 차례를 쉰다.`);
        break;
    }
  }

  private dealerChoice(): Action {
    const [you, dealer] = this.players;
    const live = this.shells.filter(Boolean).length;
    return dealerAction({
      live, blank: this.shells.length - live, known: this.known[1], items: dealer.items, hp: dealer.hp, maxHp: this.maxHp,
      sawed: this.sawed, targetCuffed: you.cuffed !== 0,
    }, this.random);
  }
}
