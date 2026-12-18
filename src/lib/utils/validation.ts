import type { SourceLanguageOption, SupportedLanguage } from '@/types/audio';

export const ALLOWED_AUDIO_BASE_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mp4',
  'audio/m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/flac',
]);

export const MAX_AUDIO_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB hard limit per 2-3s chunk
export const MIN_AUDIO_UPLOAD_BYTES = 100; // Filter empty/header-only payloads
export const MAX_TRANSCRIPT_CHARS = 2000;
export const MAX_CONTEXT_TURNS = 10;

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export function normalizeMimeType(mimeType: string | null | undefined): string {
  if (!mimeType) return '';
  return mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function isAllowedAudioMimeType(mimeType: string | null | undefined): boolean {
  const base = normalizeMimeType(mimeType);
  return ALLOWED_AUDIO_BASE_MIME_TYPES.has(base);
}

export function isValidIdentifier(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID_REGEX.test(value.trim());
}

export function sanitizeIdentifier(value: unknown, fallback = 'unknown'): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return value === 'en' || value === 'hi';
}

export function isSourceLanguageOption(value: unknown): value is SourceLanguageOption {
  return value === 'en' || value === 'hi' || value === 'auto';
}

export function normalizeLanguageCode(lang: string | null | undefined): string {
  if (!lang) return 'auto';
  const lower = lang.trim().toLowerCase();
  if (lower === 'english' || lower === 'en' || lower.startsWith('en-')) return 'en';
  if (lower === 'hindi' || lower === 'hi' || lower.startsWith('hi-')) return 'hi';
  return lower;
}

export function formatLanguageLabel(lang: string): string {
  const norm = normalizeLanguageCode(lang);
  if (norm === 'en') return 'English';
  if (norm === 'hi') return 'Hindi';
  if (norm === 'auto') return 'Auto-detect';
  return lang.toUpperCase();
}
