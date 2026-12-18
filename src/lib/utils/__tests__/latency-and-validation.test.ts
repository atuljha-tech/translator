import { describe, expect, it } from 'vitest';
import { computeLatencySample, summarizeLatencies } from '../latency';
import { SlidingWindowRateLimiter } from '../rate-limit';
import {
  isAllowedAudioMimeType,
  normalizeLanguageCode,
  sanitizeIdentifier,
} from '../validation';

describe('Latency instrumentation', () => {
  it('computes STT, translation, and summary percentiles accurately', () => {
    const s1 = computeLatencySample('1', 'Alice', {
      audioCaptureStart: 1000,
      chunkCompleted: 3000,
      sttRequestStart: 3010,
      sttResponseComplete: 3310,
      translationRequestStart: 3320,
      translationComplete: 3620,
      subtitleRendered: 3630,
    });
    const s2 = computeLatencySample('2', 'Bob', {
      audioCaptureStart: 5000,
      chunkCompleted: 7000,
      sttRequestStart: 7010,
      sttResponseComplete: 7510,
      translationRequestStart: 7520,
      translationComplete: 7920,
      subtitleRendered: 7930,
    });

    expect(s1.sttLatencyMs).toBe(300);
    expect(s1.translationLatencyMs).toBe(300);
    expect(s1.endToEndLatencyMs).toBe(2630);

    const summary = summarizeLatencies([s1, s2]);
    expect(summary.count).toBe(2);
    expect(summary.avgSttMs).toBe(400);
    expect(summary.avgTranslationMs).toBe(350);
    expect(summary.p50EndToEndMs).toBe(2630);
    expect(summary.p95EndToEndMs).toBe(2930);
  });
});

describe('Validation & Rate Limiting', () => {
  it('validates audio MIME types with codec parameters', () => {
    expect(isAllowedAudioMimeType('audio/webm;codecs=opus')).toBe(true);
    expect(isAllowedAudioMimeType('audio/wav')).toBe(true);
    expect(isAllowedAudioMimeType('text/plain')).toBe(false);
  });

  it('normalizes language codes and sanitizes identifiers', () => {
    expect(normalizeLanguageCode('Hindi')).toBe('hi');
    expect(normalizeLanguageCode('en-US')).toBe('en');
    expect(sanitizeIdentifier('room 123!@#', 'fallback')).toBe('room123');
    expect(sanitizeIdentifier('!!!', 'fallback')).toBe('fallback');
  });

  it('enforces sliding-window rate limit', () => {
    const limiter = new SlidingWindowRateLimiter(2, 1000);
    expect(limiter.check('ip:room', 100).allowed).toBe(true);
    expect(limiter.check('ip:room', 200).allowed).toBe(true);
    const blocked = limiter.check('ip:room', 300);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(limiter.check('ip:room', 1200).allowed).toBe(true);
  });
});
