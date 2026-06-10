import { Browser, BrowserContext, Page, chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { config } from '../services/config.js';
import { withRetry } from '../services/retry.js';
export class BrowserManager {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private sessionExpiry: Date | null = null;
  private loggedIn = false;
  private readonly sessionDurationMs = 4 * 60 * 60 * 1000;

  async initialize(): Promise<void> {
    await this.ensureBrowser();
  }

  private async ensureBrowser(): Promise<void> {
    if (this.browser?.isConnected()) return;

    console.log('Launching browser...');
    this.browser = await chromium.launch({
      headless: config.browser.headless,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const sessionDir = path.resolve(config.browser.sessionPath);
    if (!fs.existsSync(sessionDir)) {
      fs.mkdirSync(sessionDir, { recursive: true });
    }

    const storageStatePath = path.join(sessionDir, 'storage-state.json');
    const hasStoredSession = fs.existsSync(storageStatePath);

    this.context = await this.browser.newContext({
      storageState: hasStoredSession ? storageStatePath : undefined,
      viewport: { width: 1920, height: 1080 },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });

    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(config.browser.timeout);
    this.page.setDefaultNavigationTimeout(config.browser.timeout);
  }

  async getPage(): Promise<Page> {
    await this.ensureBrowser();
    if (!this.page || this.page.isClosed()) {
      this.page = await this.context!.newPage();
    }
    return this.page;
  }

  isSessionValid(): boolean {
    if (!this.loggedIn) return false;
    if (!this.sessionExpiry) return false;
    return new Date() < this.sessionExpiry;
  }

  isLoggedIn(): boolean {
    return this.loggedIn && this.isSessionValid();
  }

  async login(): Promise<boolean> {
    return withRetry(async () => {
      await this.ensureBrowser();
      const page = await this.getPage();

      console.log('Navigating to Adelion dashboard...');
      await page.goto(config.adelion.dashboardUrl, {
        waitUntil: 'domcontentloaded',
      });

      await this.waitForPageLoad(page);

      if (await this.isLoggedInPage(page)) {
        console.log('Already logged in via stored session.');
        this.loggedIn = true;
        this.sessionExpiry = new Date(Date.now() + this.sessionDurationMs);
        return true;
      }

      console.log('Performing login...');
      await this.performLogin(page);
      await this.waitForPageLoad(page);

      if (!(await this.isLoggedInPage(page))) {
        throw new Error('Login failed - still on login page after credentials submitted');
      }

      await this.saveSession();
      this.loggedIn = true;
      this.sessionExpiry = new Date(Date.now() + this.sessionDurationMs);
      console.log('Login successful.');
      return true;
    });
  }

  private async performLogin(page: Page): Promise<void> {
    const loginUrl = config.adelion.loginUrl;
    const currentUrl = page.url();

    if (!currentUrl.includes('login') && !currentUrl.includes('dashboard')) {
      await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
    }

    if (page.url().includes('login') || (await page.locator('input[type="password"]').count()) > 0) {
      const usernameSelectors = [
        'input[name="username"]',
        'input[name="email"]',
        'input[type="email"]',
        'input[placeholder*="email" i]',
        'input[placeholder*="username" i]',
        '#username',
        '#email',
      ];

      const passwordSelectors = [
        'input[name="password"]',
        'input[type="password"]',
        '#password',
      ];

      const submitSelectors = [
        'button[type="submit"]',
        'input[type="submit"]',
        'button:has-text("Sign in")',
        'button:has-text("Log in")',
        'button:has-text("Login")',
      ];

      let usernameFilled = false;
      for (const selector of usernameSelectors) {
        const el = page.locator(selector).first();
        if ((await el.count()) > 0) {
          await el.fill(config.adelion.username);
          usernameFilled = true;
          break;
        }
      }

      if (!usernameFilled) {
        throw new Error('Could not find username/email input field');
      }

      let passwordFilled = false;
      for (const selector of passwordSelectors) {
        const el = page.locator(selector).first();
        if ((await el.count()) > 0) {
          await el.fill(config.adelion.password);
          passwordFilled = true;
          break;
        }
      }

      if (!passwordFilled) {
        throw new Error('Could not find password input field');
      }

      let submitted = false;
      for (const selector of submitSelectors) {
        const el = page.locator(selector).first();
        if ((await el.count()) > 0) {
          await el.click();
          submitted = true;
          break;
        }
      }

      if (!submitted) {
        await page.keyboard.press('Enter');
      }

      await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {
        console.warn('Network idle timeout after login - continuing...');
      });
    }
  }

  private async isLoggedInPage(page: Page): Promise<boolean> {
    const url = page.url();
    if (url.includes('login') && !url.includes('dashboard')) return false;

    const loginIndicators = [
      page.locator('input[type="password"]'),
      page.locator('button:has-text("Sign in")'),
      page.locator('button:has-text("Log in")'),
    ];

    for (const indicator of loginIndicators) {
      if ((await indicator.count()) > 0 && (await indicator.first().isVisible())) {
        return false;
      }
    }

    const dashboardIndicators = [
      page.locator('[class*="campaign"]'),
      page.locator('[class*="dashboard"]'),
      page.locator('table'),
      page.locator('[data-testid*="campaign"]'),
      page.locator('nav'),
      page.locator('.sidebar'),
    ];

    for (const indicator of dashboardIndicators) {
      if ((await indicator.count()) > 0) {
        return true;
      }
    }

    return url.includes('dashboard') && !url.includes('login');
  }

  private async waitForPageLoad(page: Page): Promise<void> {
    await page.waitForLoadState('domcontentloaded');

    const loadingSelectors = [
      '.loading',
      '.spinner',
      '[class*="loading"]',
      '[class*="spinner"]',
      '.loader',
    ];

    for (const selector of loadingSelectors) {
      const loader = page.locator(selector).first();
      if ((await loader.count()) > 0) {
        await loader.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
      }
    }

    await page.waitForTimeout(1000);
  }

  private async saveSession(): Promise<void> {
    if (!this.context) return;
    const sessionDir = path.resolve(config.browser.sessionPath);
    const storageStatePath = path.join(sessionDir, 'storage-state.json');
    await this.context.storageState({ path: storageStatePath });
    console.log('Browser session saved.');
  }

  async ensureAuthenticated(): Promise<Page> {
    if (!this.isSessionValid()) {
      console.log('Session expired or invalid, re-authenticating...');
      this.loggedIn = false;
      await this.login();
    }
    return this.getPage();
  }

  async recoverFromCrash(): Promise<void> {
    console.log('Recovering from browser crash...');
    try {
      if (this.browser) {
        await this.browser.close().catch(() => {});
      }
    } catch {
      // ignore
    }
    this.browser = null;
    this.context = null;
    this.page = null;
    this.loggedIn = false;
    await this.ensureBrowser();
    await this.login();
  }

  isConnected(): boolean {
    return this.browser?.isConnected() ?? false;
  }

  async close(): Promise<void> {
    if (this.context) {
      await this.saveSession().catch(() => {});
    }
    if (this.browser) {
      await this.browser.close().catch(() => {});
    }
    this.browser = null;
    this.context = null;
    this.page = null;
  }
}

export const browserManager = new BrowserManager();
