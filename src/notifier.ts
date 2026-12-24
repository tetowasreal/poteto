import { DiscordAPIError, type Client } from 'discord.js';
import type { Message } from './views.js';

/**
 * sent: 보냄
 * blocked: 상대가 DM을 막아 두어 다시 시도해도 소용없음
 * failed: 네트워크 문제 등 일시적인 실패라 다음 주기에 다시 시도해야 함
 */
export type SendResult = 'sent' | 'blocked' | 'failed';

/** 보낸 뒤에 내용을 바꿀 수 있는 메시지. 두 사람의 게임 화면을 함께 움직일 때 쓴다. */
export interface Screen {
  edit(message: Message): Promise<void>;
}

export interface Screens {
  /** 보내지 못하면 null */
  post(userId: string, message: Message): Promise<Screen | null>;
}

export interface Notifier {
  send(userId: string, message: Message): Promise<SendResult>;
}

// 50007: 이 사용자에게 보낼 수 없음, 50278: 함께 있는 서버가 없어 보낼 수 없음, 10013: 없는 사용자
const BLOCKED_CODES = new Set<number | string>([50007, 50278, 10013]);

/** 알림 전송부: 디스코드 개인 메시지로 알림을 보낸다. */
export class DiscordNotifier implements Notifier, Screens {
  constructor(private client: Client) {}

  async post(userId: string, message: Message): Promise<Screen | null> {
    try {
      const sent = await this.client.users.send(userId, message);
      return {
        // 한 사람의 화면을 고치지 못해도 다른 사람의 게임은 계속되어야 한다.
        edit: (next) => sent.edit(next).then(() => {}, (error) => console.error(`게임 화면을 고치지 못했습니다 (${userId}): ${error}`)),
      };
    } catch (error) {
      console.error(`게임 화면을 보내지 못했습니다 (${userId}): ${error}`);
      return null;
    }
  }

  async send(userId: string, message: Message): Promise<SendResult> {
    try {
      // 휴대폰 알림 미리보기에서 내용이 먼저 보이도록 멘션은 맨 뒤에 붙인다.
      const content = [message.content, `<@${userId}>`].filter(Boolean).join(' ');
      await this.client.users.send(userId, { ...message, content, allowedMentions: { users: [userId] } });
      return 'sent';
    } catch (error) {
      if (error instanceof DiscordAPIError && BLOCKED_CODES.has(error.code)) {
        console.warn(`DM을 보낼 수 없는 사용자입니다 (${userId}): ${error.message}`);
        return 'blocked';
      }
      console.error(`DM 전송에 실패해 다음 주기에 다시 시도합니다 (${userId}): ${error}`);
      return 'failed';
    }
  }
}
