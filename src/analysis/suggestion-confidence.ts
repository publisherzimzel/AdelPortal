import {
  DataQualityStatus, ReconciliationReport, SuggestionConfidence, ScoredSuggestion,
} from '../types/index.js';

export type { ScoredSuggestion };

export function scoreSuggestion(
  text: string,
  dataQuality?: DataQualityStatus,
  reconciliation?: ReconciliationReport
): ScoredSuggestion {
  let score = 70;
  const reasons: string[] = [];

  if (/block|disconnect|zero bids|pause/i.test(text)) {
    score += 10;
    reasons.push('high-impact waste pattern');
  }
  if (/requests.*\d{4,}|impressions.*\d{3,}/i.test(text)) {
    score += 8;
    reasons.push('backed by volume metrics');
  }
  if (/revenue|profit|\$/.test(text)) {
    score += 5;
    reasons.push('revenue/profit referenced');
  }
  if (/review|consider|may/i.test(text)) {
    score -= 15;
    reasons.push('exploratory language');
  }
  if (/throttle/i.test(text)) {
    score -= 5;
  }

  if (dataQuality) {
    if (dataQuality.metrics.sspWithRequests < 5) {
      score -= 25;
      reasons.push('SSP funnel data thin');
    }
    if (!dataQuality.metrics.reconciliationPassed) {
      score -= 15;
      reasons.push('reconciliation warnings');
    }
    if (dataQuality.metrics.avgRowConfidence >= 80) {
      score += 5;
    }
  }

  if (reconciliation) {
    if (reconciliation.auditGrade === 'fail') score -= 20;
    else if (reconciliation.auditGrade === 'warn') score -= 8;
    if (/DSP|demand/i.test(text) && reconciliation.domRowCount > reconciliation.networkRowCount) {
      score -= 10;
      reasons.push('DSP mostly DOM-sourced');
    }
  }

  if (/site|domain/i.test(text) && dataQuality && dataQuality.metrics.sspWithSites === 0) {
    score -= 20;
    reasons.push('no site-level rows');
  }

  score = Math.max(0, Math.min(100, score));
  const confidence: SuggestionConfidence = score >= 75 ? 'high' : score >= 50 ? 'medium' : 'low';

  return {
    text,
    confidence,
    confidenceReason: reasons.length > 0 ? reasons.join('; ') : 'standard report-driven rule',
  };
}

export function scoreSuggestions(
  items: string[],
  dataQuality?: DataQualityStatus,
  reconciliation?: ReconciliationReport
): ScoredSuggestion[] {
  return items.map((text) => scoreSuggestion(text, dataQuality, reconciliation));
}
