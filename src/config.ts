import 'dotenv/config';

const token = process.env.DISCORD_TOKEN?.trim();
if (!token) {
  console.error('DISCORD_TOKEN이 없습니다. .env.example을 .env로 복사한 뒤 봇 토큰을 넣어 주세요.');
  process.exit(1);
}

export const config = {
  token,
  dbPath: process.env.DB_PATH?.trim() || 'data/planner.db',
};
