'use client';

import { useCallback, useMemo, useState } from 'react';
import {
  type LatencySample,
  type LatencySummary,
  computeLatencySample,
  summarizeLatencies,
} from '@/lib/utils/latency';
import type { LatencyTimestamps } from '@/types/translation';

const MAX_LATENCY_SAMPLES = 100;

export function useLatency() {
  const [samples, setSamples] = useState<LatencySample[]>([]);
  const [droppedChunks, setDroppedChunks] = useState(0);

  const recordSample = useCallback(
    (id: string, speakerName: string, timestamps: LatencyTimestamps) => {
      const sample = computeLatencySample(id, speakerName, timestamps);
      setSamples((prev) => {
        const idx = prev.findIndex((s) => s.id === id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = sample;
          return next;
        }
        return [...prev, sample].slice(-MAX_LATENCY_SAMPLES);
      });
    },
    [],
  );

  const incrementDropped = useCallback((count = 1) => {
    setDroppedChunks((prev) => prev + count);
  }, []);

  const resetLatency = useCallback(() => {
    setSamples([]);
    setDroppedChunks(0);
  }, []);

  const summary: LatencySummary = useMemo(() => summarizeLatencies(samples), [samples]);

  return {
    samples,
    summary,
    droppedChunks,
    recordSample,
    incrementDropped,
    resetLatency,
  };
}
