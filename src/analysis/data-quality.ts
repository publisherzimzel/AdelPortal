import {
  ReportRow, PublisherStructure, AdvertiserStructure, DataQualityStatus, ReconciliationReport,
} from '../types/index.js';
import { filterRowsByDimension, hasMeaningfulMetrics, isAdFormatLabel } from './validation.js';
import { sourceConfidence } from '../playwright/parsers.js';

export type { DataQualityStatus };

export function assessDataQuality(
  sspRows: ReportRow[],
  dspRows: ReportRow[],
  hierarchy: PublisherStructure[],
  advertisers: AdvertiserStructure[],
  dspRegistrySize: number,
  reconciliation?: ReconciliationReport
): DataQualityStatus {
  const issues: string[] = [];
  let score = 100;

  const publisherRows = filterRowsByDimension(sspRows, 'publisher');
  const sspWithRequests = sspRows.filter((r) => r.metrics.requests > 0).length;
  const sspWithSites = sspRows.filter((r) => r.site && r.metrics.impressions > 0).length;
  const dspWithSites = dspRows.filter((r) => r.site && r.metrics.impressions > 0).length;
  const sspWithBids = sspRows.filter((r) => r.metrics.bids > 0).length;

  if (sspRows.length < 30) {
    issues.push(`Low SSP row count (${sspRows.length}) — re-run Collect & Analyze with full column selection`);
    score -= 25;
  }
  if (dspRows.length < 40) {
    issues.push(`Low DSP row count (${dspRows.length}) — check By DSP report collection`);
    score -= 15;
  }
  if (sspWithRequests < 5) {
    issues.push('SSP requests/bids missing on most rows — funnel metrics unreliable for CEO review');
    score -= 30;
  }
  if (sspWithBids < 3 && sspWithRequests < 5) {
    issues.push('Auction funnel blind: enable Requests, Bids, Bid Rate columns in Reports → By SSP');
    score -= 20;
  }
  if (sspWithSites === 0 && dspWithSites === 0) {
    issues.push('No site-level rows — enable Site column in reports for domain blocking');
    score -= 15;
  }
  if (hierarchy.length === 0) {
    issues.push('Publisher hierarchy not extracted');
    score -= 20;
  }
  if (advertisers.length === 0) {
    issues.push('Demand hierarchy not extracted — Demand Side → Advertisers scrape failed');
    score -= 15;
  }
  if (dspRegistrySize < 3 && dspRows.some((r) => /^\d+$/.test(r.dimensionValue))) {
    issues.push('DSP IDs not resolved to names — demand partner labels may show as numeric IDs');
    score -= 10;
  }

  const fakePublishers = publisherRows.filter((r) => isAdFormatLabel(r.dimensionValue));
  if (fakePublishers.length > 0) {
    issues.push(`${fakePublishers.length} ad-format rows mislabeled as publishers (filtered)`);
    score -= 5;
  }

  if (publisherRows.length > 0 && !publisherRows.some(hasMeaningfulMetrics)) {
    issues.push('Publisher rows exist but metrics are empty — check API field mapping');
    score -= 20;
  }

  const allRows = [...sspRows, ...dspRows];
  const avgRowConfidence = reconciliation?.avgRowConfidence ?? (
    allRows.length > 0
      ? Math.round(allRows.reduce((s, r) => s + sourceConfidence(r), 0) / allRows.length)
      : 0
  );

  if (avgRowConfidence < 75) {
    issues.push(`Low average row confidence (${avgRowConfidence}/100) — prefer network captures over DOM`);
    score -= 15;
  }
  if (reconciliation && !reconciliation.passed) {
    const failed = reconciliation.checks.filter((c) => !c.passed && c.severity === 'error');
    if (failed.length > 0) {
      issues.push(`Reconciliation failed: ${failed.map((c) => c.name).join(', ')}`);
      score -= 20;
    }
  }
  if (reconciliation && reconciliation.lowConfidenceRows > allRows.length * 0.3) {
    issues.push(`${reconciliation.lowConfidenceRows} rows below confidence threshold`);
    score -= 10;
  }

  score = Math.max(0, Math.min(100, score));
  const level = score >= 75 ? 'good' : score >= 50 ? 'fair' : 'poor';
  const reconciliationPassed = reconciliation?.passed ?? true;
  const auditGrade = reconciliation?.auditGrade ?? (score >= 70 ? 'pass' : score >= 50 ? 'warn' : 'fail');
  const readyForCeoReview = score >= 70 && sspWithRequests >= 5 && hierarchy.length > 0
    && reconciliationPassed && auditGrade !== 'fail';

  return {
    score,
    level,
    readyForCeoReview,
    auditGrade,
    issues,
    metrics: {
      sspRowCount: sspRows.length,
      dspRowCount: dspRows.length,
      sspWithRequests,
      sspWithSites,
      dspWithSites,
      publisherCount: hierarchy.length,
      advertiserCount: advertisers.length,
      dspNamesResolved: dspRegistrySize,
      avgRowConfidence,
      reconciliationPassed,
    },
  };
}
