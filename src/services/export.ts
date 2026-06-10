import { database } from './database.js';
import { ReportRow } from '../types/index.js';
import { rowKey } from '../playwright/parsers.js';

function escapeCsv(val: string): string {
  if (val.includes(',') || val.includes('"') || val.includes('\n')) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function exportReportsCsv(side?: 'ssp' | 'dsp'): string {
  const rows = database.getReportRows(side);
  const headers = [
    'side', 'dimension', 'dimension_value', 'date', 'publisher', 'site', 'browser', 'country',
    'requests', 'bids', 'bid_rate', 'impressions', 'revenue', 'profit', 'margin',
    'source', 'confidence', 'run_id', 'step',
  ];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push([
      r.side, r.dimension, r.dimensionValue, r.date, r.publisher, r.site, r.browser, r.country,
      r.metrics.requests, r.metrics.bids, r.metrics.bidRate, r.metrics.impressions,
      r.metrics.revenue, r.metrics.profit, r.metrics.margin,
      r.provenance?.source ?? '', r.provenance?.confidence ?? '', r.provenance?.runId ?? '',
      r.provenance?.step ?? '',
    ].map((v) => escapeCsv(String(v))).join(','));
  }
  return lines.join('\n');
}

export function exportSitePartnerMatrixCsv(): string {
  const analysis = database.getLatestYieldAnalysis();
  const rows = analysis?.sitePartnerMatrix ?? [];
  const headers = [
    'site', 'demand_partner', 'advertiser', 'browser', 'impressions', 'requests', 'bids',
    'bid_rate', 'revenue', 'profit', 'action', 'reason',
  ];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push([
      r.site, r.demandPartnerName, r.advertiserName, r.browser ?? '',
      r.impressions, r.requests, r.bids, r.bidRate.toFixed(2),
      r.revenue.toFixed(2), r.profit.toFixed(2), r.action, r.reason,
    ].map((v) => escapeCsv(String(v))).join(','));
  }
  return lines.join('\n');
}

export function buildAuditPack(runId?: string): Record<string, unknown> {
  const manifest = runId
    ? database.getCollectionRun(runId)
    : database.getLatestCollectionRun();
  const analysis = database.getLatestYieldAnalysis();
  const ssp = database.getReportRows('ssp');
  const dsp = database.getReportRows('dsp');

  const dimensionCounts = (rows: ReportRow[]) => {
    const map: Record<string, number> = {};
    for (const r of rows) {
      map[r.dimension] = (map[r.dimension] ?? 0) + 1;
    }
    return map;
  };

  return {
    exportedAt: new Date().toISOString(),
    collectionRun: manifest,
    reconciliation: analysis?.reconciliation ?? null,
    dataQuality: analysis?.dataQuality ?? null,
    summary: {
      sspRows: ssp.length,
      dspRows: dsp.length,
      publishers: database.getPublisherHierarchy().length,
      advertisers: database.getAdvertiserHierarchy().length,
      sspDimensions: dimensionCounts(ssp),
      dspDimensions: dimensionCounts(dsp),
    },
    provenanceSample: [...ssp, ...dsp]
      .filter((r) => r.provenance)
      .slice(0, 20)
      .map((r) => ({
        key: rowKey(r),
        dimensionValue: r.dimensionValue,
        source: r.provenance?.source,
        confidence: r.provenance?.confidence,
        step: r.provenance?.step,
        requests: r.metrics.requests,
        revenue: r.metrics.revenue,
      })),
  };
}
