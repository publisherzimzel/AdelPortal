import { ReportRow, ReportSide } from '../types/index.js';

function toNum(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return parseFloat(v.replace(/[^0-9.\-]/g, '')) || 0;
  return 0;
}

function str(v: unknown): string {
  if (v === undefined || v === null || v === 'N/A') return '';
  return String(v).trim();
}

function bidRatePct(requests: number, bids: number, rawRate: number): number {
  if (rawRate > 0 && rawRate <= 1) return rawRate * 100;
  if (rawRate > 1 && rawRate <= 100) return rawRate;
  return requests > 0 ? (bids / requests) * 100 : 0;
}

export function mapApiRecordToRow(
  record: Record<string, unknown>,
  side: ReportSide,
  dimension: string
): ReportRow | null {
  const requests = side === 'dsp'
    ? toNum(record.RemoteRequests ?? record.Requests)
    : toNum(record.Requests);
  const bids = toNum(record.Bids);
  const impressions = toNum(record.Impressions ?? record.NetImpressions);
  const revenue = toNum(record.Revenue);
  const profit = toNum(record.Profit);
  const spent = toNum(record.Spent);

  if (requests === 0 && bids === 0 && impressions === 0 && revenue === 0 && profit === 0) {
    return null;
  }

  const publisher = str(record.PublisherName) || str(record.PublisherId);
  const rtbEp = str(record.RtbEpName) || str(record.RtbEpId);
  const dspEpId = str(record.DspRtbEpId);
  const dspEpName = str(record.DspRtbEpName);
  const site = str(record.Site);
  const country = str(record.CC ?? record.Country);
  const browser = str(record.Browser);
  const os = str(record.OS ?? record.Os);
  const deviceType = str(record.DeviceType);
  const adType = str(record.AdType);
  const date = str(record.DateStats);

  let dimensionValue = '';
  if (dimension === 'publisher') dimensionValue = publisher;
  else if (dimension === 'rtb_ep') dimensionValue = rtbEp;
  else if (dimension === 'dsp') dimensionValue = dspEpName || dspEpId;
  else if (dimension === 'dsp_endpoint') dimensionValue = dspEpName || dspEpId;
  else if (dimension === 'site') dimensionValue = site;
  else if (dimension === 'country') dimensionValue = country;
  else if (dimension === 'browser') dimensionValue = browser;
  else if (dimension === 'os') dimensionValue = os;
  else if (dimension === 'device' || dimension === 'device_type') dimensionValue = deviceType;
  else dimensionValue = site || dspEpName || publisher || dspEpId || 'row';

  if (!dimensionValue || dimensionValue.toLowerCase() === 'total') return null;

  const wins = toNum(record.Wins);
  const rawBidRate = toNum(record.BidRate);
  const rawWinRate = toNum(record.WinRate);
  const rawFillRate = toNum(record.FillRate);

  return {
    side,
    dimension,
    dimensionValue,
    date,
    publisher,
    rtbEp,
    dsp: dspEpId,
    dspEndpoint: dspEpName || dspEpId,
    country,
    browser,
    os,
    deviceType,
    site,
    appBundle: str(record.AppBundle),
    adType,
    size: str(record.Size),
    metrics: {
      requests,
      bids,
      bidRate: bidRatePct(requests, bids, rawBidRate),
      wins,
      winRate: rawWinRate > 0 && rawWinRate <= 1 ? rawWinRate * 100 : rawWinRate,
      impressions,
      revenue: revenue || spent,
      profit,
      margin: revenue > 0 ? (profit / revenue) * 100 : 0,
      fillRate: rawFillRate > 0 && rawFillRate <= 1 ? rawFillRate * 100 : rawFillRate,
      ecpm: toNum(record.Ecpm) || (impressions > 0 ? ((revenue || spent) / impressions) * 1000 : 0),
    },
    raw: record,
  };
}

export function mapApiRecordsToRows(
  records: Record<string, unknown>[],
  side: ReportSide,
  dimension: string,
  provenance?: { runId: string; step: string; captureUrl: string }
): ReportRow[] {
  const rows: ReportRow[] = [];
  const collectedAt = new Date().toISOString();

  for (const record of records) {
    const row = mapApiRecordToRow(record, side, dimension);
    if (!row) continue;
    if (provenance) {
      row.provenance = {
        source: 'network',
        collectedAt,
        runId: provenance.runId,
        step: provenance.step,
        captureUrl: provenance.captureUrl,
        confidence: 95,
      };
    }
    rows.push(row);
  }

  return rows;
}
