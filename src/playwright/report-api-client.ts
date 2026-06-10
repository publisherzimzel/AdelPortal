import { Page } from 'playwright';
import { ReportRow, ReportSide } from '../types/index.js';
import { mapApiRecordsToRows } from './api-row-mapper.js';
import { mergeReportRows } from './parsers.js';

const API_BASE = 'https://dash.adelion.com/api/ortb/stats';

export interface ApiReportQuery {
  columns: string[];
  order?: Array<{ Column: string; Ord: 'ASC' | 'DESC' }>;
  dateFrom: string;
  dateTo: string;
  perPage?: number;
}

export interface DspApiPreset {
  key: string;
  columns: string[];
  dimension: string;
  order?: Array<{ Column: string; Ord: 'ASC' | 'DESC' }>;
}

/** Column set verified from successful Adelion network captures (stats/ad). */
const DSP_BASE_COLUMNS = [
  'DateStats', 'DspRtbEpId', 'DspRtbEpName', 'DspVastTagId', 'DspVastTagName',
  'DspPopFeedId', 'DspPopFeedName', 'RemoteRequests', 'Bids', 'BidRate', 'Wins', 'WinRate',
  'Impressions', 'NetImpressions', 'FillRate', 'FilterRate', 'TimeoutsPercentage',
  'Errors', 'ErrorsPercentage', 'Ecpm', 'Spent', 'Revenue', 'Profit', 'Roi',
];

const DSP_METRICS_TAIL = DSP_BASE_COLUMNS.slice(DSP_BASE_COLUMNS.indexOf('RemoteRequests'));

/** Column set verified from successful Adelion network captures (stats/zone). */
const SSP_SITE_COLUMNS = [
  'PublisherName', 'VastTagId', 'VastTagName', 'RtbEpId', 'RtbEpName', 'PopFeedId', 'PopFeedName',
  'CC', 'Site', 'Requests', 'Coverage', 'Bids', 'BidRate', 'Wins', 'WinRate', 'Impressions',
  'NetImpressions', 'FillRate', 'FilterRate', 'Ecpm', 'Spent', 'Revenue', 'Profit', 'Roi',
];

export const DSP_API_PRESETS: DspApiPreset[] = [
  {
    key: 'revenue_by_dsp',
    dimension: 'dsp',
    columns: DSP_BASE_COLUMNS,
    order: [{ Column: 'Revenue', Ord: 'DESC' }],
  },
  {
    key: 'site',
    dimension: 'site',
    columns: [
      'DateStats', 'DspRtbEpId', 'DspRtbEpName', 'Site',
      ...DSP_METRICS_TAIL,
    ],
    order: [{ Column: 'Site', Ord: 'ASC' }],
  },
  {
    key: 'country',
    dimension: 'country',
    columns: [
      'DateStats', 'DspRtbEpId', 'DspRtbEpName', 'CC',
      ...DSP_METRICS_TAIL,
    ],
    order: [{ Column: 'CC', Ord: 'ASC' }],
  },
];

export const SSP_API_MULTI: ApiReportQuery = {
  columns: SSP_SITE_COLUMNS,
  order: [{ Column: 'Revenue', Ord: 'DESC' }],
  dateFrom: '', dateTo: '',
};

export function lastWeekDateRange(): { from: string; to: string } {
  const to = new Date();
  to.setUTCDate(to.getUTCDate() - 1);
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - 6);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return { from: fmt(from), to: fmt(to) };
}

type ApiPageResult = {
  ok: boolean;
  status: number;
  data: Record<string, unknown>[];
};

export class AdelionReportApiClient {
  constructor(private page: Page) {}

  /** Navigate to a report page and resolve the Adelion Bearer token used by the SPA. */
  async hasAuthToken(): Promise<boolean> {
    return !!(await this.getBearerToken());
  }

  async warmSession(side: ReportSide): Promise<void> {
    const path = side === 'ssp' ? '/reports/zone' : '/reports/by-dsp';
    const url = `https://dashboard.adzim.net${path}`;
    await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await this.page.waitForTimeout(2500);
  }

  private async getBearerToken(): Promise<string | null> {
    return this.page.evaluate(() => {
      const persist = localStorage.getItem('persist:root');
      if (persist) {
        try {
          const root = JSON.parse(persist) as { auth?: string };
          if (root.auth) {
            const auth = JSON.parse(root.auth) as { token?: string };
            if (auth.token) return `Bearer ${auth.token}`;
          }
        } catch { /* ignore */ }
      }

      const stores: Storage[] = [localStorage, sessionStorage];
      const keys = ['token', 'authToken', 'access_token', 'accessToken', 'jwt', 'authorization', 'auth'];
      for (const store of stores) {
        for (const key of keys) {
          const v = store.getItem(key);
          if (v && v.length > 20) return v.startsWith('Bearer ') ? v : `Bearer ${v}`;
        }
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (!k) continue;
          const v = store.getItem(k);
          if (v?.startsWith('eyJ')) return `Bearer ${v}`;
        }
      }
      return null;
    });
  }

  private async fetchPage(
    endpoint: string,
    body: Record<string, unknown>
  ): Promise<ApiPageResult> {
    const auth = await this.getBearerToken();
    if (!auth) {
      console.warn('API auth token not found in browser storage');
      return { ok: false, status: 401, data: [] };
    }

    const resp = await this.page.request.post(endpoint, {
      data: body,
      headers: {
        'Content-Type': 'application/json',
        Authorization: auth,
        Referer: 'https://dashboard.adzim.net/',
        Origin: 'https://dashboard.adzim.net',
      },
      timeout: 60000,
    });

    if (!resp.ok()) {
      const detail = await resp.text().catch(() => '');
      console.warn(`API ${endpoint} failed: ${resp.status()} ${detail.slice(0, 160)}`);
      return { ok: false, status: resp.status(), data: [] };
    }

    const json = await resp.json() as { Data?: Record<string, unknown>[] };
    return { ok: true, status: resp.status(), data: json.Data ?? [] };
  }

  async fetchRecords(side: ReportSide, query: ApiReportQuery): Promise<Record<string, unknown>[]> {
    const endpoint = side === 'ssp' ? `${API_BASE}/zone` : `${API_BASE}/ad`;
    const all: Record<string, unknown>[] = [];
    const perPage = query.perPage ?? 50;

    for (let pageNum = 1; pageNum <= 100; pageNum++) {
      const body = {
        Page: pageNum,
        PerPage: perPage,
        Columns: query.columns,
        Order: query.order ?? [{ Column: 'Revenue', Ord: 'DESC' }],
        Filter: [{
          Column: 'DateStats',
          From: query.dateFrom,
          To: query.dateTo,
          Values: [],
        }],
      };

      const result = await this.fetchPage(endpoint, body);
      if (!result.ok) {
        console.warn(`API ${endpoint} page ${pageNum} failed: ${result.status}`);
        break;
      }

      const batch = result.data;
      if (batch.length === 0) break;
      all.push(...batch);
      if (batch.length < perPage) break;
    }

    return all;
  }

  async fetchDspPreset(
    preset: DspApiPreset,
    dateFrom: string,
    dateTo: string,
    runId: string
  ): Promise<ReportRow[]> {
    const records = await this.fetchRecords('dsp', {
      columns: preset.columns,
      order: preset.order,
      dateFrom,
      dateTo,
      perPage: 50,
    });
    return mapApiRecordsToRows(records, 'dsp', preset.dimension, {
      runId,
      step: `dsp/api/${preset.key}`,
      captureUrl: `POST ${API_BASE}/ad`,
    });
  }

  async fetchAllDspReports(runId: string): Promise<ReportRow[]> {
    const { from, to } = lastWeekDateRange();
    let all: ReportRow[] = [];

    for (const preset of DSP_API_PRESETS) {
      if (preset.key !== 'revenue_by_dsp' && all.length >= 40) {
        console.log(`  DSP API/${preset.key}: skipped (base pull sufficient)`);
        continue;
      }
      try {
        const rows = await this.fetchDspPreset(preset, from, to, runId);
        console.log(`  DSP API/${preset.key}: ${rows.length} rows`);
        all = mergeReportRows(all, rows);
      } catch (error) {
        console.warn(`  DSP API/${preset.key} failed: ${error instanceof Error ? error.message : error}`);
      }
    }

    return all;
  }

  async fetchSspMultiColumn(runId: string): Promise<ReportRow[]> {
    const { from, to } = lastWeekDateRange();
    const records = await this.fetchRecords('ssp', {
      ...SSP_API_MULTI,
      dateFrom: from,
      dateTo: to,
      perPage: 50,
    });
    return mapApiRecordsToRows(records, 'ssp', 'composite', {
      runId,
      step: 'ssp/api/multi_column',
      captureUrl: `POST ${API_BASE}/zone`,
    });
  }
}
