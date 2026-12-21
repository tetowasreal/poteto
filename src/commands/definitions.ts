import {
  ApplicationIntegrationType, InteractionContextType, SlashCommandBuilder, type SlashCommandStringOption,
} from 'discord.js';
import { CATEGORIES } from '../db.js';

export const LIMITS = { title: 100, memo: 500, name: 20 };

const title = (required: boolean) => (o: SlashCommandStringOption) =>
  o.setName('제목').setDescription('무엇을 해야 하나요?').setRequired(required).setMaxLength(LIMITS.title);
const category = (required: boolean) => (o: SlashCommandStringOption) =>
  o.setName('분류').setDescription('일정의 종류').setRequired(required)
    .addChoices(CATEGORIES.map((c) => ({ name: c, value: c })));
const due = (required: boolean) => (o: SlashCommandStringOption) =>
  o.setName('마감').setDescription('예: 12/24 18:00, 내일 오후 3시, 다음주 월요일').setRequired(required)
    .setMaxLength(50).setAutocomplete(true);
const memo = (description: string) => (o: SlashCommandStringOption) =>
  o.setName('메모').setDescription(description).setMaxLength(LIMITS.memo);
const todo = (o: SlashCommandStringOption) =>
  o.setName('일정').setDescription('목록에서 고르세요').setRequired(true).setAutocomplete(true);
const assignment = (o: SlashCommandStringOption) =>
  o.setName('과제').setDescription('목록에서 고르세요').setRequired(true).setAutocomplete(true);

const command = (name: string, description: string) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    // 봇과의 개인 메시지에서만 쓸 수 있고, 서버 없이 내 계정에 바로 설치할 수 있다.
    .setContexts(InteractionContextType.BotDM)
    .setIntegrationTypes(ApplicationIntegrationType.UserInstall, ApplicationIntegrationType.GuildInstall);

export const definitions = [
  command('추가', '새 일정을 등록합니다')
    .addStringOption(title(true))
    .addStringOption(category(true))
    .addStringOption(due(true))
    .addStringOption(memo('덧붙일 내용'))
    .addBooleanOption((o) => o.setName('반복').setDescription('매주 반복할까요?')),
  command('목록', '남은 일정을 마감이 가까운 순서로 봅니다').addStringOption(category(false)),
  command('오늘', '오늘 처리할 일정을 봅니다'),
  command('이번주', '이번 주 일정을 날짜별로 봅니다'),
  command('완료', '끝낸 일정을 완료 처리합니다').addStringOption(todo),
  command('수정', '등록한 일정을 고칩니다')
    .addStringOption(todo)
    .addStringOption(title(false))
    .addStringOption(category(false))
    .addStringOption(due(false))
    .addStringOption(memo('새 메모 (지우려면 - 하나만 입력)'))
    .addBooleanOption((o) => o.setName('반복').setDescription('매주 반복할까요?')),
  command('삭제', '등록한 일정을 지웁니다').addStringOption(todo),
  command('설정', '알림 시점과 아침 브리핑 시간을 보거나 바꿉니다')
    .addStringOption((o) => o.setName('알림').setDescription('예: 3일, 1일, 3시간 (끄려면 끄기)').setMaxLength(100))
    .addStringOption((o) => o.setName('브리핑').setDescription('예: 07:30 (끄려면 끄기)').setMaxLength(20)),
  command('과제', '학생 과제를 안내하고 제출을 확인합니다')
    .addSubcommand((s) => s.setName('등록').setDescription('과제를 내고 학생들에게 안내합니다')
      .addStringOption(title(true)).addStringOption(due(true)).addStringOption(memo('학생에게 전할 내용')))
    .addSubcommand((s) => s.setName('현황').setDescription('누가 제출했는지 봅니다').addStringOption(assignment))
    .addSubcommand((s) => s.setName('삭제').setDescription('과제와 제출 기록을 지웁니다').addStringOption(assignment))
    .addSubcommand((s) => s.setName('학생').setDescription('참여 코드와 참여한 학생을 봅니다'))
    .addSubcommand((s) => s.setName('내보내기').setDescription('학생을 명단에서 뺍니다')
      .addStringOption((o) => o.setName('학생').setDescription('목록에서 고르세요').setRequired(true).setAutocomplete(true))),
  command('참여', '(학생용) 선생님의 과제 알림을 받습니다')
    .addStringOption((o) => o.setName('코드').setDescription('선생님께 받은 6자리 코드').setRequired(true).setMaxLength(10))
    .addStringOption((o) => o.setName('이름').setDescription('선생님이 알아볼 이름 (예: 10301 홍길동)').setRequired(true).setMaxLength(LIMITS.name)),
  command('도움말', '사용법을 봅니다'),
];
