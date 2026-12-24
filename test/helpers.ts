import { Client, type Interaction } from 'discord.js';
import { handleInteraction } from '../src/commands/router.js';
import { Store } from '../src/db.js';
import { DiscordNotifier } from '../src/notifier.js';
import { Scheduler } from '../src/scheduler.js';
import { kst } from '../src/time.js';

export const at = (iso: string) => Date.parse(`${iso}:00+09:00`);

export interface Dm { to: string; text: string; buttons: string[] }

const textOf = (m: any) =>
  [m.content, ...(m.embeds ?? []).flatMap((e: any) => [e.title, e.description, e.footer?.text])].filter(Boolean).join('\n');
const buttonsOf = (m: any): string[] => (m.components ?? []).flatMap((r: any) => r.components.map((c: any) => c.custom_id));

/** 진짜 discord.js에 가짜 디스코드 서버를 붙인다. 네트워크만 가짜이고 나머지는 실제 코드가 돈다. */
export class World {
  time: number;
  store = new Store(':memory:');
  dms: Dm[] = [];
  random: () => number = Math.random;
  /** 사용자 id -> 봇이 보낸 마지막 메시지의 지금 모습 */
  screen = new Map<string, { text: string; buttons: string[]; edits: number }>();
  /** 마지막 응답에 달린 버튼 */
  buttons: string[] = [];
  /** 사용자 id -> DM을 보낼 때 돌려줄 오류 */
  dmError = new Map<string, { status: number; code: number }>();
  client: Client;
  scheduler: Scheduler;
  private responses = new Map<string, any[]>();
  private seq = 1000;

  constructor(start: string) {
    this.time = at(start);
    this.client = new Client({ intents: [], rest: { retries: 0, makeRequest: (url, init) => this.discord(url, init) as any } });
    this.client.rest.setToken('test');
    (this.client as any).user = { id: '1' }; // 실제로는 로그인할 때 채워진다
    const notifier = new DiscordNotifier(this.client);
    const now = () => this.time;
    this.scheduler = new Scheduler(this.store, notifier, now);
    this.client.on('interactionCreate', (i: Interaction) => {
      this.pending = handleInteraction(i, { store: this.store, notifier, screens: notifier, now, random: () => this.random(), sleep: async () => {} });
    });
  }
  private pending: Promise<void> = Promise.resolve();

  private async discord(url: string, init: any): Promise<Response> {
    const path = new URL(url).pathname.replace(/^\/api\/v\d+/, '');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    const message = (channel: string) => ({
      id: String(this.seq++), channel_id: channel, type: 0, content: '', embeds: [], attachments: [], components: [], mentions: [],
      author: { id: '1', username: 'bot', discriminator: '0', avatar: null, bot: true }, timestamp: new Date().toISOString(),
    });
    let m;
    if (path === '/users/@me/channels') {
      return json({ id: `9${body.recipient_id}`, type: 1, recipients: [{ id: body.recipient_id, username: 'u', discriminator: '0', avatar: null }] });
    }
    if ((m = path.match(/^\/channels\/9(\d+)\/messages$/))) {
      const error = this.dmError.get(m[1]!);
      if (error) return json({ code: error.code, message: 'error' }, error.status);
      this.dms.push({ to: m[1]!, text: textOf(body), buttons: buttonsOf(body) });
      this.screen.set(m[1]!, { text: textOf(body), buttons: buttonsOf(body), edits: 0 });
      return json(message(`9${m[1]}`));
    }
    if ((m = path.match(/^\/channels\/9(\d+)\/messages\/\d+$/)) && init.method === 'PATCH') {
      this.screen.set(m[1]!, { text: textOf(body), buttons: buttonsOf(body), edits: this.screen.get(m[1]!)!.edits + 1 });
      return json(message(`9${m[1]}`));
    }
    if ((m = path.match(/^\/interactions\/\d+\/(\w+)\/callback$/))) {
      this.responses.get(m[1]!)!.push(body.data ?? {});
      return new Response(null, { status: 204 });
    }
    if ((m = path.match(/^\/webhooks\/\d+\/(\w+)/))) {
      this.responses.get(m[1]!)!.push(body);
      return json(message('90'));
    }
    throw new Error(`예상하지 못한 요청: ${path}`);
  }

  private async interact(user: string, type: number, data: object, extra: object = {}) {
    const token = `t${this.seq++}`;
    const out: any[] = [];
    this.responses.set(token, out);
    (this.client as any).actions.InteractionCreate.handle({
      id: String(this.seq++), application_id: '1', type, token, version: 1, locale: 'ko', context: 1,
      channel: { id: `9${user}`, type: 1 }, channel_id: `9${user}`, app_permissions: '0', entitlements: [],
      authorizing_integration_owners: { 1: user }, attachment_size_limit: 1000,
      user: { id: user, username: `u${user}`, discriminator: '0', avatar: null }, data, ...extra,
    });
    await this.pending;
    this.buttons = buttonsOf(out.at(-1) ?? {});
    return out;
  }

  /** run('10', '추가', {제목: '...'}). 응답을 모두 이어 붙여 돌려준다. */
  async run(user: string, name: string, options: Record<string, string | boolean> = {}): Promise<string> {
    const opts = Object.entries(options).map(([n, value]) => ({ name: n, type: typeof value === 'boolean' ? 5 : 3, value }));
    const out = await this.interact(user, 2, {
      id: '5', name, type: 1, options: opts,
    });
    return out.map(textOf).join('\n');
  }

  async press(user: string, customId: string): Promise<string> {
    const out = await this.interact(user, 3, { custom_id: customId, component_type: 2 }, {
      message: { id: '7', channel_id: `9${user}`, type: 0, content: '', embeds: [], attachments: [], components: [], mentions: [], author: { id: '1', username: 'bot', discriminator: '0', avatar: null }, timestamp: new Date().toISOString() },
    });
    return out.map(textOf).join('\n');
  }

  async complete(user: string, name: string, option: string, value: string): Promise<{ name: string; value: string }[]> {
    const opts = [{ name: option, type: 3, value, focused: true }];
    const out = await this.interact(user, 4, { id: '5', name, type: 1, options: opts });
    return out[0].choices;
  }

  /** 스케줄러처럼 1분씩 시간을 흘려보내고, 그동안 온 DM을 [시각, DM]으로 돌려준다. */
  async advanceTo(iso: string): Promise<[string, Dm][]> {
    const log: [string, Dm][] = [];
    while (this.time < at(iso)) {
      this.time += 60_000;
      for (const dm of await this.tick()) log.push([kst(this.time).toFormat('MM-dd HH:mm'), dm]);
    }
    return log;
  }

  async tick(): Promise<Dm[]> {
    const before = this.dms.length;
    await this.scheduler.checkDeadlines();
    await this.scheduler.checkBriefings();
    return this.dms.slice(before);
  }
}
