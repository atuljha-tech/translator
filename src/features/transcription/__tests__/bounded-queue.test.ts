import { describe, expect, it, vi } from 'vitest';
import {
  HttpPipelineError,
  LaneBoundedQueue,
  QueueBackpressureError,
} from '../transcription-queue';

describe('LaneBoundedQueue', () => {
  it('enforces maxQueueSize per lane by dropping oldest stale tasks', async () => {
    const onDrop = vi.fn();
    const queue = new LaneBoundedQueue<string>({
      maxQueueSize: 2,
      concurrency: 1,
      maxRetries: 0,
      onDrop,
    });

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = queue.enqueue('speaker-a', '1', async () => {
      await firstGate;
      return 't1';
    });
    const p2 = queue.enqueue('speaker-a', '2', async () => 't2');
    const p3 = queue.enqueue('speaker-a', '3', async () => 't3');
    // Adding p4 should drop p2 (oldest pending)
    const p4 = queue.enqueue('speaker-a', '4', async () => 't4');

    // Attach catch before resolving so unhandled rejection isn't triggered
    const p2Caught = p2.catch((e) => e);
    releaseFirst();

    expect(await p1).toBe('t1');
    expect(await p2Caught).toBeInstanceOf(QueueBackpressureError);
    expect(await p3).toBe('t3');
    expect(await p4).toBe('t4');
    expect(onDrop).toHaveBeenCalledWith(1);
  });

  it('processes different speaker lanes independently without head-of-line blocking', async () => {
    const queue = new LaneBoundedQueue<string>({
      maxQueueSize: 4,
      concurrency: 1,
      maxRetries: 0,
    });

    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });

    const slowA = queue.enqueue('speaker-a', 'a1', async () => {
      await slowGate;
      return 'slow-done';
    });

    const fastB = await queue.enqueue('speaker-b', 'b1', async () => 'fast-b');
    expect(fastB).toBe('fast-b');

    releaseSlow();
    expect(await slowA).toBe('slow-done');
  });

  it('retries retryable HttpPipelineError once before succeeding', async () => {
    const queue = new LaneBoundedQueue<string>({
      maxQueueSize: 4,
      concurrency: 1,
      maxRetries: 1,
      baseBackoffMs: 10,
    });

    let attempts = 0;
    const result = await queue.enqueue('speaker-a', 'retry-1', async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new HttpPipelineError('Temporary 429', 429, true);
      }
      return 'recovered';
    });

    expect(attempts).toBe(2);
    expect(result).toBe('recovered');
  });
});
