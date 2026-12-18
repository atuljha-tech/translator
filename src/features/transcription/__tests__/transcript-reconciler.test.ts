import { describe, expect, it } from 'vitest';
import { isLikelyWhisperNoise } from '../speech-provider';
import { TranscriptReconciler } from '../transcript-reconciler';

describe('TranscriptReconciler', () => {
  it('deduplicates overlapping English suffix/prefix words across consecutive chunks', () => {
    const reconciler = new TranscriptReconciler();

    const first = reconciler.reconcile({
      speakerId: 'user-a',
      sequence: 1,
      text: 'I am not really comfortable with the',
      timestamp: 1000,
    });
    expect(first.accepted).toBe(true);
    expect(first.reconciledText).toBe('I am not really comfortable with the');

    const second = reconciler.reconcile({
      speakerId: 'user-a',
      sequence: 2,
      text: 'comfortable with the approach we are taking here.',
      timestamp: 3000,
    });
    expect(second.accepted).toBe(true);
    expect(second.overlapWordsRemoved).toBe(3);
    expect(second.reconciledText).toBe('approach we are taking here.');
  });

  it('deduplicates overlapping Hindi Devanagari Unicode words', () => {
    const reconciler = new TranscriptReconciler();

    const first = reconciler.reconcile({
      speakerId: 'user-b',
      sequence: 1,
      text: 'एक बार हम इसे टेस्ट करके',
      timestamp: 1000,
    });
    expect(first.accepted).toBe(true);

    const second = reconciler.reconcile({
      speakerId: 'user-b',
      sequence: 2,
      text: 'टेस्ट करके देख सकते हैं।',
      timestamp: 3000,
    });
    expect(second.accepted).toBe(true);
    expect(second.overlapWordsRemoved).toBe(2);
    expect(second.reconciledText).toBe('देख सकते हैं।');
  });

  it('rejects duplicate utterances and stale sequences', () => {
    const reconciler = new TranscriptReconciler();

    const first = reconciler.reconcile({
      speakerId: 'user-a',
      sequence: 2,
      text: 'Can you hear me clearly?',
      timestamp: 1000,
    });
    expect(first.accepted).toBe(true);

    const stale = reconciler.reconcile({
      speakerId: 'user-a',
      sequence: 1,
      text: 'Earlier chunk',
      timestamp: 1500,
    });
    expect(stale.accepted).toBe(false);
    expect(stale.reason).toBe('stale_sequence');

    const duplicate = reconciler.reconcile({
      speakerId: 'user-a',
      sequence: 3,
      text: 'Can you hear me clearly?',
      timestamp: 2500,
    });
    expect(duplicate.accepted).toBe(false);
    expect(duplicate.reason).toBe('duplicate');
  });

  it('keeps speakers independent so one speaker does not suppress another', () => {
    const reconciler = new TranscriptReconciler();

    const a = reconciler.reconcile({
      speakerId: 'speaker-a',
      sequence: 1,
      text: 'Sounds good to me.',
      timestamp: 1000,
    });
    const b = reconciler.reconcile({
      speakerId: 'speaker-b',
      sequence: 1,
      text: 'Sounds good to me.',
      timestamp: 1200,
    });

    expect(a.accepted).toBe(true);
    expect(b.accepted).toBe(true);
  });

  it('filters common Whisper silence hallucination phrases', () => {
    expect(isLikelyWhisperNoise('Thank you.')).toBe(true);
    expect(isLikelyWhisperNoise('   ')).toBe(true);
    expect(isLikelyWhisperNoise('...')).toBe(true);
    expect(isLikelyWhisperNoise('Let us begin.')).toBe(false);
  });
});
