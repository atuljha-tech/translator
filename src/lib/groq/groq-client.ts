import {
  GROQ_BASE_URL,
  GROQ_TIMEOUTS,
  assertServerSide,
  getDefaultSttModel,
  getDefaultTranslationModel,
  getGroqApiKey,
  supportsReasoningParams,
} from './groq-config';
import { logger } from '@/lib/utils/logger';

export class GroqApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    options: {
      status: number;
      code: string;
      retryable: boolean;
      retryAfterMs?: number;
    },
  ) {
    super(message);
    this.name = 'GroqApiError';
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export interface GroqTranscriptionResponse {
  text: string;
  language?: string;
  duration?: number;
  segments?: Array<{
    id: number;
    start: number;
    end: number;
    text: string;
  }>;
}

export interface GroqChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface CachedModelsEntry {
  models: string[];
  fetchedAt: number;
}

const MODELS_CACHE_TTL_MS = 60_000;
let modelsCache: CachedModelsEntry | null = null;

function requireApiKey(): string {
  const key = getGroqApiKey();
  if (!key) {
    throw new GroqApiError(
      'GROQ_API_KEY is not configured on the server. Add it to .env.local and restart the dev server.',
      { status: 503, code: 'GROQ_NOT_CONFIGURED', retryable: false },
    );
  }
  return key;
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 15_000);
  }
  return undefined;
}

async function parseErrorResponse(res: Response): Promise<GroqApiError> {
  let message = `Groq API error (HTTP ${res.status})`;
  let code = `HTTP_${res.status}`;

  try {
    const body = (await res.json()) as {
      error?: { message?: string; code?: string; type?: string };
    };
    if (body?.error?.message) {
      message = body.error.message;
    }
    if (body?.error?.code || body?.error?.type) {
      code = body.error.code ?? body.error.type ?? code;
    }
  } catch {
    // Ignore non-JSON error body
  }

  const retryable = res.status === 429 || res.status >= 500;
  let retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
  if (!retryAfterMs && res.status === 429) {
    const match = message.match(/try again in\s+(\d+(?:\.\d+)?)\s*(ms|s|m)?/i);
    if (match) {
      const value = Number(match[1]);
      const unit = (match[2] || 's').toLowerCase();
      if (Number.isFinite(value)) {
        retryAfterMs =
          unit === 'ms'
            ? value
            : unit === 'm'
              ? value * 60_000
              : Math.ceil(value * 1000);
      }
    }
  }

  return new GroqApiError(message, {
    status: res.status,
    code,
    retryable,
    retryAfterMs,
  });
}

async function withRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 1,
  signal?: AbortSignal,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      const isGroqErr = err instanceof GroqApiError;
      // Never block real-time requests waiting on long 429 cooldowns (> 1.5s)
      const waitMs =
        isGroqErr && err.retryAfterMs !== undefined ? err.retryAfterMs : 350;
      if (
        !isGroqErr ||
        !err.retryable ||
        (err.status === 429 && waitMs > 1500) ||
        attempt >= maxRetries
      ) {
        throw err;
      }
      attempt += 1;
      const delayMs = Math.min(1500, waitMs);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true },
        );
      });
    }
  }
}

export async function callGroqTranscription(params: {
  audio: Blob;
  fileName: string;
  language?: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<GroqTranscriptionResponse> {
  assertServerSide();
  const apiKey = requireApiKey();
  const model = params.model?.trim() || getDefaultSttModel();

  return withRetry(
    async () => {
      const formData = new FormData();
      formData.append('file', params.audio, params.fileName);
      formData.append('model', model);
      formData.append('response_format', 'verbose_json');
      formData.append('temperature', '0');
      if (params.language && params.language !== 'auto') {
        formData.append('language', params.language);
      }

      const timeoutSignal = AbortSignal.timeout(GROQ_TIMEOUTS.sttMs);
      const combinedSignal = params.signal
        ? AbortSignal.any([params.signal, timeoutSignal])
        : timeoutSignal;

      const response = await fetch(`${GROQ_BASE_URL}/audio/transcriptions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: formData,
        signal: combinedSignal,
      });

      if (!response.ok) {
        throw await parseErrorResponse(response);
      }

      const data = (await response.json()) as GroqTranscriptionResponse;
      return {
        text: typeof data.text === 'string' ? data.text.trim() : '',
        language: data.language,
        duration: data.duration,
        segments: Array.isArray(data.segments) ? data.segments : [],
      };
    },
    1,
    params.signal,
  );
}

export async function callGroqChatStream(params: {
  messages: GroqChatMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<{ stream: ReadableStream<Uint8Array>; model: string }> {
  assertServerSide();
  const apiKey = requireApiKey();
  const model = params.model?.trim() || getDefaultTranslationModel();

  const makeRequest = async (includeReasoningOpts: boolean): Promise<Response> => {
    const payload: Record<string, unknown> = {
      model,
      messages: params.messages,
      temperature: params.temperature ?? 0.2,
      max_completion_tokens: params.maxTokens ?? 256,
      stream: true,
    };

    if (includeReasoningOpts && supportsReasoningParams(model)) {
      payload.reasoning_effort = 'low';
      payload.reasoning_format = 'hidden';
    }

    const timeoutSignal = AbortSignal.timeout(GROQ_TIMEOUTS.translationMs);
    const combinedSignal = params.signal
      ? AbortSignal.any([params.signal, timeoutSignal])
      : timeoutSignal;

    return fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: combinedSignal,
    });
  };

  return withRetry(
    async () => {
      let response = await makeRequest(true);
      if (response.status === 400 && supportsReasoningParams(model)) {
        // Fallback if model variant rejects reasoning parameters
        logger.warn('GroqClient', 'Retrying chat completion without reasoning params', {
          model,
        });
        response = await makeRequest(false);
      }

      if (!response.ok) {
        throw await parseErrorResponse(response);
      }
      if (!response.body) {
        throw new GroqApiError('Groq returned an empty response stream.', {
          status: 502,
          code: 'EMPTY_STREAM',
          retryable: true,
        });
      }

      return { stream: response.body, model };
    },
    1,
    params.signal,
  );
}

export async function callGroqChatOnce(params: {
  messages: GroqChatMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<{ content: string; model: string }> {
  assertServerSide();
  const apiKey = requireApiKey();
  const model = params.model?.trim() || getDefaultTranslationModel();

  const makeRequest = async (includeReasoningOpts: boolean): Promise<Response> => {
    const payload: Record<string, unknown> = {
      model,
      messages: params.messages,
      temperature: params.temperature ?? 0.2,
      max_completion_tokens: params.maxTokens ?? 256,
      stream: false,
    };

    if (includeReasoningOpts && supportsReasoningParams(model)) {
      payload.reasoning_effort = 'low';
      payload.reasoning_format = 'hidden';
    }

    const timeoutSignal = AbortSignal.timeout(GROQ_TIMEOUTS.translationMs);
    const combinedSignal = params.signal
      ? AbortSignal.any([params.signal, timeoutSignal])
      : timeoutSignal;

    return fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: combinedSignal,
    });
  };

  return withRetry(
    async () => {
      let response = await makeRequest(true);
      if (response.status === 400 && supportsReasoningParams(model)) {
        response = await makeRequest(false);
      }
      if (!response.ok) {
        throw await parseErrorResponse(response);
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const content = data.choices?.[0]?.message?.content?.trim() ?? '';
      return { content, model };
    },
    1,
    params.signal,
  );
}

export async function fetchAvailableGroqModels(): Promise<string[]> {
  assertServerSide();
  const apiKey = getGroqApiKey();
  if (!apiKey) return [];

  const now = Date.now();
  if (modelsCache && now - modelsCache.fetchedAt < MODELS_CACHE_TTL_MS) {
    return modelsCache.models;
  }

  try {
    const res = await fetch(`${GROQ_BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(GROQ_TIMEOUTS.modelsMs),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: Array<{ id?: string; active?: boolean }> };
    const models = (data.data ?? [])
      .filter((m) => m.id && m.active !== false)
      .map((m) => m.id as string)
      .sort();
    modelsCache = { models, fetchedAt: now };
    return models;
  } catch (err) {
    logger.warn('GroqClient', 'Failed to list Groq models', {
      error: err instanceof Error ? err.message : 'unknown',
    });
    return [];
  }
}
