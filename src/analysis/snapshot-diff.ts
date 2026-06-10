import { ReportRow, RunComparison, RunMetricDelta } from '../types/index.js';
import { database } from '../services/database.js';

function sumMetric(rows: ReportRow[], field: keyof ReportRow['metrics']): number {
  return rows.reduce((s, r) => s + r.metrics[field], 0);
}

function pctChange(before: number, after: number): number {
  const denom = Math.max(Math.abs(before), Math.abs(after), 1);
  return ((after - before) / denom) * 100;
}

export function compareRunSnapshots(runIdA: string, runIdB: string): RunComparison | null {
  const aSsp = database.getReportSnapshot(runIdA, 'ssp') ?? [];
  const aDsp = database.getReportSnapshot(runIdA, 'dsp') ?? [];
  const bSsp = database.getReportSnapshot(runIdB, 'ssp') ?? [];
  const bDsp = database.getReportSnapshot(runIdB, 'dsp') ?? [];

  if (aSsp.length === 0 && bSsp.length === 0) return null;

  const deltas: RunMetricDelta[] = [
    { metric: 'SSP rows', before: aSsp.length, after: bSsp.length, changePct: pctChange(aSsp.length, bSsp.length) },
    { metric: 'DSP rows', before: aDsp.length, after: bDsp.length, changePct: pctChange(aDsp.length, bDsp.length) },
    { metric: 'SSP requests', before: sumMetric(aSsp, 'requests'), after: sumMetric(bSsp, 'requests'), changePct: pctChange(sumMetric(aSsp, 'requests'), sumMetric(bSsp, 'requests')) },
    { metric: 'DSP requests', before: sumMetric(aDsp, 'requests'), after: sumMetric(bDsp, 'requests'), changePct: pctChange(sumMetric(aDsp, 'requests'), sumMetric(bDsp, 'requests')) },
    { metric: 'SSP revenue', before: sumMetric(aSsp, 'revenue'), after: sumMetric(bSsp, 'revenue'), changePct: pctChange(sumMetric(aSsp, 'revenue'), sumMetric(bSsp, 'revenue')) },
    { metric: 'DSP revenue', before: sumMetric(aDsp, 'revenue'), after: sumMetric(bDsp, 'revenue'), changePct: pctChange(sumMetric(aDsp, 'revenue'), sumMetric(bDsp, 'revenue')) },
    { metric: 'Site-level rows', before: aSsp.filter((r) => r.site).length + aDsp.filter((r) => r.site).length, after: bSsp.filter((r) => r.site).length + bDsp.filter((r) => r.site).length, changePct: 0 },
  ];

  return {
    runIdA,
    runIdB,
    comparedAt: new Date().toISOString(),
    deltas,
  };
}

export function compareWithPreviousRun(currentRunId: string): RunComparison | null {
  const runs = database.listCollectionRuns(10);
  const idx = runs.findIndex((r) => r.runId === currentRunId);
  if (idx < 0 || idx >= runs.length - 1) return null;
  const prev = runs[idx + 1];
  if (!prev) return null;
  return compareRunSnapshots(prev.runId, currentRunId);
}
