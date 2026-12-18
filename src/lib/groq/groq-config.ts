export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

export const GROQ_STT_MODELS = [
  'whisper-large-v3-turbo',
  'whisper-large-v3',
] as const;

export type GroqSttModel = (typeof GROQ_STT_MODELS)[number] | (string & {});

export const RECOMMENDED_TRANSLATION_MODELS = [
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
] as const;

export const GROQ_TIMEOUTS = {
  sttMs: 12_000,
  translationMs: 12_000,
  modelsMs: 5_000,
} as const;

export function assertServerSide(): void {
  if (typeof window !== 'undefined') {
    throw new Error('Groq configuration and credentials are restricted to server execution.');
  }
}

export function getGroqApiKey(): string | null {
  assertServerSide();
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key || key === 'your_groq_api_key_here' || key === 'your_new_rotated_key') {
    return null;
  }
  return key;
}

export function isGroqConfigured(): boolean {
  return getGroqApiKey() !== null;
}

export function getDefaultSttModel(): string {
  assertServerSide();
  return process.env.GROQ_STT_MODEL?.trim() || 'whisper-large-v3-turbo';
}

export function getDefaultTranslationModel(): string {
  assertServerSide();
  return process.env.GROQ_TRANSLATION_MODEL?.trim() || 'openai/gpt-oss-20b';
}

export function supportsReasoningParams(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return lower.includes('gpt-oss') || lower.includes('qwen3');
}
