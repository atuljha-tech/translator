/**
 * Resample Float32 mono PCM to targetSampleRate (default 16000 Hz)
 * using averaging / linear interpolation suitable for speech recognition.
 */
export function resampleToTargetRate(
  samples: Float32Array,
  sourceSampleRate: number,
  targetSampleRate = 16_000,
): Float32Array {
  if (samples.length === 0 || sourceSampleRate === targetSampleRate) {
    return samples;
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.round(samples.length / ratio));
  const output = new Float32Array(outputLength);

  if (ratio > 1) {
    // Downsampling: average samples inside each bucket to reduce aliasing
    for (let i = 0; i < outputLength; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
      if (end <= start) {
        output[i] = samples[Math.min(start, samples.length - 1)];
        continue;
      }
      let sum = 0;
      for (let j = start; j < end; j += 1) {
        sum += samples[j];
      }
      output[i] = sum / (end - start);
    }
  } else {
    // Upsampling: linear interpolation
    for (let i = 0; i < outputLength; i += 1) {
      const srcIdx = i * ratio;
      const idx0 = Math.floor(srcIdx);
      const idx1 = Math.min(samples.length - 1, idx0 + 1);
      const frac = srcIdx - idx0;
      output[i] = samples[idx0] * (1 - frac) + samples[idx1] * frac;
    }
  }

  return output;
}

/**
 * Encode mono Float32 PCM samples (-1..1) as a 16-bit PCM WAV Blob.
 * 2.5s @ 16kHz mono = ~80 KB, optimal for fast Groq Whisper uploads without container fragmentation.
 */
export function encodeWavPcm16(
  samples: Float32Array,
  sampleRate = 16_000,
): Blob {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const dataByteLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM format chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}
