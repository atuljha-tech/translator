import { describe, expect, it, vi } from 'vitest';
import { AudioChunker } from '../audio-chunker';
import { encodeWavPcm16, resampleToTargetRate } from '../audio-conversion';
import { VoiceActivityDetector, computeRmsEnergy } from '../voice-activity';

function createSineFrame(samples: number, amplitude: number, freq = 440, sr = 16_000): Float32Array {
  const arr = new Float32Array(samples);
  for (let i = 0; i < samples; i += 1) {
    arr[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sr);
  }
  return arr;
}

describe('VoiceActivityDetector & audio conversion', () => {
  it('computes RMS energy accurately for silence and active speech', () => {
    const silence = new Float32Array(1024);
    const speech = createSineFrame(1024, 0.2);

    expect(computeRmsEnergy(silence)).toBe(0);
    expect(computeRmsEnergy(speech)).toBeGreaterThan(0.1);
  });

  it('tracks VAD hangover after speech drops', () => {
    const vad = new VoiceActivityDetector(0.02, 300);
    const speech = createSineFrame(1600, 0.1); // 100ms @ 16kHz
    const silence = new Float32Array(1600);

    const active = vad.processFrame(speech, 100, 1000);
    expect(active.isSpeech).toBe(true);

    // 150ms later: still within 300ms hangover
    const hangover = vad.processFrame(silence, 100, 1150);
    expect(hangover.isSpeech).toBe(true);

    // 400ms later: hangover expired
    const silent = vad.processFrame(silence, 100, 1400);
    expect(silent.isSpeech).toBe(false);
  });

  it('downsamples 48kHz PCM to 16kHz and encodes valid WAV RIFF header', async () => {
    const src48k = createSineFrame(4800, 0.25, 440, 48_000); // 100ms
    const dst16k = resampleToTargetRate(src48k, 48_000, 16_000);
    expect(dst16k.length).toBe(1600);

    const wavBlob = encodeWavPcm16(dst16k, 16_000);
    expect(wavBlob.type).toBe('audio/wav');
    expect(wavBlob.size).toBe(44 + 1600 * 2);

    const buf = new Uint8Array(await wavBlob.arrayBuffer());
    expect(String.fromCharCode(buf[0], buf[1], buf[2], buf[3])).toBe('RIFF');
    expect(String.fromCharCode(buf[8], buf[9], buf[10], buf[11])).toBe('WAVE');
  });
});

describe('AudioChunker', () => {
  it('suppresses silent windows and emits overlapping chunks on active speech', () => {
    const onChunk = vi.fn();
    const chunker = new AudioChunker(
      {
        rmsThreshold: 0.02,
        hangoverMs: 300,
        minSpeechMs: 300,
        chunkDurationMs: 2000,
        overlapMs: 300,
        sampleRate: 16_000,
        pauseFlushMs: 600,
        onChunk,
      },
      16_000,
    );

    const silenceFrame = new Float32Array(1600); // 100ms
    let time = 10_000;
    for (let i = 0; i < 25; i += 1) {
      time += 100;
      chunker.pushSamples(silenceFrame, 16_000, time);
    }
    expect(onChunk).not.toHaveBeenCalled();

    // Push 2.2s of active speech
    const speechFrame = createSineFrame(1600, 0.15);
    for (let i = 0; i < 22; i += 1) {
      time += 100;
      chunker.pushSamples(speechFrame, 16_000, time);
    }

    expect(onChunk).toHaveBeenCalledTimes(1);
    const first = onChunk.mock.calls[0][0];
    expect(first.sequence).toBe(1);
    expect(first.mimeType).toBe('audio/wav');
    expect(first.durationMs).toBeGreaterThanOrEqual(1900);
  });

  it('flushes early on a natural pause after meaningful speech', () => {
    const onChunk = vi.fn();
    const chunker = new AudioChunker(
      {
        rmsThreshold: 0.02,
        hangoverMs: 250,
        minSpeechMs: 300,
        chunkDurationMs: 3000,
        overlapMs: 300,
        sampleRate: 16_000,
        pauseFlushMs: 500,
        onChunk,
      },
      16_000,
    );

    let time = 20_000;
    const speechFrame = createSineFrame(1600, 0.15);
    const silenceFrame = new Float32Array(1600);

    // 500ms of speech
    for (let i = 0; i < 5; i += 1) {
      time += 100;
      chunker.pushSamples(speechFrame, 16_000, time);
    }
    expect(onChunk).not.toHaveBeenCalled();

    // 800ms of silence -> triggers early pause flush well before 3000ms
    for (let i = 0; i < 8; i += 1) {
      time += 100;
      chunker.pushSamples(silenceFrame, 16_000, time);
    }

    expect(onChunk).toHaveBeenCalledTimes(1);
    expect(onChunk.mock.calls[0][0].durationMs).toBeLessThan(2000);
  });
});
