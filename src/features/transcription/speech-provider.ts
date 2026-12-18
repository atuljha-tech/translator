import { GroqApiError, callGroqTranscription } from '@/lib/groq/groq-client';
import { getDefaultSttModel } from '@/lib/groq/groq-config';
import { logger } from '@/lib/utils/logger';
import { normalizeLanguageCode } from '@/lib/utils/validation';
import type {
  SpeechRecognitionProvider,
  TranscriptionInput,
  TranscriptionResult,
} from '@/types/transcription';

const HALLUCINATION_PHRASES = new Set([
  'thank you',
  'thank you.',
  'thanks for watching',
  'thanks for watching.',
  'thank you for watching',
  'thank you for watching.',
  'subtitles by the amara.org community',
  'you',
  'bye',
  'bye.',
  'um',
  'um.',
  'uh',
  'uh.',
  'hmm',
  'hmm.',
  'ah',
  '...',
  '.',
]);

export function isLikelyWhisperNoise(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (trimmed.length <= 1) return true;
  if (HALLUCINATION_PHRASES.has(trimmed.toLowerCase())) return true;
  // Filter pure punctuation / whitespace
  if (/^[\p{P}\p{S}\s]+$/u.test(trimmed)) return true;
  return false;
}

export class GroqSpeechRecognitionProvider implements SpeechRecognitionProvider {
  readonly name = 'groq-whisper';
  readonly supportsStreaming = false;

  async transcribe(
    input: TranscriptionInput,
    signal?: AbortSignal,
  ): Promise<TranscriptionResult> {
    const startMs = Date.now();
    const primaryModel = input.model?.trim() || getDefaultSttModel();
    let usedModel = primaryModel;
    let response;

    try {
      response = await callGroqTranscription({
        audio: input.audio,
        fileName: input.fileName,
        language: input.language,
        model: primaryModel,
        signal,
      });
    } catch (err) {
      // If primary Whisper model hits Groq rate/quota limit (429), immediately fall back to the alternate model
      if (err instanceof GroqApiError && err.status === 429) {
        const fallbackModel =
          primaryModel === 'whisper-large-v3-turbo'
            ? 'whisper-large-v3'
            : 'whisper-large-v3-turbo';
        logger.warn('SpeechProvider', 'Primary STT model rate-limited; falling back', {
          primaryModel,
          fallbackModel,
          meetingId: input.meetingId,
        });
        usedModel = fallbackModel;
        response = await callGroqTranscription({
          audio: input.audio,
          fileName: input.fileName,
          language: input.language,
          model: fallbackModel,
          signal,
        });
      } else {
        throw err;
      }
    }

    const processingDurationMs = Date.now() - startMs;
    const text = response.text.trim();
    let detectedLanguage = response.language
      ? normalizeLanguageCode(response.language)
      : input.language !== 'auto'
        ? input.language
        : null;

    if (/[\u0900-\u097F]/.test(text)) {
      detectedLanguage = 'hi';
    } else if (detectedLanguage === 'ur' || detectedLanguage === 'urdu') {
      detectedLanguage = 'hi';
    }

    // In Hindi/English auto mode, filter out spurious non-EN/HI Whisper noise detections (e.g., Spanish/Welsh on mic static)
    const isUnsupportedAutoNoise =
      input.language === 'auto' &&
      detectedLanguage !== null &&
      detectedLanguage !== 'en' &&
      detectedLanguage !== 'hi';

    return {
      text,
      detectedLanguage,
      durationSeconds: response.duration ?? null,
      processingDurationMs,
      sequence: input.sequence,
      speakerId: input.speakerId,
      meetingId: input.meetingId,
      segments: response.segments ?? [],
      model: usedModel,
      isLikelyEmpty: isLikelyWhisperNoise(text) || isUnsupportedAutoNoise,
    };
  }
}

export const defaultSpeechProvider: SpeechRecognitionProvider =
  new GroqSpeechRecognitionProvider();
