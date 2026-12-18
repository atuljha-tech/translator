import type { VadConfig } from '@/types/audio';
import { encodeWavPcm16, resampleToTargetRate } from './audio-conversion';
import { VoiceActivityDetector, computeRmsEnergy } from './voice-activity';

export interface ChunkerEmission {
  blob: Blob;
  sequence: number;
  captureTimestamp: number;
  chunkCompletedTimestamp: number;
  durationMs: number;
  sampleRate: number;
  rmsEnergy: number;
  mimeType: string;
}

export interface AudioChunkerOptions extends VadConfig {
  /** Pause duration (ms) after meaningful speech that triggers early chunk flush */
  pauseFlushMs?: number;
  onChunk: (chunk: ChunkerEmission) => void;
  onVadUpdate?: (info: { rms: number; isSpeech: boolean }) => void;
}

/**
 * Overlapping speech-aware audio chunker.
 * Accumulates mono PCM frames, suppresses silence, flushes early on natural pauses,
 * and preserves a 200-400ms tail overlap across consecutive active chunks.
 */
export class AudioChunker {
  private readonly vad: VoiceActivityDetector;
  private options: Required<Pick<AudioChunkerOptions,
    'rmsThreshold' | 'hangoverMs' | 'minSpeechMs' | 'chunkDurationMs' | 'overlapMs' | 'sampleRate' | 'pauseFlushMs'
  >>;
  private readonly onChunk: AudioChunkerOptions['onChunk'];
  private readonly onVadUpdate?: AudioChunkerOptions['onVadUpdate'];

  private frames: Float32Array[] = [];
  private totalSamples = 0;
  private activeSourceSampleRate: number;
  private chunkCaptureStartTimestamp: number | null = null;
  private sequence = 0;

  constructor(options: AudioChunkerOptions, sourceSampleRate = 16_000) {
    this.options = {
      rmsThreshold: options.rmsThreshold,
      hangoverMs: options.hangoverMs,
      minSpeechMs: options.minSpeechMs,
      chunkDurationMs: options.chunkDurationMs,
      overlapMs: options.overlapMs,
      sampleRate: options.sampleRate,
      pauseFlushMs: options.pauseFlushMs ?? 950,
    };
    this.activeSourceSampleRate = sourceSampleRate;
    this.vad = new VoiceActivityDetector(options.rmsThreshold, options.hangoverMs);
    this.onChunk = options.onChunk;
    this.onVadUpdate = options.onVadUpdate;
  }

  updateConfig(partial: Partial<VadConfig>): void {
    this.options = {
      ...this.options,
      ...partial,
    };
    this.vad.updateConfig(this.options.rmsThreshold, this.options.hangoverMs);
  }

  pushSamples(
    rawSamples: Float32Array,
    sourceSampleRate = this.activeSourceSampleRate,
    now = Date.now(),
  ): void {
    if (rawSamples.length === 0) return;
    this.activeSourceSampleRate = sourceSampleRate;

    const samples = resampleToTargetRate(
      rawSamples,
      sourceSampleRate,
      this.options.sampleRate,
    );

    const frameDurationMs = (samples.length / this.options.sampleRate) * 1000;
    const { rms, isSpeech, state } = this.vad.processFrame(samples, frameDurationMs, now);
    this.onVadUpdate?.({ rms, isSpeech });

    if (this.chunkCaptureStartTimestamp === null) {
      this.chunkCaptureStartTimestamp = now - Math.round(frameDurationMs);
    }

    this.frames.push(samples);
    this.totalSamples += samples.length;

    const accumulatedMs = (this.totalSamples / this.options.sampleRate) * 1000;
    const hasEnoughSpeech = state.speechDurationInChunkMs >= this.options.minSpeechMs;

    // Case 1: Natural pause after meaningful speech -> flush early for low latency
    if (
      hasEnoughSpeech &&
      !isSpeech &&
      state.silenceDurationAfterSpeechMs >= this.options.pauseFlushMs &&
      accumulatedMs >= this.options.minSpeechMs + 250
    ) {
      this.flush(now, false);
      return;
    }

    // Case 2: Reached configured max chunk duration (2-3s)
    if (accumulatedMs >= this.options.chunkDurationMs) {
      if (hasEnoughSpeech) {
        this.flush(now, true);
      } else {
        // Silence window: discard buffer except short pre-roll (overlapMs) so onset isn't clipped
        this.retainTailOverlapOnly(now);
      }
    }
  }

  flushRemaining(now = Date.now()): void {
    const accumulatedMs = (this.totalSamples / this.options.sampleRate) * 1000;
    if (accumulatedMs >= 350) {
      const merged = this.mergeFrames();
      const rms = computeRmsEnergy(merged);
      if (rms >= this.options.rmsThreshold * 0.65) {
        this.emitChunk(merged, rms, now, false);
      }
    }
    this.reset();
  }

  reset(): void {
    this.frames = [];
    this.totalSamples = 0;
    this.chunkCaptureStartTimestamp = null;
    this.vad.resetAll();
  }

  private flush(now: number, keepOverlap: boolean): void {
    const merged = this.mergeFrames();
    const rms = computeRmsEnergy(merged);
    this.emitChunk(merged, rms, now, keepOverlap);
  }

  private emitChunk(
    merged: Float32Array,
    rmsEnergy: number,
    now: number,
    keepOverlap: boolean,
  ): void {
    const durationMs = Math.round((merged.length / this.options.sampleRate) * 1000);
    const captureTimestamp = this.chunkCaptureStartTimestamp ?? now - durationMs;
    const blob = encodeWavPcm16(merged, this.options.sampleRate);

    this.sequence += 1;
    this.onChunk({
      blob,
      sequence: this.sequence,
      captureTimestamp,
      chunkCompletedTimestamp: now,
      durationMs,
      sampleRate: this.options.sampleRate,
      rmsEnergy,
      mimeType: 'audio/wav',
    });

    if (keepOverlap && this.options.overlapMs > 0) {
      const overlapSamples = Math.min(
        merged.length,
        Math.round((this.options.overlapMs / 1000) * this.options.sampleRate),
      );
      const tail = merged.slice(merged.length - overlapSamples);
      this.frames = [tail];
      this.totalSamples = tail.length;
      this.chunkCaptureStartTimestamp = now - this.options.overlapMs;
    } else {
      this.frames = [];
      this.totalSamples = 0;
      this.chunkCaptureStartTimestamp = null;
    }

    this.vad.resetChunkCounters();
  }

  private retainTailOverlapOnly(now: number): void {
    const merged = this.mergeFrames();
    const preRollSamples = Math.min(
      merged.length,
      Math.round((this.options.overlapMs / 1000) * this.options.sampleRate),
    );
    if (preRollSamples > 0) {
      const tail = merged.slice(merged.length - preRollSamples);
      this.frames = [tail];
      this.totalSamples = tail.length;
      this.chunkCaptureStartTimestamp = now - this.options.overlapMs;
    } else {
      this.frames = [];
      this.totalSamples = 0;
      this.chunkCaptureStartTimestamp = null;
    }
    this.vad.resetChunkCounters();
  }

  private mergeFrames(): Float32Array {
    const merged = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const frame of this.frames) {
      merged.set(frame, offset);
      offset += frame.length;
    }
    return merged;
  }
}
