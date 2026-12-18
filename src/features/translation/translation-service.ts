import { HttpPipelineError, LaneBoundedQueue } from '@/features/transcription/transcription-queue';
import type { TranslationRequest, TranslationResult } from '@/types/translation';

export class TranslationPipelineClient {
  private readonly queue: LaneBoundedQueue<TranslationResult>;

  constructor(onDrop?: (count: number) => void) {
    this.queue = new LaneBoundedQueue<TranslationResult>({
      maxQueueSize: 6,
      concurrency: 2,
      maxRetries: 1,
      baseBackoffMs: 350,
      onDrop,
    });
  }

  enqueueTranslation(
    request: TranslationRequest,
    callbacks?: {
      onFirstToken?: () => void;
      onDelta?: (accumulated: string) => void;
    },
  ): Promise<TranslationResult> {
    return this.queue.enqueue(
      request.speakerId,
      `${request.speakerId}-${request.sequence}`,
      async (signal) => {
        const response = await fetch('/api/translate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...request,
            stream: true,
          }),
          signal,
        });

        if (!response.ok) {
          let errMessage = `Translation failed (HTTP ${response.status})`;
          let retryable = response.status === 429 || response.status >= 500;
          try {
            const errJson = (await response.json()) as {
              error?: string;
              retryable?: boolean;
            };
            if (errJson.error) errMessage = errJson.error;
            if (typeof errJson.retryable === 'boolean') retryable = errJson.retryable;
          } catch {
            // Ignore
          }
          throw new HttpPipelineError(errMessage, response.status, retryable);
        }

        const contentType = response.headers.get('content-type') ?? '';
        if (!contentType.includes('text/event-stream') || !response.body) {
          return (await response.json()) as TranslationResult;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let firstTokenSeen = false;
        let finalResult: TranslationResult | null = null;

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            const events = buffer.split('\n\n');
            buffer = events.pop() ?? '';

            for (const block of events) {
              const lines = block.split('\n');
              let eventName = 'message';
              let dataLine = '';

              for (const line of lines) {
                if (line.startsWith('event:')) {
                  eventName = line.slice(6).trim();
                } else if (line.startsWith('data:')) {
                  dataLine += line.slice(5).trim();
                }
              }

              if (!dataLine) continue;
              const parsed = JSON.parse(dataLine) as Record<string, unknown>;

              if (eventName === 'delta') {
                if (!firstTokenSeen) {
                  firstTokenSeen = true;
                  callbacks?.onFirstToken?.();
                }
                const accumulated =
                  typeof parsed.accumulated === 'string' ? parsed.accumulated : '';
                if (accumulated) {
                  callbacks?.onDelta?.(accumulated);
                }
              } else if (eventName === 'done') {
                finalResult = parsed as unknown as TranslationResult;
              } else if (eventName === 'error') {
                const msg =
                  typeof parsed.error === 'string'
                    ? parsed.error
                    : 'Translation stream error';
                const status = typeof parsed.status === 'number' ? parsed.status : 500;
                const retryable =
                  typeof parsed.retryable === 'boolean' ? parsed.retryable : false;
                throw new HttpPipelineError(msg, status, retryable);
              }
            }
          }
        } finally {
          reader.releaseLock();
        }

        if (!finalResult) {
          throw new HttpPipelineError('Translation stream closed prematurely.', 502, true);
        }

        return finalResult;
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
