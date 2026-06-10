import {
  CollectionRunManifest,
  CollectionStep,
  CollectionStepStatus,
  DataSource,
} from '../types/index.js';
import { database } from './database.js';

class CollectionRunService {
  private current: CollectionRunManifest | null = null;
  private stepStart = 0;

  start(datePreset = 'Last Week'): string {
    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.current = {
      runId,
      startedAt: new Date().toISOString(),
      status: 'running',
      datePreset,
      steps: [],
      totals: { sspRows: 0, dspRows: 0, publishers: 0, advertisers: 0, networkCaptures: 0 },
    };
    database.saveCollectionRun(this.current);
    return runId;
  }

  getRunId(): string | null {
    return this.current?.runId ?? null;
  }

  getManifest(): CollectionRunManifest | null {
    return this.current;
  }

  beginStep(phase: CollectionStep['phase'], step: string): void {
    this.stepStart = Date.now();
    this._pendingStep = { phase, step };
  }

  private _pendingStep: { phase: CollectionStep['phase']; step: string } | null = null;

  endStep(
    status: CollectionStepStatus,
    rowCount: number,
    opts?: { source?: DataSource; error?: string; captureUrls?: string[] }
  ): void {
    if (!this.current || !this._pendingStep) return;
    const step: CollectionStep = {
      phase: this._pendingStep.phase,
      step: this._pendingStep.step,
      status,
      rowCount,
      durationMs: Date.now() - this.stepStart,
      source: opts?.source,
      error: opts?.error,
      captureUrls: opts?.captureUrls,
    };
    this.current.steps.push(step);
    this._pendingStep = null;
    database.updateCollectionRun(this.current);
  }

  setTotals(partial: Partial<CollectionRunManifest['totals']>): void {
    if (!this.current) return;
    this.current.totals = { ...this.current.totals, ...partial };
    database.updateCollectionRun(this.current);
  }

  finish(status: 'completed' | 'failed'): CollectionRunManifest | null {
    if (!this.current) return null;
    this.current.status = status;
    this.current.finishedAt = new Date().toISOString();
    database.updateCollectionRun(this.current);
    const manifest = this.current;
    this.current = null;
    return manifest;
  }
}

export const collectionRun = new CollectionRunService();
