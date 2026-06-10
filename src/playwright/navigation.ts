import { Page } from 'playwright';
import { config } from '../services/config.js';
import { dismissReportOverlays } from './report-ui.js';

export type NavTarget =
  | 'dashboard'
  | 'reports_by_ssp'
  | 'reports_by_dsp'
  | 'publishers'
  | 'rtb_eps'
  | 'advertisers';

const REPORT_URLS: Record<NavTarget, string[]> = {
  dashboard: ['/dashboard'],
  reports_by_ssp: ['/reports/zone', '/reports/by-ssp', '/reports/ssp', '/report/by-ssp', '/reports?type=ssp'],
  reports_by_dsp: [
    '/reports/by-dsp', '/reports/dsp', '/report/by-dsp', '/reports?type=dsp',
    '/reports/buyer', '/reports/demand', '/reports/by-buyer',
  ],
  publishers: ['/publishers', '/supply/publishers', '/supply-side/publishers'],
  rtb_eps: ['/rtb-eps', '/rtb-endpoints', '/supply/rtb-eps', '/supply-side/rtb-eps'],
  advertisers: ['/advertisers', '/demand/advertisers', '/demand-side/advertisers'],
};

export class AdelionNavigator {
  async navigateTo(page: Page, target: NavTarget): Promise<void> {
    await this.ensureSidebarVisible(page);

    const clicked = await this.clickSidebarItem(page, target);
    if (clicked) {
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(2000);
      return;
    }

    const urlNavigated = await this.tryDirectUrls(page, target);
    if (urlNavigated) return;

    throw new Error(`Failed to navigate to ${target}`);
  }

  async ensureSidebarVisible(page: Page): Promise<void> {
    const toggleSelectors = [
      'button[aria-label*="menu" i]',
      'button[aria-label*="sidebar" i]',
      '[class*="hamburger"]',
      '[class*="menu-toggle"]',
      '[class*="sidebar-toggle"]',
      'button:has(svg)',
    ];

    for (const sel of toggleSelectors) {
      const btn = page.locator(sel).first();
      if ((await btn.count()) > 0 && (await btn.isVisible())) {
        const sidebar = page.locator('aside, nav[class*="sidebar"], [class*="Sidebar"]').first();
        const sidebarVisible = (await sidebar.count()) > 0 && (await sidebar.isVisible());
        if (!sidebarVisible) {
          await btn.click().catch(() => {});
          await page.waitForTimeout(500);
        }
        break;
      }
    }
  }

  private async clickSidebarItem(page: Page, target: NavTarget): Promise<boolean> {
    const menuMap: Record<NavTarget, string[][]> = {
      dashboard: [['Dashboard']],
      reports_by_ssp: [['Reports', 'By SSP'], ['By SSP']],
      reports_by_dsp: [['Reports', 'By DSP'], ['By DSP']],
      publishers: [['Supply Side', 'Publishers'], ['Publishers']],
      rtb_eps: [['Supply Side', 'RTB EPs'], ['RTB EPs']],
      advertisers: [['Demand Side', 'Advertisers'], ['Advertisers']],
    };

    const paths = menuMap[target];

    for (const path of paths) {
      const success = await this.clickMenuPath(page, path);
      if (success) return true;
    }

    return false;
  }

  private async clickMenuPath(page: Page, labels: string[]): Promise<boolean> {
    for (let i = 0; i < labels.length; i++) {
      const label = labels[i]!;
      const clicked = await this.clickMenuLabel(page, label, i < labels.length - 1);
      if (!clicked) return false;
      await page.waitForTimeout(i < labels.length - 1 ? 800 : 1500);
    }
    return true;
  }

  private async clickMenuLabel(page: Page, label: string, isParent: boolean): Promise<boolean> {
    const selectors = [
      page.locator(`a:has-text("${label}")`).first(),
      page.locator(`button:has-text("${label}")`).first(),
      page.locator(`[role="menuitem"]:has-text("${label}")`).first(),
      page.locator(`[class*="sidebar"] >> text="${label}"`).first(),
      page.locator(`[class*="nav"] >> text="${label}"`).first(),
      page.getByText(label, { exact: true }).locator('xpath=ancestor::a[1]').first(),
      page.getByText(label, { exact: true }).locator('xpath=ancestor::button[1]').first(),
      page.getByText(label, { exact: true }).locator('xpath=ancestor::*[contains(@class,"cursor") or contains(@class,"menu") or contains(@class,"nav")][1]').first(),
      page.getByText(label, { exact: true }).first(),
    ];

    for (const locator of selectors) {
      if ((await locator.count()) === 0) continue;

      try {
        await locator.scrollIntoViewIfNeeded({ timeout: 3000 });
      } catch {
        // continue
      }

      try {
        if (await locator.isVisible()) {
          await locator.click({ timeout: 8000 });
          return true;
        }
        await locator.click({ timeout: 5000, force: true });
        return true;
      } catch {
        continue;
      }
    }

    if (isParent) {
      const expander = page.locator(`text="${label}"`).locator('xpath=ancestor::*[1]').first();
      if ((await expander.count()) > 0) {
        try {
          await expander.click({ force: true, timeout: 5000 });
          return true;
        } catch {
          return false;
        }
      }
    }

    return false;
  }

  private async tryDirectUrls(page: Page, target: NavTarget): Promise<boolean> {
    const paths = REPORT_URLS[target];
    for (const p of paths) {
      const url = `${config.adelion.baseUrl}${p}`;
      try {
        const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
        if (response && response.status() < 400) {
          await page.waitForTimeout(2000);
          if (!page.url().includes('login')) {
            console.log(`Navigated via URL: ${url}`);
            return true;
          }
        }
      } catch {
        continue;
      }
    }
    return false;
  }

  async setDateRangeLast7Days(page: Page): Promise<void> {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 7);

    const formatDate = (d: Date) => d.toISOString().split('T')[0]!;

    const dateInputs = page.locator('input[type="date"], input[placeholder*="date" i], [class*="date"] input');
    const count = await dateInputs.count();

    if (count >= 2) {
      await dateInputs.nth(0).fill(formatDate(start));
      await dateInputs.nth(1).fill(formatDate(end));
      return;
    }

    if (count === 1) {
      await dateInputs.first().fill(formatDate(end));
    }

    const presets = ['Last 7 days', 'Last 7 Days', '7 days', '7 Days'];
    for (const preset of presets) {
      const btn = page.getByText(preset, { exact: false }).first();
      if ((await btn.count()) > 0) {
        await btn.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(500);
        return;
      }
    }
  }

  async clickApply(page: Page): Promise<void> {
    await dismissReportOverlays(page);
    const applyBtn = page.getByRole('button', { name: /apply/i }).first();
    if ((await applyBtn.count()) > 0) {
      await applyBtn.scrollIntoViewIfNeeded().catch(() => {});
      await applyBtn.click({ timeout: 10000, force: true });
      console.log('Clicked Apply');
      await page.waitForTimeout(3000);
      return;
    }

    const fallback = page.locator('button:has-text("Apply"), [class*="apply"]:has-text("Apply")').first();
    if ((await fallback.count()) > 0) {
      await fallback.click({ force: true, timeout: 10000 });
      await page.waitForTimeout(3000);
    }
  }

  async waitForTableLoad(page: Page, timeoutMs = 30000): Promise<void> {
    const selectors = [
      'table tbody tr',
      '[role="row"]',
      '[class*="table"] [class*="row"]',
      '[class*="data-grid"] [class*="row"]',
      '[class*="ag-row"]',
      '[class*="MuiDataGrid-row"]',
    ];

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (const sel of selectors) {
        const rows = page.locator(sel);
        if ((await rows.count()) > 1) return;
      }
      await page.waitForTimeout(1000);
    }
  }

  async handlePaginationAndScroll(page: Page): Promise<void> {
    const nextBtn = page.locator(
      'button:has-text("Next"), [aria-label="Next page"], [class*="pagination"] button:last-child'
    ).first();

    let pages = 0;
    while (pages < 50) {
      await this.scrollToLoadAll(page);

      if ((await nextBtn.count()) === 0) break;
      const disabled =
        (await nextBtn.isDisabled().catch(() => true)) ||
        (await nextBtn.getAttribute('aria-disabled')) === 'true';
      if (disabled) break;

      const clicked = await nextBtn.click().then(() => true).catch(() => false);
      if (!clicked) break;
      await page.waitForTimeout(2000);
      pages++;
    }
  }

  private async scrollToLoadAll(page: Page): Promise<void> {
    const scrollContainers = [
      '[class*="table"]',
      '[class*="data-grid"]',
      '[class*="ag-body"]',
      'main',
    ];

    for (const sel of scrollContainers) {
      const el = page.locator(sel).first();
      if ((await el.count()) === 0) continue;

      for (let i = 0; i < 10; i++) {
        await el.evaluate((node) => {
          const scrollable = node as { scrollTop?: number; scrollHeight?: number };
          if (scrollable.scrollTop !== undefined && scrollable.scrollHeight !== undefined) {
            scrollable.scrollTop = scrollable.scrollHeight;
          }
        }).catch(() => {});
        await page.waitForTimeout(500);
      }
    }

    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(1000);
  }
}

export const adelionNavigator = new AdelionNavigator();
