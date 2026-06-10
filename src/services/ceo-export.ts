import { database } from './database.js';
import { scoreSuggestions } from '../analysis/suggestion-confidence.js';
import { explainSuggestion } from '../analysis/suggestion-meanings.js';

export function buildCeoExportHtml(): string {
  const analysis = database.getLatestYieldAnalysis();
  if (!analysis) {
    return '<html><body><h1>No analysis available</h1><p>Run Collect &amp; Analyze first.</p></body></html>';
  }

  const actions = scoreSuggestions(
    analysis.grouped.immediateActions.slice(0, 15),
    analysis.dataQuality,
    analysis.reconciliation
  );

  const dq = analysis.dataQuality;
  const brief = analysis.ceoBrief;
  const exportedAt = new Date().toISOString();

  const actionRows = actions.map((a, i) => {
    const exp = explainSuggestion(a.text);
    const confColor = a.confidence === 'high' ? '#34d399' : a.confidence === 'medium' ? '#fbbf24' : '#f87171';
    return `
      <div class="action">
        <div class="action-header">
          <span class="num">${i + 1}</span>
          <span class="conf" style="color:${confColor}">${a.confidence.toUpperCase()}</span>
        </div>
        <p class="action-text">${escapeHtml(a.text)}</p>
        ${exp ? `
          <p class="meta"><strong>What it means:</strong> ${escapeHtml(exp.whatItMeans)}</p>
          <p class="meta"><strong>What to do:</strong> ${escapeHtml(exp.whatToDo)}</p>
          <p class="meta adelion"><strong>In Adelion:</strong> ${escapeHtml(exp.whereInAdelion)}</p>
        ` : ''}
        <p class="conf-reason">Confidence: ${escapeHtml(a.confidenceReason)}</p>
      </div>`;
  }).join('');

  const metrics = brief?.keyMetrics
    ? Object.entries(brief.keyMetrics).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('')
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <title>AdelProject CEO Brief — ${exportedAt.slice(0, 10)}</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 800px; margin: 40px auto; padding: 0 24px; color: #1a1a1a; line-height: 1.5; }
    h1 { font-size: 1.5rem; border-bottom: 2px solid #36a7f8; padding-bottom: 8px; }
    h2 { font-size: 1.1rem; margin-top: 28px; color: #374151; }
    .scores { display: flex; gap: 16px; flex-wrap: wrap; margin: 16px 0; }
    .score { background: #f3f4f6; padding: 12px 16px; border-radius: 8px; min-width: 120px; }
    .score b { display: block; font-size: 1.4rem; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; }
    td { padding: 8px; border-bottom: 1px solid #e5e7eb; }
    .action { border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px; margin: 12px 0; }
    .action-header { display: flex; gap: 12px; align-items: center; margin-bottom: 8px; }
    .num { background: #36a7f8; color: white; width: 24px; height: 24px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: bold; }
    .conf { font-size: 11px; font-weight: 700; letter-spacing: 0.05em; }
    .action-text { font-weight: 500; margin: 0 0 8px; }
    .meta { font-size: 13px; color: #4b5563; margin: 4px 0; }
    .adelion { color: #0369a1; }
    .conf-reason { font-size: 11px; color: #9ca3af; margin: 8px 0 0; }
    .footer { margin-top: 40px; font-size: 11px; color: #9ca3af; }
    @media print { body { margin: 20px; } }
  </style>
</head>
<body>
  <h1>AdelProject — CEO Yield Brief</h1>
  <p>Exported ${exportedAt.slice(0, 19).replace('T', ' ')} UTC · Data Trust ${dq?.score ?? '—'}/100 · Audit ${dq?.auditGrade ?? '—'}</p>

  <div class="scores">
    <div class="score"><b>${analysis.exchangeProfitScore}</b>Exchange Profit</div>
    <div class="score"><b>${analysis.optimizationScore}</b>Optimization</div>
    <div class="score"><b>${analysis.riskScore}</b>Risk</div>
    <div class="score"><b>+${analysis.estimatedRevenueLift}%</b>Est. Lift</div>
  </div>

  ${brief ? `<h2>Executive Summary</h2><p>${escapeHtml(brief.executiveSummary)}</p>` : ''}

  ${metrics ? `<h2>Key Metrics</h2><table>${metrics}</table>` : ''}

  <h2>Priority Actions (${actions.length})</h2>
  ${actionRows}

  ${analysis.claudeSummary ? `<h2>AI Notes</h2><p>${escapeHtml(analysis.claudeSummary)}</p>` : ''}

  <div class="footer">
    AdelProject AdOps · Reports are source of truth · ${dq?.readyForCeoReview ? 'CEO review ready' : 'Re-run collection before final decisions'}
  </div>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildCeoExportJson(): Record<string, unknown> {
  const analysis = database.getLatestYieldAnalysis();
  if (!analysis) return { error: 'No analysis' };

  return {
    exportedAt: new Date().toISOString(),
    ceoBrief: analysis.ceoBrief,
    dataQuality: analysis.dataQuality,
    scores: {
      exchangeProfit: analysis.exchangeProfitScore,
      optimization: analysis.optimizationScore,
      risk: analysis.riskScore,
      estimatedRevenueLift: analysis.estimatedRevenueLift,
    },
    priorityActions: scoreSuggestions(
      analysis.grouped.immediateActions.slice(0, 15),
      analysis.dataQuality,
      analysis.reconciliation
    ),
    growthOpportunities: analysis.grouped.growthOpportunities.slice(0, 10),
  };
}
