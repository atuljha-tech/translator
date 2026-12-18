import type { SupportedLanguage } from './audio';

export interface ConversationTurn {
  speakerId: string;
  speakerName?: string;
  sourceLanguage: string;
  targetLanguage: SupportedLanguage;
  originalText: string;
  translatedText: string;
  timestamp: number;
}

export interface TranslationRequest {
  transcript: string;
  sourceLanguage: string;
  targetLanguage: SupportedLanguage;
  meetingId: string;
  speakerId: string;
  speakerName?: string;
  sequence: number;
  context?: ConversationTurn[];
  model?: string;
}

export interface TranslationResult {
  originalText: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: SupportedLanguage;
  speakerId: string;
  sequence: number;
  timestamp: number;
  processingDurationMs: number;
  model: string;
  cached?: boolean;
}

export type SubtitleStatus =
  | 'transcribing'
  | 'translating'
  | 'streaming'
  | 'final'
  | 'error';

export interface LatencyTimestamps {
  audioCaptureStart?: number;
  chunkCompleted?: number;
  sttRequestStart?: number;
  sttResponseComplete?: number;
  translationRequestStart?: number;
  translationFirstToken?: number;
  translationComplete?: number;
  subtitleRendered?: number;
}

export interface SubtitleEntry {
  id: string;
  meetingId: string;
  speakerId: string;
  speakerName: string;
  isLocal: boolean;
  sequence: number;
  originalText: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: SupportedLanguage;
  status: SubtitleStatus;
  isProvisional: boolean;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
  timestamps: LatencyTimestamps;
}

export interface TranslationProvider {
  readonly name: string;
  translate(
    request: TranslationRequest,
    signal?: AbortSignal,
  ): Promise<TranslationResult>;
  translateStream(
    request: TranslationRequest,
    onToken: (delta: string, accumulated: string) => void,
    signal?: AbortSignal,
  ): Promise<TranslationResult>;
}
