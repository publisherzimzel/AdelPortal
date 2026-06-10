import dotenv from 'dotenv';

dotenv.config();

export const config = {
  adelion: {
    username: process.env.ADELION_USERNAME ?? '',
    password: process.env.ADELION_PASSWORD ?? '',
    dashboardUrl: 'https://dashboard.adzim.net/dashboard',
    loginUrl: 'https://dashboard.adzim.net/login',
    baseUrl: 'https://dashboard.adzim.net',
  },
  claude: {
    apiKey: process.env.CLAUDE_API_KEY ?? '',
    model: process.env.CLAUDE_MODEL ?? 'claude-sonnet-4-5',
  },
  server: {
    port: parseInt(process.env.PORT ?? '3001', 10),
    host: process.env.HOST ?? '127.0.0.1',
  },
  refresh: {
    intervalMs: 30 * 60 * 1000,
  },
  browser: {
    sessionPath: './data/browser-session',
    headless: process.env.HEADLESS !== 'false',
    timeout: 60000,
  },
  database: {
    path: process.env.DATABASE_PATH ?? './data/adelproject.db',
  },
  retry: {
    maxRetries: 3,
    delayMs: 2000,
    timeoutMs: 180000,
  },
  scheduledReports: {
    checkIntervalMs: 60 * 60 * 1000,
    dayOfWeek: 1,
    hourUtc: 8,
    webhookUrl: process.env.WEBHOOK_URL ?? '',
  },
} as const;

export function validateConfig(): void {
  const missing: string[] = [];
  if (!config.adelion.username) missing.push('ADELION_USERNAME');
  if (!config.adelion.password) missing.push('ADELION_PASSWORD');
  if (!config.claude.apiKey) missing.push('CLAUDE_API_KEY');
  if (missing.length > 0) {
    console.warn(`Warning: Missing environment variables: ${missing.join(', ')}`);
  }
}
