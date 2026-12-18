import type { AudioChunkPayload } from '@/types/audio';
import type { TranscriptionResult } from '@/types/transcription';
import {
  HttpPipelineError,
  LaneBoundedQueue,
  QueueBackpressureError,
} from '@/features/transcription/transcription-queue';

export interface TranscribeClientResponse {
  text: string;
  detectedLanguage: string | null;
  durationSeconds: number | null;
  processingDurationMs: number;
  sequence: number;
  speakerId: string;
  meetingId: string;
  model: string;
  isLikelyEmpty: boolean;
}

const MAX_CLIENT_COOLDOWN_MS = 20_000;

export class TranscriptionPipelineClient {
  private readonly queue: LaneBoundedQueue<TranscriptionResult>;
  private cooldownUntil = 0;

  constructor(onDrop?: (count: number) => void) {
    this.queue = new LaneBoundedQueue<TranscriptionResult>({
      maxQueueSize: 2,
      concurrency: 1,
      maxRetries: 0,
      baseBackoffMs: 500,
      onDrop,
    });
  }

  getRemainingCooldownMs(): number {
    return Math.max(0, this.cooldownUntil - Date.now());
  }

  enqueueChunk(
    payload: AudioChunkPayload,
    sttModel?: string,
  ): Promise<TranscriptionResult> {
    const remainingCooldown = this.getRemainingCooldownMs();
    if (remainingCooldown > 0) {
      return Promise.reject(
        new QueueBackpressureError(
          `Paused for Groq rate limit cooldown (${Math.ceil(remainingCooldown / 1000)}s)`,
        ),
      );
    }

    const { metadata, blob } = payload;
    return this.queue.enqueue(
      metadata.speakerId,
      `${metadata.speakerId}-${metadata.sequence}`,
      async (signal) => {
        const innerCooldown = this.getRemainingCooldownMs();
        if (innerCooldown > 0) {
          throw new QueueBackpressureError(
            `Paused for Groq rate limit cooldown (${Math.ceil(innerCooldown / 1000)}s)`,
          );
        }

        const formData = new FormData();
        formData.append('audio', blob, `chunk-${metadata.sequence}.wav`);
        formData.append('meetingId', metadata.meetingId);
        formData.append('speakerId', metadata.speakerId);
        formData.append('language', metadata.sourceLanguage);
        formData.append('sequence', String(metadata.sequence));
        if (sttModel) {
          formData.append('model', sttModel);
        }

        const response = await fetch('/api/transcribe', {
          method: 'POST',
          body: formData,
          signal,
        });

        if (!response.ok) {
          let errMessage = `Transcription failed (HTTP ${response.status})`;
          let retryable = response.status === 429 || response.status >= 500;
          let retryAfterMs = 0;

          const retryHeader = response.headers.get('retry-after');
          if (retryHeader) {
            const sec = Number(retryHeader);
            if (Number.isFinite(sec) && sec > 0) {
              retryAfterMs = sec * 1000;
            }
          }

          try {
            const errJson = (await response.json()) as {
              error?: string;
              retryable?: boolean;
              retryAfterMs?: number;
            };
            if (errJson.error) errMessage = errJson.error;
            if (typeof errJson.retryable === 'boolean') retryable = errJson.retryable;
            if (typeof errJson.retryAfterMs === 'number' && errJson.retryAfterMs > 0) {
              retryAfterMs = Math.max(retryAfterMs, errJson.retryAfterMs);
            }
          } catch {
            // Ignore
          }

          if (response.status === 429) {
            const waitMs = Math.min(
              MAX_CLIENT_COOLDOWN_MS,
              Math.max(retryAfterMs, 7000),
            );
            this.cooldownUntil = Date.now() + waitMs;
          }

          throw new HttpPipelineError(errMessage, response.status, retryable);
        }

        const data = (await response.json()) as TranscribeClientResponse;
        return {
          text: data.text,
          detectedLanguage: data.detectedLanguage,
          durationSeconds: data.durationSeconds,
          processingDurationMs: data.processingDurationMs,
          sequence: data.sequence,
          speakerId: data.speakerId,
          meetingId: data.meetingId,
          segments: [],
          model: data.model,
          isLikelyEmpty: data.isLikelyEmpty,
        };
      },
    );
  }

  getStats(): { pending: number; active: number } {
    return this.queue.getStats();
  }

  dispose(): void {
    this.queue.dispose();
  }
}
