export interface QueueOptions {
  /** Max queued pending jobs per participant lane before oldest stale job is dropped */
  maxQueueSize: number;
  /** Max concurrent in-flight requests per participant lane */
  concurrency: number;
  /** Retry count on transient errors */
  maxRetries: number;
  /** Base exponential backoff delay (ms) */
  baseBackoffMs: number;
  onDrop?: (droppedCount: number) => void;
}

interface QueuedTask<T> {
  id: string;
  run: (signal: AbortSignal) => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

export class LaneBoundedQueue<T> {
  private readonly options: QueueOptions;
  private readonly lanes = new Map<
    string,
    {
      pending: Array<QueuedTask<T>>;
      activeCount: number;
    }
  >();
  private readonly abortController = new AbortController();
  private disposed = false;

  constructor(options: Partial<QueueOptions> = {}) {
    this.options = {
      maxQueueSize: options.maxQueueSize ?? 4,
      concurrency: options.concurrency ?? 2,
      maxRetries: options.maxRetries ?? 1,
      baseBackoffMs: options.baseBackoffMs ?? 300,
      onDrop: options.onDrop,
    };
  }

  enqueue(laneId: string, id: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error('Queue has been disposed.'));
    }

    const lane = this.lanes.get(laneId) ?? { pending: [], activeCount: 0 };
    this.lanes.set(laneId, lane);

    return new Promise<T>((resolve, reject) => {
      if (lane.pending.length >= this.options.maxQueueSize) {
        const dropped = lane.pending.shift();
        if (dropped) {
          dropped.reject(new QueueBackpressureError(`Dropped stale task ${dropped.id}`));
          this.options.onDrop?.(1);
        }
      }

      lane.pending.push({ id, run, resolve, reject });
      this.pumpLane(laneId);
    });
  }

  getStats(): { pending: number; active: number } {
    let pending = 0;
    let active = 0;
    for (const lane of this.lanes.values()) {
      pending += lane.pending.length;
      active += lane.activeCount;
    }
    return { pending, active };
  }

  dispose(): void {
    this.disposed = true;
    this.abortController.abort();
    for (const lane of this.lanes.values()) {
      while (lane.pending.length > 0) {
        const task = lane.pending.shift();
        task?.reject(new Error('Queue disposed'));
      }
    }
    this.lanes.clear();
  }

  private pumpLane(laneId: string): void {
    if (this.disposed) return;
    const lane = this.lanes.get(laneId);
    if (!lane) return;

    while (lane.activeCount < this.options.concurrency && lane.pending.length > 0) {
      const task = lane.pending.shift();
      if (!task) break;
      lane.activeCount += 1;

      void this.executeWithRetry(task)
        .then((res) => task.resolve(res))
        .catch((err) => task.reject(err))
        .finally(() => {
          lane.activeCount -= 1;
          this.pumpLane(laneId);
        });
    }
  }

  private async executeWithRetry(task: QueuedTask<T>): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        return await task.run(this.abortController.signal);
      } catch (err) {
        if (this.disposed || this.abortController.signal.aborted) {
          throw err;
        }
        const retryable = isRetryableError(err);
        if (!retryable || attempt >= this.options.maxRetries) {
          throw err;
        }
        attempt += 1;
        const delayMs = this.options.baseBackoffMs * 2 ** (attempt - 1);
        await sleep(delayMs, this.abortController.signal);
      }
    }
  }
}

export class QueueBackpressureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueueBackpressureError';
  }
}

export class HttpPipelineError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = 'HttpPipelineError';
    this.status = status;
    this.retryable = retryable;
  }
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof HttpPipelineError) {
    return err.retryable;
  }
  if (err instanceof TypeError) {
    // Network fetch failure
    return true;
  }
  return false;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}
