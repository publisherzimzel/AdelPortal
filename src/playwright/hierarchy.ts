import { Page } from 'playwright';
import { browserManager } from './browser.js';
import { adelionNavigator } from './navigation.js';
import { NetworkCapture } from './network.js';
import { extractArrays } from './parsers.js';
import { PublisherStructure, RtbEndpointStructure } from '../types/index.js';
import { config } from '../services/config.js';
import { withRetry } from '../services/retry.js';
import { database } from '../services/database.js';
import { sanitizePublisherHierarchy } from '../analysis/validation.js';

function pickStr(obj: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return String(obj[key]);
  }
  return '';
}

function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return parseFloat(v.replace(/[^0-9.\-]/g, '')) || 0;
  return 0;
}

export class SupplyHierarchyExtractor {
  async extractPublisherHierarchy(): Promise<PublisherStructure[]> {
    return withRetry(async () => {
      const page = await browserManager.ensureAuthenticated();

      await adelionNavigator.navigateTo(page, 'publishers');
      await adelionNavigator.waitForTableLoad(page);

      let publishers = await this.scrapePublisherList(page);
      console.log(`Found ${publishers.length} publishers from Adelion publishers table`);

      for (const pub of publishers) {
        if (pub.rtbEpCount <= 0) continue;
        try {
          pub.rtbEndpoints = await this.extractPublisherRtbEps(page, pub);
          const listed = pub.rtbEpCount;
          const extracted = pub.rtbEndpoints.length;
          if (extracted !== listed) {
            console.warn(`  ${pub.publisherName}: listed ${listed} EPs, extracted ${extracted}`);
          } else {
            console.log(`  ${pub.publisherName} (${pub.publisherId}): ${extracted} RTB EPs verified`);
          }
        } catch (error) {
          console.warn(`  ${pub.publisherName} RTB EPs failed: ${error instanceof Error ? error.message : error}`);
        }
      }

      const sanitized = sanitizePublisherHierarchy(publishers);
      database.savePublisherHierarchy(sanitized);
      return sanitized;
    }, { timeoutMs: 600000 });
  }

  private async scrapePublisherList(page: Page): Promise<PublisherStructure[]> {
    const pubs: PublisherStructure[] = [];
    const seen = new Set<string>();
    const rows = page.locator('table tbody tr');
    const count = await rows.count();

    for (let i = 0; i < count; i++) {
      const row = rows.nth(i);
      const epLink = row.locator('a[href*="ssp-rtb-endpoints"]').first();
      if ((await epLink.count()) === 0) continue;

      const href = await epLink.getAttribute('href') ?? '';
      const idMatch = href.match(/publisher\/(\d+)\/ssp-rtb-endpoints/i);
      if (!idMatch?.[1]) continue;

      const publisherId = idMatch[1];
      if (seen.has(publisherId)) continue;
      seen.add(publisherId);

      const linkText = (await epLink.innerText()).trim();
      const epCountMatch = linkText.match(/(\d+)\s*RTB\s*EP/i);
      const rtbEpCount = epCountMatch?.[1] ? parseInt(epCountMatch[1], 10) : 0;

      const rowText = await row.innerText();
      const lines = rowText.split('\n').map((s) => s.trim()).filter(Boolean);

      let publisherName = '';
      for (const line of lines) {
        if (/^\d+$/.test(line)) continue;
        if (/RTB\s*EP/i.test(line)) continue;
        if (/support/i.test(line)) continue;
        if (line.length < 2) continue;
        publisherName = line;
        break;
      }

      if (!publisherName) {
        const nameCell = row.locator('td').nth(2);
        if ((await nameCell.count()) > 0) {
          publisherName = (await nameCell.innerText()).replace(/●|•/g, '').trim();
        }
      }

      if (!publisherName) continue;

      pubs.push({
        publisherId,
        publisherName,
        rtbEpCount,
        rtbEndpoints: [],
      });
    }

    return pubs;
  }

  private async extractPublisherRtbEps(page: Page, pub: PublisherStructure): Promise<RtbEndpointStructure[]> {
    const url = `${config.adelion.baseUrl}/publisher/${pub.publisherId}/ssp-rtb-endpoints`;
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    if (!res || res.status() >= 400 || page.url().includes('login')) {
      console.warn(`  Failed to navigate to ${url}`);
      return [];
    }

    const capture = new NetworkCapture();
    capture.attach(page);
    capture.setContext(`rtb_eps_${pub.publisherId}`);

    await adelionNavigator.waitForTableLoad(page);
    await page.waitForTimeout(2000);

    let endpoints = await this.scrapeRtbEpTable(page, pub);

    if (endpoints.length === 0) {
      const relevantCaptures = capture.getCaptures().filter(
        (c) => c.url.includes('ssp-rtb-endpoints') || c.url.includes(`publisher/${pub.publisherId}`)
      );
      endpoints = this.parseRtbEpsFromNetwork(relevantCaptures, pub);
    }

    if (pub.rtbEpCount > 0 && endpoints.length > pub.rtbEpCount + 1) {
      endpoints = endpoints.slice(0, pub.rtbEpCount);
    }

    return endpoints;
  }

  private parseRtbEpsFromNetwork(
    captures: ReturnType<NetworkCapture['getCaptures']>,
    pub: PublisherStructure
  ): RtbEndpointStructure[] {
    const endpoints: RtbEndpointStructure[] = [];
    const seen = new Set<string>();

    for (const cap of captures) {
      for (const item of extractArrays(cap.responseBody)) {
        const id = pickStr(item, ['endpointId', 'endpoint_id', 'id', 'epId']);
        const name = pickStr(item, ['name', 'endpointName', 'endpoint_name', 'title']);
        if (!name || name.length < 2) continue;
        if (/^\d+$/.test(name) && !id) continue;

        const key = id || name;
        if (seen.has(key)) continue;
        seen.add(key);

        const dspNames = this.extractDspNames(item);
        endpoints.push({
          endpointId: id || name,
          endpointName: name,
          publisherId: pub.publisherId,
          publisherName: pub.publisherName,
          dspConnections: dspNames.length || toNumber(pickStr(item, ['dspConnections', 'dsp_connections'])),
          dspNames,
          bidfloorMargin: toNumber(pickStr(item, ['bidfloorMargin', 'bidfloor_margin', 'margin'])),
          profitShare: toNumber(pickStr(item, ['profitShare', 'profit_share'])),
          active: !pickStr(item, ['status', 'state']).toLowerCase().includes('inactive'),
          raw: item,
        });
      }
    }

    return endpoints;
  }

  private extractDspNames(item: Record<string, unknown>): string[] {
    const dsps = item.dsps ?? item.dspConnections ?? item.connections;
    if (Array.isArray(dsps)) {
      return dsps.map((d) => typeof d === 'string' ? d : pickStr(d as Record<string, unknown>, ['name', 'dsp']));
    }
    return [];
  }

  private async scrapeRtbEpTable(page: Page, pub: PublisherStructure): Promise<RtbEndpointStructure[]> {
    const endpoints: RtbEndpointStructure[] = [];
    const rows = page.locator('table tbody tr');
    const count = await rows.count();

    for (let i = 0; i < count; i++) {
      const row = rows.nth(i);
      const cells = row.locator('td');
      const cCount = await cells.count();
      if (cCount < 2) continue;

      const values: string[] = [];
      for (let j = 0; j < cCount; j++) {
        values.push((await cells.nth(j).innerText()).trim());
      }

      const epName = values.find((v) => v.length > 2 && !/^\d+$/.test(v) && !/support/i.test(v)) ?? '';
      if (!epName) continue;

      const epId = values.find((v) => /^\d+$/.test(v)) ?? epName;
      const dspConn = values.map((v) => parseInt(v, 10)).find((n) => !isNaN(n) && n > 0 && n < 500) ?? 0;
      const marginStr = values.find((v) => v.includes('%'));
      const statusStr = values.find((v) => /active|inactive|paused/i.test(v)) ?? 'active';

      endpoints.push({
        endpointId: epId,
        endpointName: epName,
        publisherId: pub.publisherId,
        publisherName: pub.publisherName,
        dspConnections: dspConn,
        dspNames: [],
        bidfloorMargin: marginStr ? parseFloat(marginStr) : 0,
        profitShare: 0,
        active: !statusStr.toLowerCase().includes('inactive'),
      });
    }

    return endpoints;
  }
}

export const supplyHierarchyExtractor = new SupplyHierarchyExtractor();
