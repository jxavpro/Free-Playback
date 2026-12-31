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

  private sinkAudioEl: HTMLAudioElement | null = null;
  private sinkStreamDest: MediaStreamAudioDestinationNode | null = null;
  private routedViaAudioEl = false;

  async setOutputDevice(deviceId: string): Promise<{ ok: boolean; detail: string }> {
    this.currentSinkId = deviceId;
    const ctx = this.ensureContext() as (AudioContext & {
      setSinkId?: (id: string) => Promise<void>;
    }) | null;
    if (!ctx || !this.masterGain) {
      return { ok: false, detail: "AudioContext unavailable" };
    }
    try {
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
    } catch {
      // ignore resume error before user gesture
    }

    const targetId = deviceId === "default" ? "" : deviceId;

    // Path 1: Native AudioContext.setSinkId (Chromium / Edge WebView2 110+)
    if (typeof ctx.setSinkId === "function") {
      try {
        if (this.routedViaAudioEl && this.sinkStreamDest) {
          try {
            this.masterGain.disconnect(this.sinkStreamDest);
          } catch {
            /* ignore */
          }
          this.masterGain.connect(ctx.destination);
          this.routedViaAudioEl = false;
        }
        await ctx.setSinkId(targetId);
        return {
          ok: true,
          detail: targetId === "" ? "System Default (AudioContext)" : "Active (AudioContext)",
        };
      } catch (err) {
        console.warn("[AudioEngine] AudioContext.setSinkId failed, trying HTMLAudioElement fallback:", err);
      }
    }

    // Path 2: Fallback via MediaStreamAudioDestinationNode -> <audio>.setSinkId()
    try {
      if (!this.sinkStreamDest) {
        this.sinkStreamDest = ctx.createMediaStreamDestination();
      }
      if (!this.sinkAudioEl) {
        this.sinkAudioEl = document.createElement("audio");
        this.sinkAudioEl.autoplay = true;
        this.sinkAudioEl.srcObject = this.sinkStreamDest.stream;
      }
      const el = this.sinkAudioEl as HTMLAudioElement & {
        setSinkId?: (id: string) => Promise<void>;
      };
      if (typeof el.setSinkId !== "function") {
        return { ok: false, detail: "setSinkId not supported by this WebView runtime" };
      }
      if (!this.routedViaAudioEl) {
        try {
          this.masterGain.disconnect(ctx.destination);
        } catch {
          /* ignore */
        }
        this.masterGain.connect(this.sinkStreamDest);
        this.routedViaAudioEl = true;
      }
      await el.setSinkId(targetId);
      await el.play().catch(() => {});
      return {
        ok: true,
        detail: targetId === "" ? "System Default (Stream)" : "Active (Stream Sink)",
      };
    } catch (err) {
      return {
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** Play a short 440Hz/880Hz test tone through Master Program Bus to verify output routing */
  playTestTone() {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1000, ctx.currentTime);
    env.gain.setValueAtTime(0.001, ctx.currentTime);
    env.gain.exponentialRampToValueAtTime(0.22, ctx.currentTime + 0.02);
    env.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(env);
    env.connect(this.masterGain);
    osc.start();
    osc.stop(ctx.currentTime + 0.48);
  }

  getCurrentSinkId(): string {
    return this.currentSinkId;
  }

  async enumerateOutputDevices(requestPermission = false): Promise<AudioOutputDevice[]> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return [{ deviceId: "default", label: "System Default Audio Output" }];
    }
    try {
      let all = await navigator.mediaDevices.enumerateDevices();
      let rawOuts = all.filter((d) => d.kind === "audiooutput");

      // Chromium/WebView2 hides real device labels & IDs until media permission is granted once
      const hasLabels = rawOuts.some((d) => d.label && d.label.trim().length > 0);
      if (requestPermission && !hasLabels && navigator.mediaDevices.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((t) => t.stop());
          all = await navigator.mediaDevices.enumerateDevices();
          rawOuts = all.filter((d) => d.kind === "audiooutput");
        } catch {
          // Permission denied or no mic — proceed with available devices
        }
      }

      const seen = new Set<string>();
      const outs: AudioOutputDevice[] = [];
      for (let idx = 0; idx < rawOuts.length; idx++) {
        const d = rawOuts[idx];
        const id = d.deviceId || "default";
        if (seen.has(id)) continue;
        seen.add(id);
        outs.push({
          deviceId: id,
          label:
            d.label ||
            (id === "default"
              ? "System Default Audio Output"
              : `Audio Output ${outs.length + 1}`),
        });
      }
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
