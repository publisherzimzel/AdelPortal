import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';
import { database } from './database.js';
import { withRetry } from './retry.js';

export interface CopilotStep {
  title: string;
  detail: string;
  whereInAdelion?: string;
}

export interface CopilotResponse {
  summary: string;
  steps: CopilotStep[];
  priority: 'high' | 'medium' | 'low';
  relatedTabs: string[];
  source: 'playbook' | 'claude';
}

interface Playbook {
  match: RegExp[];
  priority: CopilotResponse['priority'];
  relatedTabs: string[];
  build: (text: string) => Omit<CopilotResponse, 'source'>;
}

const PLAYBOOKS: Playbook[] = [
  {
    match: [/ssp.*data collection/i, /capture bid request/i, /auction metric/i, /blind to.*funnel/i, /requests.*zero/i, /ssp.*metric/i, /ssp.*broken/i, /ssp.*pipeline/i],
    priority: 'high',
    relatedTabs: ['overview', 'publishers'],
    build: () => ({
      summary: 'Your SSP reports are missing request/bid funnel metrics. Fix report collection before tactical optimization.',
      steps: [
        {
          title: 'Open Reports with full columns',
          detail: 'In Adelion go to Reports → By SSP. Open the column picker ("Showing X out of Y columns") and enable: Date, Publisher, RTB EP, Site, Browser, Country, Requests, Bids, Bid Rate, Wins, Impressions, Revenue, Profit.',
          whereInAdelion: 'Reports → By SSP → column picker → Apply',
        },
        {
          title: 'Set the correct date range',
          detail: 'Use Last Week or a custom range that matches your review period. Click Apply and confirm the table shows non-zero Requests and Bids for top publishers.',
          whereInAdelion: 'Reports → By SSP → date picker → Apply',
        },
        {
          title: 'Re-run AdelProject collection',
          detail: 'In AdelProject dashboard click Collect & Analyze. This runs Playwright against Adelion, selects columns, captures network JSON, and stores rows in SQLite.',
          whereInAdelion: 'AdelProject → Collect & Analyze',
        },
        {
          title: 'Validate SSP row quality',
          detail: 'Check /health for SSP row count (target 50+ with dimensions). Open Yield Overview — Exchange Profit and publisher rankings should show requests/bids, not only revenue with zeros.',
          whereInAdelion: 'AdelProject → Yield Overview',
        },
        {
          title: 'If still zero requests — run discovery',
          detail: 'POST /discover or check network_captures in DB to find the actual Adelion API field names for requests/bids. Update parsers.ts COLUMN_MAP if JSON keys differ from expectations.',
          whereInAdelion: 'AdelProject API → /discover',
        },
        {
          title: 'Confirm before CEO review',
          detail: 'Do not present publisher blocking or bidfloor changes until SSP requests/bids populate. DSP-only insights are interim; SSP is source of truth for supply-side funnel.',
        },
      ],
      priority: 'high',
      relatedTabs: ['overview', 'publishers'],
    }),
  },
  {
    match: [/dsp.*low participation/i, /remove from underperforming/i, /zero bids/i, /disconnect/i, /dsp.*\d{4,}/i],
    priority: 'high',
    relatedTabs: ['dsp', 'demand'],
    build: (text) => ({
      summary: 'A demand partner is receiving traffic but not bidding effectively. Clean up DSP connections on weak endpoints.',
      steps: [
        {
          title: 'Identify the DSP and endpoint',
          detail: `From your pasted item: "${text.slice(0, 120)}..." — note the DSP ID or EP name and request volume.`,
          whereInAdelion: 'Reports → By DSP',
        },
        {
          title: 'Open the advertiser DSP RTB EP',
          detail: 'Navigate Demand Side → Advertisers → select advertiser → DSP RTB EPs → click edit (pencil) on the affected endpoint.',
          whereInAdelion: 'Demand Side → Advertisers → DSP RTB EPs',
        },
        {
          title: 'Review Demand Filters & connections',
          detail: 'Check which DSPs are connected. Remove DSPs with zero or near-zero bid rate from this EP. Verify URL, seat ID, and format (banner/video/CTV) match.',
          whereInAdelion: 'DSP RTB EP → Demand Filters (Step 4)',
        },
        {
          title: 'Tighten Targeting if keeping the DSP',
          detail: 'On Step 6 Targeting, restrict countries/browsers/devices to segments that actually bid in reports before fully disconnecting.',
          whereInAdelion: 'DSP RTB EP → Targeting (Step 6)',
        },
        {
          title: 'Monitor 48–72 hours',
          detail: 'Re-run Collect & Analyze and compare bid rate on that EP in DSP Optimization tab.',
          whereInAdelion: 'AdelProject → DSP Optimization',
        },
      ],
      priority: 'high',
      relatedTabs: ['dsp', 'demand'],
    }),
  },
  {
    match: [/throttle/i, /rtb ep/i, /bid rate/i, /demand routing/i],
    priority: 'high',
    relatedTabs: ['rtb', 'sites'],
    build: () => ({
      summary: 'A supply RTB endpoint has high requests but critically low bids. Reduce waste or fix demand routing.',
      steps: [
        {
          title: 'Locate the RTB EP in Adelion',
          detail: 'Supply Side → Publishers → [Publisher] → RTB EPs. Find the endpoint name from your analysis (e.g. Adscholar_IA_Banner_...).',
          whereInAdelion: 'Supply Side → Publishers → RTB EPs',
        },
        {
          title: 'Check DSP connections on this EP',
          detail: 'Open the EP and verify connected DSPs are active and bidding. Remove zero-bid DSPs listed in DSP Optimization.',
          whereInAdelion: 'Publisher → RTB EP → DSP connections',
        },
        {
          title: 'Throttle or pause if urgent',
          detail: 'Reduce daily caps in Limits (Step 2) or deactivate the EP temporarily until bid rate improves above 1–5%.',
          whereInAdelion: 'RTB EP → Limits (Step 2)',
        },
        {
          title: 'Review bidfloor',
          detail: 'If bid rate is low but not zero, floor may be too high — test a 10–15% decrease and watch bids for 48h.',
          whereInAdelion: 'RTB EP → Limits / bidfloor',
        },
        {
          title: 'Re-analyze after changes',
          detail: 'Click Collect & Analyze in AdelProject to confirm request/bid metrics improved on this EP.',
        },
      ],
      priority: 'high',
      relatedTabs: ['rtb', 'sites'],
    }),
  },
  {
    match: [/block site/i, /site.*zero bid/i, /supply filter/i, /website/i, /domain/i],
    priority: 'medium',
    relatedTabs: ['sites', 'browsers'],
    build: () => ({
      summary: 'Block or restrict low-value sites that generate impressions/requests without monetization.',
      steps: [
        {
          title: 'Confirm site in reports',
          detail: 'Reports → By SSP or By DSP with Site column enabled. Verify requests/impressions and $0 revenue for the domain.',
          whereInAdelion: 'Reports → enable Site column → Apply',
        },
        {
          title: 'Supply side block (publisher)',
          detail: 'Use Site Blocking tab in AdelProject per publisher, or in Adelion: Supply Side → RTB EP → Supply Filters (Step 3) → add domain to block list.',
          whereInAdelion: 'Supply Side → RTB EP → Supply Filters',
        },
        {
          title: 'Demand side block (per DSP EP)',
          detail: 'For demand-partner-specific blocks: Demand Side → Advertisers → DSP RTB EPs → Supply Filters (Step 3) → block site for that partner only.',
          whereInAdelion: 'Demand Side → DSP RTB EP → Supply Filters',
        },
        {
          title: 'Verify impact',
          detail: 'After 24–48h, re-run reports — site should drop from high-impression zero-revenue list.',
        },
      ],
      priority: 'medium',
      relatedTabs: ['sites', 'browsers'],
    }),
  },
  {
    match: [/block browser/i, /browser.*bid rate/i],
    priority: 'medium',
    relatedTabs: ['browsers', 'demand'],
    build: () => ({
      summary: 'Exclude browsers that receive traffic but rarely get bids.',
      steps: [
        {
          title: 'Find browser in report',
          detail: 'Reports → By SSP/DSP with Browser column. Note browser name and bid rate.',
          whereInAdelion: 'Reports → Browser column',
        },
        {
          title: 'Apply on demand EP Targeting',
          detail: 'Demand Side → Advertisers → DSP RTB EPs → edit endpoint → Targeting (Step 6) → Browsers → remove or exclude the low-performing browser.',
          whereInAdelion: 'Targeting (Step 6) → Browsers',
        },
        {
          title: 'Save and Apply',
          detail: 'Click Save on the EP. Wait for traffic to rebalance, then Collect & Analyze.',
        },
      ],
      priority: 'medium',
      relatedTabs: ['browsers', 'demand'],
    }),
  },
  {
    match: [/block country/i, /country.*revenue/i, /geo/i],
    priority: 'medium',
    relatedTabs: ['countries', 'demand'],
    build: () => ({
      summary: 'Restrict geos that send volume but do not monetize.',
      steps: [
        {
          title: 'Validate country performance',
          detail: 'Reports → By SSP/DSP with Country column. Confirm $0 revenue or negative profit on the geo.',
        },
        {
          title: 'Update Targeting',
          detail: 'Demand Side → DSP RTB EP → Targeting (Step 6) → Countries → remove underperforming countries from the allow list.',
          whereInAdelion: 'Targeting → Countries',
        },
        {
          title: 'Consider supply-side geo caps',
          detail: 'If issue is supply-wide, also check publisher RTB EP geo settings on supply side.',
        },
      ],
      priority: 'medium',
      relatedTabs: ['countries', 'demand'],
    }),
  },
  {
    match: [/merge/i, /consolidat/i, /8\+ rtb/i, /too many.*ep/i],
    priority: 'medium',
    relatedTabs: ['rtb'],
    build: () => ({
      summary: 'Too many RTB endpoints split bid density. Consolidate similar EPs.',
      steps: [
        {
          title: 'List publisher EPs',
          detail: 'Supply Side → Publishers → [Publisher] → RTB EPs. Group by format (Banner Web, IA, CTV).',
        },
        {
          title: 'Pick keeper EP per format',
          detail: 'Use AdelProject RTB EP Optimization — keep highest bid rate / revenue EP per format.',
        },
        {
          title: 'Migrate DSP connections',
          detail: 'Move DSP connections from duplicate EPs to the keeper. Match bidfloors and targeting.',
        },
        {
          title: 'Deactivate duplicates',
          detail: 'Deactivate redundant EPs after 48h parallel run confirms no revenue loss.',
        },
      ],
      priority: 'medium',
      relatedTabs: ['rtb'],
    }),
  },
  {
    match: [/bidfloor/i, /floor price/i, /increase.*bid/i, /decrease.*bid/i],
    priority: 'medium',
    relatedTabs: ['bidfloor'],
    build: () => ({
      summary: 'Adjust bidfloor to improve bid rate or revenue per impression.',
      steps: [
        {
          title: 'Open EP Limits',
          detail: 'Supply Side → Publishers → RTB EPs → edit → Limits (Step 2).',
          whereInAdelion: 'RTB EP → Limits (Step 2)',
        },
        {
          title: 'Apply suggested change',
          detail: 'If bid rate is very low, decrease floor 10–15%. If win rate is high but revenue low, increase floor 5–10%.',
        },
        {
          title: 'Monitor 48–72 hours',
          detail: 'Track bids, wins, revenue in Reports. Revert if bid rate collapses.',
        },
      ],
      priority: 'medium',
      relatedTabs: ['bidfloor'],
    }),
  },
  {
    match: [/scale/i, /growth/i, /top performer/i, /high margin/i, /increase.*exposure/i],
    priority: 'low',
    relatedTabs: ['growth', 'publishers'],
    build: () => ({
      summary: 'This segment performs well — safely increase exposure.',
      steps: [
        {
          title: 'Confirm metrics in reports',
          detail: 'Verify revenue, margin, and bid rate over Last Week before scaling.',
        },
        {
          title: 'Increase caps',
          detail: 'Supply Side → RTB EP → Limits — raise daily/hourly caps on the winning EP.',
        },
        {
          title: 'Expand DSP exposure',
          detail: 'Add high-performing DSPs to this EP or increase their priority in routing.',
        },
        {
          title: 'Optional bidfloor test',
          detail: 'Test small floor increase (+5%) if win rate is very high — capture more revenue per impression.',
        },
      ],
      priority: 'low',
      relatedTabs: ['growth', 'publishers'],
    }),
  },
];

function matchPlaybook(text: string): Playbook | null {
  for (const pb of PLAYBOOKS) {
    if (pb.match.some((re) => re.test(text))) return pb;
  }
  return null;
}

function buildContextSnippet(): string {
  const analysis = database.getLatestYieldAnalysis();
  const ssp = database.getReportRows('ssp').length;
  const dsp = database.getReportRows('dsp').length;
  if (!analysis) return `Current data: ${ssp} SSP rows, ${dsp} DSP rows. No analysis yet.`;
  return [
    `SSP rows: ${ssp}, DSP rows: ${dsp}`,
    `Exchange score: ${analysis.exchangeProfitScore}`,
    `Immediate actions: ${analysis.grouped.immediateActions.length}`,
    `Top insight: ${analysis.grouped.immediateActions[0] ?? analysis.claudeSummary.slice(0, 200)}`,
  ].join('\n');
}

async function askClaude(userMessage: string): Promise<CopilotResponse> {
  const client = new Anthropic({ apiKey: config.claude.apiKey });
  const context = buildContextSnippet();

  const response = await client.messages.create({
    model: config.claude.model,
    max_tokens: 2048,
    system: `You are Aden — AdelProject's CRM-style AdOps assistant for Adelion ad exchange operators.

When the user pastes an analysis recommendation or issue, respond with actionable steps specific to Adelion dashboard navigation.

Platform structure:
- Supply Side: Publishers, RTB EPs (supply endpoints)
- Demand Side: Advertisers, DSP RTB EPs (demand endpoints with Targeting Step 6, Supply Filters Step 3)
- Reports: By SSP / By DSP with custom columns and date picker

Return JSON only:
{
  "summary": "one sentence",
  "priority": "high|medium|low",
  "relatedTabs": ["overview","dsp",etc],
  "steps": [
    { "title": "short title", "detail": "what to do", "whereInAdelion": "navigation path" }
  ]
}

Be specific, numbered implicitly in steps array, 4-8 steps max. Use Adelion UI paths.`,
    messages: [{
      role: 'user',
      content: `Current AdelProject context:\n${context}\n\nUser pasted this from analysis:\n"""\n${userMessage}\n"""\n\nGive step-by-step instructions to achieve/fix this.`,
    }],
  });

  const text = response.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') throw new Error('No response');
  const match = text.text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('No JSON');
  const parsed = JSON.parse(match[0]) as CopilotResponse;
  return { ...parsed, source: 'claude' };
}

export class AdOpsCopilot {
  async chat(userMessage: string): Promise<CopilotResponse> {
    const trimmed = userMessage.trim();
    if (!trimmed) {
      return {
        summary: 'Paste an analysis line or recommendation and I will give you step-by-step instructions.',
        steps: [{
          title: 'How to use',
          detail: 'Copy any item from Immediate Actions, Revenue Opportunities, DSP Optimization, etc. and paste it here.',
        }],
        priority: 'low',
        relatedTabs: ['overview'],
        source: 'playbook',
      };
    }

    const playbook = matchPlaybook(trimmed);
    if (playbook) {
      const built = playbook.build(trimmed);
      return { ...built, source: 'playbook' };
    }

    if (config.claude.apiKey) {
      try {
        return await withRetry(() => askClaude(trimmed), { maxRetries: 2, delayMs: 2000 });
      } catch (error) {
        console.warn(`Copilot Claude failed: ${error instanceof Error ? error.message : error}`);
      }
    }

    return {
      summary: 'I could not match a specific playbook. Here is a general AdOps workflow for any recommendation.',
      priority: 'medium',
      relatedTabs: ['overview'],
      source: 'playbook',
      steps: [
        {
          title: 'Understand the metric',
          detail: `Re-read your pasted item: "${trimmed.slice(0, 150)}..." — identify entity (publisher, RTB EP, DSP, site, browser, country) and the failing metric (requests, bids, revenue, margin).`,
        },
        {
          title: 'Verify in Adelion Reports',
          detail: 'Reports → By SSP or By DSP → enable relevant columns → set date range → Apply. Confirm the issue in raw data.',
          whereInAdelion: 'Reports → By SSP / By DSP',
        },
        {
          title: 'Decide supply vs demand action',
          detail: 'Supply issues (publisher/RTB EP) → Supply Side. Demand issues (DSP not bidding) → Demand Side → DSP RTB EPs.',
        },
        {
          title: 'Apply the change',
          detail: 'Blocking → Supply Filters or Targeting. Low bids → check DSP connections or lower bidfloor. Zero bids → disconnect DSP.',
        },
        {
          title: 'Re-run AdelProject analysis',
          detail: 'Click Collect & Analyze to verify the recommendation is resolved in the next report cycle.',
          whereInAdelion: 'AdelProject → Collect & Analyze',
        },
      ],
    };
  }
}

export const adOpsCopilot = new AdOpsCopilot();
