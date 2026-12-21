import { Client, Events } from 'discord.js';
import { config } from './config.js';
import { definitions } from './commands/definitions.js';
import { handleInteraction } from './commands/router.js';
import { Store } from './db.js';
import { DiscordNotifier } from './notifier.js';
import { Scheduler } from './scheduler.js';

const store = new Store(config.dbPath);
// 슬래시 명령어와 DM 전송만 쓰므로 메시지를 읽는 권한(intent)은 하나도 필요 없다.
const client = new Client({ intents: [] });
const notifier = new DiscordNotifier(client);
const context = { store, notifier, now: Date.now };

client.on(Events.InteractionCreate, (interaction) => handleInteraction(interaction, context));
client.on(Events.Error, (error) => console.error('디스코드 연결 오류:', error));

client.once(Events.ClientReady, async (ready) => {
  await ready.application.commands.set(definitions);
  new Scheduler(store, notifier).start();
  console.log(`${ready.user.tag} 준비 완료. 명령어 ${definitions.length}개를 등록했습니다.`);
  console.log(`내 계정에 추가하기: https://discord.com/oauth2/authorize?client_id=${ready.application.id}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await client.destroy();
    store.close();
    process.exit(0);
  });
}

try {
  await client.login(config.token);
} catch (error) {
  console.error('디스코드에 로그인하지 못했습니다. .env의 DISCORD_TOKEN이 맞는지 확인하세요.');
  console.error(error);
  process.exit(1);
}
