import Anthropic from '@anthropic-ai/sdk';
import { ReportRow, PublisherStructure, AdvertiserStructure, YieldAnalysisResult } from '../types/index.js';
import { config } from '../services/config.js';
import { withRetry } from '../services/retry.js';
import { yieldOptimizationEngine } from './yield-engine.js';
import { computeAllProfitScores } from './profit.js';
import { database } from '../services/database.js';
import { dspRegistry } from '../services/dsp-registry.js';
import { reconcileReportData } from './reconciliation.js';
import { collectionRun } from '../services/collection-run.js';
import { compareWithPreviousRun } from './snapshot-diff.js';

const SYSTEM_PROMPT = `You are an Ad Exchange Yield Optimization Expert and Senior AdTech Operations Engineer.

Analyze SSP and DSP report data. Publisher metadata is structure only — ALL recommendations must be based on report performance metrics.

Maximize: Revenue, Gross Profit, Margin, Fill Rate, Bid Density, Win Rate.

Return JSON only:
{
  "score": 0,
  "issues": ["string"],
  "opportunities": ["string"],
  "recommendations": ["string"],
  "summary": "string"
}`;

export class AdOpsAnalysisEngine {
  async runFullAnalysis(
    sspRows: ReportRow[],
    dspRows: ReportRow[],
    hierarchy: PublisherStructure[],
    advertisers: AdvertiserStructure[] = [],
    runId?: string
  ): Promise<YieldAnalysisResult> {
    dspRegistry.build(advertisers, dspRows);
    const enrichedDsp = dspRegistry.enrichRows(dspRows);
    const effectiveRunId = runId ?? collectionRun.getRunId() ?? `analysis_${Date.now()}`;
    const manifest = collectionRun.getManifest() ?? undefined;
    const reconciliation = reconcileReportData(effectiveRunId, sspRows, enrichedDsp, manifest ?? undefined);
    const runComparison = compareWithPreviousRun(effectiveRunId) ?? undefined;
    const result = yieldOptimizationEngine.analyze(
      sspRows, enrichedDsp, hierarchy, advertisers, reconciliation, effectiveRunId, runComparison
    );

    const allScores = computeAllProfitScores(sspRows, dspRows, hierarchy);
    const flatScores = [
      ...allScores.publishers, ...allScores.rtbEps, ...allScores.dsps,
      ...allScores.countries, ...allScores.sites, ...allScores.browsers, ...allScores.devices,
    ];
    database.saveProfitScores(flatScores);

    if (config.claude.apiKey && (sspRows.length > 0 || dspRows.length > 0)) {
      try {
        const claude = await this.callClaude(sspRows, dspRows, result);
        result.claudeSummary = claude.summary;
        result.exchangeProfitScore = Math.round((result.exchangeProfitScore + claude.score) / 2);
        result.grouped.immediateActions.push(...claude.recommendations.filter((r) => /block|pause|disable|remove/i.test(r)));
        result.grouped.growthOpportunities.push(...claude.opportunities);
      } catch (error) {
        console.warn(`Claude analysis failed: ${error instanceof Error ? error.message : error}`);
      }
    }

    database.saveYieldAnalysis(result);
    return result;
  }

  private async callClaude(
    sspRows: ReportRow[],
    dspRows: ReportRow[],
    preliminary: YieldAnalysisResult
  ): Promise<{ score: number; issues: string[]; opportunities: string[]; recommendations: string[]; summary: string }> {
    return withRetry(async () => {
      const client = new Anthropic({ apiKey: config.claude.apiKey });
      const payload = {
        ssp_sample: sspRows.slice(0, 80),
        dsp_sample: dspRows.slice(0, 80),
        ssp_count: sspRows.length,
        dsp_count: dspRows.length,
        preliminary_analysis: {
          site_blocking: preliminary.siteBlocking.slice(0, 10),
          browser_blocking: preliminary.browserBlocking.slice(0, 10),
          country_blocking: preliminary.countryBlocking.slice(0, 10),
          top_publishers: preliminary.publisherRankings.top.slice(0, 5),
          worst_publishers: preliminary.publisherRankings.worst.slice(0, 5),
          bidfloor_actions: preliminary.grouped.bidfloorActions.slice(0, 10),
        },
      };

      const response = await client.messages.create({
        model: config.claude.model,
        max_tokens: 4096,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: `Analyze:\n${JSON.stringify(payload, null, 2)}` }],
      });

      const text = response.content.find((b) => b.type === 'text');
      if (!text || text.type !== 'text') throw new Error('No Claude response');
      const match = text.text.match(/\{[\s\S]*\}/);
      if (!match) throw new Error('No JSON in response');
      const parsed = JSON.parse(match[0]) as Record<string, unknown>;

      return {
        score: Math.max(0, Math.min(100, Number(parsed.score ?? 50))),
        issues: toArr(parsed.issues),
        opportunities: toArr(parsed.opportunities),
        recommendations: toArr(parsed.recommendations),
        summary: String(parsed.summary ?? ''),
      };
    }, { maxRetries: 2, delayMs: 3000 });
  }
}

function toArr(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string') return [v];
  return [];
}

export const adOpsAnalysisEngine = new AdOpsAnalysisEngine();
