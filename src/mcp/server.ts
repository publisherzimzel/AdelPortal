import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { browserManager } from '../playwright/browser.js';
import { dashboardDiscovery } from '../playwright/discovery.js';
import { reportCollector } from '../playwright/report-collector.js';
import { supplyHierarchyExtractor } from '../playwright/hierarchy.js';
import { adOpsAnalysisEngine } from '../analysis/engine.js';
import { database } from '../services/database.js';
import { refreshService } from '../services/refresh.js';
import { compareRunSnapshots } from '../analysis/snapshot-diff.js';
import { buildAuditPack } from '../services/export.js';

export function createMcpServer(): McpServer {
  const server = new McpServer({ name: 'AdelProject', version: '4.0.0' });

  server.tool('login_adelion', 'Login to Adelion ad exchange via Playwright.', {}, async () => {
    try {
      await browserManager.initialize();
      const success = await browserManager.login();
      return { content: [{ type: 'text' as const, text: JSON.stringify({ success }) }] };
    } catch (e) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: String(e) }) }], isError: true };
    }
  });

  server.tool('discover_dashboard_data_sources', 'Capture XHR/fetch/GraphQL after navigating Reports, Publishers, RTB EPs.', {}, async () => {
    try {
      const r = await dashboardDiscovery.discoverDashboardDataSources();
      return { content: [{ type: 'text' as const, text: JSON.stringify({ total: r.totalRequests, reportUrls: r.identifiedReportUrls, samples: r.reportDataSources.slice(0, 15) }) }] };
    } catch (e) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: String(e) }) }], isError: true };
    }
  });

  server.tool('get_ssp_report', 'Collect Reports->By SSP across all dimensions via network interception.', {}, async () => {
    try {
      const rows = await reportCollector.collectSspReports();
      return { content: [{ type: 'text' as const, text: JSON.stringify({ count: rows.length, rows: rows.slice(0, 50) }) }] };
    } catch (e) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: String(e) }) }], isError: true };
    }
  });

  server.tool('get_dsp_report', 'Collect or return cached DSP (demand) report rows.', {}, async () => {
    try {
      const rows = database.getReportRows('dsp').length > 0
        ? database.getReportRows('dsp')
        : (await reportCollector.collectAllReports()).dsp;
      return { content: [{ type: 'text' as const, text: JSON.stringify({ count: rows.length, rows: rows.slice(0, 50) }) }] };
    } catch (e) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: String(e) }) }], isError: true };
    }
  });

  server.tool('get_campaigns', 'Alias for get_ssp_report — returns SSP report data (performance source of truth).', {}, async () => {
    const rows = database.getReportRows('ssp').length > 0 ? database.getReportRows('ssp') : await reportCollector.collectSspReports();
    return { content: [{ type: 'text' as const, text: JSON.stringify({ count: rows.length, rows: rows.slice(0, 50) }) }] };
  });

  server.tool('get_publishers', 'Extract publisher hierarchy: Publisher -> RTB EP -> DSP connections (structure only).', {}, async () => {
    try {
      const pubs = await supplyHierarchyExtractor.extractPublisherHierarchy();
      return { content: [{ type: 'text' as const, text: JSON.stringify({ count: pubs.length, publishers: pubs }) }] };
    } catch (e) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: String(e) }) }], isError: true };
    }
  });

  server.tool('get_rtb_endpoints', 'Extract RTB EPs from publisher/{id}/ssp-rtb-endpoints pages.', {}, async () => {
    const hierarchy = await supplyHierarchyExtractor.extractPublisherHierarchy();
    const endpoints = hierarchy.flatMap((p) => p.rtbEndpoints);
    return { content: [{ type: 'text' as const, text: JSON.stringify({ count: endpoints.length, endpoints }) }] };
  });

  server.tool('analyze_yield', 'Run yield optimization engine on stored report data.', {}, async () => {
    try {
      const analysis = await adOpsAnalysisEngine.runFullAnalysis(
        database.getReportRows('ssp'), database.getReportRows('dsp'),
        database.getPublisherHierarchy(), database.getAdvertiserHierarchy()
      );
      return { content: [{ type: 'text' as const, text: JSON.stringify(analysis) }] };
    } catch (e) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: String(e) }) }], isError: true };
    }
  });

  server.tool('analyze_campaign', 'Alias for analyze_yield.', {}, async () => {
    try {
      const analysis = await adOpsAnalysisEngine.runFullAnalysis(
        database.getReportRows('ssp'), database.getReportRows('dsp'),
        database.getPublisherHierarchy(), database.getAdvertiserHierarchy()
      );
      return { content: [{ type: 'text' as const, text: JSON.stringify(analysis) }] };
    } catch (e) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: String(e) }) }], isError: true };
    }
  });

  server.tool('refresh_all', 'Full AdOps pipeline: collect reports, hierarchy, yield analysis.', {}, async () => {
    try {
      await refreshService.refreshAll();
      return { content: [{ type: 'text' as const, text: JSON.stringify(database.getLatestYieldAnalysis()) }] };
    } catch (e) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: String(e) }) }], isError: true };
    }
  });

  server.tool('analyze_all_campaigns', 'Alias for refresh_all.', {}, async () => {
    try {
      await refreshService.refreshAll();
      return { content: [{ type: 'text' as const, text: JSON.stringify(database.getLatestYieldAnalysis()) }] };
    } catch (e) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: String(e) }) }], isError: true };
    }
  });

  server.tool('compare_runs', 'Compare two collection runs by run ID.', {
    runA: z.string(),
    runB: z.string(),
  }, async ({ runA, runB }) => {
    const comparison = compareRunSnapshots(runA, runB);
    if (!comparison) {
      return { content: [{ type: 'text' as const, text: JSON.stringify({ error: 'Snapshots not found' }) }], isError: true };
    }
    return { content: [{ type: 'text' as const, text: JSON.stringify(comparison) }] };
  });

  server.tool('get_audit_pack', 'Export audit pack JSON for a run (latest if omitted).', {
    runId: z.string().optional(),
  }, async ({ runId }) => {
    return { content: [{ type: 'text' as const, text: JSON.stringify(buildAuditPack(runId)) }] };
  });

  server.tool('get_top_performers', 'Top publishers by exchange profit score (from report data).', { limit: z.number().optional() }, async ({ limit }) => {
    const scores = database.getProfitScores('publisher').slice(0, limit ?? 10);
    return { content: [{ type: 'text' as const, text: JSON.stringify({ performers: scores }) }] };
  });

  server.tool('get_worst_performers', 'Worst publishers by exchange profit score (from report data).', { limit: z.number().optional() }, async ({ limit }) => {
    const scores = [...database.getProfitScores('publisher')].sort((a, b) => a.exchangeProfitScore - b.exchangeProfitScore).slice(0, limit ?? 10);
    return { content: [{ type: 'text' as const, text: JSON.stringify({ performers: scores }) }] };
  });

  return server;
}

export async function startMcpServer(): Promise<void> {
  database.initialize();
  const server = createMcpServer();
  await server.connect(new StdioServerTransport());
  console.error('AdelProject AdOps MCP running on stdio');
}
