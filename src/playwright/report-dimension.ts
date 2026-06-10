import { Page, Response } from 'playwright';
import { dismissReportOverlays } from './report-ui.js';

export async function waitForStatsApi(page: Page, timeoutMs = 35000): Promise<Response | null> {
  try {
    return await page.waitForResponse(
      (resp) => {
        const url = resp.url().toLowerCase();
        const method = resp.request().method();
        if (method !== 'POST' && method !== 'GET') return false;
        if (resp.status() >= 400) return false;
        return (
          url.includes('ortb/stats') ||
          url.includes('/stats/') ||
          url.includes('/report') ||
          url.includes('graphql')
        );
      },
      { timeout: timeoutMs }
    );
  } catch {
    return null;
  }
}

export async function selectReportDimension(page: Page, labels: string[]): Promise<boolean> {
  await dismissReportOverlays(page);
  await page.waitForTimeout(400);

  for (const label of labels) {
    const lower = label.toLowerCase();

    const nativeSelects = page.locator('select');
    const selectCount = await nativeSelects.count();
    for (let i = 0; i < selectCount; i++) {
      const sel = nativeSelects.nth(i);
      try {
        const options = await sel.locator('option').allTextContents();
        const match = options.find((o) => o.toLowerCase().includes(lower));
        if (match) {
          await sel.selectOption({ label: match });
          await page.waitForTimeout(600);
          return true;
        }
      } catch {
        continue;
      }
    }

    const antSelects = page.locator('.ant-select, [class*="select"]').filter({
      has: page.locator('text=/group|dimension|breakdown/i'),
    });
    if ((await antSelects.count()) === 0) {
      const allAnt = page.locator('.ant-select');
      for (let i = 0; i < await allAnt.count(); i++) {
        const ant = allAnt.nth(i);
        try {
          await ant.click({ timeout: 3000 });
          await page.waitForTimeout(500);
          const option = page.locator('.ant-select-item-option, [class*="select-item"]').filter({
            hasText: new RegExp(`^${label}$`, 'i'),
          }).first();
          if ((await option.count()) === 0) {
            const partial = page.getByText(label, { exact: true }).first();
            if ((await partial.count()) > 0) {
              await partial.click({ timeout: 3000 });
              await page.waitForTimeout(500);
              return true;
            }
          } else {
            await option.click({ timeout: 3000 });
            await page.waitForTimeout(500);
            return true;
          }
          await page.keyboard.press('Escape').catch(() => {});
        } catch {
          continue;
        }
      }
    }

    const radioSelectors = [
      page.getByRole('radio', { name: new RegExp(`^${label}$`, 'i') }),
      page.getByRole('tab', { name: new RegExp(label, 'i') }),
      page.locator(`label:has-text("${label}")`).first(),
      page.locator(`button:has-text("${label}")`).first(),
    ];

    for (const sel of radioSelectors) {
      if ((await sel.count()) === 0) continue;
      try {
        await sel.scrollIntoViewIfNeeded({ timeout: 3000 });
        await sel.click({ timeout: 5000, force: true });
        await page.waitForTimeout(600);
        return true;
      } catch {
        continue;
      }
    }

    const containers = [
      page.locator('[class*="group-by"], [class*="groupBy"], [class*="breakdown"]'),
      page.locator('fieldset'),
      page.locator('[class*="dimension"]'),
      page.locator('[class*="report"] [class*="tab"]'),
    ];

    for (const container of containers) {
      if ((await container.count()) === 0) continue;
      const el = container.getByText(label, { exact: true }).first();
      if ((await el.count()) === 0) continue;
      try {
        await el.scrollIntoViewIfNeeded({ timeout: 3000 });
        await el.click({ timeout: 5000, force: true });
        await page.waitForTimeout(600);
        return true;
      } catch {
        continue;
      }
    }
  }

  return false;
}

export async function applyReportAndWait(page: Page): Promise<Response | null> {
  await dismissReportOverlays(page);
  const applyBtn = page.getByRole('button', { name: /apply/i }).first();
  const waitPromise = waitForStatsApi(page, 35000);
  if ((await applyBtn.count()) > 0) {
    await applyBtn.scrollIntoViewIfNeeded().catch(() => {});
    await applyBtn.click({ timeout: 10000, force: true });
  } else {
    const fallback = page.locator('button:has-text("Apply")').first();
    if ((await fallback.count()) > 0) {
      await fallback.click({ force: true, timeout: 10000 });
    }
  }
  const resp = await waitPromise;
  await page.waitForTimeout(1500);
  return resp;
}
