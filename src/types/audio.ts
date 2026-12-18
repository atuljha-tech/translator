export type SupportedLanguage = 'en' | 'hi';
export type SourceLanguageOption = SupportedLanguage | 'auto';

export type AudioPipelineStatus =
  | 'idle'
  | 'initializing'
  | 'listening'
  | 'speech'
  | 'muted'
  | 'error';

export interface VadConfig {
  /** RMS threshold (0..1) above which audio is considered active speech */
  rmsThreshold: number;
  /** Keep speech active for this long (ms) after RMS drops below threshold */
  hangoverMs: number;
  /** Minimum total speech duration (ms) in a chunk before sending to STT */
  minSpeechMs: number;
  /** Target chunk duration (ms), default 2500 (2-3s) */
  chunkDurationMs: number;
  /** Overlap between consecutive chunks (ms), default 300 (200-400ms) */
  overlapMs: number;
  /** Target capture sample rate (Hz), default 16000 */
  sampleRate: number;
}

export interface AudioChunkMetadata {
  meetingId: string;
  speakerId: string;
  speakerName: string;
  sourceLanguage: SourceLanguageOption;
  targetLanguage: SupportedLanguage;
  sequence: number;
  captureTimestamp: number;
  chunkCompletedTimestamp: number;
  durationMs: number;
  sampleRate: number;
  rmsEnergy: number;
  mimeType: string;
  isLocal: boolean;
}

export interface AudioChunkPayload {
  metadata: AudioChunkMetadata;
  blob: Blob;
}
