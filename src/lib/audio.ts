/**
 * Client-side Web Audio utilities for Gemini 4 Live:
 * - 16kHz Int16 PCM mic capture via AudioWorklet (/worklets/pcm-processor.js)
 * - Base64 <-> Int16 PCM encoding/decoding
 * - 24kHz PCM16 gapless playback queue with instant barge-in clear()
 */

export function encodePcm16ToBase64(pcm: ArrayBuffer | Int16Array): string {
  const bytes =
    pcm instanceof Int16Array
      ? new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
      : new Uint8Array(pcm);

  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function decodeBase64ToPcm16(base64: string): Int16Array {
  const binary = atob(base64);
  const byteLength = binary.length;
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  // Ensure even byte length for Int16Array
  const sampleCount = Math.floor(bytes.byteLength / 2);
  return new Int16Array(bytes.buffer, 0, sampleCount);
}

export function pcm16ToFloat32(pcm: Int16Array): Float32Array<ArrayBuffer> {
  const float32 = new Float32Array(new ArrayBuffer(pcm.length * 4));
  for (let i = 0; i < pcm.length; i++) {
    const sample = pcm[i];
    float32[i] = sample < 0 ? sample / 0x8000 : sample / 0x7fff;
  }
  return float32;
}

export class AudioPlaybackQueue {
  private audioContext: AudioContext | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private readonly sampleRate: number;
  private onPlaybackStateChange?: (isPlaying: boolean) => void;
  private playing = false;

  constructor(options?: {
    sampleRate?: number;
    onPlaybackStateChange?: (isPlaying: boolean) => void;
    onPlayingChange?: (isPlaying: boolean) => void;
  }) {
    this.sampleRate = options?.sampleRate ?? 24000;
    this.onPlaybackStateChange =
      options?.onPlaybackStateChange ?? options?.onPlayingChange;
  }

  private ensureContext(): AudioContext {
    if (!this.audioContext || this.audioContext.state === "closed") {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      try {
        this.audioContext = new AudioCtx({ sampleRate: this.sampleRate });
      } catch {
        this.audioContext = new AudioCtx();
      }
      this.nextStartTime = 0;
    }
    return this.audioContext;
  }

  async resume(): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
  }

  enqueueBase64(base64Pcm16: string): void {
    if (!base64Pcm16) return;
    const pcm = decodeBase64ToPcm16(base64Pcm16);
    this.enqueuePcm16(pcm);
  }

  enqueuePcm16(pcm: Int16Array): void {
    if (pcm.length === 0) return;

    const ctx = this.ensureContext();
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const float32 = pcm16ToFloat32(pcm);
    const audioBuffer = ctx.createBuffer(1, float32.length, this.sampleRate);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    this.nextStartTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    this.setPlaying(true);

    source.onended = () => {
      this.activeSources.delete(source);
      source.disconnect();
      if (this.activeSources.size === 0) {
        this.nextStartTime = 0;
        this.setPlaying(false);
      }
    };

    source.start(startAt);
  }

  /**
   * Immediately halts all queued and currently playing audio (for barge-in interruption).
   */
  clear(): void {
    for (const source of this.activeSources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Ignore if source already ended
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    this.setPlaying(false);
  }

  async close(): Promise<void> {
    this.clear();
    if (this.audioContext && this.audioContext.state !== "closed") {
      try {
        await this.audioContext.close();
      } catch {
        // Ignore close errors
      }
    }
    this.audioContext = null;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  private setPlaying(next: boolean): void {
    if (this.playing !== next) {
      this.playing = next;
      this.onPlaybackStateChange?.(next);
    }
  }
}

export interface MicCaptureHandle {
  stream: MediaStream;
  setMuted: (muted: boolean) => void;
  stop: () => Promise<void>;
}

/**
 * Starts capturing microphone audio at 16kHz Int16 PCM using /worklets/pcm-processor.js
 * and delivers base64-encoded PCM chunks to `onChunkBase64`.
 */
export async function startMicCapture(
  onChunkBase64: (base64Chunk: string) => void,
): Promise<MicCaptureHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone access is not supported in this browser.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;

  let audioContext: AudioContext;
  try {
    audioContext = new AudioCtx({ sampleRate: 16000 });
  } catch {
    audioContext = new AudioCtx();
  }

  if (audioContext.state === "suspended") {
    await audioContext.resume();
  }

  try {
    await audioContext.audioWorklet.addModule("/worklets/pcm-processor.js");
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    await audioContext.close().catch(() => undefined);
    throw new Error(
      `Failed to load audio worklet: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const source = audioContext.createMediaStreamSource(stream);
  const workletNode = new AudioWorkletNode(audioContext, "pcm-processor");
  const silentGain = audioContext.createGain();
  silentGain.gain.value = 0;

  let muted = false;
  let stopped = false;

  workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    if (!stopped && !muted && event.data && event.data.byteLength > 0) {
      onChunkBase64(encodePcm16ToBase64(event.data));
    }
  };

  source.connect(workletNode);
  workletNode.connect(silentGain);
  silentGain.connect(audioContext.destination);

  return {
    stream,
    setMuted: (nextMuted: boolean) => {
      muted = nextMuted;
    },
    stop: async () => {
      if (stopped) return;
      stopped = true;
      workletNode.port.onmessage = null;
      try {
        source.disconnect();
        workletNode.disconnect();
        silentGain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      stream.getTracks().forEach((track) => track.stop());
      if (audioContext.state !== "closed") {
        await audioContext.close().catch(() => undefined);
      }
    },
  };
}
