import { config } from './config.js';

export interface RefreshNotification {
  event: 'refresh_completed' | 'refresh_failed';
  runId: string;
  sspRows: number;
  dspRows: number;
  auditGrade?: string;
  error?: string;
  finishedAt: string;
}

export async function notifyRefreshResult(payload: RefreshNotification): Promise<void> {
  const url = config.scheduledReports.webhookUrl;
  if (!url) return;

  const icon = payload.event === 'refresh_completed' ? '✅' : '❌';
  const text = [
    `${icon} AdelPortal refresh ${payload.event === 'refresh_completed' ? 'complete' : 'failed'}`,
    `Run: ${payload.runId}`,
    `SSP: ${payload.sspRows} rows · DSP: ${payload.dspRows} rows`,
    payload.auditGrade ? `Audit: ${payload.auditGrade}` : '',
    payload.error ? `Error: ${payload.error}` : '',
  ].filter(Boolean).join('\n');

  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, ...payload }),
    });
  } catch (e) {
    console.warn(`Refresh webhook failed: ${e instanceof Error ? e.message : e}`);
  }
}
