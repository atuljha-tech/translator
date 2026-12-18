import { NextRequest, NextResponse } from 'next/server';
import { serverTranslationContext } from '@/features/translation/translation-context';
import { defaultTranslationProvider } from '@/features/translation/translation-provider';
import { GroqApiError } from '@/lib/groq/groq-client';
import { CORS_HEADERS, corsPreflightResponse, withCorsHeaders, withCorsNextHeaders } from '@/lib/utils/cors';
import { logger } from '@/lib/utils/logger';
import { apiRateLimiter } from '@/lib/utils/rate-limit';
import {
  MAX_CONTEXT_TURNS,
  MAX_TRANSCRIPT_CHARS,
  isSupportedLanguage,
  sanitizeIdentifier,
} from '@/lib/utils/validation';
import type { ConversationTurn } from '@/types/translation';

interface TranslateRequestBody {
  transcript?: unknown;
  sourceLanguage?: unknown;
  targetLanguage?: unknown;
  meetingId?: unknown;
  speakerId?: unknown;
  speakerName?: unknown;
  sequence?: unknown;
  context?: unknown;
  model?: unknown;
  stream?: unknown;
}

function getClientKey(request: NextRequest, meetingId: string): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return `${forwarded || 'local'}:${meetingId}:translate`;
}

function sanitizeContext(raw: unknown): ConversationTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-MAX_CONTEXT_TURNS)
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      speakerId: sanitizeIdentifier(item.speakerId, 'speaker'),
      speakerName:
        typeof item.speakerName === 'string' ? item.speakerName.slice(0, 64) : undefined,
      sourceLanguage:
        typeof item.sourceLanguage === 'string' ? item.sourceLanguage.slice(0, 16) : 'auto',
      targetLanguage: isSupportedLanguage(item.targetLanguage) ? item.targetLanguage : 'en',
      originalText:
        typeof item.originalText === 'string' ? item.originalText.slice(0, 500) : '',
      translatedText:
        typeof item.translatedText === 'string' ? item.translatedText.slice(0, 500) : '',
      timestamp: typeof item.timestamp === 'number' ? item.timestamp : Date.now(),
    }))
    .filter((turn) => turn.originalText.length > 0 && turn.translatedText.length > 0);
}

export function OPTIONS(): NextResponse {
  return corsPreflightResponse();
}

export async function POST(request: NextRequest): Promise<Response> {
  const response = await handleTranslatePost(request);
  return withCorsHeaders(response);
}

async function handleTranslatePost(request: NextRequest): Promise<Response> {
  let body: TranslateRequestBody;
  try {
    body = (await request.json()) as TranslateRequestBody;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.', code: 'INVALID_JSON' },
      { status: 400 },
    );
  }

  const meetingId = sanitizeIdentifier(body.meetingId, '');
  const speakerId = sanitizeIdentifier(body.speakerId, '');
  if (!meetingId || !speakerId) {
    return NextResponse.json(
      { error: 'Valid meetingId and speakerId are required.', code: 'INVALID_IDS' },
      { status: 400 },
    );
  }

  const rate = apiRateLimiter.check(getClientKey(request, meetingId));
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded for translation.', code: 'RATE_LIMITED' },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      },
    );
  }

  const transcript = typeof body.transcript === 'string' ? body.transcript.trim() : '';
  if (!transcript) {
    return NextResponse.json(
      { error: 'Non-empty transcript is required.', code: 'EMPTY_TRANSCRIPT' },
      { status: 400 },
    );
  }

  if (transcript.length > MAX_TRANSCRIPT_CHARS) {
    return NextResponse.json(
      {
        error: `Transcript exceeds max length of ${MAX_TRANSCRIPT_CHARS} characters.`,
        code: 'TRANSCRIPT_TOO_LONG',
      },
      { status: 400 },
    );
  }

  if (!isSupportedLanguage(body.targetLanguage)) {
    return NextResponse.json(
      { error: 'targetLanguage must be "en" or "hi".', code: 'UNSUPPORTED_LANGUAGE' },
      { status: 400 },
    );
  }

  const sourceLanguage =
    typeof body.sourceLanguage === 'string' && body.sourceLanguage.trim()
      ? body.sourceLanguage.trim().toLowerCase()
      : 'auto';

  const sequence =
    typeof body.sequence === 'number' && Number.isFinite(body.sequence) ? body.sequence : 0;
  const speakerName =
    typeof body.speakerName === 'string' ? body.speakerName.trim().slice(0, 64) : undefined;
  const model =
    typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;
  const context = sanitizeContext(body.context);
  const wantsStream = body.stream !== false;

  const translationRequest = {
    transcript,
    sourceLanguage,
    targetLanguage: body.targetLanguage,
    meetingId,
    speakerId,
    speakerName,
    sequence,
    context,
    model,
  };

  if (!wantsStream) {
    try {
      const result = await defaultTranslationProvider.translate(
        translationRequest,
        request.signal,
      );
      return NextResponse.json(result, { status: 200 });
    } catch (err) {
      return handleTranslationError(err, meetingId, sequence);
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        );
      };

      try {
        const result = await defaultTranslationProvider.translateStream(
          translationRequest,
          (delta, accumulated) => {
            sendEvent('delta', { delta, accumulated });
          },
          request.signal,
        );
        sendEvent('done', result);
      } catch (err) {
        const payload = formatErrorPayload(err, meetingId, sequence);
        sendEvent('error', payload);
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      ...CORS_HEADERS,
    },
  });
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const meetingId = sanitizeIdentifier(request.nextUrl.searchParams.get('meetingId'), '');
  if (!meetingId) {
    return withCorsNextHeaders(
      NextResponse.json(
        { error: 'Valid meetingId query parameter is required.', code: 'INVALID_IDS' },
        { status: 400 },
      ),
    );
  }

  serverTranslationContext.clearMeeting(meetingId);
  return withCorsNextHeaders(
    NextResponse.json({ cleared: true, meetingId }, { status: 200 }),
  );
}

function formatErrorPayload(
  err: unknown,
  meetingId: string,
  sequence: number,
): { error: string; code: string; status: number; retryable: boolean } {
  if (err instanceof GroqApiError) {
    logger.warn('TranslateAPI', 'Groq translation request failed', {
      status: err.status,
      code: err.code,
      meetingId,
      sequence,
    });
    return {
      error: err.message,
      code: err.code,
      status: err.status,
      retryable: err.retryable,
    };
  }

  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return {
      error: 'Translation request timed out.',
      code: 'TIMEOUT',
      status: 504,
      retryable: true,
    };
  }

  logger.error('TranslateAPI', 'Unexpected translation error', {
    meetingId,
    sequence,
    error: err instanceof Error ? err.message : 'unknown',
  });
  return {
    error: 'Internal translation failure.',
    code: 'INTERNAL_ERROR',
    status: 500,
    retryable: true,
  };
}

function handleTranslationError(
  err: unknown,
  meetingId: string,
  sequence: number,
): NextResponse {
  const payload = formatErrorPayload(err, meetingId, sequence);
  return NextResponse.json(
    { error: payload.error, code: payload.code, retryable: payload.retryable },
    { status: payload.status },
  );
}
