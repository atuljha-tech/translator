import type { GroqChatMessage } from '@/lib/groq/groq-client';
import { formatLanguageLabel, normalizeLanguageCode } from '@/lib/utils/validation';
import type { ConversationTurn, TranslationRequest } from '@/types/translation';

export const TRANSLATION_SYSTEM_PROMPT = `You are a professional real-time conversational interpreter.

Translate spoken conversations naturally and accurately.

Rules:
1. Preserve the original meaning.
2. Preserve the speaker's conversational tone.
3. Translate idioms based on their actual meaning.
4. Understand Hindi, English and Hinglish.
5. Avoid word-for-word translation when it produces unnatural language.
6. Do not invent missing information.
7. Do not unnecessarily expand short sentences.
8. Preserve technical terminology, product names and proper nouns.
9. Handle informal expressions appropriately.
10. Return only the translated sentence.
11. If the transcript is incomplete, avoid confidently translating ambiguous fragments as final.
12. Use conversation context only to clarify meaning, never to invent content.`;

export function buildTranslationMessages(
  request: TranslationRequest,
  contextTurns: ConversationTurn[] = [],
): GroqChatMessage[] {
  const sourceLabel =
    request.sourceLanguage === 'auto'
      ? 'Auto-detected (Hindi, English, or Hinglish)'
      : formatLanguageLabel(normalizeLanguageCode(request.sourceLanguage));
  const targetLabel = formatLanguageLabel(request.targetLanguage);

  const messages: GroqChatMessage[] = [
    {
      role: 'system',
      content: TRANSLATION_SYSTEM_PROMPT,
    },
  ];

  if (contextTurns.length > 0) {
    const contextLines = contextTurns
      .map(
        (turn) =>
          `[${turn.speakerName || turn.speakerId} | ${turn.sourceLanguage}→${turn.targetLanguage}] "${turn.originalText}" => "${turn.translatedText}"`,
      )
      .join('\n');

    messages.push({
      role: 'system',
      content: `Recent conversation context (reference only, do not translate or repeat):\n${contextLines}`,
    });
  }

  messages.push({
    role: 'user',
    content: `Source language: ${sourceLabel}
Target language: ${targetLabel}
Speaker: ${request.speakerName || request.speakerId}
Utterance: ${request.transcript}`,
  });

  return messages;
}

export function cleanTranslatedOutput(raw: string): string {
  let cleaned = raw.trim();
  // Strip any accidental reasoning tags if a model returns raw <think>
  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  // Strip wrapping quotes if the model added them around the single sentence
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith('“') && cleaned.endsWith('”'))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}
