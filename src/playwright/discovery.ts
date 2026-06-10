import { Page } from 'playwright';
import { browserManager } from './browser.js';
import { adelionNavigator } from './navigation.js';
import { NetworkCapture } from './network.js';
import { identifyReportUrls } from './parsers.js';
import { DiscoveryResult } from '../types/index.js';
import { withRetry } from '../services/retry.js';
import { database } from '../services/database.js';

export class DashboardDiscovery {
  async discoverDashboardDataSources(): Promise<DiscoveryResult> {
    return withRetry(async () => {
      const page = await browserManager.ensureAuthenticated();
      const capture = new NetworkCapture();
      capture.attach(page);
      capture.clear();

      const allCaptures: ReturnType<NetworkCapture['getCaptures']> = [];

      const steps: Array<{ label: string; fn: () => Promise<void> }> = [
        { label: 'reports_by_ssp', fn: () => this.runSspDiscovery(page) },
        { label: 'reports_by_dsp', fn: () => this.runDspDiscovery(page) },
        { label: 'publishers', fn: () => this.runPublishersDiscovery(page) },
        { label: 'rtb_eps', fn: () => this.runRtbDiscovery(page) },
      ];

      for (const step of steps) {
        capture.setContext(step.label);
        const before = capture.getCaptures().length;
        try {
          await step.fn();
        } catch (error) {
          console.warn(`Discovery step ${step.label} failed: ${error instanceof Error ? error.message : error}`);
        }
        const newCaptures = capture.getCaptures().slice(before);
        allCaptures.push(...newCaptures);
        await page.waitForTimeout(2000);
      }
      const reportDataSources = allCaptures.filter((c) => c.isReportData);
      const identifiedReportUrls = identifyReportUrls(allCaptures);

      const result: DiscoveryResult = {
        capturedAt: new Date().toISOString(),
        totalRequests: allCaptures.length,
        reportDataSources,
        allCaptures,
        identifiedReportUrls,
      };

      database.saveDiscoveryResult(result);
      console.log(`Discovery complete: ${allCaptures.length} requests, ${reportDataSources.length} report-like, ${identifiedReportUrls.length} URLs identified`);

      return result;
    }, { timeoutMs: 300000 });
  }

  private async runSspDiscovery(page: Page): Promise<void> {
    await adelionNavigator.navigateTo(page, 'reports_by_ssp');
    await adelionNavigator.setDateRangeLast7Days(page);
    await adelionNavigator.clickApply(page);
    await adelionNavigator.waitForTableLoad(page);
    await adelionNavigator.handlePaginationAndScroll(page);
    await page.waitForTimeout(3000);
  }

  private async runDspDiscovery(page: Page): Promise<void> {
    await adelionNavigator.navigateTo(page, 'reports_by_dsp');
    await adelionNavigator.setDateRangeLast7Days(page);
    await adelionNavigator.clickApply(page);
    await adelionNavigator.waitForTableLoad(page);
    await page.waitForTimeout(3000);
  }

  private async runPublishersDiscovery(page: Page): Promise<void> {
    await adelionNavigator.navigateTo(page, 'publishers');
    await adelionNavigator.waitForTableLoad(page);
    await adelionNavigator.handlePaginationAndScroll(page);
    await page.waitForTimeout(3000);
  }

  private async runRtbDiscovery(page: Page): Promise<void> {
    await adelionNavigator.navigateTo(page, 'rtb_eps');
    await adelionNavigator.waitForTableLoad(page);
    await adelionNavigator.handlePaginationAndScroll(page);
    await page.waitForTimeout(3000);
  }
}

export const dashboardDiscovery = new DashboardDiscovery();
