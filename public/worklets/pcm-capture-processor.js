class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._bufferSize = 2048;
    this._buffer = new Float32Array(this._bufferSize);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    // Mix down to mono if multiple channels arrive
    const primary = input[0];
    if (!primary || primary.length === 0) {
      return true;
    }

    const channelCount = input.length;
    for (let i = 0; i < primary.length; i += 1) {
      let sample = primary[i];
      if (channelCount > 1) {
        for (let ch = 1; ch < channelCount; ch += 1) {
          sample += input[ch][i] || 0;
        }
        sample /= channelCount;
      }

      this._buffer[this._offset] = sample;
      this._offset += 1;

      if (this._offset >= this._bufferSize) {
        const copy = new Float32Array(this._buffer);
        this.port.postMessage(copy.buffer, [copy.buffer]);
        this._offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
