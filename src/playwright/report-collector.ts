import { Page } from 'playwright';
import { browserManager } from './browser.js';
import { adelionNavigator } from './navigation.js';
import { NetworkCapture } from './network.js';
import { parseReportRowsFromCaptures, mergeReportRows, tagRows, identifyReportUrls } from './parsers.js';
import { scrapeReportTable, scrapeAllReportPages } from './table-scraper.js';
import {
  configureSspReportView, configureDspReportView, dismissReportOverlays,
  SSP_MULTI_COLUMNS, DSP_MULTI_COLUMNS,
} from './report-ui.js';
import { selectReportDimension, applyReportAndWait } from './report-dimension.js';
import { ReportRow, SspDimension, DspDimension } from '../types/index.js';
import { withRetry } from '../services/retry.js';
import { database } from '../services/database.js';
import { collectionRun } from '../services/collection-run.js';
import { isAdFormatLabel } from '../analysis/validation.js';
import { config } from '../services/config.js';
import { AdelionReportApiClient } from './report-api-client.js';

const SSP_DIMENSIONS: Array<{ key: SspDimension; labels: string[] }> = [
  { key: 'publisher', labels: ['Publisher', 'Publishers'] },
  { key: 'rtb_ep', labels: ['RTB EP', 'RTB Endpoint', 'Endpoint'] },
  { key: 'country', labels: ['Country', 'Countries'] },
  { key: 'browser', labels: ['Browser', 'Browsers'] },
  { key: 'os', labels: ['OS', 'Operating System', 'Operating Systems'] },
  { key: 'device_type', labels: ['Device Type', 'Device', 'Devices'] },
  { key: 'site', labels: ['Site', 'Sites', 'Domain'] },
  { key: 'app_bundle', labels: ['App Bundle', 'Bundle'] },
  { key: 'ad_type', labels: ['Ad Type', 'Format'] },
  { key: 'size', labels: ['Size', 'Ad Size'] },
];

const DSP_DIMENSIONS: Array<{ key: DspDimension; labels: string[] }> = [
  { key: 'dsp', labels: ['DSP', 'DSPs', 'Buyer', 'Buyers'] },
  { key: 'dsp_endpoint', labels: ['DSP Endpoint', 'DSP EP', 'Endpoint'] },
  { key: 'site', labels: ['Site', 'Sites', 'Domain'] },
  { key: 'browser', labels: ['Browser', 'Browsers'] },
  { key: 'country', labels: ['Country', 'Countries'] },
  { key: 'os', labels: ['OS', 'Operating System'] },
  { key: 'device', labels: ['Device', 'Device Type'] },
];

const DSP_REPORT_URLS = [
  '/reports/by-dsp', '/reports/dsp', '/reports/buyer', '/reports/demand', '/reports/by-buyer',
];

function filterValidRows(rows: ReportRow[], dimension: string): ReportRow[] {
  return rows.filter((r) => {
    if (r.dimensionValue.toLowerCase() === 'total') return false;
    if (dimension === 'publisher' && isAdFormatLabel(r.dimensionValue)) return false;
    return r.metrics.requests > 0 || r.metrics.bids > 0 || r.metrics.revenue > 0 || r.metrics.impressions > 0;
  });
}

export class ReportCollector {
  async collectAllReports(runId?: string): Promise<{ ssp: ReportRow[]; dsp: ReportRow[] }> {
    const id = runId ?? collectionRun.getRunId() ?? 'unknown';
    const ssp = await this.collectSspReports(id);
    const dsp = await this.collectDspReports(id);
    database.saveReportRows([...ssp, ...dsp], id);
    collectionRun.setTotals({ sspRows: ssp.length, dspRows: dsp.length });
    return { ssp, dsp };
  }

  private async navigateFreshDsp(page: Page): Promise<boolean> {
    for (const path of DSP_REPORT_URLS) {
      const url = `${config.adelion.baseUrl}${path}`;
      try {
        const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
        if (res && res.status() < 400 && !page.url().includes('login')) {
          await page.waitForTimeout(2000);
          return true;
        }
      } catch {
        continue;
      }
    }
    await adelionNavigator.navigateTo(page, 'reports_by_dsp');
    return true;
  }

  private async collectFromStep(
    page: Page,
    capture: NetworkCapture,
    side: 'ssp' | 'dsp',
    runId: string,
    stepName: string,
    dimension: string,
    labels: string[],
    freshNav = false
  ): Promise<{ rows: ReportRow[]; source: 'network' | 'dom'; captureUrls: string[] }> {
    if (freshNav && side === 'dsp') {
      await this.navigateFreshDsp(page);
      await configureDspReportView(page, 'Last Week');
    }

    const beforeLen = capture.getCaptures().length;
    const dimSelected = await selectReportDimension(page, labels);
    if (!dimSelected) {
      console.warn(`  ${stepName}: dimension selector not found for ${labels.join('/')}`);
    }

    await applyReportAndWait(page);
    await adelionNavigator.waitForTableLoad(page, 45000);
    await page.waitForTimeout(1500);

    const newCaptures = capture.getCaptures().slice(beforeLen);
    const captureUrls = identifyReportUrls(newCaptures);
    let rows = parseReportRowsFromCaptures(newCaptures, side, dimension);
    let source: 'network' | 'dom' = 'network';

    if (rows.length === 0) {
      rows = filterValidRows(await scrapeAllReportPages(page, side), dimension);
      source = 'dom';
      if (rows.length === 0) {
        rows = filterValidRows(await scrapeReportTable(page, side, dimension), dimension);
      }
    } else {
      rows = filterValidRows(rows, dimension);
    }

    rows = tagRows(rows, runId, stepName, source, { captureUrl: captureUrls[0] });
    return { rows, source, captureUrls };
  }

  async collectSspReports(runId?: string): Promise<ReportRow[]> {
    const id = runId ?? collectionRun.getRunId() ?? `ssp_${Date.now()}`;
    return withRetry(async () => {
      const page = await browserManager.ensureAuthenticated();
      const apiClient = new AdelionReportApiClient(page);
      const capture = new NetworkCapture();
      capture.attach(page);
      let allRows: ReportRow[] = [];
      let lastFingerprint = '';

      collectionRun.beginStep('ssp', 'configure_view');
      await adelionNavigator.navigateTo(page, 'reports_by_ssp');
      await configureSspReportView(page, 'Last Week');
      collectionRun.endStep('success', 0);

      collectionRun.beginStep('ssp', 'api_multi_column');
      try {
        if (!(await apiClient.hasAuthToken())) {
          await browserManager.login();
        }
        await apiClient.warmSession('ssp');
        const apiRows = await apiClient.fetchSspMultiColumn(id);
        if (apiRows.length > 0) {
          console.log(`  SSP API/multi-column: ${apiRows.length} rows`);
          allRows = mergeReportRows(allRows, apiRows);
        }
        collectionRun.endStep(apiRows.length > 0 ? 'success' : 'partial', apiRows.length, {
          source: 'network',
          captureUrls: ['POST https://dash.adelion.com/api/ortb/stats/zone'],
        });
      } catch (error) {
        collectionRun.endStep('failed', 0, { error: error instanceof Error ? error.message : String(error) });
      }

      if (allRows.length >= 30) {
        allRows = allRows.filter((r) => !(r.dimension === 'publisher' && isAdFormatLabel(r.dimensionValue)));
        database.saveNetworkCaptures(capture.getCaptures());
        collectionRun.setTotals({ networkCaptures: capture.getCaptures().length });
        console.log(`SSP collection complete (API): ${allRows.length} total rows`);
        return allRows;
      }

      collectionRun.beginStep('ssp', 'multi_column');
      await configureSspReportView(page, 'Last Week', SSP_MULTI_COLUMNS);
      await applyReportAndWait(page);
      await adelionNavigator.waitForTableLoad(page, 45000);
      const multiBefore = capture.getCaptures().length;
      let multiRows = tagRows(
        filterValidRows(await scrapeAllReportPages(page, 'ssp'), 'composite'),
        id, 'ssp/multi_column', 'dom'
      );
      const multiNetwork = parseReportRowsFromCaptures(
        capture.getCaptures().slice(multiBefore), 'ssp', 'composite'
      );
      if (multiNetwork.length > multiRows.length) {
        multiRows = tagRows(filterValidRows(multiNetwork, 'composite'), id, 'ssp/multi_column', 'network', {
          captureUrl: identifyReportUrls(capture.getCaptures().slice(multiBefore))[0],
        });
      }
      if (multiRows.length > 0) {
        console.log(`  SSP/multi-column: ${multiRows.length} rows`);
        allRows = mergeReportRows(allRows, multiRows);
      }
      collectionRun.endStep(multiRows.length > 0 ? 'success' : 'partial', multiRows.length, { source: 'dom' });

      for (const dim of SSP_DIMENSIONS) {
        const stepName = `ssp/${dim.key}`;
        collectionRun.beginStep('ssp', stepName);
        try {
          console.log(`Collecting SSP report by: ${dim.key}`);
          const { rows, source, captureUrls } = await this.collectFromStep(
            page, capture, 'ssp', id, stepName, dim.key, dim.labels
          );

          const fingerprint = rows.map((r) => r.dimensionValue).sort().join('|');
          if (fingerprint && fingerprint === lastFingerprint && dim.key !== 'publisher') {
            console.log(`  SSP/${dim.key}: skipped (unchanged)`);
            collectionRun.endStep('skipped', 0, { source });
            continue;
          }
          if (fingerprint) lastFingerprint = fingerprint;

          console.log(`  SSP/${dim.key}: ${rows.length} rows (${source})`);
          allRows = mergeReportRows(allRows, rows);
          collectionRun.endStep('success', rows.length, { source, captureUrls });
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          console.warn(`  SSP/${dim.key} failed: ${msg}`);
          collectionRun.endStep('failed', 0, { error: msg });
        }
      }

      allRows = allRows.filter((r) => !(r.dimension === 'publisher' && isAdFormatLabel(r.dimensionValue)));
      database.saveNetworkCaptures(capture.getCaptures());
      collectionRun.setTotals({ networkCaptures: capture.getCaptures().length });
      console.log(`SSP collection complete: ${allRows.length} total rows`);
      return allRows;
    }, { timeoutMs: 1200000 });
  }

  async collectDspReports(runId?: string): Promise<ReportRow[]> {
    const id = runId ?? collectionRun.getRunId() ?? `dsp_${Date.now()}`;
    return withRetry(async () => {
      const page = await browserManager.ensureAuthenticated();
      const apiClient = new AdelionReportApiClient(page);
      let allRows: ReportRow[] = [];

      collectionRun.beginStep('dsp', 'api_direct');
      try {
        if (!(await apiClient.hasAuthToken())) {
          await browserManager.login();
        }
        await apiClient.warmSession('dsp');
        allRows = await apiClient.fetchAllDspReports(id);
        console.log(`  DSP API total: ${allRows.length} rows`);
        collectionRun.endStep(allRows.length > 0 ? 'success' : 'partial', allRows.length, {
          source: 'network',
          captureUrls: ['POST https://dash.adelion.com/api/ortb/stats/ad'],
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.warn(`  DSP API collection failed: ${msg}`);
        collectionRun.endStep('failed', 0, { error: msg });
      }

      if (allRows.length >= 20) {
        console.log(`DSP collection complete (API): ${allRows.length} total rows`);
        return allRows;
      }

      const capture = new NetworkCapture();
      capture.attach(page);
      let lastFingerprint = '';

      collectionRun.beginStep('dsp', 'configure_view');
      await this.navigateFreshDsp(page);
      await configureDspReportView(page, 'Last Week');
      collectionRun.endStep('success', 0);

      collectionRun.beginStep('dsp', 'multi_column');
      await configureDspReportView(page, 'Last Week', DSP_MULTI_COLUMNS);
      await applyReportAndWait(page);
      await adelionNavigator.waitForTableLoad(page, 45000);
      const multiBefore = capture.getCaptures().length;
      let multiRows = tagRows(
        filterValidRows(await scrapeAllReportPages(page, 'dsp'), 'composite'),
        id, 'dsp/multi_column', 'dom'
      );
      const multiNetwork = parseReportRowsFromCaptures(
        capture.getCaptures().slice(multiBefore), 'dsp', 'composite'
      );
      if (multiNetwork.length > multiRows.length) {
        multiRows = tagRows(filterValidRows(multiNetwork, 'composite'), id, 'dsp/multi_column', 'network', {
          captureUrl: identifyReportUrls(capture.getCaptures().slice(multiBefore))[0],
        });
      }
      if (multiRows.length > 0) {
        console.log(`  DSP/multi-column: ${multiRows.length} rows`);
        allRows = mergeReportRows(allRows, multiRows);
      }
      collectionRun.endStep(multiRows.length > 0 ? 'success' : 'partial', multiRows.length);

      if (allRows.length < 20) {
        for (const dim of DSP_DIMENSIONS) {
          const stepName = `dsp/${dim.key}`;
          collectionRun.beginStep('dsp', stepName);
          try {
            console.log(`Collecting DSP report by: ${dim.key} (fresh page)`);
            const { rows, source, captureUrls } = await this.collectFromStep(
              page, capture, 'dsp', id, stepName, dim.key, dim.labels, true
            );

            const fingerprint = rows.map((r) => r.dimensionValue).sort().join('|');
            if (fingerprint && fingerprint === lastFingerprint && dim.key !== 'dsp') {
              console.log(`  DSP/${dim.key}: skipped (unchanged)`);
              collectionRun.endStep('skipped', 0, { source });
              continue;
            }
            if (fingerprint) lastFingerprint = fingerprint;

            console.log(`  DSP/${dim.key}: ${rows.length} rows (${source})`);
            allRows = mergeReportRows(allRows, rows);
            collectionRun.endStep(rows.length > 0 ? 'success' : 'partial', rows.length, { source, captureUrls });
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            console.warn(`  DSP/${dim.key} failed: ${msg}`);
            collectionRun.endStep('failed', 0, { error: msg });
            await dismissReportOverlays(page).catch(() => {});
          }
        }
      }

      database.saveNetworkCaptures(capture.getCaptures());
      console.log(`DSP collection complete: ${allRows.length} total rows`);
      return allRows;
    }, { timeoutMs: 1200000 });
  }
}

export const reportCollector = new ReportCollector();
