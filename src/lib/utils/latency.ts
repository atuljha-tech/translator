import type { LatencyTimestamps } from '@/types/translation';

export interface LatencySample {
  id: string;
  speakerName: string;
  sttLatencyMs: number | null;
  translationLatencyMs: number | null;
  endToEndLatencyMs: number | null;
  processingOnlyMs: number | null;
  timestamp: number;
}

export interface LatencySummary {
  count: number;
  avgSttMs: number | null;
  avgTranslationMs: number | null;
  avgEndToEndMs: number | null;
  p50EndToEndMs: number | null;
  p95EndToEndMs: number | null;
  lastSample: LatencySample | null;
}

export function computeLatencySample(
  id: string,
  speakerName: string,
  ts: LatencyTimestamps,
): LatencySample {
  const sttLatencyMs =
    ts.sttRequestStart !== undefined && ts.sttResponseComplete !== undefined
      ? Math.max(0, ts.sttResponseComplete - ts.sttRequestStart)
      : null;

  const translationLatencyMs =
    ts.translationRequestStart !== undefined && ts.translationComplete !== undefined
      ? Math.max(0, ts.translationComplete - ts.translationRequestStart)
      : null;

  const endAnchor = ts.subtitleRendered ?? ts.translationComplete;
  const startAnchor = ts.audioCaptureStart ?? ts.chunkCompleted ?? ts.sttRequestStart;

  const endToEndLatencyMs =
    startAnchor !== undefined && endAnchor !== undefined
      ? Math.max(0, endAnchor - startAnchor)
      : null;

  const processingOnlyMs =
    ts.chunkCompleted !== undefined && endAnchor !== undefined
      ? Math.max(0, endAnchor - ts.chunkCompleted)
      : null;

  return {
    id,
    speakerName,
    sttLatencyMs,
    translationLatencyMs,
    endToEndLatencyMs,
    processingOnlyMs,
    timestamp: endAnchor ?? Date.now(),
  };
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx]);
}

export function average(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Math.round(sum / values.length);
}

export function summarizeLatencies(samples: LatencySample[]): LatencySummary {
  const stt = samples
    .map((s) => s.sttLatencyMs)
    .filter((v): v is number => v !== null);
  const trans = samples
    .map((s) => s.translationLatencyMs)
    .filter((v): v is number => v !== null);
  const e2e = samples
    .map((s) => s.endToEndLatencyMs)
    .filter((v): v is number => v !== null);

  return {
    count: samples.length,
    avgSttMs: average(stt),
    avgTranslationMs: average(trans),
    avgEndToEndMs: average(e2e),
    p50EndToEndMs: percentile(e2e, 50),
    p95EndToEndMs: percentile(e2e, 95),
    lastSample: samples.length > 0 ? samples[samples.length - 1] : null,
  };
}
