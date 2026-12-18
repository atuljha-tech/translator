import { callGroqChatOnce, callGroqChatStream } from '@/lib/groq/groq-client';
import { getDefaultTranslationModel } from '@/lib/groq/groq-config';
import { normalizeLanguageCode } from '@/lib/utils/validation';
import type {
  TranslationProvider,
  TranslationRequest,
  TranslationResult,
} from '@/types/translation';
import { buildTranslationMessages, cleanTranslatedOutput } from './translation-prompt';
import { serverTranslationCache } from './translation-cache';
import { serverTranslationContext } from './translation-context';

export class GroqTranslationProvider implements TranslationProvider {
  readonly name = 'groq-chat';

  async translate(
    request: TranslationRequest,
    signal?: AbortSignal,
  ): Promise<TranslationResult> {
    const startMs = Date.now();
    const normSource = normalizeLanguageCode(request.sourceLanguage);
    const model = request.model?.trim() || getDefaultTranslationModel();

    if (normSource === request.targetLanguage) {
      return {
        originalText: request.transcript,
        translatedText: request.transcript,
        sourceLanguage: normSource,
        targetLanguage: request.targetLanguage,
        speakerId: request.speakerId,
        sequence: request.sequence,
        timestamp: Date.now(),
        processingDurationMs: 0,
        model,
        cached: true,
      };
    }

    const cached = serverTranslationCache.get(
      normSource,
      request.targetLanguage,
      request.transcript,
    );
    if (cached) {
      return {
        originalText: request.transcript,
        translatedText: cached.translatedText,
        sourceLanguage: normSource,
        targetLanguage: request.targetLanguage,
        speakerId: request.speakerId,
        sequence: request.sequence,
        timestamp: Date.now(),
        processingDurationMs: Date.now() - startMs,
        model: cached.model,
        cached: true,
      };
    }

    const serverContext = serverTranslationContext.getContext(request.meetingId);
    const mergedContext =
      request.context && request.context.length > 0 ? request.context : serverContext;
    const messages = buildTranslationMessages(request, mergedContext);

    const { content, model: usedModel } = await callGroqChatOnce({
      messages,
      model,
      signal,
    });

    const translatedText = cleanTranslatedOutput(content);

    serverTranslationCache.set(
      normSource,
      request.targetLanguage,
      request.transcript,
      translatedText,
      usedModel,
    );

    serverTranslationContext.addTurn(request.meetingId, {
      speakerId: request.speakerId,
      speakerName: request.speakerName,
      sourceLanguage: normSource,
      targetLanguage: request.targetLanguage,
      originalText: request.transcript,
      translatedText,
      timestamp: Date.now(),
    });

    return {
      originalText: request.transcript,
      translatedText,
      sourceLanguage: normSource,
      targetLanguage: request.targetLanguage,
      speakerId: request.speakerId,
      sequence: request.sequence,
      timestamp: Date.now(),
      processingDurationMs: Date.now() - startMs,
      model: usedModel,
      cached: false,
    };
  }

  async translateStream(
    request: TranslationRequest,
    onToken: (delta: string, accumulated: string) => void,
    signal?: AbortSignal,
  ): Promise<TranslationResult> {
    const startMs = Date.now();
    const normSource = normalizeLanguageCode(request.sourceLanguage);
    const model = request.model?.trim() || getDefaultTranslationModel();

    if (normSource === request.targetLanguage) {
      onToken(request.transcript, request.transcript);
      return {
        originalText: request.transcript,
        translatedText: request.transcript,
        sourceLanguage: normSource,
        targetLanguage: request.targetLanguage,
        speakerId: request.speakerId,
        sequence: request.sequence,
        timestamp: Date.now(),
        processingDurationMs: 0,
        model,
        cached: true,
      };
    }

    const cached = serverTranslationCache.get(
      normSource,
      request.targetLanguage,
      request.transcript,
    );
    if (cached) {
      onToken(cached.translatedText, cached.translatedText);
      return {
        originalText: request.transcript,
        translatedText: cached.translatedText,
        sourceLanguage: normSource,
        targetLanguage: request.targetLanguage,
        speakerId: request.speakerId,
        sequence: request.sequence,
        timestamp: Date.now(),
        processingDurationMs: Date.now() - startMs,
        model: cached.model,
        cached: true,
      };
    }

    const serverContext = serverTranslationContext.getContext(request.meetingId);
    const mergedContext =
      request.context && request.context.length > 0 ? request.context : serverContext;
    const messages = buildTranslationMessages(request, mergedContext);

    const { stream, model: usedModel } = await callGroqChatStream({
      messages,
      model,
      signal,
    });

    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || !line.startsWith('data:')) continue;
          const dataStr = line.slice(5).trim();
          if (dataStr === '[DONE]') continue;

          try {
            const parsed = JSON.parse(dataStr) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              accumulated += delta;
              onToken(delta, cleanTranslatedOutput(accumulated));
            }
          } catch {
            // Ignore partial JSON frames across chunk boundaries
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    const translatedText = cleanTranslatedOutput(accumulated);

    if (translatedText) {
      serverTranslationCache.set(
        normSource,
        request.targetLanguage,
        request.transcript,
        translatedText,
        usedModel,
      );

      serverTranslationContext.addTurn(request.meetingId, {
        speakerId: request.speakerId,
        speakerName: request.speakerName,
        sourceLanguage: normSource,
        targetLanguage: request.targetLanguage,
        originalText: request.transcript,
        translatedText,
        timestamp: Date.now(),
      });
    }

    return {
      originalText: request.transcript,
      translatedText,
      sourceLanguage: normSource,
      targetLanguage: request.targetLanguage,
      speakerId: request.speakerId,
      sequence: request.sequence,
      timestamp: Date.now(),
      processingDurationMs: Date.now() - startMs,
      model: usedModel,
      cached: false,
    };
  }
}

export const defaultTranslationProvider: TranslationProvider =
  new GroqTranslationProvider();
