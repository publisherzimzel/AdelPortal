import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { config } from './config.js';
import {
  NetworkCaptureEntry,
  ReportRow,
  PublisherStructure,
  AdvertiserStructure,
  EntityProfitScore,
  YieldAnalysisResult,
  DiscoveryResult,
  CollectionRunManifest,
  RowProvenance,
  TrackedAction,
  ActionStatus,
} from '../types/index.js';

class DatabaseService {
  private db: Database.Database | null = null;

  initialize(): void {
    const dbPath = path.resolve(config.database.path);
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.createTables();
    this.migrateSchema();
    console.log(`SQLite database ready: ${dbPath}`);
  }

  private migrateSchema(): void {
    const db = this.getDb();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[];

    if (!tables.some((t) => t.name === 'report_rows')) {
      db.exec('DROP TABLE IF EXISTS ssp_reports');
    }

    if (!this.hasColumn('yield_analyses', 'result_json')) {
      console.log('Migrating yield_analyses table to new schema...');
      db.exec('DROP TABLE IF EXISTS yield_analyses');
      db.exec(`CREATE TABLE yield_analyses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        analyzed_at TEXT NOT NULL,
        result_json TEXT NOT NULL
      )`);
    }

    if (!this.hasColumn('profit_scores', 'exchange_profit_score')) {
      console.log('Migrating profit_scores table to new schema...');
      db.exec('DROP TABLE IF EXISTS profit_scores');
      db.exec(`CREATE TABLE profit_scores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        computed_at TEXT NOT NULL,
        entity_type TEXT, entity_id TEXT, entity_name TEXT,
        requests REAL DEFAULT 0, bids REAL DEFAULT 0, impressions REAL DEFAULT 0,
        revenue REAL DEFAULT 0, profit REAL DEFAULT 0, margin REAL DEFAULT 0,
        bid_rate REAL DEFAULT 0, fill_rate REAL DEFAULT 0, win_rate REAL DEFAULT 0,
        profit_per_request REAL DEFAULT 0, profit_per_bid REAL DEFAULT 0,
        profit_per_impression REAL DEFAULT 0,
        exchange_profit_score REAL DEFAULT 0, rank INTEGER DEFAULT 0
      )`);
    }
  }

  private hasColumn(table: string, column: string): boolean {
    try {
      const cols = this.getDb().pragma(`table_info(${table})`) as { name: string }[];
      return cols.some((c) => c.name === column);
    } catch {
      return false;
    }
  }

  private getDb(): Database.Database {
    if (!this.db) this.initialize();
    return this.db!;
  }

  private createTables(): void {
    this.getDb().exec(`
      CREATE TABLE IF NOT EXISTS network_captures (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        captured_at TEXT NOT NULL,
        url TEXT NOT NULL,
        method TEXT NOT NULL,
        resource_type TEXT,
        status INTEGER,
        request_headers TEXT,
        request_payload TEXT,
        response_body TEXT,
        context TEXT,
        is_report_data INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS report_rows (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        extracted_at TEXT NOT NULL,
        side TEXT NOT NULL,
        dimension TEXT NOT NULL,
        dimension_value TEXT,
        date TEXT,
        publisher TEXT,
        rtb_ep TEXT,
        dsp TEXT,
        dsp_endpoint TEXT,
        country TEXT,
        browser TEXT,
        os TEXT,
        device_type TEXT,
        site TEXT,
        app_bundle TEXT,
        ad_type TEXT,
        size TEXT,
        requests REAL DEFAULT 0,
        bids REAL DEFAULT 0,
        bid_rate REAL DEFAULT 0,
        wins REAL DEFAULT 0,
        win_rate REAL DEFAULT 0,
        impressions REAL DEFAULT 0,
        revenue REAL DEFAULT 0,
        profit REAL DEFAULT 0,
        margin REAL DEFAULT 0,
        fill_rate REAL DEFAULT 0,
        ecpm REAL DEFAULT 0,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS advertiser_hierarchy (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        extracted_at TEXT NOT NULL,
        advertiser_id TEXT,
        advertiser_name TEXT,
        dsp_rtb_ep_count INTEGER DEFAULT 0,
        hierarchy_json TEXT
      );

      CREATE TABLE IF NOT EXISTS publisher_hierarchy (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        extracted_at TEXT NOT NULL,
        publisher_id TEXT,
        publisher_name TEXT,
        rtb_ep_count INTEGER DEFAULT 0,
        hierarchy_json TEXT
      );

      CREATE TABLE IF NOT EXISTS profit_scores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        computed_at TEXT NOT NULL,
        entity_type TEXT,
        entity_id TEXT,
        entity_name TEXT,
        requests REAL DEFAULT 0,
        bids REAL DEFAULT 0,
        impressions REAL DEFAULT 0,
        revenue REAL DEFAULT 0,
        profit REAL DEFAULT 0,
        margin REAL DEFAULT 0,
        bid_rate REAL DEFAULT 0,
        fill_rate REAL DEFAULT 0,
        win_rate REAL DEFAULT 0,
        profit_per_request REAL DEFAULT 0,
        profit_per_bid REAL DEFAULT 0,
        profit_per_impression REAL DEFAULT 0,
        exchange_profit_score REAL DEFAULT 0,
        rank INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS yield_analyses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        analyzed_at TEXT NOT NULL,
        result_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS discovery_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        captured_at TEXT NOT NULL,
        total_requests INTEGER,
        identified_urls TEXT,
        result_json TEXT
      );

      CREATE TABLE IF NOT EXISTS collection_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT UNIQUE NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        manifest_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS report_row_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        saved_at TEXT NOT NULL,
        side TEXT NOT NULL,
        row_count INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS action_tracking (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        suggestion_hash TEXT UNIQUE NOT NULL,
        suggestion_text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        notes TEXT,
        updated_at TEXT NOT NULL
      );
    `);

    this.ensureColumn('report_rows', 'run_id', 'TEXT');
    this.ensureColumn('report_rows', 'provenance_json', 'TEXT');
  }

  private ensureColumn(table: string, column: string, type: string): void {
    if (!this.hasColumn(table, column)) {
      this.getDb().exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  saveNetworkCaptures(entries: NetworkCaptureEntry[]): void {
    const stmt = this.getDb().prepare(`
      INSERT INTO network_captures (captured_at, url, method, resource_type, status, request_headers, request_payload, response_body, context, is_report_data)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const tx = this.getDb().transaction((rows: NetworkCaptureEntry[]) => {
      for (const e of rows) {
        stmt.run(e.capturedAt, e.url, e.method, e.resourceType, e.status,
          JSON.stringify(e.requestHeaders), JSON.stringify(e.requestPayload),
          JSON.stringify(e.responseBody), e.context, e.isReportData ? 1 : 0);
      }
    });
    tx(entries);
  }

  saveReportRows(rows: ReportRow[], runId?: string): void {
    const now = new Date().toISOString();
    const db = this.getDb();
    db.prepare('DELETE FROM report_rows').run();
    const stmt = db.prepare(`
      INSERT INTO report_rows
        (extracted_at, side, dimension, dimension_value, date, publisher, rtb_ep, dsp, dsp_endpoint,
         country, browser, os, device_type, site, app_bundle, ad_type, size,
         requests, bids, bid_rate, wins, win_rate, impressions, revenue, profit, margin, fill_rate, ecpm,
         raw_json, run_id, provenance_json)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    const tx = db.transaction((data: ReportRow[]) => {
      for (const r of data) {
        stmt.run(now, r.side, r.dimension, r.dimensionValue, r.date, r.publisher, r.rtbEp, r.dsp, r.dspEndpoint,
          r.country, r.browser, r.os, r.deviceType, r.site, r.appBundle, r.adType, r.size,
          r.metrics.requests, r.metrics.bids, r.metrics.bidRate, r.metrics.wins, r.metrics.winRate,
          r.metrics.impressions, r.metrics.revenue, r.metrics.profit, r.metrics.margin, r.metrics.fillRate, r.metrics.ecpm,
          JSON.stringify(r.raw ?? {}),
          runId ?? r.provenance?.runId ?? null,
          JSON.stringify(r.provenance ?? {}));
      }
    });
    tx(rows);

    if (runId && rows.length > 0) {
      this.saveReportSnapshot(runId, rows);
    }
  }

  private saveReportSnapshot(runId: string, rows: ReportRow[]): void {
    const now = new Date().toISOString();
    const bySide = { ssp: rows.filter((r) => r.side === 'ssp'), dsp: rows.filter((r) => r.side === 'dsp') };
    const stmt = this.getDb().prepare(`
      INSERT INTO report_row_snapshots (run_id, saved_at, side, row_count, snapshot_json)
      VALUES (?, ?, ?, ?, ?)
    `);
    const tx = this.getDb().transaction(() => {
      for (const side of ['ssp', 'dsp'] as const) {
        const sideRows = bySide[side];
        stmt.run(runId, now, side, sideRows.length, JSON.stringify(sideRows));
      }
    });
    tx();
  }

  saveCollectionRun(manifest: CollectionRunManifest): void {
    this.getDb().prepare(`
      INSERT OR REPLACE INTO collection_runs (run_id, started_at, finished_at, status, manifest_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      manifest.runId,
      manifest.startedAt,
      manifest.finishedAt ?? null,
      manifest.status,
      JSON.stringify(manifest)
    );
  }

  updateCollectionRun(manifest: CollectionRunManifest): void {
    this.saveCollectionRun(manifest);
  }

  getCollectionRun(runId: string): CollectionRunManifest | null {
    const row = this.getDb().prepare(
      'SELECT manifest_json FROM collection_runs WHERE run_id = ?'
    ).get(runId) as { manifest_json: string } | undefined;
    return row ? JSON.parse(row.manifest_json) as CollectionRunManifest : null;
  }

  getLatestCollectionRun(): CollectionRunManifest | null {
    const row = this.getDb().prepare(
      'SELECT manifest_json FROM collection_runs ORDER BY id DESC LIMIT 1'
    ).get() as { manifest_json: string } | undefined;
    return row ? JSON.parse(row.manifest_json) as CollectionRunManifest : null;
  }

  listCollectionRuns(limit = 20): CollectionRunManifest[] {
    const rows = this.getDb().prepare(
      'SELECT manifest_json FROM collection_runs ORDER BY id DESC LIMIT ?'
    ).all(limit) as { manifest_json: string }[];
    return rows.map((r) => JSON.parse(r.manifest_json) as CollectionRunManifest);
  }

  getReportSnapshot(runId: string, side: 'ssp' | 'dsp'): ReportRow[] | null {
    const row = this.getDb().prepare(
      'SELECT snapshot_json FROM report_row_snapshots WHERE run_id = ? AND side = ? ORDER BY id DESC LIMIT 1'
    ).get(runId, side) as { snapshot_json: string } | undefined;
    return row ? JSON.parse(row.snapshot_json) as ReportRow[] : null;
  }

  appendReportRows(rows: ReportRow[]): void {
    const existing = this.getReportRows();
    const merged = new Map<string, ReportRow>();
    for (const r of [...existing, ...rows]) {
      const key = `${r.side}|${r.dimension}|${r.dimensionValue}|${r.publisher}|${r.site}`;
      merged.set(key, r);
    }
    this.saveReportRows(Array.from(merged.values()));
  }

  getReportRows(side?: 'ssp' | 'dsp'): ReportRow[] {
    const sql = side ? 'SELECT * FROM report_rows WHERE side = ?' : 'SELECT * FROM report_rows';
    const rows = side
      ? this.getDb().prepare(sql).all(side) as Record<string, unknown>[]
      : this.getDb().prepare(sql).all() as Record<string, unknown>[];
    return rows.map(mapDbToReportRow);
  }

  savePublisherHierarchy(publishers: PublisherStructure[]): void {
    const now = new Date().toISOString();
    const db = this.getDb();
    db.prepare('DELETE FROM publisher_hierarchy').run();
    const stmt = db.prepare(`
      INSERT INTO publisher_hierarchy (extracted_at, publisher_id, publisher_name, rtb_ep_count, hierarchy_json)
      VALUES (?, ?, ?, ?, ?)
    `);
    const tx = db.transaction((data: PublisherStructure[]) => {
      for (const p of data) {
        stmt.run(now, p.publisherId, p.publisherName, p.rtbEpCount, JSON.stringify(p));
      }
    });
    tx(publishers);
  }

  getPublisherHierarchy(): PublisherStructure[] {
    const rows = this.getDb().prepare('SELECT hierarchy_json FROM publisher_hierarchy').all() as { hierarchy_json: string }[];
    return rows.map((r) => JSON.parse(r.hierarchy_json) as PublisherStructure);
  }

  saveAdvertiserHierarchy(advertisers: AdvertiserStructure[]): void {
    const now = new Date().toISOString();
    const db = this.getDb();
    db.prepare('DELETE FROM advertiser_hierarchy').run();
    const stmt = db.prepare(`
      INSERT INTO advertiser_hierarchy (extracted_at, advertiser_id, advertiser_name, dsp_rtb_ep_count, hierarchy_json)
      VALUES (?, ?, ?, ?, ?)
    `);
    const tx = db.transaction((data: AdvertiserStructure[]) => {
      for (const a of data) {
        stmt.run(now, a.advertiserId, a.advertiserName, a.dspRtbEpCount, JSON.stringify(a));
      }
    });
    tx(advertisers);
  }

  getAdvertiserHierarchy(): AdvertiserStructure[] {
    try {
      const rows = this.getDb().prepare('SELECT hierarchy_json FROM advertiser_hierarchy').all() as { hierarchy_json: string }[];
      return rows.map((r) => JSON.parse(r.hierarchy_json) as AdvertiserStructure);
    } catch {
      return [];
    }
  }

  saveProfitScores(scores: EntityProfitScore[]): void {
    const now = new Date().toISOString();
    const db = this.getDb();
    db.prepare('DELETE FROM profit_scores').run();
    const stmt = db.prepare(`
      INSERT INTO profit_scores
        (computed_at, entity_type, entity_id, entity_name, requests, bids, impressions, revenue, profit, margin,
         bid_rate, fill_rate, win_rate, profit_per_request, profit_per_bid, profit_per_impression, exchange_profit_score, rank)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    const tx = db.transaction((data: EntityProfitScore[]) => {
      for (const s of data) {
        stmt.run(now, s.entityType, s.entityId, s.entityName, s.requests, s.bids, s.impressions, s.revenue, s.profit, s.margin,
          s.bidRate, s.fillRate, s.winRate, s.profitPerRequest, s.profitPerBid, s.profitPerImpression, s.exchangeProfitScore, s.rank);
      }
    });
    tx(scores);
  }

  getProfitScores(entityType?: string): EntityProfitScore[] {
    const sql = entityType
      ? 'SELECT * FROM profit_scores WHERE entity_type = ? ORDER BY rank ASC'
      : 'SELECT * FROM profit_scores ORDER BY rank ASC';
    const rows = entityType
      ? this.getDb().prepare(sql).all(entityType) as Record<string, unknown>[]
      : this.getDb().prepare(sql).all() as Record<string, unknown>[];
    return rows.map(mapDbToProfitScore);
  }

  saveYieldAnalysis(analysis: YieldAnalysisResult): void {
    this.getDb().prepare('INSERT INTO yield_analyses (analyzed_at, result_json) VALUES (?, ?)').run(
      analysis.analyzedAt, JSON.stringify(analysis)
    );
  }

  getLatestYieldAnalysis(): YieldAnalysisResult | null {
    try {
      const row = this.getDb().prepare('SELECT result_json FROM yield_analyses ORDER BY id DESC LIMIT 1').get() as { result_json: string } | undefined;
      return row ? JSON.parse(row.result_json) as YieldAnalysisResult : null;
    } catch {
      return null;
    }
  }

  saveDiscoveryResult(result: DiscoveryResult): void {
    this.getDb().prepare('INSERT INTO discovery_runs (captured_at, total_requests, identified_urls, result_json) VALUES (?,?,?,?)').run(
      result.capturedAt, result.totalRequests, JSON.stringify(result.identifiedReportUrls), JSON.stringify(result)
    );
    this.saveNetworkCaptures(result.allCaptures);
  }

  getLatestDiscovery(): DiscoveryResult | null {
    const row = this.getDb().prepare('SELECT result_json FROM discovery_runs ORDER BY id DESC LIMIT 1').get() as { result_json: string } | undefined;
    return row ? JSON.parse(row.result_json) as DiscoveryResult : null;
  }

  upsertActionTracking(
    hash: string,
    text: string,
    status: string,
    notes?: string
  ): TrackedAction {
    const now = new Date().toISOString();
    this.getDb().prepare(`
      INSERT INTO action_tracking (suggestion_hash, suggestion_text, status, notes, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(suggestion_hash) DO UPDATE SET status = excluded.status, notes = excluded.notes, updated_at = excluded.updated_at
    `).run(hash, text, status, notes ?? null, now);
    return { id: hash, suggestionHash: hash, suggestionText: text, status: status as ActionStatus, updatedAt: now, notes };
  }

  getActionStatus(hash: string): ActionStatus {
    const row = this.getDb().prepare(
      'SELECT status FROM action_tracking WHERE suggestion_hash = ?'
    ).get(hash) as { status: string } | undefined;
    return (row?.status as ActionStatus) ?? 'open';
  }

  getAllActionTracking(): TrackedAction[] {
    const rows = this.getDb().prepare(
      'SELECT * FROM action_tracking ORDER BY updated_at DESC'
    ).all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.suggestion_hash),
      suggestionHash: String(r.suggestion_hash),
      suggestionText: String(r.suggestion_text),
      status: r.status as 'open' | 'done' | 'snoozed' | 'applied',
      updatedAt: String(r.updated_at),
      notes: r.notes ? String(r.notes) : undefined,
    }));
  }

  getLastRefresh(): string | null {
    const row = this.getDb().prepare('SELECT MAX(extracted_at) as ts FROM report_rows').get() as { ts: string | null } | undefined;
    return row?.ts ?? null;
  }

  /** Legacy compat */
  getSspReports(): ReportRow[] { return this.getReportRows('ssp'); }
  getPublishers(): PublisherStructure[] { return this.getPublisherHierarchy(); }
  getRtbEndpoints() {
    return this.getPublisherHierarchy().flatMap((p) => p.rtbEndpoints);
  }
}

function mapDbToReportRow(r: Record<string, unknown>): ReportRow {
  let provenance: RowProvenance | undefined;
  try {
    const raw = r.provenance_json;
    if (raw && typeof raw === 'string' && raw !== '{}') {
      provenance = JSON.parse(raw) as RowProvenance;
    }
  } catch { /* ignore */ }

  let rawData: Record<string, unknown> | undefined;
  try {
    const raw = r.raw_json;
    if (raw && typeof raw === 'string' && raw !== '{}') {
      rawData = JSON.parse(raw) as Record<string, unknown>;
    }
  } catch { /* ignore */ }

  return {
    side: r.side as 'ssp' | 'dsp',
    dimension: String(r.dimension ?? ''),
    dimensionValue: String(r.dimension_value ?? ''),
    date: String(r.date ?? ''),
    publisher: String(r.publisher ?? ''),
    rtbEp: String(r.rtb_ep ?? ''),
    dsp: String(r.dsp ?? ''),
    dspEndpoint: String(r.dsp_endpoint ?? ''),
    country: String(r.country ?? ''),
    browser: String(r.browser ?? ''),
    os: String(r.os ?? ''),
    deviceType: String(r.device_type ?? ''),
    site: String(r.site ?? ''),
    appBundle: String(r.app_bundle ?? ''),
    adType: String(r.ad_type ?? ''),
    size: String(r.size ?? ''),
    metrics: {
      requests: Number(r.requests ?? 0), bids: Number(r.bids ?? 0), bidRate: Number(r.bid_rate ?? 0),
      wins: Number(r.wins ?? 0), winRate: Number(r.win_rate ?? 0), impressions: Number(r.impressions ?? 0),
      revenue: Number(r.revenue ?? 0), profit: Number(r.profit ?? 0), margin: Number(r.margin ?? 0),
      fillRate: Number(r.fill_rate ?? 0), ecpm: Number(r.ecpm ?? 0),
    },
    raw: rawData,
    provenance,
  };
}

function mapDbToProfitScore(r: Record<string, unknown>): EntityProfitScore {
  return {
    entityType: r.entity_type as EntityProfitScore['entityType'],
    entityId: String(r.entity_id ?? ''),
    entityName: String(r.entity_name ?? ''),
    requests: Number(r.requests ?? 0), bids: Number(r.bids ?? 0), impressions: Number(r.impressions ?? 0),
    revenue: Number(r.revenue ?? 0), profit: Number(r.profit ?? 0), margin: Number(r.margin ?? 0),
    bidRate: Number(r.bid_rate ?? 0), fillRate: Number(r.fill_rate ?? 0), winRate: Number(r.win_rate ?? 0),
    profitPerRequest: Number(r.profit_per_request ?? 0), profitPerBid: Number(r.profit_per_bid ?? 0),
    profitPerImpression: Number(r.profit_per_impression ?? 0),
    exchangeProfitScore: Number(r.exchange_profit_score ?? 0), rank: Number(r.rank ?? 0),
  };
}

export const database = new DatabaseService();
