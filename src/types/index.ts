export type ReportSide = 'ssp' | 'dsp';
export type SspDimension =
  | 'publisher' | 'rtb_ep' | 'country' | 'browser' | 'os'
  | 'device_type' | 'site' | 'app_bundle' | 'ad_type' | 'size';
export type DspDimension =
  | 'dsp' | 'dsp_endpoint' | 'country' | 'browser' | 'site' | 'os' | 'device';

export interface NetworkCaptureEntry {
  id?: number;
  capturedAt: string;
  url: string;
  method: string;
  resourceType: string;
  status: number;
  requestHeaders: Record<string, string>;
  requestPayload: unknown;
  responseBody: unknown;
  context: string;
  isReportData: boolean;
}

export interface ReportMetrics {
  requests: number;
  bids: number;
  bidRate: number;
  wins: number;
  winRate: number;
  impressions: number;
  revenue: number;
  profit: number;
  margin: number;
  fillRate: number;
  ecpm: number;
}

export type DataSource = 'network' | 'dom';

export interface RowProvenance {
  source: DataSource;
  collectedAt: string;
  runId: string;
  step: string;
  captureUrl?: string;
  pageIndex?: number;
  confidence: number;
}

export interface ReportRow {
  side: ReportSide;
  dimension: string;
  dimensionValue: string;
  date: string;
  publisher: string;
  rtbEp: string;
  dsp: string;
  dspEndpoint: string;
  country: string;
  browser: string;
  os: string;
  deviceType: string;
  site: string;
  appBundle: string;
  adType: string;
  size: string;
  metrics: ReportMetrics;
  raw?: Record<string, unknown>;
  provenance?: RowProvenance;
}

export type CollectionStepStatus = 'success' | 'partial' | 'failed' | 'skipped';

export interface CollectionStep {
  phase: 'ssp' | 'dsp' | 'supply' | 'demand' | 'analysis';
  step: string;
  status: CollectionStepStatus;
  source?: DataSource;
  rowCount: number;
  durationMs: number;
  error?: string;
  captureUrls?: string[];
}

export interface CollectionRunManifest {
  runId: string;
  startedAt: string;
  finishedAt?: string;
  status: 'running' | 'completed' | 'failed';
  datePreset: string;
  steps: CollectionStep[];
  totals: {
    sspRows: number;
    dspRows: number;
    publishers: number;
    advertisers: number;
    networkCaptures: number;
  };
}

export interface ReconciliationCheck {
  name: string;
  passed: boolean;
  severity: 'info' | 'warn' | 'error';
  detail: string;
  expected?: number;
  actual?: number;
  tolerancePct?: number;
}

export interface ReconciliationReport {
  runId: string;
  checkedAt: string;
  passed: boolean;
  auditGrade: 'pass' | 'warn' | 'fail';
  checks: ReconciliationCheck[];
  avgRowConfidence: number;
  lowConfidenceRows: number;
  duplicateKeysResolved: number;
  networkRowCount: number;
  domRowCount: number;
}

export interface DspRtbEndpointStructure {
  endpointId: string;
  endpointName: string;
  advertiserId: string;
  advertiserName: string;
  active: boolean;
  targetingUrl: string;
}

export interface AdvertiserStructure {
  advertiserId: string;
  advertiserName: string;
  dspRtbEpCount: number;
  dspRtbEndpoints: DspRtbEndpointStructure[];
}

export type TargetingField = 'Countries' | 'Browsers' | 'Operating Systems' | 'Device Types';

export interface DemandTargetingSuggestion {
  advertiserId: string;
  advertiserName: string;
  dspEndpointId: string;
  dspEndpointName: string;
  targetingUrl: string;
  navigationPath: string[];
  targetingStep: string;
  field: TargetingField;
  action: 'exclude' | 'restrict' | 'review';
  values: string[];
  reason: string;
  requests: number;
  bids: number;
  bidRate: number;
  revenue: number;
}

export interface DemandTargetingGroup {
  advertiserId: string;
  advertiserName: string;
  endpointId: string;
  endpointName: string;
  targetingUrl: string;
  suggestions: DemandTargetingSuggestion[];
}

export interface DemandPartnerSiteBlock {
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

export interface DemandPartnerSiteBlockList {
  demandPartnerId: string;
  demandPartnerName: string;
  dspEndpointId?: string;
  dspEndpointName?: string;
  advertiserName?: string;
  targetingUrl?: string;
  totalImpressions: number;
  sites: DemandPartnerSiteBlock[];
}

export interface PublisherStructure {
  publisherId: string;
  publisherName: string;
  rtbEpCount: number;
  rtbEndpoints: RtbEndpointStructure[];
}

export interface RtbEndpointStructure {
  endpointId: string;
  endpointName: string;
  publisherId: string;
  publisherName: string;
  dspConnections: number;
  dspNames: string[];
  bidfloorMargin: number;
  profitShare: number;
  active: boolean;
  raw?: Record<string, unknown>;
}

export interface EntityProfitScore {
  entityType: 'publisher' | 'rtb_ep' | 'dsp' | 'country' | 'site' | 'browser' | 'device' | 'device_type';
  entityId: string;
  entityName: string;
  requests: number;
  bids: number;
  impressions: number;
  revenue: number;
  profit: number;
  margin: number;
  bidRate: number;
  fillRate: number;
  winRate: number;
  profitPerRequest: number;
  profitPerBid: number;
  profitPerImpression: number;
  exchangeProfitScore: number;
  rank: number;
}

export interface BidfloorAction {
  entityType: 'rtb_ep' | 'publisher';
  entityId: string;
  entityName: string;
  currentBidfloor: number;
  suggestedBidfloor: number;
  changePercent: number;
  direction: 'increase' | 'decrease';
  reason: string;
  expectedRevenueImpact: number;
}

export interface GroupedRecommendations {
  immediateActions: string[];
  bidfloorActions: BidfloorAction[];
  dspActions: string[];
  supplyCleanup: string[];
  growthOpportunities: string[];
}

export interface BlockSuggestion {
  item: string;
  itemType: 'site' | 'rtb_ep';
  action: 'block' | 'throttle' | 'review';
  requests: number;
  bids: number;
  bidRate: number;
  detail: string;
}

export interface PublisherBlockList {
  publisherId: string;
  publisherName: string;
  rtbEpCount: number;
  blocks: BlockSuggestion[];
  totalWastedRequests: number;
}

export type SuggestionConfidence = 'high' | 'medium' | 'low';
export type ActionStatus = 'open' | 'done' | 'snoozed' | 'applied';

export interface TrackedAction {
  id: string;
  suggestionHash: string;
  suggestionText: string;
  status: ActionStatus;
  updatedAt: string;
  notes?: string;
}

export interface ScoredSuggestion {
  text: string;
  confidence: SuggestionConfidence;
  confidenceReason: string;
}

export interface SitePartnerMatrixRow {
  site: string;
  demandPartnerId: string;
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

export interface RunMetricDelta {
  metric: string;
  before: number;
  after: number;
  changePct: number;
}

export interface RunComparison {
  runIdA: string;
  runIdB: string;
  comparedAt: string;
  deltas: RunMetricDelta[];
}

export interface CeoBrief {
  executiveSummary: string;
  priorityActions: string[];
  keyMetrics: Record<string, string>;
}

export interface DataQualityStatus {
  score: number;
  level: 'good' | 'fair' | 'poor';
  readyForCeoReview: boolean;
  auditGrade: 'pass' | 'warn' | 'fail';
  issues: string[];
  metrics: {
    sspRowCount: number;
    dspRowCount: number;
    sspWithRequests: number;
    sspWithSites: number;
    dspWithSites: number;
    publisherCount: number;
    advertiserCount: number;
    dspNamesResolved: number;
    avgRowConfidence: number;
    reconciliationPassed: boolean;
  };
}

export interface YieldAnalysisResult {
  exchangeProfitScore: number;
  optimizationScore: number;
  riskScore: number;
  estimatedRevenueLift: number;
  dataQuality: DataQualityStatus;
  collectionRunId?: string;
  reconciliation?: ReconciliationReport;
  scoredActions: ScoredSuggestion[];
  sitePartnerMatrix: SitePartnerMatrixRow[];
  runComparison?: RunComparison;
  siteBlocking: string[];
  publisherSiteBlocking: PublisherBlockList[];
  browserBlocking: string[];
  demandPartnerSiteBlocking: DemandPartnerSiteBlockList[];
  countryBlocking: string[];
  deviceInsights: string[];
  publisherRankings: { top: EntityProfitScore[]; worst: EntityProfitScore[] };
  rtbEpInsights: string[];
  dspInsights: string[];
  demandTargeting: DemandTargetingGroup[];
  grouped: GroupedRecommendations;
  ceoBrief: CeoBrief;
  claudeSummary: string;
  analyzedAt: string;
}

export interface DiscoveryResult {
  capturedAt: string;
  totalRequests: number;
  reportDataSources: NetworkCaptureEntry[];
  allCaptures: NetworkCaptureEntry[];
  identifiedReportUrls: string[];
}

export interface RetryOptions {
  maxRetries?: number;
  delayMs?: number;
  timeoutMs?: number;
}

/** @deprecated */
export interface SspReportRow {
  date: string;
  publisher: string;
  browser: string;
  site: string;
  requests: number;
  bids: number;
  impressions: number;
  revenue: number;
  profit: number;
  margin: number;
}
