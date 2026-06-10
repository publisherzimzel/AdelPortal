import fs from 'fs';
import path from 'path';
import { database } from './database.js';
import { config } from './config.js';
import { buildCeoExportJson } from './ceo-export.js';

const REPORTS_DIR = path.resolve('./data/weekly-reports');

class ScheduledReportService {
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private lastRunWeek = '';

  start(): void {
    if (this.intervalId) return;
    if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

    const ms = config.scheduledReports.checkIntervalMs;
    console.log(`Scheduled reports check every ${ms / 3600000}h`);
    this.intervalId = setInterval(() => this.maybeRunWeekly(), ms);
    this.maybeRunWeekly();
  }

  stop(): void {
    if (this.intervalId) { clearInterval(this.intervalId); this.intervalId = null; }
  }

  async maybeRunWeekly(): Promise<void> {
    const now = new Date();
    const weekKey = `${now.getFullYear()}-W${getWeekNumber(now)}`;
    if (weekKey === this.lastRunWeek) return;

    const day = now.getUTCDay();
    const hour = now.getUTCHours();
    if (day !== config.scheduledReports.dayOfWeek || hour < config.scheduledReports.hourUtc) return;

    await this.generateWeeklyReport(weekKey);
    this.lastRunWeek = weekKey;
  }

  async generateWeeklyReport(weekKey?: string): Promise<string> {
    const key = weekKey ?? `${new Date().getFullYear()}-W${getWeekNumber(new Date())}`;
    const analysis = database.getLatestYieldAnalysis();
    const health = {
      sspRows: database.getReportRows('ssp').length,
      dspRows: database.getReportRows('dsp').length,
      publishers: database.getPublisherHierarchy().length,
      advertisers: database.getAdvertiserHierarchy().length,
    };

    const prevPath = path.join(REPORTS_DIR, 'latest.json');
    let previous: Record<string, unknown> | null = null;
    if (fs.existsSync(prevPath)) {
      try { previous = JSON.parse(fs.readFileSync(prevPath, 'utf-8')) as Record<string, unknown>; } catch { /* */ }
    }

    const report = {
      week: key,
      generatedAt: new Date().toISOString(),
      health,
      analysis: buildCeoExportJson(),
      deltas: previous ? {
        sspRows: health.sspRows - Number((previous.health as Record<string, number>)?.sspRows ?? 0),
        dspRows: health.dspRows - Number((previous.health as Record<string, number>)?.dspRows ?? 0),
        exchangeProfit: (analysis?.exchangeProfitScore ?? 0) - Number((previous.analysis as Record<string, Record<string, number>>)?.scores?.exchangeProfit ?? 0),
      } : null,
    };

    const filePath = path.join(REPORTS_DIR, `weekly-${key}.json`);
    fs.writeFileSync(filePath, JSON.stringify(report, null, 2));
    fs.writeFileSync(prevPath, JSON.stringify(report, null, 2));
    console.log(`Weekly report saved: ${filePath}`);

    if (config.scheduledReports.webhookUrl) {
      await this.postWebhook(report).catch((e) => console.warn(`Webhook failed: ${e}`));
    }

    return filePath;
  }

  private async postWebhook(report: Record<string, unknown>): Promise<void> {
    const url = config.scheduledReports.webhookUrl;
    if (!url) return;
    const analysis = report.analysis as Record<string, unknown>;
    const scores = analysis?.scores as Record<string, number> | undefined;
    const health = report.health as Record<string, number>;
    const deltas = report.deltas as Record<string, number> | null;

    const text = [
      `📊 AdelProject Weekly — ${report.week}`,
      `SSP: ${health.sspRows} rows (${deltas ? `${deltas.sspRows >= 0 ? '+' : ''}${deltas.sspRows}` : 'n/a'})`,
      `DSP: ${health.dspRows} rows`,
      `Exchange Profit Score: ${scores?.exchangeProfit ?? '—'}`,
      `Audit: ${(analysis?.dataQuality as Record<string, string>)?.auditGrade ?? '—'}`,
    ].join('\n');

    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, report }),
    });
  }
}

function getWeekNumber(d: Date): number {
  const start = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - start.getTime()) / 86400000 + start.getUTCDay() + 1) / 7);
}

export const scheduledReportService = new ScheduledReportService();
