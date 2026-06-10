import {
  ReportRow,
  AdvertiserStructure,
  DemandPartnerSiteBlockList,
  DemandPartnerSiteBlock,
} from '../types/index.js';
import {
  isRtbEndpointLabel,
  isLikelyGeoOrBrowser,
  normalizeEntityName,
} from './validation.js';

const MIN_IMPRESSIONS_BLOCK = 100;
const MIN_IMPRESSIONS_REVIEW = 50;
const BID_RATE_THRESHOLD = 5;

interface PartnerKey {
  id: string;
  name: string;
  endpointId: string;
  endpointName: string;
  advertiserName: string;
  targetingUrl: string;
}

function normalizeSite(site: string): string | null {
  const s = site.trim().toLowerCase();
  if (!s || s === 'total' || s === 'unknown') return null;
  if (isRtbEndpointLabel(site)) return null;
  if (site.includes('_') && /\d{2}-\d{2}/.test(site)) return null;
  if (!s.includes('.') && s.length > 40) return null;
  return site.trim();
}

function resolveDemandPartner(
  row: ReportRow,
  advertisers: AdvertiserStructure[]
): PartnerKey | null {
  let id = row.dsp?.trim() || '';
  let name = id;
  let endpointId = row.dspEndpoint?.trim() || '';
  let endpointName = endpointId;
  let advertiserName = '';
  let targetingUrl = '';

  if (row.side === 'dsp' && row.dimension === 'dsp') {
    id = row.dimensionValue;
    name = id;
  } else if (row.side === 'dsp' && row.dimension === 'dsp_endpoint') {
    endpointName = row.dimensionValue;
    endpointId = row.dimensionValue;
    id = endpointName;
    name = endpointName;
  }

  if (isRtbEndpointLabel(name)) {
    endpointName = name;
    for (const adv of advertisers) {
      const ep = adv.dspRtbEndpoints.find(
        (e) => e.endpointName === name || e.endpointId === endpointId
      );
      if (ep) {
        id = ep.endpointId;
        name = ep.endpointName;
        endpointId = ep.endpointId;
        endpointName = ep.endpointName;
        advertiserName = adv.advertiserName;
        targetingUrl = ep.targetingUrl;
        break;
      }
    }
  } else if (id && /^\d+$/.test(id)) {
    for (const adv of advertisers) {
      const ep = adv.dspRtbEndpoints.find((e) => e.endpointId === id);
      if (ep) {
        name = ep.endpointName;
        endpointName = ep.endpointName;
        endpointId = ep.endpointId;
        advertiserName = adv.advertiserName;
        targetingUrl = ep.targetingUrl;
        break;
      }
    }
    if (!advertiserName) name = `DSP ${id}`;
  }

  if (!id && endpointId) id = endpointId;
  if (!id && row.publisher) {
    const pub = normalizeEntityName(row.publisher);
    for (const adv of advertisers) {
      const advKey = adv.advertiserName.toLowerCase().replace(/\s+/g, '');
      const pubKey = pub.toLowerCase().replace(/\s+/g, '');
      if (advKey.includes(pubKey) || pubKey.includes(advKey)) {
        const ep = adv.dspRtbEndpoints[0];
        if (ep) {
          return {
            id: ep.endpointId,
            name: ep.endpointName,
            endpointId: ep.endpointId,
            endpointName: ep.endpointName,
            advertiserName: adv.advertiserName,
            targetingUrl: ep.targetingUrl,
          };
        }
      }
    }
  }

  if (!id) return null;

  return { id, name, endpointId, endpointName, advertiserName, targetingUrl };
}

function suggestSiteAction(
  impressions: number,
  requests: number,
  bids: number,
  revenue: number,
  profit: number
): { action: 'block' | 'review'; reason: string } | null {
  const bidRate = requests > 0 ? (bids / requests) * 100 : 0;

  if (impressions >= MIN_IMPRESSIONS_BLOCK && revenue === 0 && bids === 0) {
    return {
      action: 'block',
      reason: `${impressions.toLocaleString()} impressions with zero bids and $0 revenue — block this site for this demand partner`,
    };
  }
  if (impressions >= MIN_IMPRESSIONS_BLOCK && revenue === 0) {
    return {
      action: 'block',
      reason: `${impressions.toLocaleString()} impressions but $0 revenue — block or restrict site on this demand EP`,
    };
  }
  if (impressions >= MIN_IMPRESSIONS_BLOCK && profit < 0) {
    return {
      action: 'block',
      reason: `${impressions.toLocaleString()} impressions with negative profit ($${profit.toFixed(2)})`,
    };
  }
  if (impressions >= MIN_IMPRESSIONS_REVIEW && bidRate < BID_RATE_THRESHOLD && requests > 200) {
    return {
      action: 'review',
      reason: `${impressions.toLocaleString()} impressions, ${bidRate.toFixed(2)}% bid rate — review in Supply Filters`,
    };
  }
  if (impressions >= MIN_IMPRESSIONS_REVIEW && requests > 500 && bids === 0) {
    return {
      action: 'block',
      reason: `${impressions.toLocaleString()} impressions context: ${requests.toLocaleString()} requests, 0 bids`,
    };
  }

  return null;
}

export class DemandPartnerSiteAnalyzer {
  analyze(
    sspRows: ReportRow[],
    dspRows: ReportRow[],
    advertisers: AdvertiserStructure[] = []
  ): DemandPartnerSiteBlockList[] {
    const agg = new Map<string, {
      partner: PartnerKey;
      site: string;
      browser: string;
      impressions: number;
      requests: number;
      bids: number;
      revenue: number;
      profit: number;
    }>();

    const ingest = (row: ReportRow) => {
      const site = normalizeSite(row.site || (row.dimension === 'site' ? row.dimensionValue : ''));
      if (!site) return;

      const partner = resolveDemandPartner(row, advertisers);
      if (!partner) return;

      const browser = normalizeEntityName(
        row.browser || (row.dimension === 'browser' ? row.dimensionValue : '')
      );
      const browserOk = browser && isLikelyGeoOrBrowser(browser) && !isRtbEndpointLabel(browser)
        ? browser : '';

      const key = `${partner.id}|${site}|${browserOk}`;
      const e = agg.get(key) ?? {
        partner,
        site,
        browser: browserOk,
        impressions: 0,
        requests: 0,
        bids: 0,
        revenue: 0,
        profit: 0,
      };
      e.impressions += row.metrics.impressions;
      e.requests += row.metrics.requests;
      e.bids += row.metrics.bids;
      e.revenue += row.metrics.revenue;
      e.profit += row.metrics.profit;
      agg.set(key, e);
    };

    for (const row of [...sspRows, ...dspRows]) {
      const hasSite = Boolean(normalizeSite(row.site || (row.dimension === 'site' ? row.dimensionValue : '')));
      if (hasSite) ingest(row);
    }

    const byPartner = new Map<string, DemandPartnerSiteBlockList>();

    for (const entry of agg.values()) {
      const suggestion = suggestSiteAction(
        entry.impressions, entry.requests, entry.bids, entry.revenue, entry.profit
      );
      if (!suggestion) continue;

      const pKey = entry.partner.id;
      let list = byPartner.get(pKey);
      if (!list) {
        list = {
          demandPartnerId: entry.partner.id,
          demandPartnerName: entry.partner.name,
          dspEndpointId: entry.partner.endpointId,
          dspEndpointName: entry.partner.endpointName,
          advertiserName: entry.partner.advertiserName,
          targetingUrl: entry.partner.targetingUrl,
          totalImpressions: 0,
          sites: [],
        };
        byPartner.set(pKey, list);
      }

      const bidRate = entry.requests > 0 ? (entry.bids / entry.requests) * 100 : 0;
      const block: DemandPartnerSiteBlock = {
        site: entry.site,
        browser: entry.browser || undefined,
        impressions: entry.impressions,
        requests: entry.requests,
        bids: entry.bids,
        bidRate,
        revenue: entry.revenue,
        profit: entry.profit,
        action: suggestion.action,
        reason: suggestion.reason,
      };

      list.sites.push(block);
      list.totalImpressions += entry.impressions;
    }

    return [...byPartner.values()]
      .map((list) => ({
        ...list,
        sites: list.sites.sort((a, b) => b.impressions - a.impressions),
      }))
      .filter((list) => list.sites.length > 0)
      .sort((a, b) => b.totalImpressions - a.totalImpressions);
  }
}

export const demandPartnerSiteAnalyzer = new DemandPartnerSiteAnalyzer();
