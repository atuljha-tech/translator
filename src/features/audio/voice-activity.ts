export function computeRmsEnergy(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sumSquares += s * s;
  }
  return Math.sqrt(sumSquares / samples.length);
}

export interface VadState {
  isSpeech: boolean;
  lastSpeechTimestamp: number;
  speechDurationInChunkMs: number;
  silenceDurationAfterSpeechMs: number;
}

export class VoiceActivityDetector {
  private rmsThreshold: number;
  private hangoverMs: number;
  private state: VadState = {
    isSpeech: false,
    lastSpeechTimestamp: 0,
    speechDurationInChunkMs: 0,
    silenceDurationAfterSpeechMs: 0,
  };

  constructor(rmsThreshold = 0.015, hangoverMs = 450) {
    this.rmsThreshold = rmsThreshold;
    this.hangoverMs = hangoverMs;
  }

  updateConfig(rmsThreshold: number, hangoverMs = this.hangoverMs): void {
    this.rmsThreshold = rmsThreshold;
    this.hangoverMs = hangoverMs;
  }

  processFrame(
    samples: Float32Array,
    frameDurationMs: number,
    now = Date.now(),
  ): { rms: number; isSpeech: boolean; state: VadState } {
    const rms = computeRmsEnergy(samples);
    const aboveThreshold = rms >= this.rmsThreshold;

    if (aboveThreshold) {
      this.state.isSpeech = true;
      this.state.lastSpeechTimestamp = now;
      this.state.speechDurationInChunkMs += frameDurationMs;
      this.state.silenceDurationAfterSpeechMs = 0;
    } else if (this.state.isSpeech) {
      const elapsedSinceSpeech = now - this.state.lastSpeechTimestamp;
      if (elapsedSinceSpeech <= this.hangoverMs) {
        this.state.speechDurationInChunkMs += frameDurationMs;
        this.state.silenceDurationAfterSpeechMs = elapsedSinceSpeech;
      } else {
        this.state.isSpeech = false;
        this.state.silenceDurationAfterSpeechMs = elapsedSinceSpeech;
      }
    } else if (this.state.speechDurationInChunkMs > 0) {
      this.state.silenceDurationAfterSpeechMs += frameDurationMs;
    }

    return {
      rms,
      isSpeech: this.state.isSpeech,
      state: { ...this.state },
    };
  }

  resetChunkCounters(): void {
    this.state.speechDurationInChunkMs = 0;
    this.state.silenceDurationAfterSpeechMs = 0;
  }

  resetAll(): void {
    this.state = {
      isSpeech: false,
      lastSpeechTimestamp: 0,
      speechDurationInChunkMs: 0,
      silenceDurationAfterSpeechMs: 0,
    };
  }
}
