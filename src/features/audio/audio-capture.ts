import type { AudioChunkPayload, AudioPipelineStatus, VadConfig } from '@/types/audio';
import type { TrackLanguageResolver } from '@/types/meeting';
import { AudioChunker } from './audio-chunker';

export interface AudioCapturePipelineConfig {
  meetingId: string;
  speakerId: string;
  speakerName: string;
  isLocal: boolean;
  vadConfig: VadConfig;
  resolveLanguages: TrackLanguageResolver;
  onChunk: (payload: AudioChunkPayload) => void;
  onStatusChange?: (status: AudioPipelineStatus) => void;
  onLevelChange?: (info: { level: number; isSpeaking: boolean }) => void;
  onError?: (error: Error) => void;
}

/**
 * Independent per-participant audio capture pipeline using Web Audio API.
 * Uses AudioWorklet (with ScriptProcessorNode fallback) so local microphone and
 * remote WebRTC audio tracks are never mixed and produce low-latency overlapping chunks.
 */
export class AudioCapturePipeline {
  private readonly config: AudioCapturePipelineConfig;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;
  private chunker: AudioChunker | null = null;
  private stream: MediaStream | null = null;
  private paused = false;
  private disposed = false;
  private lastLevelEmit = 0;

  constructor(config: AudioCapturePipelineConfig) {
    this.config = config;
  }

  async start(stream: MediaStream): Promise<void> {
    if (this.disposed) return;
    await this.stopProcessingNodes();

    this.stream = stream;
    this.config.onStatusChange?.('initializing');

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    const audioContext = new AudioCtx({
      sampleRate: this.config.vadConfig.sampleRate,
      latencyHint: 'interactive',
    });
    this.audioContext = audioContext;

    if (audioContext.state === 'suspended') {
      await audioContext.resume();
    }

    const chunker = new AudioChunker(
      {
        ...this.config.vadConfig,
        onChunk: (emission) => {
          if (this.paused || this.disposed) return;
          const { sourceLanguage, targetLanguage } = this.config.resolveLanguages(
            this.config.speakerId,
          );
          this.config.onChunk({
            blob: emission.blob,
            metadata: {
              meetingId: this.config.meetingId,
              speakerId: this.config.speakerId,
              speakerName: this.config.speakerName,
              sourceLanguage,
              targetLanguage,
              sequence: emission.sequence,
              captureTimestamp: emission.captureTimestamp,
              chunkCompletedTimestamp: emission.chunkCompletedTimestamp,
              durationMs: emission.durationMs,
              sampleRate: emission.sampleRate,
              rmsEnergy: emission.rmsEnergy,
              mimeType: emission.mimeType,
              isLocal: this.config.isLocal,
            },
          });
        },
        onVadUpdate: ({ rms, isSpeech }) => {
          if (this.paused || this.disposed) return;
          const now = performance.now();
          if (now - this.lastLevelEmit >= 75) {
            this.lastLevelEmit = now;
            const normalizedLevel = Math.min(1, rms * 10);
            this.config.onLevelChange?.({ level: normalizedLevel, isSpeaking: isSpeech });
            this.config.onStatusChange?.(isSpeech ? 'speech' : 'listening');
          }
        },
      },
      audioContext.sampleRate,
    );
    this.chunker = chunker;

    // Clone track into a capture-only MediaStream so stopping capture never stops WebRTC playback
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      this.config.onStatusChange?.('error');
      this.config.onError?.(new Error('No audio track available for capture.'));
      return;
    }

    const sourceNode = audioContext.createMediaStreamSource(stream);
    this.sourceNode = sourceNode;

    // Zero-gain node keeps Web Audio graph pulling frames without echoing mic to speakers
    const silentGain = audioContext.createGain();
    silentGain.gain.value = 0;
    this.silentGainNode = silentGain;

    try {
      await audioContext.audioWorklet.addModule('/worklets/pcm-capture-processor.js');
      if (this.disposed) return;

      const workletNode = new AudioWorkletNode(audioContext, 'pcm-capture-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });

      workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        if (this.paused || this.disposed) return;
        const floatSamples = new Float32Array(event.data);
        this.chunker?.pushSamples(floatSamples, audioContext.sampleRate);
      };

      sourceNode.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(audioContext.destination);
      this.workletNode = workletNode;
    } catch {
      // Fallback to ScriptProcessorNode if AudioWorklet cannot load
      const scriptNode = audioContext.createScriptProcessor(2048, 1, 1);
      scriptNode.onaudioprocess = (event: AudioProcessingEvent) => {
        if (this.paused || this.disposed) return;
        const inputData = event.inputBuffer.getChannelData(0);
        this.chunker?.pushSamples(new Float32Array(inputData), audioContext.sampleRate);
      };
      sourceNode.connect(scriptNode);
      scriptNode.connect(silentGain);
      silentGain.connect(audioContext.destination);
      this.scriptNode = scriptNode;
    }

    this.config.onStatusChange?.(this.paused ? 'muted' : 'listening');
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.chunker?.flushRemaining();
      this.config.onLevelChange?.({ level: 0, isSpeaking: false });
      this.config.onStatusChange?.('muted');
    } else {
      this.config.onStatusChange?.('listening');
    }
  }

  updateVadConfig(vadConfig: Partial<VadConfig>): void {
    this.chunker?.updateConfig(vadConfig);
  }

  async stop(): Promise<void> {
    this.disposed = true;
    await this.stopProcessingNodes();
    this.stream = null;
    this.config.onStatusChange?.('idle');
  }

  private async stopProcessingNodes(): Promise<void> {
    this.chunker?.reset();
    this.chunker = null;

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.scriptNode) {
      this.scriptNode.onaudioprocess = null;
      this.scriptNode.disconnect();
      this.scriptNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.silentGainNode) {
      this.silentGainNode.disconnect();
      this.silentGainNode = null;
    }
    if (this.audioContext) {
      try {
        await this.audioContext.close();
      } catch {
        // Ignore already-closed AudioContext
      }
      this.audioContext = null;
    }
  }
}
