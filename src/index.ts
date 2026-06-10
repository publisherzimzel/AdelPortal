import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { config, validateConfig } from './services/config.js';
import { database } from './services/database.js';
import { apiRouter } from './routes/api.js';
import { browserManager } from './playwright/browser.js';
import { refreshService } from './services/refresh.js';
import { scheduledReportService } from './services/scheduled-reports.js';
import { startMcpServer } from './mcp/server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startExpressServer(): Promise<void> {
  const app = express();

  app.use(cors({ origin: [`http://localhost:${config.server.port}`, `http://127.0.0.1:${config.server.port}`] }));
  app.use(express.json());
  app.use(apiRouter);

  const dashboardPath = path.resolve(__dirname, 'dashboard');
  app.use(express.static(dashboardPath));

  app.get('/', (_req, res) => {
    res.sendFile(path.join(dashboardPath, 'index.html'));
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.listen(config.server.port, config.server.host, () => {
    console.log(`AdelProject server running at http://${config.server.host}:${config.server.port}`);
    console.log(`Dashboard: http://${config.server.host}:${config.server.port}`);
    console.log(`Health: http://${config.server.host}:${config.server.port}/health`);
  });
}

async function main(): Promise<void> {
  validateConfig();
  database.initialize();

  const mode = process.argv[2];

  if (mode === '--mcp') {
    await startMcpServer();
    return;
  }

  console.log('Starting AdelProject - Yield Optimization AdOps Engine');

  await browserManager.initialize();
  await startExpressServer();

  refreshService.startAutoRefresh();
  scheduledReportService.start();

  refreshService.refreshAll().catch((err) => {
    console.warn(`Initial refresh failed: ${err instanceof Error ? err.message : err}`);
  });

  const shutdown = async () => {
    console.log('Shutting down...');
    refreshService.stopAutoRefresh();
    scheduledReportService.stop();
    await browserManager.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
