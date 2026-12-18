import type { SourceLanguageOption } from './audio';

export interface TranscriptionSegment {
  id: number;
  start: number;
  end: number;
  text: string;
}

export interface TranscriptionInput {
  audio: Blob | File;
  fileName: string;
  meetingId: string;
  speakerId: string;
  language: SourceLanguageOption;
  sequence: number;
  model?: string;
}

export interface TranscriptionResult {
  text: string;
  detectedLanguage: string | null;
  durationSeconds: number | null;
  processingDurationMs: number;
  sequence: number;
  speakerId: string;
  meetingId: string;
  segments: TranscriptionSegment[];
  model: string;
  isLikelyEmpty: boolean;
}

/**
 * Provider abstraction for Speech-to-Text so a streaming ASR provider
 * (e.g., WebSocket streaming ASR) can replace request-based Groq Whisper
 * without changing the meeting UI or translation engine.
 */
export interface SpeechRecognitionProvider {
  readonly name: string;
  readonly supportsStreaming: boolean;
  transcribe(
    input: TranscriptionInput,
    signal?: AbortSignal,
  ): Promise<TranscriptionResult>;
}
