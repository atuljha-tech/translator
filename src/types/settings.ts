import type { SupportedLanguage } from './audio';

export type SubtitleFontSize = 'sm' | 'md' | 'lg' | 'xl';
export type SubtitleAppearance = 'cards' | 'captions' | 'compact';
export type AudioOutputMode = 'dubbed' | 'both' | 'subtitles-only';

export interface UserSettings {
  /** The language this participant speaks and wants to hear/read */
  preferredLanguage: SupportedLanguage;
  /** Target translation fallback when peer language is not yet known */
  targetLanguage: SupportedLanguage;
  autoDetectLanguage: boolean;
  showOriginalTranscript: boolean;
  subtitleFontSize: SubtitleFontSize;
  subtitleAppearance: SubtitleAppearance;
  /** How remote speech is heard: AI dubbed voice, both raw + AI, or subtitles only */
  audioOutputMode: AudioOutputMode;
  aiVoiceEnabled: boolean;
  aiVoiceRate: number;
  chunkDurationMs: number;
  overlapMs: number;
  vadThreshold: number;
  sttModel: string;
  translationModel: string;
  contextWindowSize: number;
  processingConsentAccepted: boolean;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  preferredLanguage: 'en',
  targetLanguage: 'hi',
  autoDetectLanguage: false,
  showOriginalTranscript: false,
  subtitleFontSize: 'md',
  subtitleAppearance: 'cards',
  audioOutputMode: 'subtitles-only',
  aiVoiceEnabled: false,
  aiVoiceRate: 1.05,
  chunkDurationMs: 4000,
  overlapMs: 350,
  vadThreshold: 0.03,
  sttModel: 'whisper-large-v3-turbo',
  translationModel: 'openai/gpt-oss-20b',
  contextWindowSize: 6,
  processingConsentAccepted: false,
};
