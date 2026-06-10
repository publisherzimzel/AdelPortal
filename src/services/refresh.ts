import { browserManager } from '../playwright/browser.js';

import { reportCollector } from '../playwright/report-collector.js';

import { supplyHierarchyExtractor } from '../playwright/hierarchy.js';

import { demandHierarchyExtractor } from '../playwright/demand-hierarchy.js';

import { adOpsAnalysisEngine } from '../analysis/engine.js';

import { dspRegistry } from './dsp-registry.js';

import { database } from './database.js';

import { collectionRun } from './collection-run.js';

import { config } from './config.js';
import { notifyRefreshResult } from './notify.js';

export interface LastRefreshResult {
  runId: string;
  status: 'completed' | 'failed';
  sspRows: number;
  dspRows: number;
  auditGrade?: string;
  finishedAt: string;
  error?: string;
}

let isRefreshing = false;
let lastRefreshResult: LastRefreshResult | null = null;

export class RefreshService {
  private intervalId: ReturnType<typeof setInterval> | null = null;

  isRefreshing(): boolean { return isRefreshing; }

  getLastRefreshResult(): LastRefreshResult | null {
    return lastRefreshResult;
  }



  async refreshAll(): Promise<void> {

    if (isRefreshing) return;

    isRefreshing = true;

    const runId = collectionRun.start('Last Week');

    console.log(`=== AdelProject AdOps Refresh [${runId}] ===`);



    try {

      if (!browserManager.isConnected()) await browserManager.initialize();

      if (!browserManager.isSessionValid()) await browserManager.login();



      console.log('Phase 1: Collect SSP + DSP reports (source of truth)...');

      const { ssp, dsp } = await reportCollector.collectAllReports(runId);



      console.log('Phase 2: Extract supply + demand hierarchy (structure only)...');

      collectionRun.beginStep('supply', 'publisher_hierarchy');

      const hierarchy = await supplyHierarchyExtractor.extractPublisherHierarchy();

      collectionRun.endStep('success', hierarchy.length);

      collectionRun.setTotals({ publishers: hierarchy.length });



      collectionRun.beginStep('demand', 'advertiser_hierarchy');

      const advertisers = await demandHierarchyExtractor.extractAdvertiserHierarchy();

      collectionRun.endStep(advertisers.length > 0 ? 'success' : 'partial', advertisers.length);

      collectionRun.setTotals({ advertisers: advertisers.length });



      dspRegistry.build(advertisers, dsp);

      const enrichedDsp = dspRegistry.enrichRows(dsp);

      database.saveReportRows([...ssp, ...enrichedDsp], runId);



      console.log('Phase 3: Yield optimization analysis (report-driven)...');

      collectionRun.beginStep('analysis', 'yield_engine');

      if (config.claude.apiKey || ssp.length > 0) {

        await adOpsAnalysisEngine.runFullAnalysis(ssp, enrichedDsp, hierarchy, advertisers, runId);

      }

      collectionRun.endStep('success', 0);



      collectionRun.finish('completed');

      const analysis = database.getLatestYieldAnalysis();
      const auditGrade = analysis?.dataQuality?.auditGrade ?? analysis?.reconciliation?.auditGrade;
      lastRefreshResult = {
        runId,
        status: 'completed',
        sspRows: ssp.length,
        dspRows: dsp.length,
        auditGrade,
        finishedAt: new Date().toISOString(),
      };
      await notifyRefreshResult({
        event: 'refresh_completed',
        runId,
        sspRows: ssp.length,
        dspRows: dsp.length,
        auditGrade,
        finishedAt: lastRefreshResult.finishedAt,
      });

      console.log(`=== Refresh complete [${runId}]: ${ssp.length} SSP, ${dsp.length} DSP, ${hierarchy.length} publishers, ${advertisers.length} advertisers ===`);

    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      console.error(`Refresh failed: ${errMsg}`);

      collectionRun.finish('failed');
      lastRefreshResult = {
        runId,
        status: 'failed',
        sspRows: database.getReportRows('ssp').length,
        dspRows: database.getReportRows('dsp').length,
        finishedAt: new Date().toISOString(),
        error: errMsg,
      };
      await notifyRefreshResult({
        event: 'refresh_failed',
        runId,
        sspRows: lastRefreshResult.sspRows,
        dspRows: lastRefreshResult.dspRows,
        error: errMsg,
        finishedAt: lastRefreshResult.finishedAt,
      });

      try {

        await browserManager.recoverFromCrash();

        const { ssp, dsp } = await reportCollector.collectAllReports(runId);

        const hierarchy = await supplyHierarchyExtractor.extractPublisherHierarchy();

        const advertisers = await demandHierarchyExtractor.extractAdvertiserHierarchy();

        dspRegistry.build(advertisers, dsp);

        const enrichedDsp = dspRegistry.enrichRows(dsp);

        database.saveReportRows([...ssp, ...enrichedDsp], runId);

        await adOpsAnalysisEngine.runFullAnalysis(ssp, enrichedDsp, hierarchy, advertisers, runId);

        collectionRun.finish('completed');

      } catch (e) {

        console.error(`Recovery failed: ${e instanceof Error ? e.message : e}`);

      }

    } finally {

      isRefreshing = false;

    }

  }



  startAutoRefresh(): void {

    if (this.intervalId) return;

    console.log(`Auto-refresh every ${config.refresh.intervalMs / 60000} min`);

    this.intervalId = setInterval(() => {

      this.refreshAll().catch((e) => console.error(e));

    }, config.refresh.intervalMs);

  }



  stopAutoRefresh(): void {

    if (this.intervalId) { clearInterval(this.intervalId); this.intervalId = null; }

  }

}



export const refreshService = new RefreshService();

