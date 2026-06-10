import crypto from 'crypto';
import { ActionStatus, TrackedAction } from '../types/index.js';
import { database } from './database.js';

export type { ActionStatus, TrackedAction };

function hashSuggestion(text: string): string {
  return crypto.createHash('sha256').update(text.trim().toLowerCase()).digest('hex').slice(0, 16);
}

class ActionTrackingService {
  setStatus(text: string, status: ActionStatus, notes?: string): TrackedAction {
    return database.upsertActionTracking(hashSuggestion(text), text, status, notes);
  }

  getStatus(text: string): ActionStatus {
    return database.getActionStatus(hashSuggestion(text));
  }

  getAll(): TrackedAction[] {
    return database.getAllActionTracking();
  }

  getOpenSuggestions(suggestions: string[]): string[] {
    const tracked = new Map(database.getAllActionTracking().map((t) => [t.suggestionHash, t.status]));
    return suggestions.filter((s) => {
      const status = tracked.get(hashSuggestion(s));
      return !status || status === 'open';
    });
  }
}

export const actionTracking = new ActionTrackingService();
