import { AdvertiserStructure, ReportRow } from '../types/index.js';

export interface DspRegistryEntry {
  id: string;
  name: string;
  advertiserName?: string;
  endpointId?: string;
}

export class DspRegistry {
  private map = new Map<string, DspRegistryEntry>();

  build(advertisers: AdvertiserStructure[], dspRows: ReportRow[]): void {
    this.map.clear();

    for (const adv of advertisers) {
      for (const ep of adv.dspRtbEndpoints) {
        this.map.set(ep.endpointId, {
          id: ep.endpointId,
          name: ep.endpointName,
          advertiserName: adv.advertiserName,
          endpointId: ep.endpointId,
        });
      }
    }

    for (const row of dspRows) {
      const id = row.dsp || row.dimensionValue;
      if (!id || !/^\d+$/.test(id)) continue;

      const raw = row.raw ?? {};
      const rawName = pickNameFromRaw(raw);
      if (rawName) {
        this.map.set(id, {
          id,
          name: rawName,
          advertiserName: row.publisher || undefined,
        });
      }
    }
  }

  resolve(idOrName: string): string {
    const key = idOrName.trim();
    const entry = this.map.get(key);
    if (entry) {
      return entry.advertiserName
        ? `${entry.name} (${entry.advertiserName})`
        : entry.name;
    }
    if (/^\d+$/.test(key)) return `DSP #${key}`;
    return key;
  }

  getEntry(id: string): DspRegistryEntry | undefined {
    return this.map.get(id);
  }

  size(): number {
    return this.map.size;
  }

  enrichRows(rows: ReportRow[]): ReportRow[] {
    return rows.map((row) => {
      if (row.side !== 'dsp') return row;
      const id = row.dsp || (row.dimension === 'dsp' ? row.dimensionValue : '');
      if (!id || !/^\d+$/.test(id)) return row;
      const resolved = this.resolve(id);
      if (resolved === id || resolved === `DSP #${id}`) return row;
      return {
        ...row,
        dsp: id,
        dimensionValue: row.dimension === 'dsp' ? resolved : row.dimensionValue,
        raw: { ...(row.raw ?? {}), dspResolvedName: resolved },
      };
    });
  }

  enrichScores(scores: import('../types/index.js').EntityProfitScore[]): void {
    for (const s of scores) {
      if (s.entityType !== 'dsp') continue;
      if (!/^\d+$/.test(s.entityId) && !/^\d+$/.test(s.entityName)) continue;
      const key = /^\d+$/.test(s.entityId) ? s.entityId : s.entityName;
      const resolved = this.resolve(key);
      if (resolved !== key && resolved !== `DSP #${key}`) {
        s.entityName = resolved;
      }
    }
  }
}

function pickNameFromRaw(raw: Record<string, unknown>): string {
  const keys = ['dspName', 'dsp_name', 'buyerName', 'buyer_name', 'name', 'endpointName', 'endpoint_name'];
  for (const k of keys) {
    const v = raw[k];
    if (typeof v === 'string' && v.length > 1 && !/^\d+$/.test(v)) return v;
  }
  return '';
}

export const dspRegistry = new DspRegistry();
