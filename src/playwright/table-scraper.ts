import { Page } from 'playwright';
import { ReportRow, ReportSide, ReportMetrics } from '../types/index.js';
import { normalizeEntityName } from '../analysis/validation.js';
import { mergeReportRows } from './parsers.js';

function parseNum(text: string): number {
  const n = parseFloat(text.replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? 0 : n;
}

function emptyMetrics(): ReportMetrics {
  return {
    requests: 0, bids: 0, bidRate: 0, wins: 0, winRate: 0, impressions: 0,
    revenue: 0, profit: 0, margin: 0, fillRate: 0, ecpm: 0,
  };
}

const METRIC_HEADERS: Array<{ keys: string[]; field: keyof ReportMetrics }> = [
  { keys: ['request', 'req'], field: 'requests' },
  { keys: ['bid'], field: 'bids' },
  { keys: ['bid rate', 'bidrate'], field: 'bidRate' },
  { keys: ['win'], field: 'wins' },
  { keys: ['win rate'], field: 'winRate' },
  { keys: ['impression', 'imp'], field: 'impressions' },
  { keys: ['revenue', 'earning'], field: 'revenue' },
  { keys: ['profit'], field: 'profit' },
  { keys: ['margin'], field: 'margin' },
  { keys: ['fill'], field: 'fillRate' },
  { keys: ['ecpm', 'cpm'], field: 'ecpm' },
];

const DIM_HEADERS: Array<{ keys: string[]; field: keyof ReportRow }> = [
  { keys: ['date'], field: 'date' },
  { keys: ['publisher'], field: 'publisher' },
  { keys: ['rtb ep', 'rtb endpoint', 'endpoint'], field: 'rtbEp' },
  { keys: ['dsp endpoint', 'dsp ep'], field: 'dspEndpoint' },
  { keys: ['dsp'], field: 'dsp' },
  { keys: ['site', 'domain'], field: 'site' },
  { keys: ['browser'], field: 'browser' },
  { keys: ['country', 'geo'], field: 'country' },
  { keys: ['operating system', 'os'], field: 'os' },
  { keys: ['device type', 'device'], field: 'deviceType' },
  { keys: ['app bundle', 'bundle'], field: 'appBundle' },
  { keys: ['ad type', 'format'], field: 'adType' },
  { keys: ['size'], field: 'size' },
];

export async function scrapeMultiColumnReportTable(
  page: Page,
  side: ReportSide
): Promise<ReportRow[]> {
  const rows: ReportRow[] = [];
  const table = page.locator('table').first();
  if ((await table.count()) === 0) return rows;

  const headerCells = table.locator('thead th, thead td');
  const hCount = await headerCells.count();
  if (hCount < 2) return rows;

  const headers: string[] = [];
  for (let i = 0; i < hCount; i++) {
    headers.push((await headerCells.nth(i).innerText()).trim().toLowerCase());
  }

  const dimCols = new Map<keyof ReportRow, number>();
  const metricCols = new Map<keyof ReportMetrics, number>();

  headers.forEach((h, idx) => {
    for (const d of DIM_HEADERS) {
      if (d.keys.some((k) => h.includes(k))) dimCols.set(d.field, idx);
    }
    for (const m of METRIC_HEADERS) {
      if (m.keys.some((k) => h.includes(k))) metricCols.set(m.field, idx);
    }
  });

  const bodyRows = table.locator('tbody tr');
  const rCount = await bodyRows.count();

  for (let i = 0; i < rCount; i++) {
    const cells = bodyRows.nth(i).locator('td');
    const cCount = await cells.count();
    if (cCount < 2) continue;

    const cellTexts: string[] = [];
    for (let j = 0; j < cCount; j++) {
      cellTexts.push((await cells.nth(j).innerText()).trim());
    }

    const dims: Partial<Record<keyof ReportRow, string>> = {};
    for (const [field, idx] of dimCols) {
      const val = normalizeEntityName(cellTexts[idx] ?? '');
      if (val && val.toLowerCase() !== 'total') dims[field] = val;
    }

    const metrics = emptyMetrics();
    for (const [field, idx] of metricCols) {
      if (cellTexts[idx]) metrics[field] = parseNum(cellTexts[idx]!);
    }

    if (metrics.requests === 0 && metrics.bids === 0 && metrics.revenue === 0 && metrics.impressions === 0) {
      continue;
    }

    const publisher = dims.publisher ?? '';
    const site = dims.site ?? '';
    const browser = dims.browser ?? '';
    const country = dims.country ?? '';
    const primary = site || browser || country || publisher || dims.rtbEp || dims.dsp || dims.dspEndpoint || 'row';
    let dimension = 'composite';
    if (site) dimension = 'site';
    else if (browser) dimension = 'browser';
    else if (country) dimension = 'country';
    else if (publisher) dimension = 'publisher';

    rows.push({
      side,
      dimension,
      dimensionValue: primary,
      date: dims.date ?? '',
      publisher,
      rtbEp: dims.rtbEp ?? '',
      dsp: dims.dsp ?? '',
      dspEndpoint: dims.dspEndpoint ?? '',
      country,
      browser,
      os: dims.os ?? '',
      deviceType: dims.deviceType ?? '',
      site,
      appBundle: dims.appBundle ?? '',
      adType: dims.adType ?? '',
      size: dims.size ?? '',
      metrics,
    });
  }

  return rows;
}

export async function scrapeAllReportPages(page: Page, side: ReportSide): Promise<ReportRow[]> {
  let allRows: ReportRow[] = [];
  const seenPages = new Set<string>();

  for (let pageNum = 0; pageNum < 50; pageNum++) {
    const pageRows = await scrapeMultiColumnReportTable(page, side);
    const fingerprint = pageRows.map((r) => `${r.dimensionValue}|${r.site}|${r.publisher}`).join(';');
    if (fingerprint && seenPages.has(fingerprint)) break;
    if (fingerprint) seenPages.add(fingerprint);
    allRows = mergeReportRows(allRows, pageRows);

    const nextBtn = page.locator(
      'button:has-text("Next"), [aria-label="Next page"], li.ant-pagination-next button, [class*="pagination"] button:last-child'
    ).first();
    if ((await nextBtn.count()) === 0) break;
    const disabled =
      (await nextBtn.isDisabled().catch(() => true)) ||
      (await nextBtn.getAttribute('aria-disabled')) === 'true' ||
      (await nextBtn.locator('[class*="disabled"]').count()) > 0;
    if (disabled) break;
    const clicked = await nextBtn.click({ timeout: 5000 }).then(() => true).catch(() => false);
    if (!clicked) break;
    await page.waitForTimeout(2000);
  }

  return allRows;
}

export async function scrapeReportTable(
  page: Page,
  side: ReportSide,
  dimension: string
): Promise<ReportRow[]> {
  const multi = await scrapeMultiColumnReportTable(page, side);
  if (multi.length > 0) return multi;

  const rows: ReportRow[] = [];
  const tables = page.locator('table');
  const tableCount = await tables.count();

  for (let t = 0; t < tableCount; t++) {
    const table = tables.nth(t);
    const headerCells = table.locator('thead th, thead td');
    const hCount = await headerCells.count();
    if (hCount < 2) continue;

    const headers: string[] = [];
    for (let i = 0; i < hCount; i++) {
      headers.push((await headerCells.nth(i).innerText()).trim().toLowerCase());
    }

    const nameCol = headers.findIndex((h) =>
      h.includes('name') || h.includes('publisher') || h.includes('dsp') ||
      h.includes('site') || h.includes('country') || h.includes('browser') ||
      h.includes('endpoint') || h === '' || headers.indexOf(h) === 0
    );
    const valueCol = nameCol >= 0 ? nameCol : 0;

    const metricCols = new Map<keyof ReportMetrics, number>();
    headers.forEach((h, idx) => {
      for (const m of METRIC_HEADERS) {
        if (m.keys.some((k) => h.includes(k))) metricCols.set(m.field, idx);
      }
    });

    const bodyRows = table.locator('tbody tr');
    const rCount = await bodyRows.count();

    for (let i = 0; i < rCount; i++) {
      const cells = bodyRows.nth(i).locator('td');
      const cCount = await cells.count();
      if (cCount < 2) continue;

      const cellTexts: string[] = [];
      for (let j = 0; j < cCount; j++) {
        cellTexts.push((await cells.nth(j).innerText()).trim());
      }

      const dimensionValue = cellTexts[valueCol] ?? '';
      if (!dimensionValue || dimensionValue.toLowerCase() === 'total') continue;

      const metrics = emptyMetrics();
      for (const [field, idx] of metricCols) {
        if (cellTexts[idx]) metrics[field] = parseNum(cellTexts[idx]!);
      }

      if (metrics.requests === 0 && metrics.bids === 0 && metrics.revenue === 0 && metrics.impressions === 0) {
        continue;
      }

      rows.push({
        side,
        dimension,
        dimensionValue,
        date: '',
        publisher: dimension === 'publisher' ? dimensionValue : '',
        rtbEp: dimension === 'rtb_ep' ? dimensionValue : '',
        dsp: dimension === 'dsp' ? dimensionValue : '',
        dspEndpoint: dimension === 'dsp_endpoint' ? dimensionValue : '',
        country: dimension === 'country' ? dimensionValue : '',
        browser: dimension === 'browser' ? dimensionValue : '',
        os: dimension === 'os' ? dimensionValue : '',
        deviceType: dimension === 'device_type' || dimension === 'device' ? dimensionValue : '',
        site: dimension === 'site' ? dimensionValue : '',
        appBundle: dimension === 'app_bundle' ? dimensionValue : '',
        adType: dimension === 'ad_type' ? dimensionValue : '',
        size: dimension === 'size' ? dimensionValue : '',
        metrics,
      });
    }

    if (rows.length > 0) break;
  }

  return rows;
}
