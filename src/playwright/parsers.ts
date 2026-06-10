import {
  NetworkCaptureEntry, ReportRow, ReportMetrics, ReportSide, DataSource, RowProvenance,
} from '../types/index.js';

function toNumber(value: unknown): number {
  if (typeof value === 'number' && !isNaN(value)) return value;
  if (typeof value === 'string') {
    const n = parseFloat(value.replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? 0 : n;
  }
  return 0;
}

function pick(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key];
    const found = Object.keys(obj).find((k) => k.toLowerCase() === key.toLowerCase());
    if (found && obj[found] !== undefined) return obj[found];
    const partial = Object.keys(obj).find((k) => k.toLowerCase().includes(key.toLowerCase()));
    if (partial && obj[partial] !== undefined) return obj[partial];
  }
  return undefined;
}

function pickStr(obj: Record<string, unknown>, keys: string[]): string {
  const v = pick(obj, keys);
  return v !== undefined ? String(v).trim() : '';
}

function deepFindNumeric(obj: unknown, keyPatterns: RegExp[], depth = 0): number {
  if (depth > 6 || obj === null || obj === undefined) return 0;
  if (typeof obj === 'number') return obj;
  if (typeof obj !== 'object') return 0;

  if (Array.isArray(obj)) {
    for (const item of obj) {
      const v = deepFindNumeric(item, keyPatterns, depth + 1);
      if (v > 0) return v;
    }
    return 0;
  }

  const record = obj as Record<string, unknown>;
  for (const [k, v] of Object.entries(record)) {
    if (keyPatterns.some((p) => p.test(k)) && typeof v === 'number' && v > 0) return v;
    if (keyPatterns.some((p) => p.test(k)) && typeof v === 'string') {
      const n = toNumber(v);
      if (n > 0) return n;
    }
  }
  for (const v of Object.values(record)) {
    if (v && typeof v === 'object') {
      const found = deepFindNumeric(v, keyPatterns, depth + 1);
      if (found > 0) return found;
    }
  }
  return 0;
}

export function extractArrays(data: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 10) return [];
  if (Array.isArray(data)) {
    if (data.length > 0 && typeof data[0] === 'object' && data[0] !== null) {
      return data as Record<string, unknown>[];
    }
    return [];
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    for (const key of ['data', 'rows', 'items', 'results', 'records', 'list', 'content', 'values', 'report', 'body']) {
      const result = extractArrays(obj[key], depth + 1);
      if (result.length > 0) return result;
    }
    for (const value of Object.values(obj)) {
      const result = extractArrays(value, depth + 1);
      if (result.length > 0) return result;
    }
  }
  return [];
}

function mapMetrics(item: Record<string, unknown>): ReportMetrics {
  let requests = toNumber(pick(item, [
    'requests', 'request', 'req', 'adRequests', 'ad_requests', 'totalRequests', 'total_requests',
    'nbRequests', 'requestCount', 'request_count', 'incomingRequests',
  ]));
  let bids = toNumber(pick(item, [
    'bids', 'bid', 'responses', 'bidResponses', 'bid_responses', 'totalBids', 'total_bids',
    'nbBids', 'bidCount', 'bid_count', 'responsesCount',
  ]));
  let wins = toNumber(pick(item, ['wins', 'win', 'won', 'totalWins', 'nbWins']));
  let impressions = toNumber(pick(item, [
    'impressions', 'impression', 'imp', 'views', 'totalImpressions', 'nbImpressions', 'impressionCount',
  ]));
  let revenue = toNumber(pick(item, ['revenue', 'earning', 'earnings', 'income', 'totalRevenue']));
  let profit = toNumber(pick(item, ['profit', 'grossProfit', 'gross_profit', 'net', 'totalProfit']));
  let margin = toNumber(pick(item, ['margin', 'profitMargin', 'profit_margin', 'marginPercent', 'margin_percent']));

  if (requests === 0) requests = deepFindNumeric(item, [/request/i, /^req$/i]);
  if (bids === 0) bids = deepFindNumeric(item, [/bid/i, /response/i]);
  if (impressions === 0) impressions = deepFindNumeric(item, [/impression/i, /^imp$/i]);
  if (revenue === 0) revenue = deepFindNumeric(item, [/revenue/i, /earning/i]);

  const stats = item.statistics ?? item.metrics ?? item.stats;
  if (stats && typeof stats === 'object') {
    const s = mapMetrics(stats as Record<string, unknown>);
    if (requests === 0) requests = s.requests;
    if (bids === 0) bids = s.bids;
    if (impressions === 0) impressions = s.impressions;
    if (revenue === 0) revenue = s.revenue;
    if (profit === 0) profit = s.profit;
    if (wins === 0) wins = s.wins;
  }

  let bidRate = toNumber(pick(item, ['bidRate', 'bid_rate', 'bidrate']));
  if (bidRate > 0 && bidRate <= 1) bidRate *= 100;
  if (bidRate === 0 && requests > 0) bidRate = (bids / requests) * 100;

  let winRate = toNumber(pick(item, ['winRate', 'win_rate', 'winrate']));
  if (winRate > 0 && winRate <= 1) winRate *= 100;
  if (winRate === 0 && bids > 0) winRate = (wins / bids) * 100;

  let fillRate = toNumber(pick(item, ['fillRate', 'fill_rate', 'fillrate']));
  if (fillRate === 0 && bids > 0) fillRate = (impressions / bids) * 100;

  const ecpm = toNumber(pick(item, ['ecpm', 'eCPM', 'cpm', 'CPM'])) || (impressions > 0 ? (revenue / impressions) * 1000 : 0);

  return {
    requests, bids, bidRate, wins, winRate, impressions, revenue, profit,
    margin: margin || (revenue > 0 ? (profit / revenue) * 100 : 0),
    fillRate, ecpm,
  };
}

const DIMENSION_FIELD_MAP: Record<string, string[]> = {
  publisher: ['publisher', 'publisherName', 'publisher_name', 'pub', 'ssp', 'publisherId', 'publisher_id'],
  rtb_ep: ['rtbEp', 'rtb_ep', 'endpoint', 'endpointName', 'endpoint_name', 'ep', 'sspEndpoint', 'rtbEndpoint'],
  dsp: ['dsp', 'dspName', 'dsp_name', 'dspId', 'dsp_id', 'buyer', 'demand', 'buyerId', 'buyer_id'],
  dsp_endpoint: ['dspEndpoint', 'dsp_endpoint', 'dspEp', 'buyerEndpoint', 'dspEndpointName'],
  country: ['country', 'geo', 'countryName', 'country_name', 'countryCode'],
  browser: ['browser', 'browserName', 'browser_name', 'userAgent'],
  os: ['os', 'operatingSystem', 'operating_system', 'platform'],
  device_type: ['deviceType', 'device_type', 'device', 'deviceCategory'],
  device: ['device', 'deviceType', 'device_type'],
  site: ['site', 'siteName', 'site_name', 'domain', 'url', 'siteDomain'],
  app_bundle: ['appBundle', 'app_bundle', 'bundle', 'appId', 'app_id'],
  ad_type: ['adType', 'ad_type', 'format', 'creativeType'],
  size: ['size', 'adSize', 'ad_size', 'dimensions'],
};

export function parseReportRowsFromCaptures(
  captures: NetworkCaptureEntry[],
  side: ReportSide,
  dimension: string
): ReportRow[] {
  const rows: ReportRow[] = [];
  const seen = new Set<string>();

  const sorted = [...captures].sort((a, b) => {
    const aLen = extractArrays(a.responseBody).length;
    const bLen = extractArrays(b.responseBody).length;
    return bLen - aLen;
  });

  for (const capture of sorted) {
    const arrays = extractArrays(capture.responseBody);
    for (const item of arrays) {
      const row = mapReportRow(item, side, dimension);
      if (!row.dimensionValue || row.dimensionValue.toLowerCase() === 'total') continue;
      const hasData = row.metrics.requests > 0 || row.metrics.bids > 0 || row.metrics.revenue > 0 || row.metrics.impressions > 0;
      if (!hasData) continue;

      const key = `${side}|${dimension}|${row.dimensionValue}|${row.publisher}|${row.site}|${row.browser}|${row.country}|${row.dsp}|${row.date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
  }

  return rows;
}

function mapReportRow(item: Record<string, unknown>, side: ReportSide, dimension: string): ReportRow {
  const dimFields = DIMENSION_FIELD_MAP[dimension] ?? [dimension];
  let dimensionValue = pickStr(item, dimFields);
  if (!dimensionValue) dimensionValue = pickStr(item, ['name', 'label', 'title']);

  const metrics = mapMetrics(item);
  const fields = {
    publisher: '', rtbEp: '', dsp: '', dspEndpoint: '', country: '', browser: '',
    os: '', deviceType: '', site: '', appBundle: '', adType: '', size: '',
  };

  const fieldMap: Record<string, keyof typeof fields> = {
    publisher: 'publisher', rtb_ep: 'rtbEp', dsp: 'dsp', dsp_endpoint: 'dspEndpoint',
    country: 'country', browser: 'browser', os: 'os', device_type: 'deviceType',
    site: 'site', app_bundle: 'appBundle', ad_type: 'adType', size: 'size', device: 'deviceType',
  };

  for (const [dim, keys] of Object.entries(DIMENSION_FIELD_MAP)) {
    const target = fieldMap[dim];
    if (!target) continue;
    const val = pickStr(item, keys);
    if (val && val.toLowerCase() !== 'total') fields[target] = val;
  }

  const targetField = fieldMap[dimension];
  if (targetField && dimensionValue) fields[targetField] = dimensionValue;

  return {
    side, dimension, dimensionValue,
    date: pickStr(item, ['date', 'day', 'reportDate', 'report_date']),
    ...fields,
    metrics,
    raw: item,
  };
}

export function identifyReportUrls(captures: NetworkCaptureEntry[]): string[] {
  const urls = new Set<string>();
  for (const c of captures.filter((x) => x.isReportData)) {
    urls.add(`${c.method} ${c.url}`);
  }
  return Array.from(urls);
}

export function rowKey(row: ReportRow): string {
  return `${row.side}|${row.dimension}|${row.dimensionValue}|${row.publisher}|${row.site}|${row.browser}|${row.country}|${row.rtbEp}|${row.dsp}|${row.date}`;
}

export function sourceConfidence(row: ReportRow): number {
  if (row.provenance?.confidence) return row.provenance.confidence;
  if (row.raw && Object.keys(row.raw).length > 0) return 88;
  return 68;
}

export function tagRows(
  rows: ReportRow[],
  runId: string,
  step: string,
  source: DataSource,
  opts?: { captureUrl?: string; pageIndex?: number }
): ReportRow[] {
  const collectedAt = new Date().toISOString();
  const confidence = source === 'network' ? 90 : 72;
  return rows.map((r) => ({
    ...r,
    provenance: {
      source,
      collectedAt,
      runId,
      step,
      captureUrl: opts?.captureUrl,
      pageIndex: opts?.pageIndex,
      confidence,
    } satisfies RowProvenance,
  }));
}

export function mergeReportRows(existing: ReportRow[], incoming: ReportRow[]): ReportRow[] {
  const map = new Map<string, ReportRow>();
  for (const row of [...existing, ...incoming]) {
    const key = rowKey(row);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...row, metrics: { ...row.metrics } });
      continue;
    }
    const prevConf = sourceConfidence(prev);
    const newConf = sourceConfidence(row);
    if (newConf > prevConf) {
      map.set(key, { ...row, metrics: { ...row.metrics } });
    } else if (newConf === prevConf) {
      for (const m of Object.keys(prev.metrics) as (keyof ReportMetrics)[]) {
        prev.metrics[m] = Math.max(prev.metrics[m], row.metrics[m]);
      }
      if (!prev.site && row.site) prev.site = row.site;
      if (!prev.browser && row.browser) prev.browser = row.browser;
      if (!prev.dsp && row.dsp) prev.dsp = row.dsp;
      if (!prev.publisher && row.publisher) prev.publisher = row.publisher;
      if (!prev.raw && row.raw) prev.raw = row.raw;
      if ((row.provenance?.confidence ?? 0) > (prev.provenance?.confidence ?? 0)) {
        prev.provenance = row.provenance;
      }
    }
  }
  return Array.from(map.values());
}
