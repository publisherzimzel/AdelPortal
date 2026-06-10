import { ReportRow, EntityProfitScore, PublisherStructure } from '../types/index.js';
import {
  filterRowsByDimension,
  isAdFormatLabel,
  isKnownPublisher,
  isActionableScore,
  normalizeEntityName,
} from './validation.js';

const BID_RATE_THRESHOLD = 5;

export function aggregateByDimension(
  rows: ReportRow[],
  entityType: EntityProfitScore['entityType'],
  dimension: string,
  side: 'ssp' | 'dsp' = 'ssp',
  knownPublishers?: PublisherStructure[]
): EntityProfitScore[] {
  const filtered = filterRowsByDimension(rows, dimension, side);
  const map = new Map<string, EntityProfitScore>();

  for (const row of filtered) {
    const name = normalizeEntityName(row.dimensionValue.trim());
    if (!name || name.toLowerCase() === 'total' || name.toLowerCase() === 'unknown') continue;

    if (entityType === 'publisher') {
      if (isAdFormatLabel(name)) continue;
      if (knownPublishers && knownPublishers.length > 0 && !isKnownPublisher(name, knownPublishers)) continue;
    }

    const e = map.get(name) ?? createEmptyScore(entityType, name, name);
    e.requests += row.metrics.requests;
    e.bids += row.metrics.bids;
    e.impressions += row.metrics.impressions;
    e.revenue += row.metrics.revenue;
    e.profit += row.metrics.profit;
    map.set(name, e);
  }

  return finalizeScores(Array.from(map.values()));
}

function createEmptyScore(
  entityType: EntityProfitScore['entityType'],
  id: string,
  name: string
): EntityProfitScore {
  return {
    entityType, entityId: id, entityName: name,
    requests: 0, bids: 0, impressions: 0, revenue: 0, profit: 0, margin: 0,
    bidRate: 0, fillRate: 0, winRate: 0,
    profitPerRequest: 0, profitPerBid: 0, profitPerImpression: 0,
    exchangeProfitScore: 0, rank: 0,
  };
}

function finalizeScores(scores: EntityProfitScore[]): EntityProfitScore[] {
  for (const s of scores) {
    s.bidRate = s.requests > 0 ? (s.bids / s.requests) * 100 : 0;
    s.fillRate = s.bids > 0 ? (s.impressions / s.bids) * 100 : 0;
    s.winRate = s.bids > 0 ? (s.impressions / s.bids) * 100 : 0;
    s.margin = s.revenue > 0 ? (s.profit / s.revenue) * 100 : 0;
    s.profitPerRequest = s.requests > 0 ? s.profit / s.requests : 0;
    s.profitPerBid = s.bids > 0 ? s.profit / s.bids : 0;
    s.profitPerImpression = s.impressions > 0 ? s.profit / s.impressions : 0;
    s.exchangeProfitScore = computeExchangeProfitScore(s);
  }

  scores.sort((a, b) => b.exchangeProfitScore - a.exchangeProfitScore);
  scores.forEach((s, i) => { s.rank = i + 1; });
  return scores;
}

function computeExchangeProfitScore(s: EntityProfitScore): number {
  if (s.requests === 0 && s.revenue === 0 && s.profit === 0 && s.impressions === 0) return 0;

  const profitW = Math.min(s.profit / 50, 30);
  const marginW = Math.min(s.margin, 20);
  const bidRateW = s.requests > 0 ? Math.min(s.bidRate / 2, 20) : Math.min(s.impressions / 5000, 15);
  const fillW = Math.min(s.fillRate / 5, 15);
  const revenueW = Math.min(s.revenue / 10, 20);
  const rprW = s.requests > 0 ? Math.min(s.profitPerRequest * 10000, 15) : 0;
  const penalty = s.requests > 1000 && s.bids === 0 ? -40 : s.bidRate < BID_RATE_THRESHOLD && s.requests > 500 ? -20 : 0;
  return Math.max(0, Math.min(100, Math.round(profitW + marginW + bidRateW + fillW + rprW + revenueW + penalty)));
}

export function computeAllProfitScores(
  sspRows: ReportRow[],
  dspRows: ReportRow[],
  hierarchy: PublisherStructure[] = []
): {
  publishers: EntityProfitScore[];
  rtbEps: EntityProfitScore[];
  dsps: EntityProfitScore[];
  countries: EntityProfitScore[];
  sites: EntityProfitScore[];
  browsers: EntityProfitScore[];
  devices: EntityProfitScore[];
} {
  const mergeScores = (
    ssp: EntityProfitScore[],
    dsp: EntityProfitScore[]
  ): EntityProfitScore[] => {
    const map = new Map<string, EntityProfitScore>();
    for (const s of [...ssp, ...dsp]) {
      const e = map.get(s.entityName) ?? createEmptyScore(s.entityType, s.entityId, s.entityName);
      e.requests += s.requests;
      e.bids += s.bids;
      e.impressions += s.impressions;
      e.revenue += s.revenue;
      e.profit += s.profit;
      map.set(s.entityName, e);
    }
    return finalizeScores(Array.from(map.values()));
  };

  return {
    publishers: aggregateByDimension(sspRows, 'publisher', 'publisher', 'ssp', hierarchy),
    rtbEps: aggregateByDimension(sspRows, 'rtb_ep', 'rtb_ep', 'ssp'),
    dsps: aggregateByDimension(dspRows, 'dsp', 'dsp', 'dsp'),
    countries: mergeScores(
      aggregateByDimension(sspRows, 'country', 'country', 'ssp'),
      aggregateByDimension(dspRows, 'country', 'country', 'dsp')
    ),
    sites: mergeScores(
      aggregateByDimension(sspRows, 'site', 'site', 'ssp'),
      aggregateByDimension(dspRows, 'site', 'site', 'dsp')
    ),
    browsers: mergeScores(
      aggregateByDimension(sspRows, 'browser', 'browser', 'ssp'),
      aggregateByDimension(dspRows, 'browser', 'browser', 'dsp')
    ),
    devices: mergeScores(
      aggregateByDimension(sspRows, 'device_type', 'device_type', 'ssp'),
      aggregateByDimension(dspRows, 'device', 'device', 'dsp')
    ),
  };
}

export function estimateBidfloorActions(
  sspRows: ReportRow[],
  hierarchy: PublisherStructure[]
): import('../types/index.js').BidfloorAction[] {
  const actions: import('../types/index.js').BidfloorAction[] = [];
  const epScores = aggregateByDimension(sspRows, 'rtb_ep', 'rtb_ep', 'ssp')
    .filter(isActionableScore);

  for (const ep of epScores) {
    const struct = hierarchy.flatMap((p) => p.rtbEndpoints).find(
      (e) => e.endpointName === ep.entityName || e.endpointId === ep.entityId
    );
    const current = struct?.bidfloorMargin ?? 0;

    if (ep.bidRate > 30 && ep.fillRate > 50 && ep.revenue > 0) {
      actions.push({
        entityType: 'rtb_ep', entityId: ep.entityId, entityName: ep.entityName,
        currentBidfloor: current, suggestedBidfloor: current * 1.15,
        changePercent: 15, direction: 'increase',
        reason: `High bid density (${ep.bidRate.toFixed(1)}%) and fill (${ep.fillRate.toFixed(1)}%) on $${ep.revenue.toFixed(2)} revenue`,
        expectedRevenueImpact: ep.revenue * 0.1,
      });
    } else if (ep.bidRate < 10 && ep.fillRate < 20 && ep.requests > 500) {
      actions.push({
        entityType: 'rtb_ep', entityId: ep.entityId, entityName: ep.entityName,
        currentBidfloor: current, suggestedBidfloor: current * 0.85,
        changePercent: -15, direction: 'decrease',
        reason: `Low bid density (${ep.bidRate.toFixed(1)}%) and fill (${ep.fillRate.toFixed(1)}%)`,
        expectedRevenueImpact: ep.revenue * 0.05,
      });
    }
  }

  return actions;
}
