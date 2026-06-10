import { ReportRow, AdvertiserStructure, SitePartnerMatrixRow } from '../types/index.js';
import { normalizeEntityName } from './validation.js';

function normalizeSite(site: string): string | null {
  const s = site.trim().toLowerCase();
  if (!s || s === 'total' || s === 'unknown' || s === 'n/a') return null;
  if (!s.includes('.') && s.length > 50) return null;
  return site.trim();
}

export function buildSitePartnerMatrix(
  sspRows: ReportRow[],
  dspRows: ReportRow[],
  advertisers: AdvertiserStructure[] = []
): SitePartnerMatrixRow[] {
  const map = new Map<string, SitePartnerMatrixRow>();

  const ingest = (row: ReportRow) => {
    const site = normalizeSite(row.site || (row.dimension === 'site' ? row.dimensionValue : ''));
    if (!site) return;

    const dspId = row.dsp || row.dspEndpoint || (row.dimension === 'dsp' ? row.dimensionValue : '');
    let dspName = row.dspEndpoint || row.dimensionValue || dspId;
    let advertiserName = '';

    if (dspId && /^\d+$/.test(dspId)) {
      for (const adv of advertisers) {
        const ep = adv.dspRtbEndpoints.find((e) => e.endpointId === dspId);
        if (ep) {
          dspName = ep.endpointName;
          advertiserName = adv.advertiserName;
          break;
        }
      }
    } else if (row.dspEndpoint) {
      for (const adv of advertisers) {
        const ep = adv.dspRtbEndpoints.find((e) => e.endpointName === row.dspEndpoint);
        if (ep) {
          advertiserName = adv.advertiserName;
          break;
        }
      }
    }

    if (!dspId && !dspName) return;

    const browser = normalizeEntityName(row.browser || '');
    const key = `${dspId || dspName}|${site}|${browser}`;
    const e = map.get(key) ?? {
      site,
      demandPartnerId: dspId || dspName,
      demandPartnerName: dspName,
      advertiserName,
      browser: browser || undefined,
      impressions: 0,
      requests: 0,
      bids: 0,
      revenue: 0,
      profit: 0,
      bidRate: 0,
      action: 'ok' as const,
      reason: '',
    };

    e.impressions += row.metrics.impressions;
    e.requests += row.metrics.requests;
    e.bids += row.metrics.bids;
    e.revenue += row.metrics.revenue;
    e.profit += row.metrics.profit;
    map.set(key, e);
  };

  for (const row of [...sspRows, ...dspRows]) ingest(row);

  const rows = [...map.values()].map((r) => {
    r.bidRate = r.requests > 0 ? (r.bids / r.requests) * 100 : 0;
    if (r.impressions >= 100 && r.revenue === 0 && r.bids === 0) {
      r.action = 'block';
      r.reason = `${r.impressions.toLocaleString()} impressions, zero bids/revenue`;
    } else if (r.impressions >= 50 && r.bidRate < 5 && r.requests > 200) {
      r.action = 'review';
      r.reason = `Low bid rate ${r.bidRate.toFixed(1)}% on ${r.impressions.toLocaleString()} impressions`;
    } else if (r.profit < 0 && r.impressions >= 50) {
      r.action = 'block';
      r.reason = `Negative profit $${r.profit.toFixed(2)}`;
    }
    return r;
  });

  return rows
    .filter((r) => r.impressions > 0 || r.requests > 100)
    .sort((a, b) => b.impressions - a.impressions);
}
