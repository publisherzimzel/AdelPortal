import { Page } from 'playwright';

export type DatePreset = 'Today' | 'Yesterday' | 'This Week' | 'Last Week' | 'This Month' | 'Last Month' | 'Last 7 days';

const SSP_REPORT_COLUMNS = [
  'Date', 'Publisher', 'Publisher ID', 'RTB EP', 'Site', 'Browser', 'Country',
  'Operating System', 'Device Type', 'Ad Type', 'Requests', 'Bids', 'Bid Rate',
  'Wins', 'Impressions', 'Revenue', 'Profit', 'Margin', 'Win Rate',
];

const DSP_REPORT_COLUMNS = [
  'Date', 'DSP', 'DSP Endpoint', 'Publisher', 'Site', 'Browser', 'Country',
  'Operating System', 'Device Type', 'Requests', 'Bids', 'Bid Rate',
  'Wins', 'Impressions', 'Revenue', 'Profit', 'Margin',
];

/** Rich multi-column pull for site × demand partner analysis */
export const DSP_MULTI_COLUMNS = [
  'Date', 'DSP', 'DSP Endpoint', 'Site', 'Browser', 'Country',
  'Requests', 'Bids', 'Impressions', 'Revenue', 'Profit',
];

export const SSP_MULTI_COLUMNS = [
  'Date', 'Publisher', 'Site', 'Browser', 'Country', 'RTB EP',
  'Requests', 'Bids', 'Impressions', 'Revenue', 'Profit',
];

export async function dismissReportOverlays(page: Page): Promise<void> {
  await page.keyboard.press('Escape').catch(() => {});
  const empty = page.locator('.ant-empty, [class*="empty"]').first();
  if ((await empty.count()) > 0 && (await empty.isVisible())) {
    await page.mouse.click(10, 10).catch(() => {});
    await page.waitForTimeout(300);
  }
}

export async function selectReportColumns(page: Page, columns: string[]): Promise<void> {
  await dismissReportOverlays(page);

  const triggers = [
    page.locator('text=/Showing:\\s*\\d+\\s*out of\\s*\\d+\\s*columns/i').first(),
    page.getByText(/out of \d+ columns/i).first(),
    page.locator('[class*="column"]').filter({ hasText: /out of/i }).first(),
  ];

  let opened = false;
  for (const trigger of triggers) {
    if ((await trigger.count()) === 0) continue;
    try {
      await trigger.scrollIntoViewIfNeeded({ timeout: 3000 });
      await trigger.click({ force: true, timeout: 5000 });
      opened = true;
      break;
    } catch {
      continue;
    }
  }
  if (!opened) return;

  await page.waitForTimeout(1000);

  const panel = page.locator('[class*="dropdown"], [class*="popover"], [role="dialog"]').filter({ hasText: /column/i }).last();
  const search = page.locator('input[placeholder*="Search columns" i], input[placeholder*="column" i]').first();
  if ((await search.count()) > 0) await search.fill('').catch(() => {});

  for (const col of columns) {
    const attempts = [
      panel.locator(`label:has-text("${col}")`).first(),
      page.locator(`label:has-text("${col}")`).first(),
      page.getByText(col, { exact: true }).first(),
    ];
    for (const el of attempts) {
      if ((await el.count()) === 0) continue;
      try {
        await el.click({ force: true, timeout: 2000 });
        await page.waitForTimeout(100);
        break;
      } catch {
        continue;
      }
    }
  }

  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(500);
}

export async function setDateRangePreset(page: Page, preset: DatePreset = 'Last Week'): Promise<void> {
  await dismissReportOverlays(page);

  const dateTriggers = [
    page.locator('input').filter({ hasText: /\d{4}-\d{2}-\d{2}/ }).first(),
    page.locator('[class*="date"], [class*="Date"]').filter({ hasText: /\d{4}-\d{2}/ }).first(),
    page.getByText(/\d{4}-\d{2}-\d{2}\s*->\s*\d{4}-\d{2}-\d{2}/).first(),
    page.locator('input[placeholder*="date" i]').first(),
  ];

  for (const trigger of dateTriggers) {
    if ((await trigger.count()) === 0) continue;
    try {
      await trigger.click({ force: true, timeout: 5000 });
      await page.waitForTimeout(800);
      break;
    } catch {
      continue;
    }
  }

  const presets: DatePreset[] = [preset, 'Last Week', 'Last 7 days', 'This Week', 'Last Month'];
  for (const p of presets) {
    const btn = page.getByText(p, { exact: false }).first();
    if ((await btn.count()) > 0) {
      await btn.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(600);
      return;
    }
  }
}

export async function setRowsPerPage(page: Page, count: 50 | 100 = 100): Promise<void> {
  const selector = page.locator('select, [class*="pagination"]').filter({ hasText: /per page/i }).first();
  if ((await selector.count()) === 0) return;
  try {
    await selector.selectOption(String(count)).catch(async () => {
      await selector.click({ force: true });
      await page.getByText(`${count} per page`, { exact: false }).first().click({ force: true });
    });
    await page.waitForTimeout(1500);
  } catch {
    // optional
  }
}

export async function configureSspReportView(
  page: Page,
  preset: DatePreset = 'Last Week',
  columns: string[] = SSP_REPORT_COLUMNS
): Promise<void> {
  await setDateRangePreset(page, preset);
  await selectReportColumns(page, columns);
  await setRowsPerPage(page, 100);
}

export async function configureDspReportView(
  page: Page,
  preset: DatePreset = 'Last Week',
  columns: string[] = DSP_REPORT_COLUMNS
): Promise<void> {
  await setDateRangePreset(page, preset);
  await selectReportColumns(page, columns);
  await setRowsPerPage(page, 100);
}
