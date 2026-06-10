import { Page } from 'playwright';
import { browserManager } from './browser.js';
import { adelionNavigator } from './navigation.js';
import { config } from '../services/config.js';
import { withRetry } from '../services/retry.js';
import { database } from '../services/database.js';
import { AdvertiserStructure, DspRtbEndpointStructure } from '../types/index.js';

export class DemandHierarchyExtractor {
  async extractAdvertiserHierarchy(): Promise<AdvertiserStructure[]> {
    return withRetry(async () => {
      const page = await browserManager.ensureAuthenticated();

      const navigated = await this.navigateToAdvertisers(page);
      if (!navigated) {
        console.warn('Advertisers page navigation failed — trying direct URL');
        const url = `${config.adelion.baseUrl}/advertisers`;
        const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        if (!res || res.status() >= 400) {
          console.warn(`Direct advertisers URL failed: ${url}`);
          return [];
        }
      }

      await adelionNavigator.waitForTableLoad(page, 45000);
      await adelionNavigator.handlePaginationAndScroll(page);

      const advertisers = await this.scrapeAdvertiserList(page);
      console.log(`Found ${advertisers.length} advertisers from Adelion demand side`);

      for (const adv of advertisers) {
        if (adv.dspRtbEpCount <= 0) continue;
        try {
          adv.dspRtbEndpoints = await this.extractAdvertiserDspEps(page, adv);
          console.log(`  ${adv.advertiserName} (${adv.advertiserId}): ${adv.dspRtbEndpoints.length} DSP RTB EPs`);
        } catch (error) {
          console.warn(`  ${adv.advertiserName} DSP EPs failed: ${error instanceof Error ? error.message : error}`);
        }
      }

      database.saveAdvertiserHierarchy(advertisers);
      return advertisers;
    }, { timeoutMs: 600000 });
  }

  private async navigateToAdvertisers(page: Page): Promise<boolean> {
    try {
      await adelionNavigator.navigateTo(page, 'advertisers');
      return true;
    } catch {
      return false;
    }
  }

  private async scrapeAdvertiserList(page: Page): Promise<AdvertiserStructure[]> {
    const list: AdvertiserStructure[] = [];
    const seen = new Set<string>();

    const linkPatterns = [
      'a[href*="dsp-rtb-endpoints"]',
      'a[href*="advertiser/"]',
      'a[href*="/advertiser/"]',
    ];

    for (const pattern of linkPatterns) {
      const links = page.locator(pattern);
      const count = await links.count();
      for (let i = 0; i < count; i++) {
        const link = links.nth(i);
        const href = await link.getAttribute('href') ?? '';
        const idMatch = href.match(/advertiser\/(\d+)/i);
        if (!idMatch?.[1]) continue;

        const advertiserId = idMatch[1];
        if (seen.has(advertiserId)) continue;
        seen.add(advertiserId);

        const linkText = (await link.innerText()).trim();
        const epCountMatch = linkText.match(/(\d+)\s*DSP\s*RTB\s*EP/i);
        const dspRtbEpCount = epCountMatch?.[1] ? parseInt(epCountMatch[1], 10) : 0;

        const row = link.locator('xpath=ancestor::tr').first();
        let advertiserName = '';
        if ((await row.count()) > 0) {
          const rowText = await row.innerText();
          const lines = rowText.split('\n').map((s) => s.trim()).filter(Boolean);
          for (const line of lines) {
            if (/^\d+$/.test(line)) continue;
            if (/DSP\s*RTB/i.test(line)) continue;
            if (/support|edit|delete/i.test(line)) continue;
            if (line.length < 2) continue;
            advertiserName = line.replace(/^\d+\.\s*/, '').split('\n')[0]!.trim();
            break;
          }
        }

        if (!advertiserName) {
          const nameCell = page.locator(`tr:has(a[href*="advertiser/${advertiserId}"]) td`).nth(1);
          if ((await nameCell.count()) > 0) {
            advertiserName = (await nameCell.innerText()).replace(/●|•/g, '').trim().split('\n')[0]!;
          }
        }

        if (!advertiserName) advertiserName = `Advertiser ${advertiserId}`;

        list.push({
          advertiserId,
          advertiserName,
          dspRtbEpCount: dspRtbEpCount || 1,
          dspRtbEndpoints: [],
        });
      }
      if (list.length > 0) break;
    }

    if (list.length === 0) {
      const rows = page.locator('table tbody tr');
      const count = await rows.count();
      for (let i = 0; i < count; i++) {
        const row = rows.nth(i);
        const epLink = row.locator('a[href*="dsp-rtb-endpoints"], a[href*="advertiser/"]').first();
        if ((await epLink.count()) === 0) continue;

        const href = await epLink.getAttribute('href') ?? '';
        const idMatch = href.match(/advertiser\/(\d+)/i);
        if (!idMatch?.[1]) continue;

        const advertiserId = idMatch[1];
        if (seen.has(advertiserId)) continue;
        seen.add(advertiserId);

        const linkText = (await epLink.innerText()).trim();
        const epCountMatch = linkText.match(/(\d+)\s*DSP\s*RTB\s*EP/i);
        const dspRtbEpCount = epCountMatch?.[1] ? parseInt(epCountMatch[1], 10) : 0;

        const rowText = await row.innerText();
        const lines = rowText.split('\n').map((s) => s.trim()).filter(Boolean);
        let advertiserName = '';
        for (const line of lines) {
          if (/^\d+$/.test(line)) continue;
          if (/DSP\s*RTB/i.test(line)) continue;
          if (line.length < 2) continue;
          advertiserName = line.replace(/^\d+\.\s*/, '');
          break;
        }
        if (!advertiserName) advertiserName = `Advertiser ${advertiserId}`;

        list.push({
          advertiserId,
          advertiserName,
          dspRtbEpCount,
          dspRtbEndpoints: [],
        });
      }
    }

    return list;
  }

  private async extractAdvertiserDspEps(
    page: Page,
    adv: AdvertiserStructure
  ): Promise<DspRtbEndpointStructure[]> {
    const url = `${config.adelion.baseUrl}/advertiser/${adv.advertiserId}/dsp-rtb-endpoints`;
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    if (!res || res.status() >= 400 || page.url().includes('login')) {
      console.warn(`  Failed to navigate to ${url}`);
      return [];
    }
    await page.waitForTimeout(2000);
    await adelionNavigator.waitForTableLoad(page, 30000);
    await adelionNavigator.handlePaginationAndScroll(page);

    const endpoints: DspRtbEndpointStructure[] = [];
    const seen = new Set<string>();
    const rows = page.locator('table tbody tr');
    const count = await rows.count();

    for (let i = 0; i < count; i++) {
      const row = rows.nth(i);
      const editLink = row.locator('a[href*="dsp-rtb-endpoint"]').first();
      if ((await editLink.count()) === 0) continue;

      const href = await editLink.getAttribute('href') ?? '';
      const idMatch = href.match(/dsp-rtb-endpoint\/update\/(\d+)/i)
        ?? href.match(/dsp-rtb-endpoint\/(\d+)/i);
      if (!idMatch?.[1]) continue;

      const endpointId = idMatch[1];
      if (seen.has(endpointId)) continue;
      seen.add(endpointId);

      const rowText = await row.innerText();
      const lines = rowText.split('\n').map((s) => s.trim()).filter(Boolean);
      let endpointName = '';
      for (const line of lines) {
        if (/^\d+$/.test(line)) continue;
        if (/edit|delete|active|inactive/i.test(line)) continue;
        if (line.includes('_') || /Banner|Video|CTV|Web|IA|DSP/i.test(line) || line.length > 8) {
          endpointName = line.split('\n')[0]!.trim();
          break;
        }
      }

      if (!endpointName) {
        const cells = row.locator('td');
        const cellCount = await cells.count();
        for (let c = 0; c < cellCount; c++) {
          const text = (await cells.nth(c).innerText()).trim();
          if (text.length > 5 && !/^\d+$/.test(text) && !/JustBaat/i.test(text)) {
            endpointName = text.split('\n')[0]!.trim();
            break;
          }
        }
      }

      if (!endpointName) continue;

      endpoints.push({
        endpointId,
        endpointName,
        advertiserId: adv.advertiserId,
        advertiserName: adv.advertiserName,
        active: true,
        targetingUrl: `${config.adelion.baseUrl}/dsp-rtb-endpoint/update/${endpointId}`,
      });
    }

    if (adv.dspRtbEpCount > 0 && endpoints.length > adv.dspRtbEpCount) {
      return endpoints.slice(0, adv.dspRtbEpCount);
    }
    return endpoints;
  }
}

export const demandHierarchyExtractor = new DemandHierarchyExtractor();
