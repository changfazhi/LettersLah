/**
 * AudioWorkletProcessor that captures microphone Float32 audio,
 * downsamples to 16kHz mono Int16 PCM, and posts ~100ms ArrayBuffer chunks
 * to the main thread for streaming to Gemini 4 Live.
 */
class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    this.chunkSize = 1600; // 100ms at 16kHz
    this.buffer = new Int16Array(this.chunkSize);
    this.bufferOffset = 0;
    this.phase = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    const channelData = input[0];
    if (!channelData || channelData.length === 0) {
      return true;
    }

    const ratio = sampleRate / this.targetSampleRate;

    if (Math.abs(ratio - 1) < 0.001) {
      // Native 16kHz: direct Float32 -> Int16 conversion
      for (let i = 0; i < channelData.length; i++) {
        this.pushSample(channelData[i]);
      }
    } else {
      // Linear interpolation downsampling to 16kHz
      let pos = this.phase;
      while (pos < channelData.length) {
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = channelData[idx];
        const s1 = idx + 1 < channelData.length ? channelData[idx + 1] : s0;
        const interpolated = s0 + (s1 - s0) * frac;
        this.pushSample(interpolated);
        pos += ratio;
      }
      this.phase = pos - channelData.length;
    }

    return true;
  }

  pushSample(floatSample) {
    const clamped = Math.max(-1, Math.min(1, floatSample));
    const int16 =
      clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    this.buffer[this.bufferOffset++] = int16;

    if (this.bufferOffset >= this.chunkSize) {
      const out = this.buffer.slice(0, this.chunkSize);
      this.port.postMessage(out.buffer, [out.buffer]);
      this.bufferOffset = 0;
    }
  }
}

registerProcessor("pcm-processor", PcmProcessor);
