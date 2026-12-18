import type { ConversationTurn } from '@/types/translation';

interface ContextBucket {
  turns: ConversationTurn[];
  updatedAt: number;
}

const DEFAULT_MAX_TURNS = 6;
const CONTEXT_TTL_MS = 30 * 60 * 1000; // 30 minutes max stale window

/**
 * Rolling conversation context store per meeting.
 * Keeps only the latest relevant turns to minimize LLM prompt size and latency.
 */
export class TranslationContextManager {
  private readonly store = new Map<string, ContextBucket>();
  private readonly maxTurns: number;

  constructor(maxTurns = DEFAULT_MAX_TURNS) {
    this.maxTurns = maxTurns;
  }

  getContext(meetingId: string, maxTurnsOverride?: number): ConversationTurn[] {
    const bucket = this.store.get(meetingId);
    if (!bucket) return [];

    if (Date.now() - bucket.updatedAt > CONTEXT_TTL_MS) {
      this.store.delete(meetingId);
      return [];
    }

    const limit = Math.max(0, Math.min(maxTurnsOverride ?? this.maxTurns, 10));
    if (limit === 0) return [];
    return bucket.turns.slice(-limit);
  }

  addTurn(meetingId: string, turn: ConversationTurn): void {
    const existing = this.store.get(meetingId)?.turns ?? [];
    const next = [...existing, turn].slice(-Math.max(this.maxTurns, 10));
    this.store.set(meetingId, {
      turns: next,
      updatedAt: Date.now(),
    });
  }

  clearMeeting(meetingId: string): void {
    this.store.delete(meetingId);
  }

  clearAll(): void {
    this.store.clear();
  }
}

export const serverTranslationContext = new TranslationContextManager(DEFAULT_MAX_TURNS);
