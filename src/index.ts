import { setTimeout as sleep } from 'node:timers/promises';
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
const context = { store, notifier, screens: notifier, now: Date.now, random: Math.random, sleep: (ms: number) => sleep(ms) };
const scheduler = new Scheduler(store, notifier);

client.on(Events.InteractionCreate, (interaction) => handleInteraction(interaction, context));
client.on(Events.Error, (error) => console.error('디스코드 연결 오류:', error));

client.once(Events.ClientReady, async (ready) => {
  // 명령어 등록이 실패해도 이미 등록된 일정의 알림은 나가야 하므로 스케줄러를 먼저 켠다.
  scheduler.start();
  console.log(`${ready.user.tag} 준비 완료.`);
  try {
    await ready.application.commands.set(definitions);
    console.log(`명령어 ${definitions.length}개를 등록했습니다.`);
  } catch (error) {
    console.error('명령어를 등록하지 못했습니다. 알림은 계속 보내지만, 새 명령어가 보이지 않을 수 있습니다.', error);
  }
  console.log(`1. 내 계정에 추가하기: https://discord.com/oauth2/authorize?client_id=${ready.application.id}`);
  // 사용자가 봇을 추가해도 디스코드는 봇에게 알려주지 않는다(공개 웹 주소가 있어야 받는 웹훅으로만 옴).
  // 그래서 봇이 먼저 인사할 수 없으니, 대화를 바로 여는 주소를 함께 알려준다.
  console.log(`2. 추가한 뒤 봇과 대화 열기: https://discord.com/users/${ready.user.id} (프로필에서 메시지 버튼 누르기)`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await scheduler.stop();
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
