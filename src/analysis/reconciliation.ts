import {
  ReportRow,
  ReconciliationReport,
  ReconciliationCheck,
  CollectionRunManifest,
} from '../types/index.js';
import { filterRowsByDimension } from './validation.js';
import { rowKey, sourceConfidence } from '../playwright/parsers.js';

const METRIC_TOLERANCE_PCT = 5;
const LOW_CONFIDENCE_THRESHOLD = 65;

function pctDiff(a: number, b: number): number {
  const denom = Math.max(Math.abs(a), Math.abs(b), 1);
  return (Math.abs(a - b) / denom) * 100;
}

function sumMetric(rows: ReportRow[], field: keyof ReportRow['metrics']): number {
  return rows.reduce((s, r) => s + r.metrics[field], 0);
}

export function reconcileReportData(
  runId: string,
  sspRows: ReportRow[],
  dspRows: ReportRow[],
  manifest?: CollectionRunManifest
): ReconciliationReport {
  const checks: ReconciliationCheck[] = [];
  const allRows = [...sspRows, ...dspRows];

  const networkRows = allRows.filter((r) => r.provenance?.source === 'network');
  const domRows = allRows.filter((r) => r.provenance?.source === 'dom');
  const confidences = allRows.map(sourceConfidence);
  const avgRowConfidence = confidences.length > 0
    ? Math.round(confidences.reduce((a, b) => a + b, 0) / confidences.length)
    : 0;
  const lowConfidenceRows = allRows.filter((r) => sourceConfidence(r) < LOW_CONFIDENCE_THRESHOLD).length;

  checks.push({
    name: 'Row provenance coverage',
    passed: allRows.length === 0 || allRows.filter((r) => r.provenance).length / allRows.length >= 0.8,
    severity: 'warn',
    detail: `${allRows.filter((r) => r.provenance).length}/${allRows.length} rows have provenance tags`,
  });

  checks.push({
    name: 'Average row confidence',
    passed: avgRowConfidence >= 75,
    severity: avgRowConfidence >= 60 ? 'warn' : 'error',
    detail: `Average confidence ${avgRowConfidence}/100 (threshold 75)`,
    expected: 75,
    actual: avgRowConfidence,
  });

  checks.push({
    name: 'SSP requests populated',
    passed: sspRows.filter((r) => r.metrics.requests > 0).length >= 5,
    severity: 'error',
    detail: `${sspRows.filter((r) => r.metrics.requests > 0).length} SSP rows with requests > 0`,
    expected: 5,
    actual: sspRows.filter((r) => r.metrics.requests > 0).length,
  });

  const hasCompositeSsp = sspRows.some((r) => r.dimension === 'composite');
  const publisherDimRows = filterRowsByDimension(sspRows, 'publisher');
  const siteDimRows = filterRowsByDimension(sspRows, 'site');
  if (publisherDimRows.length > 0 && siteDimRows.length > 0 && !hasCompositeSsp) {
    const pubRequests = sumMetric(publisherDimRows, 'requests');
    const siteRequests = sumMetric(siteDimRows, 'requests');
    const drift = pctDiff(pubRequests, siteRequests);
    checks.push({
      name: 'SSP publisher vs site request totals',
      passed: drift <= METRIC_TOLERANCE_PCT * 3 || pubRequests === 0 || siteRequests === 0,
      severity: 'warn',
      detail: `Publisher total requests ${pubRequests.toLocaleString()} vs site sum ${siteRequests.toLocaleString()} (${drift.toFixed(1)}% drift)`,
      expected: pubRequests,
      actual: siteRequests,
      tolerancePct: METRIC_TOLERANCE_PCT * 3,
    });
  } else if (hasCompositeSsp) {
    checks.push({
      name: 'SSP publisher vs site request totals',
      passed: true,
      severity: 'info',
      detail: 'Skipped — composite API rows mix publishers/sites in one grain (not comparable to publisher rollup)',
    });
  }

  const sspRevenue = sumMetric(sspRows, 'revenue');
  const dspRevenue = sumMetric(dspRows, 'revenue');
  const networkHeavy = allRows.length > 0 && networkRows.length >= allRows.length * 0.75;
  if (sspRevenue > 0 && dspRevenue > 0) {
    const drift = pctDiff(sspRevenue, dspRevenue);
    const tolerance = networkHeavy ? 60 : 25;
    checks.push({
      name: 'SSP vs DSP revenue alignment',
      passed: drift <= tolerance,
      severity: networkHeavy ? 'info' : 'warn',
      detail: networkHeavy
        ? `SSP $${sspRevenue.toFixed(2)} vs DSP $${dspRevenue.toFixed(2)} (${drift.toFixed(1)}% drift) — API collection uses different report grains`
        : `SSP revenue $${sspRevenue.toFixed(2)} vs DSP $${dspRevenue.toFixed(2)} (${drift.toFixed(1)}% drift)`,
      expected: sspRevenue,
      actual: dspRevenue,
      tolerancePct: tolerance,
    });
  }

  const keyMap = new Map<string, ReportRow[]>();
  for (const row of allRows) {
    const key = rowKey(row);
    const list = keyMap.get(key) ?? [];
    list.push(row);
    keyMap.set(key, list);
  }
  let duplicateKeysResolved = 0;
  for (const [, rows] of keyMap) {
    if (rows.length > 1) duplicateKeysResolved += rows.length - 1;
  }
  checks.push({
    name: 'Duplicate row keys',
    passed: duplicateKeysResolved === 0,
    severity: duplicateKeysResolved > 10 ? 'warn' : 'info',
    detail: duplicateKeysResolved === 0
      ? 'No duplicate keys after merge'
      : `${duplicateKeysResolved} duplicate keys resolved by confidence-based merge`,
  });

  if (manifest) {
    const failedSteps = manifest.steps.filter((s) => s.status === 'failed');
    checks.push({
      name: 'Collection steps completed',
      passed: failedSteps.length === 0,
      severity: failedSteps.length > 2 ? 'error' : 'warn',
      detail: failedSteps.length === 0
        ? `All ${manifest.steps.length} steps completed`
        : `${failedSteps.length} failed: ${failedSteps.map((s) => s.step).join(', ')}`,
    });
  }

  const errors = checks.filter((c) => !c.passed && c.severity === 'error');
  const warns = checks.filter((c) => !c.passed && c.severity === 'warn');
  const passed = errors.length === 0;
  const auditGrade: ReconciliationReport['auditGrade'] =
    errors.length > 0 ? 'fail' : warns.length > 0 ? 'warn' : 'pass';

  return {
    runId,
    checkedAt: new Date().toISOString(),
    passed,
    auditGrade,
    checks,
    avgRowConfidence,
    lowConfidenceRows,
    duplicateKeysResolved,
    networkRowCount: networkRows.length,
    domRowCount: domRows.length,
  };
}
