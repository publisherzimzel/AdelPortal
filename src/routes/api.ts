import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { browserManager } from '../playwright/browser.js';
import { refreshService } from '../services/refresh.js';
import { database } from '../services/database.js';
import { dashboardDiscovery } from '../playwright/discovery.js';
import { reportCollector } from '../playwright/report-collector.js';
import { adOpsAnalysisEngine } from '../analysis/engine.js';
import { adOpsCopilot } from '../services/adops-copilot.js';
import { buildAuditPack, exportReportsCsv, exportSitePartnerMatrixCsv } from '../services/export.js';
import { buildCeoExportHtml, buildCeoExportJson } from '../services/ceo-export.js';
import { actionTracking } from '../services/action-tracking.js';
import { scheduledReportService } from '../services/scheduled-reports.js';
import { compareRunSnapshots } from '../analysis/snapshot-diff.js';

const apiLimiter = rateLimit({ windowMs: 60000, max: 60, standardHeaders: true, legacyHeaders: false });

export const apiRouter = Router();
apiRouter.use(apiLimiter);

apiRouter.get('/health', (_req, res) => {
  const ssp = database.getReportRows('ssp');
  const dsp = database.getReportRows('dsp');
  const analysis = database.getLatestYieldAnalysis();
  res.json({
    status: 'ok',
    platform: 'ad_exchange',
    mode: 'yield_optimization_adops',
    browserConnected: browserManager.isConnected(),
    loggedIn: browserManager.isLoggedIn(),
    lastRefresh: database.getLastRefresh(),
    sspRowCount: ssp.length,
    dspRowCount: dsp.length,
    publisherCount: database.getPublisherHierarchy().length,
    advertiserCount: database.getAdvertiserHierarchy().length,
    rtbEndpointCount: database.getRtbEndpoints().length,
    hasAnalysis: analysis !== null,
    dataQuality: analysis?.dataQuality ?? null,
    reconciliation: analysis?.reconciliation ?? null,
    collectionRun: database.getLatestCollectionRun(),
    isRefreshing: refreshService.isRefreshing(),
    lastRefreshResult: refreshService.getLastRefreshResult(),
  });
});

apiRouter.get('/runs', (req, res) => {
  const limit = parseInt(String(req.query.limit ?? '20'), 10);
  res.json({ runs: database.listCollectionRuns(limit) });
});

apiRouter.get('/runs/:runId', (req, res) => {
  const manifest = database.getCollectionRun(req.params.runId);
  if (!manifest) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  res.json({ manifest });
});

apiRouter.get('/export/audit-pack', (req, res) => {
  const runId = req.query.runId as string | undefined;
  res.json(buildAuditPack(runId));
});

apiRouter.get('/export/reports.csv', (req, res) => {
  const side = req.query.side as 'ssp' | 'dsp' | undefined;
  const csv = exportReportsCsv(side);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="adelion-reports${side ? `-${side}` : ''}.csv"`);
  res.send(csv);
});

apiRouter.get('/export/site-partner-matrix.csv', (_req, res) => {
  const csv = exportSitePartnerMatrixCsv();
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="site-partner-matrix.csv"');
  res.send(csv);
});

apiRouter.get('/export/ceo-pack', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(buildCeoExportHtml());
});

apiRouter.get('/export/ceo-pack.json', (_req, res) => {
  res.json(buildCeoExportJson());
});

apiRouter.get('/actions', (_req, res) => {
  res.json({ actions: actionTracking.getAll() });
});

apiRouter.post('/actions/status', (req, res) => {
  const text = String(req.body?.text ?? '').trim();
  const status = String(req.body?.status ?? 'open');
  if (!text) {
    res.status(400).json({ error: 'text is required' });
    return;
  }
  if (!['open', 'done', 'snoozed', 'applied'].includes(status)) {
    res.status(400).json({ error: 'invalid status' });
    return;
  }
  res.json(actionTracking.setStatus(text, status as 'open' | 'done' | 'snoozed' | 'applied', req.body?.notes));
});

apiRouter.get('/runs/compare/:runA/:runB', (req, res) => {
  const comparison = compareRunSnapshots(req.params.runA, req.params.runB);
  if (!comparison) {
    res.status(404).json({ error: 'Snapshots not found for comparison' });
    return;
  }
  res.json({ comparison });
});

apiRouter.post('/reports/weekly', async (_req, res) => {
  try {
    const path = await scheduledReportService.generateWeeklyReport();
    res.json({ status: 'ok', path });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Failed' });
  }
});

apiRouter.get('/reports', (_req, res) => {
  res.json({ ssp: database.getReportRows('ssp'), dsp: database.getReportRows('dsp') });
});

apiRouter.get('/reports/ssp', (_req, res) => {
  res.json({ rows: database.getReportRows('ssp'), count: database.getReportRows('ssp').length });
});

apiRouter.get('/reports/dsp', (_req, res) => {
  res.json({ rows: database.getReportRows('dsp'), count: database.getReportRows('dsp').length });
});

apiRouter.get('/publishers', (_req, res) => {
  res.json({ publishers: database.getPublisherHierarchy() });
});

apiRouter.get('/advertisers', (_req, res) => {
  res.json({ advertisers: database.getAdvertiserHierarchy() });
});

apiRouter.get('/rtb-endpoints', (_req, res) => {
  res.json({ endpoints: database.getRtbEndpoints() });
});

apiRouter.get('/profit-scores', (req, res) => {
  const type = req.query.type as string | undefined;
  const scores = database.getProfitScores(type);
  res.json({ scores, top: scores.slice(0, 10), bottom: [...scores].sort((a, b) => a.exchangeProfitScore - b.exchangeProfitScore).slice(0, 10) });
});

apiRouter.get('/analysis', (_req, res) => {
  res.json({ analysis: database.getLatestYieldAnalysis() });
});

apiRouter.get('/campaigns', (_req, res) => {
  res.json({ rows: database.getReportRows('ssp'), count: database.getReportRows('ssp').length });
});

apiRouter.get('/discovery', (_req, res) => {
  res.json({ discovery: database.getLatestDiscovery() });
});

apiRouter.get('/top-performers', (_req, res) => {
  res.json({ performers: database.getProfitScores('publisher').slice(0, 10) });
});

apiRouter.get('/worst-performers', (_req, res) => {
  const s = database.getProfitScores('publisher');
  res.json({ performers: [...s].sort((a, b) => a.exchangeProfitScore - b.exchangeProfitScore).slice(0, 10) });
});

apiRouter.post('/refresh', async (_req, res) => {
  try {
    await refreshService.refreshAll();
    res.json({ status: 'ok' });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Failed' });
  }
});

apiRouter.post('/login', async (_req, res) => {
  try {
    const ok = await browserManager.login();
    res.json({ loggedIn: ok });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Failed' });
  }
});

apiRouter.post('/discover', async (_req, res) => {
  try {
    res.json(await dashboardDiscovery.discoverDashboardDataSources());
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Failed' });
  }
});

apiRouter.post('/collect-reports', async (_req, res) => {
  try {
    const result = await reportCollector.collectAllReports();
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Failed' });
  }
});

const chatLimiter = rateLimit({ windowMs: 60000, max: 30, standardHeaders: true, legacyHeaders: false });

apiRouter.post('/chat', chatLimiter, async (req, res) => {
  try {
    const message = String(req.body?.message ?? '').trim();
    if (!message) {
      res.status(400).json({ error: 'message is required' });
      return;
    }
    const response = await adOpsCopilot.chat(message);
    res.json(response);
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Chat failed' });
  }
});

apiRouter.post('/analyze', async (_req, res) => {
  try {
    const analysis = await adOpsAnalysisEngine.runFullAnalysis(
      database.getReportRows('ssp'),
      database.getReportRows('dsp'),
      database.getPublisherHierarchy(),
      database.getAdvertiserHierarchy()
    );
    res.json(analysis);
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Failed' });
  }
});
