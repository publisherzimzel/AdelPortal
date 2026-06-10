import {
  ReportRow,
  PublisherStructure,
  AdvertiserStructure,
  EntityProfitScore,
  YieldAnalysisResult,
  GroupedRecommendations,
  BidfloorAction,
  CeoBrief,
  BlockSuggestion,
  PublisherBlockList,
  ReconciliationReport,
  RunComparison,
} from '../types/index.js';
import { demandTargetingEngine } from './targeting-engine.js';
import { demandPartnerSiteAnalyzer } from './demand-partner-sites.js';
import { computeAllProfitScores, estimateBidfloorActions } from './profit.js';
import {
  filterRowsByDimension,
  isActionableScore,
  isKnownPublisher,
  getDataQualityReport,
  isRtbEndpointLabel,
  isLikelyGeoOrBrowser,
  normalizeEntityName,
} from './validation.js';
import { assessDataQuality } from './data-quality.js';
import { scoreSuggestions } from './suggestion-confidence.js';
import { buildSitePartnerMatrix } from './site-partner-matrix.js';
import { dspRegistry } from '../services/dsp-registry.js';

const BID_RATE_THRESHOLD = 5;
const ZERO_BID_REQUEST_THRESHOLD = 1000;

function combinedDimensionRows(
  sspRows: ReportRow[],
  dspRows: ReportRow[],
  sspDim: string,
  dspDim?: string
): ReportRow[] {
  return [
    ...filterRowsByDimension(sspRows, sspDim, 'ssp'),
    ...filterRowsByDimension(dspRows, dspDim ?? sspDim, 'dsp'),
  ];
}

export class YieldOptimizationEngine {
  analyze(
    sspRows: ReportRow[],
    dspRows: ReportRow[],
    hierarchy: PublisherStructure[],
    advertisers: AdvertiserStructure[] = [],
    reconciliation?: ReconciliationReport,
    collectionRunId?: string,
    runComparison?: RunComparison
  ): YieldAnalysisResult {
    const dataQualityIssues = getDataQualityReport(sspRows, dspRows, hierarchy);
    const dataQuality = assessDataQuality(
      sspRows, dspRows, hierarchy, advertisers, dspRegistry.size(), reconciliation
    );
    const scores = computeAllProfitScores(sspRows, dspRows, hierarchy);
    dspRegistry.enrichScores(scores.dsps);

    const publisherSiteBlocking = this.buildPublisherSiteBlocking(hierarchy, sspRows, dspRows);
    const siteBlocking = [
      ...this.analyzeSites(sspRows, dspRows),
      ...publisherSiteBlocking.flatMap((p) =>
        p.blocks.filter((b) => b.action === 'block').map(
          (b) => `[${p.publisherName}] Block ${b.itemType === 'site' ? 'site' : 'EP'} "${b.item}" — ${b.requests.toLocaleString()} requests, ${b.bidRate.toFixed(2)}% bid rate`
        )
      ),
    ];
    const browserBlocking = this.analyzeBrowsers(sspRows, dspRows);
    const demandPartnerSiteBlocking = demandPartnerSiteAnalyzer.analyze(sspRows, dspRows, advertisers);
    const countryBlocking = this.analyzeCountries(sspRows, dspRows);
    const deviceInsights = this.analyzeDevices(sspRows, dspRows);
    const rtbEpInsights = [
      ...this.analyzeRtbEps(sspRows, scores.rtbEps, hierarchy),
      ...this.analyzeEndpointDemand(dspRows),
    ];
    const dspInsights = this.analyzeDsps(dspRows, scores.dsps);
    const demandTargeting = demandTargetingEngine.generate(sspRows, dspRows, advertisers, hierarchy);

    const bidfloorActions = estimateBidfloorActions(sspRows, hierarchy);
    const grouped = this.buildGroupedRecommendations(
      sspRows, dspRows, scores, siteBlocking, browserBlocking, countryBlocking,
      rtbEpInsights, dspInsights, bidfloorActions, hierarchy
    );

    const actionablePublishers = scores.publishers.filter(isActionableScore);
    const actionableDsps = scores.dsps.filter((d) => d.requests > 500);
    const avgScore = actionablePublishers.length > 0
      ? actionablePublishers.reduce((s, p) => s + p.exchangeProfitScore, 0) / actionablePublishers.length
      : actionableDsps.length > 0
        ? actionableDsps.reduce((s, d) => s + d.exchangeProfitScore, 0) / actionableDsps.length
        : 0;

    const ceoBrief = this.buildCeoBrief(
      sspRows, dspRows, scores, grouped, hierarchy,
      [...dataQualityIssues, ...dataQuality.issues]
    );

    return {
      exchangeProfitScore: Math.round(avgScore),
      dataQuality,
      collectionRunId,
      reconciliation,
      scoredActions: scoreSuggestions(
        grouped.immediateActions.slice(0, 20),
        dataQuality,
        reconciliation
      ),
      sitePartnerMatrix: buildSitePartnerMatrix(sspRows, dspRows, advertisers),
      runComparison,
      optimizationScore: Math.max(0, 100 - grouped.immediateActions.length * 4 - grouped.supplyCleanup.length * 2),
      riskScore: Math.min(100, grouped.immediateActions.length * 6 + grouped.supplyCleanup.length * 3),
      estimatedRevenueLift: this.estimateRevenueLift(scores, bidfloorActions, dspRows),
      siteBlocking,
      publisherSiteBlocking,
      browserBlocking,
      demandPartnerSiteBlocking,
      countryBlocking,
      deviceInsights,
      publisherRankings: {
        top: actionablePublishers.slice(0, 10),
        worst: [...actionablePublishers].sort((a, b) => a.exchangeProfitScore - b.exchangeProfitScore).slice(0, 10),
      },
      rtbEpInsights,
      dspInsights,
      demandTargeting,
      grouped,
      ceoBrief,
      claudeSummary: dataQuality.issues.length > 0
        ? `Data quality (${dataQuality.score}/100, ${dataQuality.level}): ${dataQuality.issues.join('; ')}`
        : '',
      analyzedAt: new Date().toISOString(),
    };
  }

  private normalizeEpKey(name: string): string {
    return name.toLowerCase().replace(/[\s_.-]+/g, '');
  }

  private buildEpMetricsMap(
    sspRows: ReportRow[],
    dspRows: ReportRow[]
  ): Map<string, { requests: number; bids: number; revenue: number; profit: number }> {
    const epMap = new Map<string, { requests: number; bids: number; revenue: number; profit: number }>();

    const ingest = (name: string, m: ReportRow['metrics']) => {
      if (!name) return;
      const e = epMap.get(name) ?? { requests: 0, bids: 0, revenue: 0, profit: 0 };
      e.requests += m.requests;
      e.bids += m.bids;
      e.revenue += m.revenue;
      e.profit += m.profit;
      epMap.set(name, e);
    };

    for (const row of filterRowsByDimension(sspRows, 'rtb_ep', 'ssp')) {
      ingest(row.dimensionValue, row.metrics);
    }
    for (const row of [
      ...filterRowsByDimension(dspRows, 'dsp_endpoint', 'dsp'),
      ...filterRowsByDimension(dspRows, 'country', 'dsp'),
      ...filterRowsByDimension(dspRows, 'browser', 'dsp'),
      ...filterRowsByDimension(dspRows, 'site', 'dsp'),
    ]) {
      if (isRtbEndpointLabel(row.dimensionValue)) {
        ingest(row.dimensionValue, row.metrics);
      }
    }
    return epMap;
  }

  private lookupEpMetrics(
    epName: string,
    epMetrics: Map<string, { requests: number; bids: number; revenue: number; profit: number }>
  ): { requests: number; bids: number; revenue: number; profit: number } | null {
    const direct = epMetrics.get(epName);
    if (direct) return direct;
    const target = this.normalizeEpKey(epName);
    for (const [key, stats] of epMetrics) {
      const norm = this.normalizeEpKey(key);
      if (norm === target || norm.includes(target.slice(0, 14)) || target.includes(norm.slice(0, 14))) {
        return stats;
      }
    }
    return null;
  }

  private findPublisherForItem(itemName: string, hierarchy: PublisherStructure[]): PublisherStructure | null {
    for (const pub of hierarchy) {
      if (pub.rtbEndpoints.some((e) => e.endpointName === itemName)) return pub;
    }
    const compact = this.normalizeEpKey(itemName);
    for (const pub of hierarchy) {
      const pubKey = this.normalizeEpKey(pub.publisherName);
      if (compact.startsWith(pubKey) || pubKey.length >= 4 && compact.includes(pubKey.slice(0, Math.min(pubKey.length, 8)))) {
        return pub;
      }
    }
    return null;
  }

  private suggestEpBlock(
    epName: string,
    stats: { requests: number; bids: number; revenue: number; profit: number }
  ): BlockSuggestion | null {
    const bidRate = stats.requests > 0 ? (stats.bids / stats.requests) * 100 : 0;
    if (stats.requests > ZERO_BID_REQUEST_THRESHOLD && stats.bids === 0) {
      return {
        item: epName, itemType: 'rtb_ep', action: 'block',
        requests: stats.requests, bids: stats.bids, bidRate,
        detail: 'Zero bids on high request volume — block or disconnect supply',
      };
    }
    if (stats.requests > 500_000 && bidRate < 1) {
      return {
        item: epName, itemType: 'rtb_ep', action: 'throttle',
        requests: stats.requests, bids: stats.bids, bidRate,
        detail: `Critically low bid rate (${bidRate.toFixed(2)}%) — throttle traffic or fix DSP routing`,
      };
    }
    if (stats.requests > 10_000 && bidRate < BID_RATE_THRESHOLD) {
      return {
        item: epName, itemType: 'rtb_ep', action: 'review',
        requests: stats.requests, bids: stats.bids, bidRate,
        detail: `Low bid rate (${bidRate.toFixed(2)}%) — review bidfloor and DSP connections`,
      };
    }
    return null;
  }

  private buildPublisherSiteBlocking(
    hierarchy: PublisherStructure[],
    sspRows: ReportRow[],
    dspRows: ReportRow[]
  ): PublisherBlockList[] {
    const epMetrics = this.buildEpMetricsMap(sspRows, dspRows);
    const pubLists = new Map<string, PublisherBlockList>();

    const ensurePub = (pub: PublisherStructure): PublisherBlockList => {
      let list = pubLists.get(pub.publisherId);
      if (!list) {
        list = {
          publisherId: pub.publisherId,
          publisherName: pub.publisherName,
          rtbEpCount: pub.rtbEpCount || pub.rtbEndpoints.length,
          blocks: [],
          totalWastedRequests: 0,
        };
        pubLists.set(pub.publisherId, list);
      }
      return list;
    };

    const addBlock = (pub: PublisherStructure, block: BlockSuggestion) => {
      const list = ensurePub(pub);
      if (list.blocks.some((b) => b.item === block.item && b.action === block.action)) return;
      list.blocks.push(block);
      if (block.action === 'block' || block.action === 'throttle') {
        list.totalWastedRequests += block.requests;
      }
    };

    for (const row of combinedDimensionRows(sspRows, dspRows, 'site')) {
      const site = normalizeEntityName(row.dimensionValue);
      if (!site || isRtbEndpointLabel(site)) continue;
      if (site.includes('_') && /\d{2}-\d{2}/.test(site)) continue;

      const pub = row.publisher
        ? hierarchy.find((p) => isKnownPublisher(row.publisher, [p])) ?? this.findPublisherForItem(site, hierarchy)
        : this.findPublisherForItem(site, hierarchy);
      if (!pub) continue;

      const bidRate = row.metrics.requests > 0 ? (row.metrics.bids / row.metrics.requests) * 100 : 0;
      if (row.metrics.requests > ZERO_BID_REQUEST_THRESHOLD && row.metrics.bids === 0) {
        addBlock(pub, {
          item: site, itemType: 'site', action: 'block',
          requests: row.metrics.requests, bids: row.metrics.bids, bidRate,
          detail: 'Site generating requests with zero bids',
        });
      } else if (row.metrics.requests > 1000 && bidRate < BID_RATE_THRESHOLD) {
        addBlock(pub, {
          item: site, itemType: 'site', action: 'review',
          requests: row.metrics.requests, bids: row.metrics.bids, bidRate,
          detail: `Site bid rate ${bidRate.toFixed(2)}% — consider blocking low-value inventory`,
        });
      }
    }

    for (const pub of hierarchy) {
      ensurePub(pub);
      for (const ep of pub.rtbEndpoints) {
        const stats = this.lookupEpMetrics(ep.endpointName, epMetrics);
        if (!stats) continue;
        const suggestion = this.suggestEpBlock(ep.endpointName, stats);
        if (suggestion) addBlock(pub, suggestion);
      }
    }

    return hierarchy
      .map((pub) => pubLists.get(pub.publisherId)!)
      .filter(Boolean)
      .sort((a, b) => b.totalWastedRequests - a.totalWastedRequests || b.blocks.length - a.blocks.length);
  }

  private analyzeSites(sspRows: ReportRow[], dspRows: ReportRow[]): string[] {
    const siteMap = new Map<string, { requests: number; bids: number; revenue: number; sources: Set<string> }>();

    for (const row of combinedDimensionRows(sspRows, dspRows, 'site')) {
      const site = normalizeEntityName(row.dimensionValue);
      if (!site || isRtbEndpointLabel(site)) continue;
      if (site.includes('_') && /\d{2}-\d{2}/.test(site)) continue;
      const s = siteMap.get(site) ?? { requests: 0, bids: 0, revenue: 0, sources: new Set() };
      s.requests += row.metrics.requests;
      s.bids += row.metrics.bids;
      s.revenue += row.metrics.revenue;
      s.sources.add(row.side);
      siteMap.set(site, s);
    }

    const blocks: string[] = [];
    const sorted = [...siteMap.entries()].sort((a, b) => b[1].requests - a[1].requests);

    for (const [site, stats] of sorted) {
      if (stats.requests > ZERO_BID_REQUEST_THRESHOLD && stats.bids === 0) {
        const source = stats.sources.has('ssp') && stats.sources.has('dsp') ? 'SSP+DSP' : stats.sources.has('dsp') ? 'DSP report' : 'SSP report';
        blocks.push(`Block site "${site}" — ${stats.requests.toLocaleString()} requests, 0 bids (${source})`);
      }
    }
    return blocks;
  }

  private analyzeBrowsers(sspRows: ReportRow[], dspRows: ReportRow[]): string[] {
    const browserMap = new Map<string, { requests: number; bids: number }>();

    for (const row of combinedDimensionRows(sspRows, dspRows, 'browser')) {
      const browser = normalizeEntityName(row.dimensionValue);
      if (!browser || isRtbEndpointLabel(browser) || !isLikelyGeoOrBrowser(browser)) continue;
      const b = browserMap.get(browser) ?? { requests: 0, bids: 0 };
      b.requests += row.metrics.requests;
      b.bids += row.metrics.bids;
      browserMap.set(browser, b);
    }

    const blocks: string[] = [];
    for (const [browser, stats] of browserMap) {
      const bidRate = stats.requests > 0 ? (stats.bids / stats.requests) * 100 : 0;
      if (stats.requests > 200 && bidRate < BID_RATE_THRESHOLD) {
        blocks.push(`Block browser "${browser}" — bid rate ${bidRate.toFixed(1)}% on ${stats.requests.toLocaleString()} requests`);
      }
      if (/unknown|fake|webview|bot|crawl/i.test(browser) && stats.requests > 100) {
        blocks.push(`Block browser "${browser}" — low-value/suspicious browser traffic`);
      }
    }
    return blocks;
  }

  private analyzeCountries(sspRows: ReportRow[], dspRows: ReportRow[]): string[] {
    const countryMap = new Map<string, { revenue: number; profit: number; requests: number; bids: number }>();

    for (const row of combinedDimensionRows(sspRows, dspRows, 'country')) {
      const country = normalizeEntityName(row.dimensionValue);
      if (!country || isRtbEndpointLabel(country)) continue;
      if (!isLikelyGeoOrBrowser(country) && country.length > 20) continue;
      const c = countryMap.get(country) ?? { revenue: 0, profit: 0, requests: 0, bids: 0 };
      c.revenue += row.metrics.revenue;
      c.profit += row.metrics.profit;
      c.requests += row.metrics.requests;
      c.bids += row.metrics.bids;
      countryMap.set(country, c);
    }

    const blocks: string[] = [];
    const sorted = [...countryMap.entries()].sort((a, b) => b[1].requests - a[1].requests);

    for (const [country, stats] of sorted) {
      if (stats.requests > 500 && stats.revenue === 0 && stats.bids === 0) {
        blocks.push(`Block country "${country}" — ${stats.requests.toLocaleString()} requests, $0 revenue, 0 bids`);
      } else if (stats.requests > 500 && stats.revenue === 0) {
        blocks.push(`Review country "${country}" — ${stats.requests.toLocaleString()} requests but $0 revenue`);
      }
      if (stats.profit < 0) {
        blocks.push(`Block country "${country}" — negative profit ($${stats.profit.toFixed(2)})`);
      }
    }
    return blocks;
  }

  private analyzeDevices(sspRows: ReportRow[], dspRows: ReportRow[]): string[] {
    const deviceMap = new Map<string, { profit: number; revenue: number; requests: number }>();

    for (const row of combinedDimensionRows(sspRows, dspRows, 'device_type', 'device')) {
      const device = row.dimensionValue;
      if (!device) continue;
      const d = deviceMap.get(device) ?? { profit: 0, revenue: 0, requests: 0 };
      d.profit += row.metrics.profit;
      d.revenue += row.metrics.revenue;
      d.requests += row.metrics.requests;
      deviceMap.set(device, d);
    }

    const insights: string[] = [];
    const sorted = [...deviceMap.entries()].sort((a, b) => b[1].profit - a[1].profit);
    if (sorted.length > 0) {
      insights.push(`Highest profit device: ${sorted[0]![0]} ($${sorted[0]![1].profit.toFixed(2)})`);
    }
    for (const [device, stats] of deviceMap) {
      if (stats.requests > 500 && stats.profit < stats.revenue * 0.05) {
        insights.push(`Low-profit device segment "${device}" — margin under 5% on $${stats.revenue.toFixed(2)} revenue`);
      }
    }
    return insights;
  }

  private analyzeRtbEps(
    _rows: ReportRow[],
    epScores: EntityProfitScore[],
    hierarchy: PublisherStructure[]
  ): string[] {
    const insights: string[] = [];

    for (const ep of epScores) {
      const struct = hierarchy.flatMap((p) => p.rtbEndpoints).find((e) => e.endpointName === ep.entityName);
      if (ep.requests > 500 && ep.bids === 0) {
        insights.push(`Disable EP "${ep.entityName}" — ${ep.requests.toLocaleString()} requests, zero bids`);
      }
      if (struct && struct.dspConnections === 0) {
        insights.push(`EP "${ep.entityName}" has no DSP connections — investigate integration`);
      }
      if (ep.fillRate < 10 && ep.bids > 100) {
        insights.push(`EP "${ep.entityName}" low fill rate ${ep.fillRate.toFixed(1)}% — consider merging with similar EP`);
      }
      if (ep.exchangeProfitScore >= 80) {
        insights.push(`EP "${ep.entityName}" top performer (score ${ep.exchangeProfitScore}) — consider dedicated EP expansion`);
      }
    }

    for (const pub of hierarchy) {
      const epCount = pub.rtbEpCount || pub.rtbEndpoints.length;
      if (epCount > 8) {
        insights.push(`Publisher "${pub.publisherName}" has ${epCount} RTB EPs — evaluate merge opportunities`);
      }
    }

    return insights;
  }

  private analyzeEndpointDemand(dspRows: ReportRow[]): string[] {
    const insights: string[] = [];
    const epRows = [
      ...filterRowsByDimension(dspRows, 'dsp_endpoint', 'dsp'),
      ...filterRowsByDimension(dspRows, 'country', 'dsp'),
      ...filterRowsByDimension(dspRows, 'browser', 'dsp'),
      ...filterRowsByDimension(dspRows, 'site', 'dsp'),
    ].filter((r) => isRtbEndpointLabel(r.dimensionValue));

    const epMap = new Map<string, { requests: number; bids: number; revenue: number; profit: number }>();
    for (const row of epRows) {
      const ep = row.dimensionValue;
      const e = epMap.get(ep) ?? { requests: 0, bids: 0, revenue: 0, profit: 0 };
      e.requests += row.metrics.requests;
      e.bids += row.metrics.bids;
      e.revenue += row.metrics.revenue;
      e.profit += row.metrics.profit;
      epMap.set(ep, e);
    }

    const sorted = [...epMap.entries()].sort((a, b) => b[1].requests - a[1].requests);
    for (const [ep, stats] of sorted) {
      const bidRate = stats.requests > 0 ? (stats.bids / stats.requests) * 100 : 0;
      if (stats.requests > 1_000_000 && bidRate < 1) {
        insights.push(
          `RTB EP "${ep}" — ${stats.requests.toLocaleString()} requests, ${bidRate.toFixed(2)}% bid rate. Throttle or fix demand routing.`
        );
      } else if (stats.requests > 500_000 && stats.revenue > 0 && stats.profit / stats.revenue < 0.05) {
        insights.push(
          `RTB EP "${ep}" — $${stats.revenue.toFixed(2)} revenue but margin under 5%. Review bidfloor and DSP mix.`
        );
      } else if (stats.requests > 500_000 && bidRate >= 10 && stats.profit > 0) {
        insights.push(
          `RTB EP "${ep}" — strong demand (${bidRate.toFixed(1)}% bid rate, $${stats.profit.toFixed(2)} profit). Scale traffic.`
        );
      }
    }
    return insights.slice(0, 20);
  }

  private analyzeDsps(_dspRows: ReportRow[], dspScores: EntityProfitScore[]): string[] {
    const insights: string[] = [];
    const sorted = [...dspScores].sort((a, b) => b.requests - a.requests);

    for (const dsp of sorted) {
      if (dsp.requests > 1000 && dsp.bidRate < 5) {
        insights.push(
          `DSP "${dsp.entityName}" low participation — ${dsp.bidRate.toFixed(1)}% bid rate on ${dsp.requests.toLocaleString()} requests. Remove from underperforming EPs or fix integration.`
        );
      }
      if (dsp.requests > 10000 && dsp.bids === 0) {
        insights.push(
          `DSP "${dsp.entityName}" zero bids on ${dsp.requests.toLocaleString()} requests — disconnect immediately to reduce auction waste`
        );
      }
      if (dsp.revenue > 0 && dsp.profit < 0) {
        insights.push(`DSP "${dsp.entityName}" negative profit ($${dsp.profit.toFixed(2)}) — review deal terms`);
      }
    }

    const lowParticipation = dspScores.filter((d) => d.bids === 0 && d.requests > 500);
    if (lowParticipation.length > 0) {
      const wasted = lowParticipation.reduce((s, d) => s + d.requests, 0);
      insights.push(`${lowParticipation.length} DSPs with zero bids despite ${wasted.toLocaleString()} total requests — priority cleanup`);
    }

    return insights;
  }

  private buildGroupedRecommendations(
    sspRows: ReportRow[],
    dspRows: ReportRow[],
    scores: ReturnType<typeof computeAllProfitScores>,
    siteBlocking: string[],
    browserBlocking: string[],
    countryBlocking: string[],
    rtbEpInsights: string[],
    dspInsights: string[],
    bidfloorActions: BidfloorAction[],
    hierarchy: PublisherStructure[] = []
  ): GroupedRecommendations {
    const epUrgent = rtbEpInsights.filter((i) =>
      /Throttle|bid rate|zero bids|Disable/i.test(i)
    ).slice(0, 6);
    const dspUrgent = dspInsights.filter((i) =>
      /zero bids|disconnect|low participation/i.test(i)
    ).slice(0, 6);

    const immediateActions: string[] = [
      ...epUrgent,
      ...dspUrgent,
      ...siteBlocking.slice(0, 8),
      ...browserBlocking.slice(0, 5),
      ...countryBlocking.slice(0, 5),
    ];

    for (const pub of scores.publishers.filter(isActionableScore)) {
      if (pub.requests > 5000 && pub.revenue === 0 && isKnownPublisher(pub.entityName, hierarchy)) {
        immediateActions.push(`Pause Publisher "${pub.entityName}" — ${pub.requests.toLocaleString()} requests, zero revenue`);
      }
    }

    const zeroBidSites = combinedDimensionRows(sspRows, dspRows, 'site').filter(
      (r) => r.metrics.requests > ZERO_BID_REQUEST_THRESHOLD && r.metrics.bids === 0
    );
    const supplyCleanup: string[] = [];
    if (zeroBidSites.length > 0) {
      supplyCleanup.push(`${zeroBidSites.length} site segments generating requests but no bids`);
    }
    supplyCleanup.push(...rtbEpInsights.filter((i) => i.includes('Disable') || i.includes('zero bids') || i.includes('merge')));
    supplyCleanup.push(...dspInsights.filter((i) => i.includes('zero bids')));

    const growthOpportunities: string[] = [];
    const topPublishers = scores.publishers
      .filter((p) => isActionableScore(p) && isKnownPublisher(p.entityName, hierarchy))
      .slice(0, 3);
    for (const pub of topPublishers) {
      if (pub.revenue > 0 || pub.profit > 0) {
        growthOpportunities.push(
          `Publisher "${pub.entityName}" — score ${pub.exchangeProfitScore}, $${pub.revenue.toFixed(2)} revenue, $${pub.profit.toFixed(2)} profit — scale supply`
        );
      }
    }

    const topDsps = scores.dsps.filter((d) => d.bidRate >= 10 && d.revenue > 0).slice(0, 3);
    for (const dsp of topDsps) {
      growthOpportunities.push(
        `DSP "${dsp.entityName}" — ${dsp.bidRate.toFixed(1)}% bid rate, $${dsp.revenue.toFixed(2)} revenue — increase EP exposure`
      );
    }

    return {
      immediateActions: [...new Set(immediateActions)],
      bidfloorActions,
      dspActions: dspInsights,
      supplyCleanup,
      growthOpportunities,
    };
  }

  private buildCeoBrief(
    sspRows: ReportRow[],
    dspRows: ReportRow[],
    scores: ReturnType<typeof computeAllProfitScores>,
    grouped: GroupedRecommendations,
    hierarchy: PublisherStructure[],
    dataQualityIssues: string[]
  ): CeoBrief {
    const totalDspRequests = scores.dsps.reduce((s, d) => s + d.requests, 0);
    const zeroBidDsps = scores.dsps.filter((d) => d.bids === 0 && d.requests > 1000);
    const wastedRequests = zeroBidDsps.reduce((s, d) => s + d.requests, 0);
    const totalRevenue = scores.dsps.reduce((s, d) => s + d.revenue, 0) + scores.publishers.reduce((s, p) => s + p.revenue, 0);
    const mergeCandidates = hierarchy.filter((p) => (p.rtbEpCount || p.rtbEndpoints.length) > 8);

    const priorityActions = grouped.immediateActions.slice(0, 8);
    if (priorityActions.length === 0 && grouped.dspActions.length > 0) {
      priorityActions.push(...grouped.dspActions.slice(0, 5));
    }
    if (priorityActions.length === 0 && grouped.supplyCleanup.length > 0) {
      priorityActions.push(...grouped.supplyCleanup.slice(0, 5));
    }

    const summaryParts: string[] = [];
    const topPublishers = scores.publishers.filter(isActionableScore).slice(0, 3);
    if (topPublishers.length > 0) {
      summaryParts.push(
        `Top SSP publishers by report: ${topPublishers.map((p) => `${p.entityName} ($${p.revenue.toFixed(2)})`).join(', ')}.`
      );
    }
    if (wastedRequests > 0) {
      summaryParts.push(
        `${zeroBidDsps.length} DSPs are receiving ${wastedRequests.toLocaleString()} requests with zero bids — immediate disconnect recommended.`
      );
    }
    const lowBidEps = grouped.immediateActions.filter((a) => a.includes('RTB EP')).length;
    if (lowBidEps > 0) {
      summaryParts.push(`${lowBidEps} RTB endpoints show critically low bid rates on high request volume — priority optimization.`);
    }
    if (grouped.immediateActions.filter((a) => a.includes('Block site')).length > 0) {
      summaryParts.push(`${grouped.immediateActions.filter((a) => a.includes('Block site')).length} sites should be blocked (high requests, zero bids).`);
    }
    if (mergeCandidates.length > 0) {
      summaryParts.push(`${mergeCandidates.length} publisher(s) have 8+ RTB endpoints — consolidation can improve bid density.`);
    }
    if (sspRows.length < 20 && dspRows.length > 50) {
      summaryParts.push('DSP report data is primary source for blocking recommendations; SSP dimension collection needs improvement.');
    }
    if (summaryParts.length === 0) {
      summaryParts.push('Run Collect & Analyze to populate report-driven recommendations.');
    }

    return {
      executiveSummary: summaryParts.join(' '),
      priorityActions,
      keyMetrics: {
        'SSP Report Rows': String(sspRows.length),
        'DSP Report Rows': String(dspRows.length),
        'Publishers Tracked': String(hierarchy.length),
        'Total DSP Requests': totalDspRequests.toLocaleString(),
        'Wasted Requests (0-bid DSPs)': wastedRequests.toLocaleString(),
        'Estimated Revenue (reports)': `$${totalRevenue.toFixed(2)}`,
        'Immediate Actions': String(grouped.immediateActions.length),
        'Data Quality Flags': String(dataQualityIssues.length),
      },
    };
  }

  private estimateRevenueLift(
    scores: ReturnType<typeof computeAllProfitScores>,
    bidfloorActions: BidfloorAction[],
    dspRows: ReportRow[]
  ): number {
    const bidfloorLift = bidfloorActions.reduce((s, a) => s + a.expectedRevenueImpact, 0);
    const siteRows = [...scores.sites];
    const dspSiteScores = filterRowsByDimension(dspRows, 'site', 'dsp');
    const cleanupLift = siteRows.filter((s) => s.bids === 0 && s.requests > 1000).length * 50
      + dspSiteScores.filter((r) => r.metrics.bids === 0 && r.metrics.requests > 1000).length * 50;
    const dspWasteLift = scores.dsps.filter((d) => d.bids === 0 && d.requests > 10000).length * 200;
    const growthLift = scores.publishers.slice(0, 3).reduce((s, p) => s + p.revenue * 0.1, 0)
      + scores.dsps.filter((d) => d.bidRate >= 10).slice(0, 3).reduce((s, d) => s + d.revenue * 0.05, 0);
    return Math.round(bidfloorLift + cleanupLift + dspWasteLift + growthLift);
  }
}

export const yieldOptimizationEngine = new YieldOptimizationEngine();
