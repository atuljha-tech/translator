import { NextRequest, NextResponse } from 'next/server';
import { defaultSpeechProvider } from '@/features/transcription/speech-provider';
import { GroqApiError } from '@/lib/groq/groq-client';
import { corsPreflightResponse, withCorsNextHeaders } from '@/lib/utils/cors';
import { logger } from '@/lib/utils/logger';
import { apiRateLimiter } from '@/lib/utils/rate-limit';
import {
  MAX_AUDIO_UPLOAD_BYTES,
  MIN_AUDIO_UPLOAD_BYTES,
  isAllowedAudioMimeType,
  isSourceLanguageOption,
  normalizeMimeType,
  sanitizeIdentifier,
} from '@/lib/utils/validation';

function getClientKey(request: NextRequest, meetingId: string): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return `${forwarded || 'local'}:${meetingId}:stt`;
}

export function OPTIONS(): NextResponse {
  return corsPreflightResponse();
}

export function GET(): NextResponse {
  return withCorsNextHeaders(
    NextResponse.json({
      endpoint: '/api/transcribe',
      method: 'POST',
      contentType: 'multipart/form-data',
      message:
        'Send audio chunks via POST multipart/form-data. Use GET /api/health to inspect server status.',
    }),
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const response = await handleTranscribe(request);
  return withCorsNextHeaders(response);
}

async function handleTranscribe(request: NextRequest): Promise<NextResponse> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: 'Invalid multipart/form-data payload.', code: 'INVALID_FORM_DATA' },
      { status: 400 },
    );
  }

  const audioField = formData.get('audio');
  const meetingIdRaw = formData.get('meetingId');
  const speakerIdRaw = formData.get('speakerId');
  const languageRaw = formData.get('language');
  const sequenceRaw = formData.get('sequence');
  const modelRaw = formData.get('model');

  const meetingId = sanitizeIdentifier(meetingIdRaw, '');
  const speakerId = sanitizeIdentifier(speakerIdRaw, '');

  if (!meetingId || !speakerId) {
    return NextResponse.json(
      { error: 'Valid meetingId and speakerId are required.', code: 'INVALID_IDS' },
      { status: 400 },
    );
  }

  const rate = apiRateLimiter.check(getClientKey(request, meetingId));
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded for transcription.', code: 'RATE_LIMITED' },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      },
    );
  }

  if (!(audioField instanceof Blob)) {
    return NextResponse.json(
      { error: 'Audio file field is required.', code: 'MISSING_AUDIO' },
      { status: 400 },
    );
  }

  if (audioField.size < MIN_AUDIO_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: 'Audio chunk is empty or too short.', code: 'EMPTY_AUDIO' },
      { status: 400 },
    );
  }

  if (audioField.size > MAX_AUDIO_UPLOAD_BYTES) {
    return NextResponse.json(
      {
        error: `Audio chunk exceeds max size of ${MAX_AUDIO_UPLOAD_BYTES} bytes.`,
        code: 'PAYLOAD_TOO_LARGE',
      },
      { status: 413 },
    );
  }

  const normalizedMime = normalizeMimeType(audioField.type);
  if (normalizedMime && !isAllowedAudioMimeType(normalizedMime)) {
    return NextResponse.json(
      {
        error: `Unsupported audio MIME type: ${normalizedMime}`,
        code: 'UNSUPPORTED_MEDIA_TYPE',
      },
      { status: 415 },
    );
  }

  const languageStr = typeof languageRaw === 'string' ? languageRaw.trim().toLowerCase() : 'auto';
  if (!isSourceLanguageOption(languageStr)) {
    return NextResponse.json(
      { error: 'Unsupported language. Expected en, hi, or auto.', code: 'UNSUPPORTED_LANGUAGE' },
      { status: 400 },
    );
  }

  const sequence = Number(sequenceRaw ?? 0);
  if (!Number.isFinite(sequence) || sequence < 0) {
    return NextResponse.json(
      { error: 'Invalid chunk sequence number.', code: 'INVALID_SEQUENCE' },
      { status: 400 },
    );
  }

  const fileName =
    audioField instanceof File && audioField.name
      ? audioField.name
      : normalizedMime.includes('wav')
        ? `chunk-${sequence}.wav`
        : normalizedMime.includes('ogg')
          ? `chunk-${sequence}.ogg`
          : `chunk-${sequence}.webm`;

  const model = typeof modelRaw === 'string' && modelRaw.trim() ? modelRaw.trim() : undefined;

  try {
    const result = await defaultSpeechProvider.transcribe(
      {
        audio: audioField,
        fileName,
        meetingId,
        speakerId,
        language: languageStr,
        sequence,
        model,
      },
      request.signal,
    );

    return NextResponse.json(
      {
        text: result.text,
        detectedLanguage: result.detectedLanguage,
        durationSeconds: result.durationSeconds,
        processingDurationMs: result.processingDurationMs,
        sequence: result.sequence,
        speakerId: result.speakerId,
        meetingId: result.meetingId,
        model: result.model,
        isLikelyEmpty: result.isLikelyEmpty,
      },
      { status: 200 },
    );
  } catch (err) {
    if (err instanceof GroqApiError) {
      logger.warn('TranscribeAPI', 'Groq STT request failed', {
        status: err.status,
        code: err.code,
        meetingId,
        sequence,
      });
      const headers: Record<string, string> = {};
      if (err.retryAfterMs) {
        headers['Retry-After'] = String(Math.ceil(err.retryAfterMs / 1000));
      }
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          retryable: err.retryable,
          retryAfterMs: err.retryAfterMs,
        },
        { status: err.status, headers },
      );
    }

    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      return NextResponse.json(
        { error: 'Speech recognition timed out.', code: 'TIMEOUT', retryable: true },
        { status: 504 },
      );
    }

    logger.error('TranscribeAPI', 'Unexpected transcription error', {
      meetingId,
      sequence,
      error: err instanceof Error ? err.message : 'unknown',
    });

    return NextResponse.json(
      { error: 'Internal speech recognition failure.', code: 'INTERNAL_ERROR', retryable: true },
      { status: 500 },
    );
  }
}
