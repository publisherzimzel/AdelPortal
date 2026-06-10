import { ReportRow, PublisherStructure, EntityProfitScore } from '../types/index.js';

const AD_FORMAT_LABELS = new Set([
  'banner web', 'banner in-app', 'video web', 'video in-app', 'native web',
  'native in-app', 'audio', 'display', 'banner', 'video', 'native', 'unknown',
  'ctv', 'pop', 'push', 'vast',
]);

export function hasMeaningfulMetrics(row: ReportRow): boolean {
  const m = row.metrics;
  return m.requests > 0 || m.bids > 0 || m.impressions > 0 || m.revenue > 0 || m.profit !== 0;
}

export function isValidReportRow(row: ReportRow): boolean {
  if (!row.dimensionValue || row.dimensionValue.toLowerCase() === 'total') return false;
  return hasMeaningfulMetrics(row);
}

export function isAdFormatLabel(name: string): boolean {
  return AD_FORMAT_LABELS.has(name.toLowerCase().trim());
}

export function normalizeEntityName(name: string): string {
  return name.replace(/^\d+\.\s*/, '').trim();
}

export function isRtbEndpointLabel(name: string): boolean {
  const n = name.trim();
  if (!n) return false;
  if (/_(Banner|CTV|Web|IA|OA|BC|PLL|ADL)_/i.test(n)) return true;
  if (/_(Banner|CTV|Web|IA)/i.test(n)) return true;
  if (/\d{2}-\d{2}-\d{2,4}/.test(n) && n.includes('_')) return true;
  return false;
}

export function isLikelyGeoOrBrowser(name: string): boolean {
  const n = normalizeEntityName(name);
  if (!n || isRtbEndpointLabel(n)) return false;
  if (/^\d+$/.test(n)) return false;
  if (n.length <= 3 && /^[A-Z]{2,3}$/.test(n)) return true;
  const knownBrowsers = ['chrome', 'safari', 'firefox', 'edge', 'opera', 'samsung', 'webkit', 'ie', 'other', 'unknown'];
  if (knownBrowsers.includes(n.toLowerCase())) return true;
  if (/^[a-z]{2,3}$/i.test(n) && !n.includes('_')) return true;
  return !n.includes('_') && n.length < 40;
}

export function isKnownPublisher(name: string, hierarchy: PublisherStructure[]): boolean {
  if (!name || isAdFormatLabel(name)) return false;
  const normalized = normalizeEntityName(name).toLowerCase();
  return hierarchy.some((p) => {
    const pub = p.publisherName.toLowerCase();
    return pub === normalized || pub.includes(normalized) || normalized.includes(pub) || p.publisherId === name;
  });
}

export function filterRowsByDimension(rows: ReportRow[], dimension: string, side: 'ssp' | 'dsp' = 'ssp'): ReportRow[] {
  return rows.filter(
    (r) => r.side === side && r.dimension === dimension && isValidReportRow(r)
  );
}

export function sanitizePublisherHierarchy(publishers: PublisherStructure[]): PublisherStructure[] {
  return publishers
    .filter((p) => p.publisherId && /^\d+$/.test(p.publisherId) && p.publisherName.length > 1)
    .map((p) => {
      const endpoints = p.rtbEndpoints;
      if (endpoints.length > p.rtbEpCount + 2 && p.rtbEpCount > 0) {
        console.warn(
          `Data quality: ${p.publisherName} listed ${p.rtbEpCount} EPs but extracted ${endpoints.length} — trimming to listed count`
        );
        return { ...p, rtbEndpoints: endpoints.slice(0, p.rtbEpCount) };
      }
      return p;
    });
}

export function isActionableScore(score: EntityProfitScore): boolean {
  return (score.revenue > 0 || score.profit > 0 || score.requests > 100 || score.impressions > 100)
    && score.exchangeProfitScore > 0;
}

export function getDataQualityReport(
  sspRows: ReportRow[],
  dspRows: ReportRow[],
  hierarchy: PublisherStructure[]
): string[] {
  const issues: string[] = [];
  const publisherRows = filterRowsByDimension(sspRows, 'publisher');
  const withMetrics = publisherRows.filter(hasMeaningfulMetrics);

  if (publisherRows.length === 0) {
    issues.push('No SSP report rows with dimension=publisher — publisher analysis unavailable');
  } else if (withMetrics.length === 0) {
    issues.push('SSP publisher rows found but all have zero metrics — check report API parsing');
  }

  const fakePublishers = publisherRows
    .map((r) => r.dimensionValue)
    .filter((n) => isAdFormatLabel(n));
  if (fakePublishers.length > 0) {
    issues.push(`Filtered ${fakePublishers.length} ad-format labels incorrectly parsed as publishers`);
  }

  for (const pub of hierarchy) {
    if (pub.rtbEndpoints.length > pub.rtbEpCount + 2 && pub.rtbEpCount > 0) {
      issues.push(`${pub.publisherName}: EP extraction mismatch (listed ${pub.rtbEpCount}, got ${pub.rtbEndpoints.length})`);
    }
  }

  if (dspRows.length === 0) issues.push('No DSP report data collected');
  if (hierarchy.length === 0) issues.push('No publisher hierarchy extracted');

  return issues;
}
