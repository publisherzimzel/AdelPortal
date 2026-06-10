import {
  ReportRow,
  AdvertiserStructure,
  DspRtbEndpointStructure,
  PublisherStructure,
  DemandTargetingGroup,
  DemandTargetingSuggestion,
  TargetingField,
} from '../types/index.js';
import {
  isLikelyGeoOrBrowser,
  isRtbEndpointLabel,
  normalizeEntityName,
} from './validation.js';

const BID_RATE_THRESHOLD = 5;
const ZERO_BID_REQUEST_THRESHOLD = 1000;

function normalizeKey(name: string): string {
  return name.toLowerCase().replace(/[\s_.-]+/g, '');
}

function matchAdvertiserForPublisher(
  publisherName: string,
  advertisers: AdvertiserStructure[]
): AdvertiserStructure | null {
  const pubKey = normalizeKey(normalizeEntityName(publisherName));
  for (const adv of advertisers) {
    const advKey = normalizeKey(adv.advertiserName);
    if (pubKey === advKey || pubKey.includes(advKey) || advKey.includes(pubKey)) return adv;
  }
  return null;
}

function matchDspEndpoint(
  publisherName: string,
  segmentHint: string,
  advertiser: AdvertiserStructure
): DspRtbEndpointStructure | null {
  const pubKey = normalizeKey(normalizeEntityName(publisherName)).slice(0, 8);
  const hintKey = normalizeKey(segmentHint).slice(0, 12);

  let best: DspRtbEndpointStructure | null = null;
  let bestScore = 0;

  for (const ep of advertiser.dspRtbEndpoints) {
    const epKey = normalizeKey(ep.endpointName);
    let score = 0;
    if (epKey.includes(pubKey)) score += 3;
    if (hintKey && epKey.includes(hintKey)) score += 2;
    if (segmentHint && ep.endpointName.toLowerCase().includes(segmentHint.toLowerCase().slice(0, 6))) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = ep;
    }
  }

  if (best) return best;
  return advertiser.dspRtbEndpoints[0] ?? null;
}

function buildNavigation(adv: AdvertiserStructure, ep: DspRtbEndpointStructure): string[] {
  return [
    'Demand Side',
    'Advertisers',
    adv.advertiserName,
    'DSP RTB EPs',
    ep.endpointName,
    'Targeting (Step 6)',
  ];
}

function makeSuggestion(
  adv: AdvertiserStructure,
  ep: DspRtbEndpointStructure,
  field: TargetingField,
  action: DemandTargetingSuggestion['action'],
  values: string[],
  reason: string,
  stats: { requests: number; bids: number; bidRate: number; revenue: number }
): DemandTargetingSuggestion {
  return {
    advertiserId: adv.advertiserId,
    advertiserName: adv.advertiserName,
    dspEndpointId: ep.endpointId,
    dspEndpointName: ep.endpointName,
    targetingUrl: ep.targetingUrl,
    navigationPath: buildNavigation(adv, ep),
    targetingStep: 'Step 6 — Targeting',
    field,
    action,
    values,
    reason,
    requests: stats.requests,
    bids: stats.bids,
    bidRate: stats.bidRate,
    revenue: stats.revenue,
  };
}

export class DemandTargetingEngine {
  generate(
    sspRows: ReportRow[],
    dspRows: ReportRow[],
    advertisers: AdvertiserStructure[],
    _supplyHierarchy: PublisherStructure[]
  ): DemandTargetingGroup[] {
    const suggestions: DemandTargetingSuggestion[] = [];
    const compositeRows = [
      ...sspRows.filter((r) => r.publisher || r.site || r.browser || r.country),
      ...dspRows.filter((r) => r.dspEndpoint || r.site || r.browser || r.country),
    ];

    for (const row of compositeRows) {
      this.processSiteRow(row, advertisers, suggestions);
      this.processBrowserRow(row, advertisers, suggestions);
      this.processCountryRow(row, advertisers, suggestions);
      this.processOsRow(row, advertisers, suggestions);
      this.processDeviceRow(row, advertisers, suggestions);
    }

    for (const row of dspRows.filter((r) => isRtbEndpointLabel(r.dimensionValue))) {
      this.processEpDemandRow(row, advertisers, suggestions);
    }

    return this.groupSuggestions(suggestions);
  }

  private processSiteRow(
    row: ReportRow,
    advertisers: AdvertiserStructure[],
    out: DemandTargetingSuggestion[]
  ): void {
    const site = normalizeEntityName(row.site || (row.dimension === 'site' ? row.dimensionValue : ''));
    if (!site || isRtbEndpointLabel(site)) return;
    if (site.includes('_') && /\d{2}-\d{2}/.test(site)) return;

    const publisher = normalizeEntityName(row.publisher);
    const requests = row.metrics.requests;
    const bids = row.metrics.bids;
    const bidRate = requests > 0 ? (bids / requests) * 100 : 0;

    if (requests <= ZERO_BID_REQUEST_THRESHOLD || bids > 0) {
      if (!(requests > 500 && bidRate < BID_RATE_THRESHOLD)) return;
    }

    const adv = publisher ? matchAdvertiserForPublisher(publisher, advertisers) : null;
    if (!adv) return;
    const ep = matchDspEndpoint(publisher, site, adv);
    if (!ep) return;

    const action = bids === 0 ? 'exclude' as const : 'review' as const;
    const siteSuggestion = makeSuggestion(
      adv, ep, 'Browsers',
      action,
      [],
      `Site "${site}" — ${requests.toLocaleString()} requests, ${bidRate.toFixed(2)}% bid rate. Use Supply Filters (Step 3) to block this site, or tighten Targeting browsers/countries driving traffic to it.`,
      { requests, bids, bidRate, revenue: row.metrics.revenue }
    );
    siteSuggestion.navigationPath = [
      'Demand Side', 'Advertisers', adv.advertiserName, 'DSP RTB EPs',
      ep.endpointName, 'Supply Filters (Step 3)',
    ];
    siteSuggestion.targetingStep = 'Step 3 — Supply Filters';
    out.push(siteSuggestion);
  }

  private processBrowserRow(
    row: ReportRow,
    advertisers: AdvertiserStructure[],
    out: DemandTargetingSuggestion[]
  ): void {
    const browser = normalizeEntityName(row.browser || (row.dimension === 'browser' ? row.dimensionValue : ''));
    if (!browser || isRtbEndpointLabel(browser) || !isLikelyGeoOrBrowser(browser)) return;

    const publisher = normalizeEntityName(row.publisher);
    const requests = row.metrics.requests;
    const bids = row.metrics.bids;
    const bidRate = requests > 0 ? (bids / requests) * 100 : 0;

    if (requests < 200 || bidRate >= BID_RATE_THRESHOLD) return;

    const adv = publisher ? matchAdvertiserForPublisher(publisher, advertisers) : advertisers[0];
    if (!adv) return;
    const ep = publisher ? matchDspEndpoint(publisher, browser, adv) : adv.dspRtbEndpoints[0];
    if (!ep) return;

    out.push(makeSuggestion(
      adv, ep, 'Browsers',
      bidRate < 1 ? 'exclude' : 'review',
      [browser],
      `Browser "${browser}" — ${bidRate.toFixed(2)}% bid rate on ${requests.toLocaleString()} requests${publisher ? ` for ${publisher}` : ''}. Remove from Targeting → Browsers on this endpoint.`,
      { requests, bids, bidRate, revenue: row.metrics.revenue }
    ));
  }

  private processCountryRow(
    row: ReportRow,
    advertisers: AdvertiserStructure[],
    out: DemandTargetingSuggestion[]
  ): void {
    const country = normalizeEntityName(row.country || (row.dimension === 'country' ? row.dimensionValue : ''));
    if (!country || isRtbEndpointLabel(country)) return;
    if (!isLikelyGeoOrBrowser(country) && country.length > 20) return;

    const publisher = normalizeEntityName(row.publisher);
    const requests = row.metrics.requests;
    const bids = row.metrics.bids;
    const bidRate = requests > 0 ? (bids / requests) * 100 : 0;
    const revenue = row.metrics.revenue;

    if (requests < 500) return;
    if (revenue > 0 && bidRate >= BID_RATE_THRESHOLD) return;

    const adv = publisher ? matchAdvertiserForPublisher(publisher, advertisers) : advertisers[0];
    if (!adv) return;
    const ep = publisher ? matchDspEndpoint(publisher, country, adv) : adv.dspRtbEndpoints[0];
    if (!ep) return;

    const action = revenue === 0 && bids === 0 ? 'exclude' : revenue === 0 ? 'restrict' : 'review';
    out.push(makeSuggestion(
      adv, ep, 'Countries',
      action,
      [country],
      `Country "${country}" — ${requests.toLocaleString()} requests, $${revenue.toFixed(2)} revenue. Exclude in Targeting → Countries on this DSP RTB EP.`,
      { requests, bids, bidRate, revenue }
    ));
  }

  private processOsRow(
    row: ReportRow,
    advertisers: AdvertiserStructure[],
    out: DemandTargetingSuggestion[]
  ): void {
    const os = normalizeEntityName(row.os || (row.dimension === 'os' ? row.dimensionValue : ''));
    if (!os || isRtbEndpointLabel(os)) return;

    const publisher = normalizeEntityName(row.publisher);
    const requests = row.metrics.requests;
    const bids = row.metrics.bids;
    const bidRate = requests > 0 ? (bids / requests) * 100 : 0;

    if (requests < 500 || bidRate >= BID_RATE_THRESHOLD) return;

    const adv = publisher ? matchAdvertiserForPublisher(publisher, advertisers) : advertisers[0];
    if (!adv) return;
    const ep = publisher ? matchDspEndpoint(publisher, os, adv) : adv.dspRtbEndpoints[0];
    if (!ep) return;

    out.push(makeSuggestion(
      adv, ep, 'Operating Systems',
      'review',
      [os],
      `OS "${os}" — ${bidRate.toFixed(2)}% bid rate. Review Targeting → Operating Systems.`,
      { requests, bids, bidRate, revenue: row.metrics.revenue }
    ));
  }

  private processDeviceRow(
    row: ReportRow,
    advertisers: AdvertiserStructure[],
    out: DemandTargetingSuggestion[]
  ): void {
    const device = normalizeEntityName(row.deviceType || row.dimensionValue);
    if (!device || isRtbEndpointLabel(device)) return;

    const publisher = normalizeEntityName(row.publisher);
    const requests = row.metrics.requests;
    const bids = row.metrics.bids;
    const bidRate = requests > 0 ? (bids / requests) * 100 : 0;
    const profit = row.metrics.profit;

    if (requests < 500) return;
    if (profit > 0 && bidRate >= BID_RATE_THRESHOLD) return;

    const adv = publisher ? matchAdvertiserForPublisher(publisher, advertisers) : advertisers[0];
    if (!adv) return;
    const ep = publisher ? matchDspEndpoint(publisher, device, adv) : adv.dspRtbEndpoints[0];
    if (!ep) return;

    out.push(makeSuggestion(
      adv, ep, 'Device Types',
      profit < 0 ? 'exclude' : 'review',
      [device],
      `Device "${device}" — margin underperforming. Adjust Targeting → Device Types (uncheck low-value segments).`,
      { requests, bids, bidRate, revenue: row.metrics.revenue }
    ));
  }

  private processEpDemandRow(
    row: ReportRow,
    advertisers: AdvertiserStructure[],
    out: DemandTargetingSuggestion[]
  ): void {
    const epName = row.dimensionValue;
    const requests = row.metrics.requests;
    const bids = row.metrics.bids;
    const bidRate = requests > 0 ? (bids / requests) * 100 : 0;

    if (requests < 500_000 || bidRate >= 1) return;

    for (const adv of advertisers) {
      const ep = adv.dspRtbEndpoints.find(
        (e) => normalizeKey(e.endpointName) === normalizeKey(epName)
          || normalizeKey(epName).includes(normalizeKey(e.endpointName).slice(0, 12))
      );
      if (!ep) continue;

      out.push(makeSuggestion(
        adv, ep, 'Browsers',
        'review',
        [],
        `Endpoint critically low bid rate (${bidRate.toFixed(2)}%) on ${requests.toLocaleString()} requests. Open Targeting and restrict underperforming browsers/countries; verify DSP connections.`,
        { requests, bids, bidRate, revenue: row.metrics.revenue }
      ));
      break;
    }
  }

  private groupSuggestions(suggestions: DemandTargetingSuggestion[]): DemandTargetingGroup[] {
    const map = new Map<string, DemandTargetingGroup>();
    const seen = new Set<string>();

    for (const s of suggestions) {
      const dedupeKey = `${s.dspEndpointId}|${s.field}|${s.values.join(',')}|${s.action}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const key = s.dspEndpointId;
      let group = map.get(key);
      if (!group) {
        group = {
          advertiserId: s.advertiserId,
          advertiserName: s.advertiserName,
          endpointId: s.dspEndpointId,
          endpointName: s.dspEndpointName,
          targetingUrl: s.targetingUrl,
          suggestions: [],
        };
        map.set(key, group);
      }
      group.suggestions.push(s);
    }

    return [...map.values()]
      .map((g) => ({
        ...g,
        suggestions: g.suggestions.sort((a, b) => b.requests - a.requests),
      }))
      .sort((a, b) => {
        const aMax = a.suggestions[0]?.requests ?? 0;
        const bMax = b.suggestions[0]?.requests ?? 0;
        return bMax - aMax;
      });
  }
}

export const demandTargetingEngine = new DemandTargetingEngine();
