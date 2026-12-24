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
export type Action = 'dealer' | 'self' | Item;

/** 라운드마다 시작 체력과, 장전할 때마다 받는 아이템 수 */
const ROUNDS = [{ hp: 2, items: 0 }, { hp: 4, items: 2 }, { hp: 6, items: 4 }];
export const ROUND_COUNT = ROUNDS.length;
const MAX_ITEMS = 8;

export interface Side {
  hp: number;
  items: Record<Item, number>;
  /** 2: 다음 차례를 쉰다, 1: 이미 쉬었고 자기 차례가 올 때까지 다시 채울 수 없다, 0: 풀림 */
  cuffed: 0 | 1 | 2;
}

/** 한 장면. 화면에는 장면을 하나씩 차례로 보여준다. */
export interface Frame {
  text: string;
  round: number;
  maxHp: number;
  you: number;
  dealer: number;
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
  if (s.sawed) return 'dealer'; // 톱질한 총은 반드시 상대에게 쏜다
  if (chance >= 0.5) {
    if (s.items.cuffs && !s.targetCuffed && total > 1) return 'cuffs';
    if (s.items.saw && chance > 0.5) return 'saw';
  }
  // 확실하지 않으면 딜러는 원작처럼 동전을 던진다. 탄을 세는 사람이 유리해야 재미있다.
  if (!sure) return random() < 0.5 ? 'dealer' : 'self';
  return chance === 1 ? 'dealer' : 'self';
}

export class Game {
  round = 0;
  maxHp = 0;
  you!: Side;
  dealer!: Side;
  shells: boolean[] = [];
  spent: boolean[] = [];
  loaded = { live: 0, blank: 0 };
  sawed = false;
  /** 내가 돋보기로 확인한 지금 탄. 모르면 null */
  known: boolean | null = null;
  result: 'win' | 'lose' | null = null;
  /** 마지막 행동부터 지금까지의 장면들 */
  frames: Frame[] = [];

  constructor(private random: () => number = Math.random) {
    this.startRound();
  }

  canUse(item: Item): boolean {
    if (this.result || !this.you.items[item]) return false;
    if (item === 'cigarette') return this.you.hp < this.maxHp;
    if (item === 'magnifier') return this.known === null;
    if (item === 'saw') return !this.sawed;
    if (item === 'cuffs') return this.dealer.cuffed === 0;
    return true;
  }

  /** 내 행동 하나와, 차례가 넘어갔다면 딜러의 차례까지 진행한다. 할 수 없는 행동이면 아무 일도 없다. */
  act(action: Action): boolean {
    if (this.result) return false;
    if (action !== 'dealer' && action !== 'self') {
      if (!this.canUse(action)) return false;
      this.frames = [];
      this.use(this.you, action);
      return true;
    }
    this.frames = [];
    const next = this.fire(this.you, action === 'dealer' ? this.dealer : this.you);
    if (next === 'pass' && this.passTurn(this.dealer)) this.dealerTurn();
    return true;
  }

  private say(text: string) {
    this.frames.push({
      text, round: this.round, maxHp: this.maxHp, you: this.you.hp, dealer: this.dealer.hp,
      shellsLeft: this.shells.length, loaded: { ...this.loaded }, spent: [...this.spent],
    });
  }

  private int(min: number, max: number) {
    return min + Math.floor(this.random() * (max - min + 1));
  }

  private startRound() {
    this.round++;
    this.maxHp = ROUNDS[this.round - 1]!.hp;
    const side = (): Side => ({ hp: this.maxHp, items: emptyItems(), cuffed: 0 });
    this.you = side();
    this.dealer = side();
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
    this.known = null;
    this.you.cuffed = this.dealer.cuffed = 0;

    const count = ROUNDS[this.round - 1]!.items;
    for (const side of [this.you, this.dealer]) {
      for (let i = 0; i < count; i++) {
        if (ITEM_KEYS.reduce((sum, k) => sum + side.items[k], 0) >= MAX_ITEMS) break;
        side.items[ITEM_KEYS[this.int(0, ITEM_KEYS.length - 1)]!]++;
      }
    }
    this.say(`🔄 총을 장전했다. **실탄 ${live}발, 공포탄 ${total - live}발.** 순서는 아무도 모른다.${count ? ` 아이템도 ${count}개씩 받았다.` : ''}`);
  }

  /** 총을 쏜다. pass: 차례가 넘어감, again: 한 번 더, reset: 새로 장전했거나 끝나서 차례를 처음부터 */
  private fire(shooter: Side, target: Side): 'pass' | 'again' | 'reset' {
    const mine = shooter === this.you;
    const self = shooter === target;
    this.say(mine
      ? (self ? '🔫 총구를 나에게 돌리고 방아쇠를 당긴다…' : '🔫 딜러를 겨누고 방아쇠를 당긴다…')
      : (self ? '🔫 딜러가 자기 머리에 총구를 댄다…' : '🔫 딜러가 나를 겨눈다…'));

    const live = this.takeShell();
    const damage = live ? (this.sawed ? 2 : 1) : 0;
    this.sawed = false;
    target.hp = Math.max(0, target.hp - damage);
    if (live) this.say(`💥 **탕!** ${target === this.you ? '내가' : '딜러가'} 맞았다. 체력 -${damage}`);
    else this.say(self && this.shells.length ? `💨 *틱.* 공포탄이다. ${mine ? '내가' : '딜러가'} 한 번 더 한다.` : '💨 *틱.* 공포탄이다.');

    if (this.finishRound() || this.reloadIfEmpty()) return 'reset'; // 새로 장전하면 언제나 내 차례부터 시작한다
    return live || !self ? 'pass' : 'again';
  }

  private takeShell(): boolean {
    const live = this.shells.shift()!;
    this.spent.push(live);
    this.known = null;
    return live;
  }

  private finishRound(): boolean {
    if (this.you.hp <= 0) {
      this.result = 'lose';
      this.say('☠️ 눈앞이 캄캄해진다. **딜러의 승리.**');
      return true;
    }
    if (this.dealer.hp > 0) return false;
    if (this.round === ROUND_COUNT) {
      this.result = 'win';
      this.say('🏆 딜러가 쓰러졌다. **내가 이겼다!** 돈가방을 챙겨 나간다. 💰');
    } else {
      this.say(`✅ **${this.round}라운드 승리!** 딜러가 다시 일어난다…`);
      this.startRound();
    }
    return true;
  }

  private reloadIfEmpty(): boolean {
    if (this.shells.length) return false;
    this.reload();
    return true;
  }

  /** next에게 차례를 넘긴다. 수갑 때문에 쉬면 false. */
  private passTurn(next: Side): boolean {
    if (next.cuffed === 2) {
      next.cuffed = 1;
      this.say(next === this.you ? '⛓️ 수갑 때문에 내 차례를 건너뛴다.' : '⛓️ 딜러는 수갑 때문에 움직이지 못한다. 다시 내 차례다.');
      return false;
    }
    next.cuffed = 0;
    return true;
  }

  /** 아이템을 쓴다. 돋보기로 본 탄을 돌려준다. */
  private use(side: Side, item: Item): boolean | null {
    const mine = side === this.you;
    const other = mine ? this.dealer : this.you;
    const who = mine ? '' : '딜러가 ';
    const { icon } = ITEMS[item];
    side.items[item]--;
    switch (item) {
      case 'magnifier': {
        const live = this.shells[0]!;
        if (mine) this.known = live;
        this.say(mine ? `${icon} 약실을 들여다봤다. 지금 탄은 **${live ? '실탄' : '공포탄'}**이다.` : `${icon} 딜러가 약실을 들여다보더니 씩 웃는다.`);
        return live;
      }
      case 'cigarette':
        side.hp = Math.min(this.maxHp, side.hp + 1);
        this.say(`${icon} ${who}담배를 피웠다. 체력 +1`);
        break;
      case 'beer': {
        const live = this.takeShell();
        this.say(`${icon} ${who}맥주를 마시고 탄을 하나 빼냈다. **${live ? '실탄' : '공포탄'}**이었다.`);
        this.reloadIfEmpty();
        break;
      }
      case 'saw':
        this.sawed = true;
        this.say(`${icon} ${who}총열을 잘라냈다. 다음 한 발은 피해가 두 배다.`);
        break;
      case 'cuffs':
        other.cuffed = 2;
        this.say(mine ? `${icon} 딜러에게 수갑을 채웠다. 다음 차례를 쉰다.` : `${icon} 딜러가 나에게 수갑을 채웠다. 다음 차례를 쉰다.`);
        break;
    }
    return null;
  }

  private dealerTurn() {
    let known: boolean | null = null;
    for (;;) {
      const live = this.shells.filter(Boolean).length;
      const action = dealerAction({
        live, blank: this.shells.length - live, known, items: this.dealer.items, hp: this.dealer.hp, maxHp: this.maxHp,
        sawed: this.sawed, targetCuffed: this.you.cuffed !== 0,
      }, this.random);
      if (action !== 'dealer' && action !== 'self') {
        const seen = this.use(this.dealer, action);
        if (action === 'magnifier') known = seen;
        if (action === 'beer') known = null;
        continue;
      }
      // 'dealer'는 언제나 "상대에게 쏘기"라는 뜻이라, 딜러가 고르면 내가 맞는다.
      const next = this.fire(this.dealer, action === 'dealer' ? this.you : this.dealer);
      known = null;
      if (next === 'reset' || (next === 'pass' && this.passTurn(this.you))) return;
    }
  }
}
