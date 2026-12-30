export type AudioChannelMode = "stereo" | "mono" | "leftOnly" | "rightOnly" | "swapLR";

export interface AudioOutputDevice {
  deviceId: string;
  label: string;
}

export interface LayerAudioConfig {
  gain: number; // 0 .. 1.5
  pan: number;  // -1 .. 1
  muted: boolean;
  solo: boolean;
  channelMode: AudioChannelMode;
}

interface AttachedMediaNode {
  source: MediaElementAudioSourceNode;
  layerId: string;
  clipVolume: number;
  clipGain: GainNode;
}

interface LayerBus {
  input: GainNode;
  splitter: ChannelSplitterNode;
  merger: ChannelMergerNode;
  panner: StereoPannerNode;
  gain: GainNode;
  analyser: AnalyserNode;
  dataArray: Uint8Array<ArrayBuffer>;
  channelMode: AudioChannelMode;
}

/**
 * Web Audio API real-time pro-AV mixer with per-layer channel mapping
 * (Stereo / Mono / Left / Right / Swap), Pan, Gain, Mute/Solo, live VU metering,
 * and physical audio output device routing via AudioContext.setSinkId().
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterSplitter: ChannelSplitterNode | null = null;
  private masterAnalyserL: AnalyserNode | null = null;
  private masterAnalyserR: AnalyserNode | null = null;
  private masterBufL: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));
  private masterBufR: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));
  private layerBuses = new Map<string, LayerBus>();
  private attachedVideos = new WeakMap<HTMLMediaElement, AttachedMediaNode>();
  private currentSinkId = "default";
  private masterVolume = 1.0;
  private masterMuted = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      masterGain.gain.value = this.masterMuted ? 0 : this.masterVolume;

      const splitter = ctx.createChannelSplitter(2);
      const analyserL = ctx.createAnalyser();
      const analyserR = ctx.createAnalyser();
      analyserL.fftSize = 256;
      analyserR.fftSize = 256;

      masterGain.connect(ctx.destination);
      masterGain.connect(splitter);
      splitter.connect(analyserL, 0);
      splitter.connect(analyserR, 1);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.masterSplitter = splitter;
      this.masterAnalyserL = analyserL;
      this.masterAnalyserR = analyserR;
      this.masterBufL = new Uint8Array(new ArrayBuffer(analyserL.frequencyBinCount));
      this.masterBufR = new Uint8Array(new ArrayBuffer(analyserR.frequencyBinCount));
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  resume() {
    this.ensureContext();
  }

  private getOrCreateLayerBus(layerId: string): LayerBus | null {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return null;

    let bus = this.layerBuses.get(layerId);
    if (!bus) {
      const input = ctx.createGain();
      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(2);
      const panner = ctx.createStereoPanner();
      const gain = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;

      input.connect(splitter);
      // Default stereo wiring
      splitter.connect(merger, 0, 0);
      splitter.connect(merger, 1, 1);
      merger.connect(panner);
      panner.connect(gain);
      gain.connect(analyser);
      gain.connect(this.masterGain);

      bus = {
        input,
        splitter,
        merger,
        panner,
        gain,
        analyser,
        dataArray: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
        channelMode: "stereo",
      };
      this.layerBuses.set(layerId, bus);
    }
    return bus;
  }

  private applyChannelMatrix(bus: LayerBus, mode: AudioChannelMode) {
    if (bus.channelMode === mode) return;
    bus.channelMode = mode;
    try {
      bus.splitter.disconnect();
    } catch {
      // ignore
    }
    if (mode === "stereo") {
      bus.splitter.connect(bus.merger, 0, 0);
      bus.splitter.connect(bus.merger, 1, 1);
    } else if (mode === "mono") {
      // Sum L+R equally into both outputs
      bus.splitter.connect(bus.merger, 0, 0);
      bus.splitter.connect(bus.merger, 1, 0);
      bus.splitter.connect(bus.merger, 0, 1);
      bus.splitter.connect(bus.merger, 1, 1);
    } else if (mode === "leftOnly") {
      bus.splitter.connect(bus.merger, 0, 0);
      bus.splitter.connect(bus.merger, 0, 1);
    } else if (mode === "rightOnly") {
      bus.splitter.connect(bus.merger, 1, 0);
      bus.splitter.connect(bus.merger, 1, 1);
    } else if (mode === "swapLR") {
      bus.splitter.connect(bus.merger, 1, 0);
      bus.splitter.connect(bus.merger, 0, 1);
    }
  }

  attachMediaElement(media: HTMLMediaElement, layerId: string, clipVolume: number) {
    const ctx = this.ensureContext();
    const bus = this.getOrCreateLayerBus(layerId);
    if (!ctx || !bus) return;

    let entry = this.attachedVideos.get(media);
    if (!entry) {
      try {
        const source = ctx.createMediaElementSource(media);
        const clipGain = ctx.createGain();
        clipGain.gain.value = Math.max(0, Math.min(1.5, clipVolume));
        source.connect(clipGain);
        clipGain.connect(bus.input);
        entry = { source, layerId, clipVolume, clipGain };
        this.attachedVideos.set(media, entry);
      } catch {
        // Already attached or unsupported
        return;
      }
    } else {
      entry.clipGain.gain.setTargetAtTime(
        Math.max(0, Math.min(1.5, clipVolume)),
        ctx.currentTime,
        0.015
      );
      if (entry.layerId !== layerId) {
        try {
          entry.clipGain.disconnect();
        } catch {
          // ignore
        }
        entry.clipGain.connect(bus.input);
        entry.layerId = layerId;
      }
    }
  }

  setMaster(volume: number, muted: boolean) {
    this.masterVolume = Math.max(0, Math.min(1.5, volume));
    this.masterMuted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.masterMuted ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.015
      );
    }
  }

  updateLayerAudio(layerId: string, cfg: LayerAudioConfig, anySolo: boolean) {
    const bus = this.getOrCreateLayerBus(layerId);
    if (!bus || !this.ctx) return;

    const audible = !cfg.muted && (!anySolo || cfg.solo);
    const targetGain = audible ? Math.max(0, Math.min(1.5, cfg.gain)) : 0;
    bus.gain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.015);
    bus.panner.pan.setTargetAtTime(
      Math.max(-1, Math.min(1, cfg.pan)),
      this.ctx.currentTime,
      0.015
    );
    this.applyChannelMatrix(bus, cfg.channelMode);
  }

  async setOutputDevice(deviceId: string): Promise<boolean> {
    this.currentSinkId = deviceId;
    const ctx = this.ensureContext() as (AudioContext & {
      setSinkId?: (id: string) => Promise<void>;
    }) | null;
    if (ctx && typeof ctx.setSinkId === "function") {
      try {
        await ctx.setSinkId(deviceId === "default" ? "" : deviceId);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  getCurrentSinkId(): string {
    return this.currentSinkId;
  }

  async enumerateOutputDevices(): Promise<AudioOutputDevice[]> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return [{ deviceId: "default", label: "System Default Audio Output" }];
    }
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const outs = all
        .filter((d) => d.kind === "audiooutput")
        .map((d, idx) => ({
          deviceId: d.deviceId || `out-${idx}`,
          label: d.label || (idx === 0 ? "System Default Audio Output" : `Audio Output ${idx + 1}`),
        }));
      if (outs.length === 0) {
        return [{ deviceId: "default", label: "System Default Audio Output" }];
      }
      return outs;
    } catch {
      return [{ deviceId: "default", label: "System Default Audio Output" }];
    }
  }

  private computeRms(analyser: AnalyserNode | null, buf: Uint8Array<ArrayBuffer>): number {
    if (!analyser) return 0;
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / buf.length) * 2.4);
  }

  getMasterLevels(): [number, number] {
    if (!this.ctx || this.ctx.state !== "running") return [0, 0];
    return [
      this.computeRms(this.masterAnalyserL, this.masterBufL),
      this.computeRms(this.masterAnalyserR, this.masterBufR),
    ];
  }

  getLayerLevel(layerId: string): number {
    const bus = this.layerBuses.get(layerId);
    if (!bus || !this.ctx || this.ctx.state !== "running") return 0;
    return this.computeRms(bus.analyser, bus.dataArray);
  }
}

export const audioEngine = new AudioEngine();
