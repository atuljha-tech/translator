export interface ReconcileInput {
  speakerId: string;
  sequence: number;
  text: string;
  timestamp: number;
}

export interface ReconcileResult {
  accepted: boolean;
  reconciledText: string;
  reason?: 'empty' | 'stale_sequence' | 'duplicate' | 'overlap_only';
  overlapWordsRemoved: number;
  isLikelyIncomplete: boolean;
}

interface SpeakerHistory {
  lastSequence: number;
  recentTexts: Array<{ text: string; normTokens: string[]; timestamp: number }>;
}

const DUPLICATE_WINDOW_MS = 12_000;
const MAX_HISTORY_ENTRIES = 6;
const MAX_OVERLAP_WORDS = 8;

/**
 * Normalizes a token for comparison across English and Hindi (Devanagari) Unicode.
 * Preserves letters/numbers/Devanagari combining marks while stripping punctuation.
 */
function normalizeToken(token: string): string {
  return token
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
}

function tokenize(text: string): { raw: string[]; norm: string[] } {
  const raw = text.trim().split(/\s+/).filter(Boolean);
  const norm = raw.map(normalizeToken);
  return { raw, norm };
}

function isSentenceLikelyIncomplete(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (/[.!?।…]$/.test(trimmed)) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  // Very short 1-2 word fragments without terminal punctuation are marked provisional
  return words.length <= 2;
}

/**
 * Sequence-based transcript reconciliation & overlap deduplication.
 * Prevents repeated phrases caused by 200-400ms overlapping audio chunks.
 */
export class TranscriptReconciler {
  private readonly speakers = new Map<string, SpeakerHistory>();

  reconcile(input: ReconcileInput): ReconcileResult {
    const trimmed = input.text.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
      return {
        accepted: false,
        reconciledText: '',
        reason: 'empty',
        overlapWordsRemoved: 0,
        isLikelyIncomplete: true,
      };
    }

    const history = this.speakers.get(input.speakerId) ?? {
      lastSequence: -1,
      recentTexts: [],
    };

    if (input.sequence > 0 && input.sequence <= history.lastSequence) {
      return {
        accepted: false,
        reconciledText: '',
        reason: 'stale_sequence',
        overlapWordsRemoved: 0,
        isLikelyIncomplete: false,
      };
    }

    const now = input.timestamp;
    history.recentTexts = history.recentTexts.filter(
      (entry) => now - entry.timestamp <= DUPLICATE_WINDOW_MS,
    );

    const { raw: incomingRaw, norm: incomingNorm } = tokenize(trimmed);
    const incomingJoinedNorm = incomingNorm.filter(Boolean).join(' ');

    if (!incomingJoinedNorm) {
      return {
        accepted: false,
        reconciledText: '',
        reason: 'empty',
        overlapWordsRemoved: 0,
        isLikelyIncomplete: true,
      };
    }

    // Check exact or near-contained duplicate against recent chunks from this speaker
    for (const prev of history.recentTexts) {
      const prevJoined = prev.normTokens.filter(Boolean).join(' ');
      if (!prevJoined) continue;
      if (
        prevJoined === incomingJoinedNorm ||
        (incomingJoinedNorm.length >= 6 && prevJoined.endsWith(incomingJoinedNorm))
      ) {
        history.lastSequence = Math.max(history.lastSequence, input.sequence);
        this.speakers.set(input.speakerId, history);
        return {
          accepted: false,
          reconciledText: '',
          reason: 'duplicate',
          overlapWordsRemoved: incomingRaw.length,
          isLikelyIncomplete: false,
        };
      }
    }

    // Check suffix-prefix word overlap with the most recent chunk
    let overlapWords = 0;
    const lastEntry = history.recentTexts[history.recentTexts.length - 1];
    if (lastEntry && lastEntry.normTokens.length > 0) {
      const prevNorm = lastEntry.normTokens;
      const maxCheck = Math.min(MAX_OVERLAP_WORDS, prevNorm.length, incomingNorm.length);

      for (let k = maxCheck; k >= 1; k -= 1) {
        let matches = true;
        for (let i = 0; i < k; i += 1) {
          const a = prevNorm[prevNorm.length - k + i];
          const b = incomingNorm[i];
          if (!a || !b || a !== b) {
            matches = false;
            break;
          }
        }
        if (matches) {
          overlapWords = k;
          break;
        }
      }
    }

    const remainingRaw = incomingRaw.slice(overlapWords);
    const reconciledText = remainingRaw.join(' ').trim();

    history.lastSequence = Math.max(history.lastSequence, input.sequence);

    if (!reconciledText) {
      this.speakers.set(input.speakerId, history);
      return {
        accepted: false,
        reconciledText: '',
        reason: 'overlap_only',
        overlapWordsRemoved: overlapWords,
        isLikelyIncomplete: false,
      };
    }

    history.recentTexts.push({
      text: trimmed,
      normTokens: incomingNorm,
      timestamp: now,
    });
    if (history.recentTexts.length > MAX_HISTORY_ENTRIES) {
      history.recentTexts = history.recentTexts.slice(-MAX_HISTORY_ENTRIES);
    }
    this.speakers.set(input.speakerId, history);

    return {
      accepted: true,
      reconciledText,
      overlapWordsRemoved: overlapWords,
      isLikelyIncomplete: isSentenceLikelyIncomplete(reconciledText),
    };
  }

  resetSpeaker(speakerId: string): void {
    this.speakers.delete(speakerId);
  }

  resetAll(): void {
    this.speakers.clear();
  }
}
