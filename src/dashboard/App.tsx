import React, { useState, useEffect, useCallback, useRef } from 'react';
import AdOpsChat from './AdOpsChat';
import {
  explainSuggestion,
  explainBlockAction,
  explainDemandAction,
  explainDemandPartnerSiteBlock,
  type SuggestionExplanation,
} from '../analysis/suggestion-meanings.js';

interface BlockSuggestion {
  item: string;
  itemType: 'site' | 'rtb_ep';
  action: 'block' | 'throttle' | 'review';
  requests: number;
  bids: number;
  bidRate: number;
  detail: string;
}

interface PublisherBlockList {
  publisherId: string;
  publisherName: string;
  rtbEpCount: number;
  blocks: BlockSuggestion[];
  totalWastedRequests: number;
}

interface DataQuality {
  score: number;
  level: 'good' | 'fair' | 'poor';
  auditGrade: 'pass' | 'warn' | 'fail';
  readyForCeoReview: boolean;
  issues: string[];
  metrics: Record<string, number>;
}

interface ReconciliationCheck {
  name: string;
  passed: boolean;
  severity: string;
  detail: string;
}

interface ReconciliationReport {
  runId: string;
  passed: boolean;
  auditGrade: 'pass' | 'warn' | 'fail';
  avgRowConfidence: number;
  lowConfidenceRows: number;
  networkRowCount: number;
  domRowCount: number;
  checks: ReconciliationCheck[];
}

interface CollectionStep {
  phase: string;
  step: string;
  status: string;
  rowCount: number;
  durationMs: number;
  source?: string;
  error?: string;
}

interface CollectionRun {
  runId: string;
  startedAt: string;
  finishedAt?: string;
  status: string;
  datePreset?: string;
  steps: CollectionStep[];
  totals: Record<string, number>;
}

function formatRunStatus(status: string): { label: string; hint: string } {
  if (status === 'completed') return { label: 'Completed', hint: 'Full collect & analyze finished' };
  if (status === 'failed') return { label: 'Failed', hint: 'Run stopped early — data may be incomplete' };
  if (status === 'running') return { label: 'In progress', hint: 'Still collecting — not safe to compare yet' };
  return { label: status, hint: '' };
}

/** Human-readable label for a collection run in compare dropdowns */
function formatRunDropdownLabel(run: CollectionRun, index: number): string {
  const when = new Date(run.startedAt);
  const whenStr = Number.isNaN(when.getTime())
    ? run.startedAt?.slice(0, 16) ?? 'Unknown time'
    : when.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const preset = run.datePreset ?? 'Last Week';
  const ssp = run.totals?.sspRows ?? 0;
  const dsp = run.totals?.dspRows ?? 0;
  const { label: statusLabel } = formatRunStatus(run.status);
  const prefix = index === 0 ? 'Most recent — ' : '';
  return `${prefix}${whenStr} · ${preset} · ${ssp.toLocaleString()} SSP, ${dsp.toLocaleString()} DSP · ${statusLabel}`;
}

interface Analysis {
  exchangeProfitScore: number;
  optimizationScore: number;
  riskScore: number;
  estimatedRevenueLift: number;
  dataQuality?: DataQuality;
  siteBlocking: string[];
  publisherSiteBlocking?: PublisherBlockList[];
  browserBlocking: string[];
  demandPartnerSiteBlocking?: DemandPartnerSiteBlockList[];
  countryBlocking: string[];
  deviceInsights: string[];
  publisherRankings: { top: ProfitScore[]; worst: ProfitScore[] };
  rtbEpInsights: string[];
  dspInsights: string[];
  grouped: {
    immediateActions: string[];
    bidfloorActions: BidfloorAction[];
    dspActions: string[];
    supplyCleanup: string[];
    growthOpportunities: string[];
  };
  ceoBrief?: {
    executiveSummary: string;
    priorityActions: string[];
    keyMetrics: Record<string, string>;
  };
  demandTargeting?: DemandTargetingGroup[];
  claudeSummary: string;
  collectionRunId?: string;
  reconciliation?: ReconciliationReport;
  scoredActions?: ScoredSuggestion[];
  sitePartnerMatrix?: SitePartnerMatrixRow[];
  runComparison?: RunComparison;
}

interface SitePartnerMatrixRow {
  site: string;
  demandPartnerName: string;
  advertiserName: string;
  browser?: string;
  impressions: number;
  requests: number;
  bids: number;
  revenue: number;
  profit: number;
  bidRate: number;
  action: 'block' | 'review' | 'ok';
  reason: string;
}

interface RunComparison {
  runIdA: string;
  runIdB: string;
  deltas: Array<{ metric: string; before: number; after: number; changePct: number }>;
}

interface ScoredSuggestion {
  text: string;
  confidence: 'high' | 'medium' | 'low';
  confidenceReason: string;
}

interface DemandTargetingSuggestion {
  field: string;
  action: string;
  values: string[];
  reason: string;
  requests: number;
  bids: number;
  bidRate: number;
  navigationPath: string[];
  targetingStep: string;
  targetingUrl: string;
}

interface DemandPartnerSiteBlock {
  site: string;
  browser?: string;
  impressions: number;
  requests: number;
  bids: number;
  bidRate: number;
  revenue: number;
  profit: number;
  action: 'block' | 'review';
  reason: string;
}

interface DemandPartnerSiteBlockList {
  demandPartnerId: string;
  demandPartnerName: string;
  dspEndpointId?: string;
  dspEndpointName?: string;
  advertiserName?: string;
  targetingUrl?: string;
  totalImpressions: number;
  sites: DemandPartnerSiteBlock[];
}

interface DemandTargetingGroup {
  advertiserId: string;
  advertiserName: string;
  endpointId: string;
  endpointName: string;
  targetingUrl: string;
  suggestions: DemandTargetingSuggestion[];
}

interface ProfitScore {
  entityName: string;
  exchangeProfitScore: number;
  profit: number;
  revenue: number;
  bidRate: number;
  fillRate: number;
  margin: number;
  requests: number;
}

interface BidfloorAction {
  entityName: string;
  currentBidfloor: number;
  suggestedBidfloor: number;
  changePercent: number;
  direction: string;
  reason: string;
  expectedRevenueImpact: number;
}

const SECTIONS = [
  { id: 'overview', label: 'Yield Overview' },
  { id: 'publishers', label: 'Publisher Optimization' },
  { id: 'rtb', label: 'RTB EP Optimization' },
  { id: 'sites', label: 'Site Blocking' },
  { id: 'browsers', label: 'Browser Blocking' },
  { id: 'countries', label: 'Country Blocking' },
  { id: 'demand', label: 'Demand Targeting' },
  { id: 'dsp', label: 'DSP Optimization' },
  { id: 'bidfloor', label: 'Bidfloor Optimization' },
  { id: 'growth', label: 'Revenue Opportunities' },
  { id: 'audit', label: 'Data Audit' },
] as const;

type SectionId = typeof SECTIONS[number]['id'];

function ScoreCard({ label, score, color }: { label: string; score: number; color: string }) {
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 text-center">
      <p className="text-3xl font-bold" style={{ color }}>{score}</p>
      <p className="text-xs text-gray-500 mt-1 uppercase tracking-wider">{label}</p>
    </div>
  );
}

function WhatThisMeans({ explanation }: { explanation: SuggestionExplanation }) {
  return (
    <div className="mt-2 pl-3 border-l-2 border-gray-700 space-y-1">
      <p className="text-[11px] text-gray-400">
        <span className="text-gray-500 font-medium">What this means: </span>
        {explanation.whatItMeans}
      </p>
      <p className="text-[11px] text-gray-400">
        <span className="text-gray-500 font-medium">What to do: </span>
        {explanation.whatToDo}
      </p>
      <p className="text-[11px] text-adelion-400/80">
        <span className="text-gray-500 font-medium">In Adelion: </span>
        {explanation.whereInAdelion}
      </p>
    </div>
  );
}

const CONFIDENCE_STYLES = {
  high: 'bg-emerald-950/60 text-emerald-400 border-emerald-800/50',
  medium: 'bg-amber-950/60 text-amber-400 border-amber-800/50',
  low: 'bg-red-950/60 text-red-400 border-red-800/50',
};

function ConfidenceBadge({ level, reason }: { level: 'high' | 'medium' | 'low'; reason?: string }) {
  return (
    <span
      className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold uppercase tracking-wide ${CONFIDENCE_STYLES[level]}`}
      title={reason}
    >
      {level}
    </span>
  );
}

function ActionList({
  items,
  color,
  emptyHint,
  showMeanings = false,
  scored,
  onStatusChange,
  actionStatuses,
}: {
  items: string[];
  color: string;
  emptyHint?: string;
  showMeanings?: boolean;
  scored?: ScoredSuggestion[];
  onStatusChange?: (text: string, status: string) => void;
  actionStatuses?: Record<string, string>;
}) {
  if (items.length === 0) return <p className="text-gray-500 text-sm">{emptyHint ?? 'No actions identified yet. Run report collection first.'}</p>;
  return (
    <ul className="space-y-4">
      {items.map((item, i) => {
        const explanation = showMeanings ? explainSuggestion(item) : null;
        const score = scored?.find((s) => s.text === item);
        const status = actionStatuses?.[item];
        if (status === 'done' || status === 'applied') return null;
        return (
          <li key={i} className="text-sm text-gray-300">
            <div className="flex gap-2 items-start flex-wrap">
              <span className={`shrink-0 ${color}`}>•</span>
              <span className="flex-1 min-w-0">{item}</span>
              {score && <ConfidenceBadge level={score.confidence} reason={score.confidenceReason} />}
              {onStatusChange && (
                <span className="flex gap-1 shrink-0">
                  {(['done', 'snoozed', 'applied'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => onStatusChange(item, s)}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-400 capitalize"
                    >
                      {s}
                    </button>
                  ))}
                </span>
              )}
            </div>
            {explanation && <WhatThisMeans explanation={explanation} />}
          </li>
        );
      })}
    </ul>
  );
}

const ACTION_STYLES: Record<BlockSuggestion['action'], { badge: string; label: string }> = {
  block: { badge: 'bg-red-950 text-red-400 border-red-900/50', label: 'Block' },
  throttle: { badge: 'bg-orange-950 text-orange-400 border-orange-900/50', label: 'Throttle' },
  review: { badge: 'bg-amber-950 text-amber-400 border-amber-900/50', label: 'Review' },
};

function PublisherBlockCard({ pub }: { pub: PublisherBlockList }) {
  const hasBlocks = pub.blocks.length > 0;
  return (
    <div className={`border rounded-xl overflow-hidden ${hasBlocks ? 'border-red-900/40 bg-gray-900/80' : 'border-gray-800 bg-gray-900/40'}`}>
      <div className="px-4 py-3 flex justify-between items-center border-b border-gray-800/60">
        <div>
          <h4 className="text-sm font-semibold text-gray-100">{pub.publisherName}</h4>
          <p className="text-[10px] text-gray-500 mt-0.5">{pub.rtbEpCount} RTB EPs · ID {pub.publisherId}</p>
        </div>
        <div className="text-right">
          {hasBlocks ? (
            <>
              <p className="text-xs font-medium text-red-400">{pub.blocks.length} item{pub.blocks.length !== 1 ? 's' : ''}</p>
              {pub.totalWastedRequests > 0 && (
                <p className="text-[10px] text-gray-500">{pub.totalWastedRequests.toLocaleString()} wasted reqs</p>
              )}
            </>
          ) : (
            <p className="text-xs text-emerald-500">No blocks</p>
          )}
        </div>
      </div>
      {hasBlocks ? (
        <ul className="divide-y divide-gray-800/50">
          {pub.blocks.map((b, i) => (
            <li key={i} className="px-4 py-2.5 flex gap-3 items-start">
              <span className={`shrink-0 text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded border ${ACTION_STYLES[b.action].badge}`}>
                {ACTION_STYLES[b.action].label}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm text-gray-200 truncate" title={b.item}>
                  {b.itemType === 'site' ? '🌐 ' : '⚡ '}{b.item}
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  {b.requests.toLocaleString()} reqs · {b.bids.toLocaleString()} bids · {b.bidRate.toFixed(2)}% bid rate
                </p>
                <p className="text-[11px] text-gray-400 mt-0.5">{b.detail}</p>
                <WhatThisMeans explanation={explainBlockAction(b.action, b.itemType)} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-3 text-xs text-gray-500">No blocking recommended for this publisher based on current report thresholds.</p>
      )}
    </div>
  );
}

function DemandPartnerSiteCard({ partner }: { partner: DemandPartnerSiteBlockList }) {
  return (
    <div className="border border-orange-900/40 bg-gray-900/80 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-800/60 flex justify-between items-start gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-orange-300 truncate">{partner.demandPartnerName}</h4>
          {partner.advertiserName && (
            <p className="text-xs text-gray-400 mt-0.5">Advertiser: {partner.advertiserName}</p>
          )}
          {partner.dspEndpointName && partner.dspEndpointName !== partner.demandPartnerName && (
            <p className="text-[10px] text-gray-500 mt-0.5 truncate">EP: {partner.dspEndpointName}</p>
          )}
          <p className="text-[10px] text-gray-500 mt-1">
            Demand Side → Advertisers → DSP RTB EPs → Supply Filters (Step 3)
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-xs font-medium text-orange-400">{partner.sites.length} site{partner.sites.length !== 1 ? 's' : ''}</p>
          <p className="text-[10px] text-gray-500">{partner.totalImpressions.toLocaleString()} impr.</p>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-gray-800/60 text-gray-500">
              <th className="px-4 py-2 font-medium">Site</th>
              <th className="px-2 py-2 font-medium">Browser</th>
              <th className="px-2 py-2 font-medium text-right">Impressions</th>
              <th className="px-2 py-2 font-medium text-right">Requests</th>
              <th className="px-2 py-2 font-medium text-right">Bids</th>
              <th className="px-2 py-2 font-medium text-right">Revenue</th>
              <th className="px-4 py-2 font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {partner.sites.map((s, i) => (
              <tr key={i} className="border-b border-gray-800/30 hover:bg-gray-800/20">
                <td className="px-4 py-2.5 text-gray-200 max-w-[180px] truncate" title={s.site}>{s.site}</td>
                <td className="px-2 py-2.5 text-gray-400">{s.browser ?? '—'}</td>
                <td className="px-2 py-2.5 text-right text-gray-300">{s.impressions.toLocaleString()}</td>
                <td className="px-2 py-2.5 text-right text-gray-400">{s.requests.toLocaleString()}</td>
                <td className="px-2 py-2.5 text-right text-gray-400">{s.bids.toLocaleString()}</td>
                <td className="px-2 py-2.5 text-right text-gray-300">${s.revenue.toFixed(2)}</td>
                <td className="px-4 py-2.5">
                  <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded border ${
                    s.action === 'block'
                      ? 'bg-red-950 text-red-400 border-red-900/50'
                      : 'bg-amber-950 text-amber-400 border-amber-900/50'
                  }`}>{s.action}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="px-4 py-3 space-y-3 border-t border-gray-800/40">
        {partner.sites.slice(0, 5).map((s, i) => (
          <div key={i}>
            <p className="text-[11px] text-gray-400">{s.site}{s.browser ? ` · ${s.browser}` : ''} — {s.reason}</p>
            <WhatThisMeans explanation={explainDemandPartnerSiteBlock(s.action, s.site, partner.demandPartnerName)} />
          </div>
        ))}
        {partner.targetingUrl && (
          <a href={partner.targetingUrl} target="_blank" rel="noreferrer"
            className="text-[11px] text-adelion-400 hover:underline inline-block">
            Open DSP RTB EP in Adelion →
          </a>
        )}
      </div>
    </div>
  );
}

function DemandTargetingCard({ group }: { group: DemandTargetingGroup }) {
  return (
    <div className="border border-cyan-900/40 bg-gray-900/80 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-800/60">
        <h4 className="text-sm font-semibold text-cyan-300">{group.advertiserName}</h4>
        <p className="text-xs text-gray-400 mt-0.5">{group.endpointName}</p>
        <p className="text-[10px] text-gray-500 mt-1 font-mono">
          {group.suggestions[0]?.navigationPath.join(' → ')}
        </p>
      </div>
      <ul className="divide-y divide-gray-800/50">
        {group.suggestions.map((s, i) => (
          <li key={i} className="px-4 py-3">
            <div className="flex gap-2 items-start mb-1">
              <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded border bg-cyan-950 text-cyan-400 border-cyan-900/50">
                {s.action}
              </span>
              <span className="text-xs text-gray-400">{s.targetingStep} → {s.field}</span>
            </div>
            {s.values.length > 0 && (
              <p className="text-sm text-gray-200 mb-1">{s.values.join(', ')}</p>
            )}
            <p className="text-[11px] text-gray-500">{s.requests.toLocaleString()} reqs · {s.bidRate.toFixed(2)}% bid rate</p>
            <p className="text-xs text-gray-300 mt-1">{s.reason}</p>
            <WhatThisMeans explanation={explainDemandAction(s.action, s.field)} />
            <a href={s.targetingUrl} target="_blank" rel="noreferrer"
              className="text-[11px] text-adelion-400 hover:underline mt-1 inline-block">
              Open in Adelion →
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RankingTable({ scores, title, color }: { scores: ProfitScore[]; title: string; color: string }) {
  return (
    <div className="bg-gray-900/50 border border-gray-800 rounded-xl p-4">
      <h3 className={`text-sm font-semibold mb-3 ${color}`}>{title}</h3>
      {scores.length === 0 ? <p className="text-gray-500 text-sm">No data</p> : scores.map((s) => (
        <div key={s.entityName} className="flex justify-between py-1.5 text-sm border-b border-gray-800/50">
          <span>{s.entityName}</span>
          <span className="font-medium">{s.exchangeProfitScore}</span>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const [section, setSection] = useState<SectionId>('overview');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [health, setHealth] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionStatuses, setActionStatuses] = useState<Record<string, string>>({});
  const [viewMode, setViewMode] = useState<'ceo' | 'adops'>('adops');
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const [runs, setRuns] = useState<CollectionRun[]>([]);
  const [compareA, setCompareA] = useState('');
  const [compareB, setCompareB] = useState('');
  const [manualComparison, setManualComparison] = useState<RunComparison | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);
  const lastRefreshAtRef = useRef<string | null>(null);
  const compareDefaultsSetRef = useRef(false);

  const fetchData = useCallback(async () => {
    try {
      const [h, a, acts, runsRes] = await Promise.all([
        fetch('/health').then((r) => r.json()),
        fetch('/analysis').then((r) => r.json()),
        fetch('/actions').then((r) => r.json()).catch(() => ({ actions: [] })),
        fetch('/runs?limit=15').then((r) => r.json()).catch(() => ({ runs: [] })),
      ]);
      const next = h.lastRefreshResult as { finishedAt?: string; status?: string; sspRows?: number; dspRows?: number; auditGrade?: string; error?: string } | undefined;
      if (next?.finishedAt && lastRefreshAtRef.current && next.finishedAt !== lastRefreshAtRef.current) {
        if (next.status === 'completed') {
          setRefreshNotice(`Refresh complete — ${next.sspRows} SSP, ${next.dspRows} DSP rows${next.auditGrade ? ` · audit ${next.auditGrade}` : ''}`);
        } else {
          setRefreshNotice(`Refresh failed${next.error ? `: ${next.error.slice(0, 80)}` : ''}`);
        }
      }
      if (next?.finishedAt) lastRefreshAtRef.current = next.finishedAt;
      setHealth(h);
      const runList = (runsRes.runs ?? []) as CollectionRun[];
      setRuns(runList);
      if (!compareDefaultsSetRef.current) {
        const completed = runList.filter((r) => r.status === 'completed');
        if (completed[0]) setCompareB(completed[0].runId);
        if (completed[1]) setCompareA(completed[1].runId);
        if (completed.length > 0) compareDefaultsSetRef.current = true;
      }
      setAnalysis(a.analysis ?? null);
      const map: Record<string, string> = {};
      for (const t of acts.actions ?? []) {
        map[t.suggestionText] = t.status;
      }
      setActionStatuses(map);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  }, []);

  const setActionStatus = async (text: string, status: string) => {
    await fetch('/actions/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, status }),
    });
    setActionStatuses((prev) => ({ ...prev, [text]: status }));
  };

  useEffect(() => {
    fetchData();
    const ms = health.isRefreshing ? 10000 : 30000;
    const id = setInterval(fetchData, ms);
    return () => clearInterval(id);
  }, [fetchData, health.isRefreshing]);

  const loadComparison = async () => {
    if (!compareA || !compareB) return;
    if (compareA === compareB) {
      setCompareError('Pick two different runs — Run A should be the older snapshot, Run B the newer one.');
      setManualComparison(null);
      return;
    }
    setCompareError(null);
    const res = await fetch(`/runs/compare/${compareA}/${compareB}`);
    if (res.ok) {
      const data = await res.json();
      setManualComparison(data.comparison);
    } else {
      setCompareError('Could not compare these runs (missing saved snapshots). Try two completed runs.');
      setManualComparison(null);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try { await fetch('/refresh', { method: 'POST' }); await fetchData(); }
    finally { setRefreshing(false); }
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center"><div className="w-8 h-8 border-2 border-adelion-500 border-t-transparent rounded-full animate-spin" /></div>;

  const g = analysis?.grouped;

  return (
    <div className="min-h-screen">
      <header className="border-b border-gray-800 bg-gray-950/90 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 py-4 flex justify-between items-center">
          <div>
            <h1 className="text-lg font-semibold">AdelProject AdOps</h1>
            <p className="text-xs text-gray-500">Yield Optimization Engine — Reports are source of truth</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex rounded-lg overflow-hidden border border-gray-700 text-xs">
              <button type="button" onClick={() => setViewMode('ceo')} className={`px-2 py-1 ${viewMode === 'ceo' ? 'bg-adelion-700 text-white' : 'bg-gray-900 text-gray-500'}`}>CEO</button>
              <button type="button" onClick={() => setViewMode('adops')} className={`px-2 py-1 ${viewMode === 'adops' ? 'bg-adelion-700 text-white' : 'bg-gray-900 text-gray-500'}`}>AdOps</button>
            </div>
            <span className={`w-2 h-2 rounded-full ${health.loggedIn ? 'bg-emerald-400' : 'bg-red-400'}`} />
            <span className="text-xs text-gray-500">{String(health.sspRowCount ?? 0)} SSP · {String(health.dspRowCount ?? 0)} DSP rows</span>
            <button onClick={refresh} disabled={refreshing} className="px-3 py-1.5 bg-adelion-600 hover:bg-adelion-500 disabled:opacity-50 rounded-lg text-xs font-medium">
              {refreshing ? 'Collecting...' : 'Collect & Analyze'}
            </button>
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 flex gap-0.5 overflow-x-auto pb-0">
          {SECTIONS.filter((s) => viewMode === 'adops' || ['overview', 'audit'].includes(s.id)).map((s) => (
            <button key={s.id} onClick={() => setSection(s.id)}
              className={`px-3 py-2 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${section === s.id ? 'border-adelion-500 text-adelion-400' : 'border-transparent text-gray-500 hover:text-gray-300'}`}>
              {s.label}
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6">
        {refreshNotice && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-adelion-800 bg-adelion-950/40 px-4 py-2 text-xs text-adelion-300">
            <span>{refreshNotice}</span>
            <button type="button" onClick={() => setRefreshNotice(null)} className="text-gray-500 hover:text-gray-300">Dismiss</button>
          </div>
        )}
        {Boolean(health.isRefreshing) && (
          <div className="mb-4 rounded-xl border border-amber-800/50 bg-amber-950/30 px-4 py-2 text-xs text-amber-300">
            Collection &amp; analysis in progress…
          </div>
        )}
        {(analysis?.dataQuality || (health.dataQuality as DataQuality | null)) && (() => {
          const dq = (analysis?.dataQuality ?? health.dataQuality) as DataQuality;
          const levelColors = { good: 'border-emerald-800 bg-emerald-950/40', fair: 'border-amber-800 bg-amber-950/40', poor: 'border-red-800 bg-red-950/40' };
          const levelText = { good: 'text-emerald-400', fair: 'text-amber-400', poor: 'text-red-400' };
          return (
            <div className={`mb-6 rounded-xl border p-4 ${levelColors[dq.level]}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h3 className={`text-sm font-semibold ${levelText[dq.level]}`}>
                  Data Trust Score: {dq.score}/100 ({dq.level})
                </h3>
                <span className={`text-xs px-2 py-0.5 rounded ${dq.readyForCeoReview ? 'bg-emerald-900/60 text-emerald-300' : 'bg-gray-800 text-gray-400'}`}>
                  {dq.readyForCeoReview ? 'Audit-grade · CEO ready' : 'Re-run Collect & Analyze before CEO review'}
                </span>
                {dq.auditGrade && (
                  <span className={`text-xs px-2 py-0.5 rounded uppercase ${dq.auditGrade === 'pass' ? 'bg-emerald-900/40 text-emerald-400' : dq.auditGrade === 'warn' ? 'bg-amber-900/40 text-amber-400' : 'bg-red-900/40 text-red-400'}`}>
                    Audit: {dq.auditGrade}
                  </span>
                )}
              </div>
              {dq.issues.length > 0 && (
                <ul className="text-xs text-gray-400 space-y-1 list-disc list-inside">
                  {dq.issues.slice(0, 5).map((issue, i) => <li key={i}>{issue}</li>)}
                </ul>
              )}
            </div>
          );
        })()}
        {section === 'overview' && (
          <div className="space-y-6">
            {analysis ? (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                <ScoreCard label="Exchange Profit" score={analysis.exchangeProfitScore} color="#34d399" />
                <ScoreCard label="Optimization" score={analysis.optimizationScore} color="#36a7f8" />
                <ScoreCard label="Risk" score={analysis.riskScore} color="#f87171" />
                <ScoreCard label="Est. Revenue Lift" score={analysis.estimatedRevenueLift} color="#a78bfa" />
                <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 text-center">
                  <p className="text-3xl font-bold text-adelion-400">{String(health.sspRowCount ?? 0)}</p>
                  <p className="text-xs text-gray-500 mt-1">SSP Report Rows</p>
                </div>
              </div>
            ) : <p className="text-gray-500">No analysis yet. Click Collect & Analyze.</p>}
            {analysis?.ceoBrief && (
              <div className="bg-gradient-to-br from-gray-900 to-gray-950 border border-adelion-900/40 rounded-xl p-5">
                <h3 className="text-sm font-semibold text-adelion-400 mb-2">CEO Brief</h3>
                <p className="text-sm text-gray-200 mb-4">{analysis.ceoBrief.executiveSummary}</p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                  {Object.entries(analysis.ceoBrief.keyMetrics).map(([k, v]) => (
                    <div key={k} className="bg-gray-900/60 rounded-lg p-2">
                      <p className="text-[10px] text-gray-500 uppercase">{k}</p>
                      <p className="text-sm font-medium text-gray-200">{v}</p>
                    </div>
                  ))}
                </div>
                <h4 className="text-xs font-semibold text-amber-400 mb-2">Priority Actions for Review</h4>
                <ActionList items={analysis.ceoBrief.priorityActions} color="text-amber-400" showMeanings />
              </div>
            )}
            {analysis?.claudeSummary && (
              <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
                <h3 className="text-sm font-semibold text-gray-400 mb-2">AI Summary</h3>
                <p className="text-sm text-gray-300">{analysis.claudeSummary}</p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <a href="/export/ceo-pack" target="_blank" rel="noreferrer" className="px-3 py-1.5 bg-adelion-900/50 hover:bg-adelion-800/50 rounded-lg text-xs font-medium text-adelion-300">
                CEO Export Pack (Print/PDF)
              </a>
              <a href="/export/ceo-pack.json" target="_blank" rel="noreferrer" className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 rounded-lg text-xs font-medium text-gray-300">
                CEO Pack JSON
              </a>
            </div>
            {g && (
              <div className="bg-gray-900 border border-amber-900/30 rounded-xl p-4">
                <h3 className="text-sm font-semibold text-amber-400 mb-2">Immediate Actions ({g.immediateActions.length})</h3>
                <p className="text-xs text-gray-500 mb-3">Confidence labels reflect data quality and metric backing. Mark done when applied in Adelion.</p>
                <ActionList
                  items={g.immediateActions.slice(0, 10)}
                  color="text-amber-400"
                  showMeanings
                  scored={analysis?.scoredActions}
                  onStatusChange={setActionStatus}
                  actionStatuses={actionStatuses}
                />
              </div>
            )}
          </div>
        )}

        {section === 'publishers' && analysis && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <RankingTable scores={analysis.publisherRankings.top} title="Top Publishers (Report-Driven)" color="text-emerald-400" />
            <RankingTable scores={analysis.publisherRankings.worst} title="Worst Publishers (Report-Driven)" color="text-red-400" />
          </div>
        )}

        {section === 'rtb' && analysis && (
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-purple-400 mb-3">RTB EP Insights</h3>
            <ActionList items={analysis.rtbEpInsights} color="text-purple-400" showMeanings />
          </div>
        )}

        {section === 'sites' && analysis && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-red-900/30 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-red-400 mb-1">Site &amp; Supply Blocking — By Publisher</h3>
              <p className="text-xs text-gray-500 mb-4">
                Per-publisher block lists from SSP/DSP reports: sites with zero bids, plus RTB EPs with critically low bid rates on your supply.
              </p>
              {analysis.publisherSiteBlocking && analysis.publisherSiteBlocking.length > 0 ? (
                <div className="space-y-3">
                  {analysis.publisherSiteBlocking
                    .filter((p) => p.blocks.length > 0)
                    .map((pub) => <PublisherBlockCard key={pub.publisherId} pub={pub} />)}
                  {analysis.publisherSiteBlocking.filter((p) => p.blocks.length > 0).length === 0 && (
                    <p className="text-gray-500 text-sm">No publisher-level blocks above threshold. Run Collect &amp; Analyze after report refresh.</p>
                  )}
                  {analysis.publisherSiteBlocking.some((p) => p.blocks.length === 0) && (
                    <details className="mt-4">
                      <summary className="text-xs text-gray-500 cursor-pointer hover:text-gray-400">
                        Show publishers with no blocks ({analysis.publisherSiteBlocking.filter((p) => p.blocks.length === 0).length})
                      </summary>
                      <div className="mt-3 space-y-2">
                        {analysis.publisherSiteBlocking.filter((p) => p.blocks.length === 0).map((pub) => (
                          <PublisherBlockCard key={pub.publisherId} pub={pub} />
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              ) : (
                <ActionList items={analysis.siteBlocking} color="text-red-400" emptyHint="No per-publisher block data yet. Click Collect & Analyze." />
              )}
            </div>
          </div>
        )}

        {section === 'browsers' && analysis && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-orange-900/30 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-orange-400 mb-1">Browser Blocking Suggestions</h3>
              <p className="text-xs text-gray-500 mb-3">Browsers with bid rate under 5% on meaningful request volume.</p>
              <ActionList items={analysis.browserBlocking} color="text-orange-400" showMeanings />
            </div>

            <div className="bg-gray-900 border border-orange-900/20 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-orange-300 mb-1">Sites to Block — By Demand Partner (Impression-Based)</h3>
              <p className="text-xs text-gray-500 mb-4">
                Detail view: which websites to block on each demand partner (DSP RTB EP), ranked by impressions.
                Block when impressions are high but revenue, bids, or profit are poor.
              </p>
              {analysis.demandPartnerSiteBlocking && analysis.demandPartnerSiteBlocking.length > 0 ? (
                <div className="space-y-4">
                  {analysis.demandPartnerSiteBlocking.map((p) => (
                    <DemandPartnerSiteCard key={p.demandPartnerId} partner={p} />
                  ))}
                </div>
              ) : (
                <p className="text-gray-500 text-sm">
                  No demand-partner site blocks identified yet. Run Collect &amp; Analyze with Site + DSP columns in reports
                  (Reports → By DSP → enable Site, DSP, Browser, Impressions columns).
                </p>
              )}
            </div>

            {analysis.sitePartnerMatrix && analysis.sitePartnerMatrix.length > 0 && (
              <div className="bg-gray-900 border border-orange-900/20 rounded-xl p-4 overflow-x-auto">
                <h3 className="text-sm font-semibold text-orange-300 mb-3">Site × Demand Partner Matrix ({analysis.sitePartnerMatrix.filter((r) => r.action !== 'ok').length} actions)</h3>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-gray-500 border-b border-gray-800">
                      <th className="text-left py-1 pr-2">Site</th>
                      <th className="text-left py-1 pr-2">Demand Partner</th>
                      <th className="text-right py-1 pr-2">Impressions</th>
                      <th className="text-right py-1 pr-2">Bid Rate</th>
                      <th className="text-right py-1 pr-2">Revenue</th>
                      <th className="text-left py-1">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.sitePartnerMatrix.filter((r) => r.action !== 'ok').slice(0, 25).map((r, i) => (
                      <tr key={i} className="border-b border-gray-900">
                        <td className="py-1 pr-2 text-gray-300">{r.site}</td>
                        <td className="py-1 pr-2 text-gray-400">{r.demandPartnerName}</td>
                        <td className="py-1 pr-2 text-right">{r.impressions.toLocaleString()}</td>
                        <td className="py-1 pr-2 text-right">{r.bidRate.toFixed(1)}%</td>
                        <td className="py-1 pr-2 text-right">${r.revenue.toFixed(2)}</td>
                        <td className={`py-1 capitalize ${r.action === 'block' ? 'text-red-400' : 'text-amber-400'}`}>{r.action}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {section === 'countries' && analysis && (
          <div className="bg-gray-900 border border-yellow-900/30 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-yellow-400 mb-3">Country Blocking Suggestions</h3>
            <ActionList items={analysis.countryBlocking} color="text-yellow-400" showMeanings emptyHint="No country blocks identified. DSP data may still show low-participation geos under DSP Optimization." />
          </div>
        )}

        {section === 'demand' && analysis && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-cyan-900/30 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-cyan-400 mb-1">Demand Side Targeting Recommendations</h3>
              <p className="text-xs text-gray-500 mb-4">
                Actionable filters for Adelion: Demand Side → Advertisers → DSP RTB EPs → Targeting (Step 6).
                Based on report analysis after custom columns + date range collection.
              </p>
              {analysis.demandTargeting && analysis.demandTargeting.length > 0 ? (
                <div className="space-y-4">
                  {analysis.demandTargeting.map((g) => (
                    <DemandTargetingCard key={g.endpointId} group={g} />
                  ))}
                </div>
              ) : (
                <p className="text-gray-500 text-sm">No demand targeting suggestions yet. Run Collect &amp; Analyze to map report data to DSP RTB EP filters.</p>
              )}
            </div>
          </div>
        )}

        {section === 'dsp' && analysis && (
          <div className="bg-gray-900 border border-cyan-900/30 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-cyan-400 mb-3">DSP Optimization</h3>
            <ActionList items={[...analysis.dspInsights, ...(g?.dspActions ?? [])]} color="text-cyan-400" showMeanings />
          </div>
        )}

        {section === 'bidfloor' && analysis && g && (
          <div className="space-y-3">
            {g.bidfloorActions.length === 0 ? <p className="text-gray-500">No bidfloor changes suggested yet.</p> :
              g.bidfloorActions.map((a, i) => (
                <div key={i} className="bg-gray-900 border border-gray-800 rounded-xl p-4">
                  <div className="flex justify-between">
                    <span className="font-medium text-sm">{a.entityName}</span>
                    <span className={`text-sm font-medium ${a.direction === 'increase' ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {a.direction === 'increase' ? '↑' : '↓'} {Math.abs(a.changePercent)}%
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">{a.currentBidfloor.toFixed(2)} → {a.suggestedBidfloor.toFixed(2)} · Est. lift: +${a.expectedRevenueImpact.toFixed(0)}</p>
                  <p className="text-xs text-gray-400 mt-1">{a.reason}</p>
                  <WhatThisMeans explanation={explainSuggestion(`bidfloor ${a.direction} ${a.entityName}`) ?? {
                    whatItMeans: a.reason,
                    whatToDo: `${a.direction === 'increase' ? 'Raise' : 'Lower'} bidfloor from ${a.currentBidfloor.toFixed(2)} to ${a.suggestedBidfloor.toFixed(2)}.`,
                    whereInAdelion: 'Supply Side → Publishers → RTB EPs → Limits / bidfloor',
                  }} />
                </div>
              ))}
          </div>
        )}

        {section === 'growth' && analysis && g && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-emerald-900/30 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-emerald-400 mb-2">Growth Opportunities</h3>
              <ActionList items={g.growthOpportunities} color="text-emerald-400" showMeanings />
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-gray-400 mb-2">Device Insights</h3>
              <ActionList items={analysis.deviceInsights} color="text-gray-400" />
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-gray-400 mb-2">Supply Cleanup</h3>
              <ActionList items={g.supplyCleanup} color="text-gray-400" showMeanings />
            </div>
          </div>
        )}

        {section === 'audit' && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 mb-2">
              <a href="/export/reports.csv" className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 rounded-lg text-xs font-medium text-gray-300">Export All Reports (CSV)</a>
              <a href="/export/reports.csv?side=ssp" className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 rounded-lg text-xs font-medium text-gray-300">Export SSP (CSV)</a>
              <a href="/export/reports.csv?side=dsp" className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 rounded-lg text-xs font-medium text-gray-300">Export DSP (CSV)</a>
              <a href="/export/audit-pack" target="_blank" rel="noreferrer" className="px-3 py-1.5 bg-adelion-900/50 hover:bg-adelion-800/50 rounded-lg text-xs font-medium text-adelion-300">Download Audit Pack (JSON)</a>
              <a href="/export/site-partner-matrix.csv" className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 rounded-lg text-xs font-medium text-gray-300">Site × Partner Matrix (CSV)</a>
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-adelion-400 mb-1">Compare Collection Runs</h3>
              <p className="text-xs text-gray-500 mb-3 max-w-3xl">
                Each option is one <strong className="text-gray-400 font-medium">Collect &amp; Analyze</strong> session.
                Labels show <strong className="text-gray-400 font-medium">when it ran</strong>, the <strong className="text-gray-400 font-medium">report date range</strong> (e.g. Last Week),
                <strong className="text-gray-400 font-medium"> how many SSP/DSP rows</strong> were saved, and whether it <strong className="text-gray-400 font-medium">finished</strong>.
                Choose an older run as <em>Before</em> and a newer run as <em>After</em> to see what changed.
              </p>
              <div className="flex flex-wrap gap-3 items-end text-xs mb-3">
                <label className="text-gray-400">Before (older run)
                  <select value={compareA} onChange={(e) => { setCompareA(e.target.value); setManualComparison(null); }} className="block mt-1 bg-gray-950 border border-gray-700 rounded px-2 py-1.5 text-gray-200 min-w-[min(100%,28rem)] max-w-xl">
                    <option value="">Choose an older collect…</option>
                    {runs.map((r, i) => (
                      <option key={r.runId} value={r.runId} title={r.runId}>
                        {formatRunDropdownLabel(r, i)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-gray-400">After (newer run)
                  <select value={compareB} onChange={(e) => { setCompareB(e.target.value); setManualComparison(null); }} className="block mt-1 bg-gray-950 border border-gray-700 rounded px-2 py-1.5 text-gray-200 min-w-[min(100%,28rem)] max-w-xl">
                    <option value="">Choose a newer collect…</option>
                    {runs.map((r, i) => (
                      <option key={r.runId} value={r.runId} title={r.runId}>
                        {formatRunDropdownLabel(r, i)}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={loadComparison} disabled={!compareA || !compareB} className="px-3 py-1.5 bg-adelion-700 hover:bg-adelion-600 disabled:opacity-40 rounded-lg text-white shrink-0">Compare</button>
              </div>
              {compareError && <p className="text-xs text-amber-400 mb-3">{compareError}</p>}
              <div className="flex flex-wrap gap-3 text-[10px] text-gray-500 mb-3">
                <span><span className="text-emerald-500">●</span> Completed — full data</span>
                <span><span className="text-red-500">●</span> Failed — partial data</span>
                <span><span className="text-amber-500">●</span> In progress — wait until done</span>
              </div>
              {(manualComparison ?? analysis?.runComparison) && (() => {
                const cmp = manualComparison ?? analysis?.runComparison;
                if (!cmp) return null;
                return (
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                    {cmp.deltas.map((d) => (
                      <div key={d.metric} className="bg-gray-950 rounded p-2">
                        <p className="text-gray-500">{d.metric}</p>
                        <p className="font-medium">{d.before.toLocaleString()} → {d.after.toLocaleString()}</p>
                        <p className={d.changePct >= 0 ? 'text-emerald-400' : 'text-red-400'}>{d.changePct >= 0 ? '+' : ''}{d.changePct.toFixed(1)}%</p>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            {(analysis?.reconciliation ?? health.reconciliation as ReconciliationReport | undefined) && (() => {
              const recon = (analysis?.reconciliation ?? health.reconciliation) as ReconciliationReport;
              const gradeColor = recon.auditGrade === 'pass' ? 'text-emerald-400' : recon.auditGrade === 'warn' ? 'text-amber-400' : 'text-red-400';
              return (
                <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
                  <h3 className={`text-sm font-semibold mb-3 ${gradeColor}`}>
                    Reconciliation — {recon.auditGrade.toUpperCase()} {recon.passed ? '✓' : '✗'}
                  </h3>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4 text-xs">
                    <div className="bg-gray-950 rounded-lg p-2"><p className="text-gray-500">Avg confidence</p><p className="text-lg font-medium">{recon.avgRowConfidence}/100</p></div>
                    <div className="bg-gray-950 rounded-lg p-2"><p className="text-gray-500">Network rows</p><p className="text-lg font-medium">{recon.networkRowCount}</p></div>
                    <div className="bg-gray-950 rounded-lg p-2"><p className="text-gray-500">DOM rows</p><p className="text-lg font-medium">{recon.domRowCount}</p></div>
                    <div className="bg-gray-950 rounded-lg p-2"><p className="text-gray-500">Low confidence</p><p className="text-lg font-medium">{recon.lowConfidenceRows}</p></div>
                  </div>
                  <div className="space-y-2">
                    {recon.checks.map((c, i) => (
                      <div key={i} className={`text-xs p-2 rounded-lg ${c.passed ? 'bg-gray-950 text-gray-400' : c.severity === 'error' ? 'bg-red-950/40 text-red-300' : 'bg-amber-950/30 text-amber-300'}`}>
                        <span className="font-medium">{c.passed ? '✓' : '✗'} {c.name}</span>
                        <span className="text-gray-500 ml-2">{c.detail}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {(health.collectionRun as CollectionRun | undefined) && (() => {
              const run = health.collectionRun as CollectionRun;
              return (
                <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
                  <h3 className="text-sm font-semibold text-adelion-400 mb-1">Last Collection Run</h3>
                  <p className="text-xs text-gray-500 mb-3 font-mono">{run.runId} · {run.status} · {run.startedAt?.slice(0, 19)}</p>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2 mb-4 text-xs">
                    {Object.entries(run.totals ?? {}).map(([k, v]) => (
                      <div key={k} className="bg-gray-950 rounded p-2"><p className="text-gray-500">{k}</p><p className="font-medium">{String(v)}</p></div>
                    ))}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead><tr className="text-gray-500 border-b border-gray-800">
                        <th className="text-left py-1 pr-2">Step</th><th className="text-left py-1 pr-2">Status</th>
                        <th className="text-right py-1 pr-2">Rows</th><th className="text-right py-1 pr-2">ms</th><th className="text-left py-1">Source</th>
                      </tr></thead>
                      <tbody>
                        {(run.steps ?? []).map((s, i) => (
                          <tr key={i} className="border-b border-gray-900">
                            <td className="py-1 pr-2 font-mono text-gray-300">{s.step}</td>
                            <td className={`py-1 pr-2 ${s.status === 'success' ? 'text-emerald-400' : s.status === 'failed' ? 'text-red-400' : 'text-gray-500'}`}>{s.status}</td>
                            <td className="py-1 pr-2 text-right">{s.rowCount}</td>
                            <td className="py-1 pr-2 text-right text-gray-500">{s.durationMs}</td>
                            <td className="py-1 text-gray-500">{s.source ?? '—'}{s.error ? ` · ${s.error.slice(0, 40)}` : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}

            {!analysis?.reconciliation && !health.reconciliation && !health.collectionRun && (
              <p className="text-gray-500 text-sm">No audit data yet. Run Collect &amp; Analyze to generate a collection manifest and reconciliation report.</p>
            )}
          </div>
        )}

        {!analysis && section !== 'overview' && section !== 'audit' && (
          <p className="text-gray-500 text-center py-12">No report data yet. Click "Collect & Analyze" to run the AdOps pipeline.</p>
        )}
      </main>
      <AdOpsChat />
    </div>
  );
}
