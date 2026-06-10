import { Page, Response } from 'playwright';
import { NetworkCaptureEntry } from '../types/index.js';

const SKIP_EXTENSIONS = /\.(png|jpg|jpeg|gif|svg|ico|woff2?|ttf|css|map)(\?|$)/i;
const REPORT_KEYWORDS = [
  'report', 'ssp', 'dsp', 'publisher', 'endpoint', 'rtb', 'vast',
  'analytics', 'stats', 'metric', 'query', 'graphql', 'data',
  'ortb', 'buyer', 'demand', 'zone', 'adzim', 'adelion',
];

export class NetworkCapture {
  private captures: NetworkCaptureEntry[] = [];
  private context = 'default';
  private attached = false;

  attach(page: Page): void {
    if (this.attached) return;
    this.attached = true;

    page.on('request', (request) => {
      if (this.shouldSkip(request.url())) return;
      // request logged via response handler
    });

    page.on('response', (response) => {
      void this.handleResponse(response);
    });

    page.on('websocket', (ws) => {
      ws.on('framereceived', (frame) => {
        const payload = typeof frame.payload === 'string' ? frame.payload : '[binary]';
        this.captures.push({
          capturedAt: new Date().toISOString(),
          url: ws.url(),
          method: 'WEBSOCKET',
          resourceType: 'websocket',
          status: 200,
          requestHeaders: {},
          requestPayload: null,
          responseBody: payload,
          context: this.context,
          isReportData: this.looksLikeReportData(ws.url(), payload),
        });
      });
    });
  }

  setContext(context: string): void {
    this.context = context;
  }

  clear(): void {
    this.captures = [];
  }

  getCaptures(): NetworkCaptureEntry[] {
    return [...this.captures];
  }

  getReportCaptures(): NetworkCaptureEntry[] {
    return this.captures.filter((c) => c.isReportData);
  }

  private shouldSkip(url: string): boolean {
    if (SKIP_EXTENSIONS.test(url)) return true;
    if (url.startsWith('data:') || url.startsWith('blob:')) return true;
    return false;
  }

  private async handleResponse(response: Response): Promise<void> {
    const request = response.request();
    const url = response.url();
    if (this.shouldSkip(url)) return;

    const resourceType = request.resourceType();
    if (!['xhr', 'fetch', 'document', 'websocket'].includes(resourceType) && !url.includes('graphql')) {
      return;
    }

    let responseBody: unknown = null;
    try {
      const contentType = response.headers()['content-type'] ?? '';
      if (contentType.includes('json') || contentType.includes('text')) {
        const text = await response.text();
        try {
          responseBody = JSON.parse(text);
        } catch {
          responseBody = text.slice(0, 50000);
        }
      }
    } catch {
      responseBody = null;
    }

    let requestPayload: unknown = null;
    try {
      const postData = request.postData();
      if (postData) {
        try {
          requestPayload = JSON.parse(postData);
        } catch {
          requestPayload = postData;
        }
      }
    } catch {
      requestPayload = null;
    }

    const entry: NetworkCaptureEntry = {
      capturedAt: new Date().toISOString(),
      url,
      method: request.method(),
      resourceType,
      status: response.status(),
      requestHeaders: request.headers(),
      requestPayload,
      responseBody,
      context: this.context,
      isReportData: this.looksLikeReportData(url, responseBody),
    };

    this.captures.push(entry);
  }

  private looksLikeReportData(url: string, body: unknown): boolean {
    const lower = url.toLowerCase();
    if (REPORT_KEYWORDS.some((kw) => lower.includes(kw))) return true;

    if (body && typeof body === 'object') {
      const str = JSON.stringify(body).toLowerCase();
      const dataKeywords = [
        'publisher', 'impression', 'revenue', 'profit', 'margin',
        'request', 'bid', 'endpoint', 'browser', 'site', 'rows', 'data',
      ];
      const matches = dataKeywords.filter((kw) => str.includes(kw)).length;
      if (matches >= 3) return true;

      if (Array.isArray(body)) return body.length > 0;
      const obj = body as Record<string, unknown>;
      for (const key of ['data', 'rows', 'items', 'results', 'records', 'list']) {
        if (Array.isArray(obj[key]) && (obj[key] as unknown[]).length > 0) return true;
      }
    }

    if (typeof body === 'string') {
      const lowerBody = body.toLowerCase();
      return REPORT_KEYWORDS.filter((kw) => lowerBody.includes(kw)).length >= 2;
    }

    return false;
  }
}

export const networkCapture = new NetworkCapture();
