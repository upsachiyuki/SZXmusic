import type { LiquidDirection, LiquidRevealStage, LiquidSoundAdapter } from "./types";

export class WebAudioLiquidSound implements LiquidSoundAdapter {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterGain: GainNode | null = null;
  private activeVolume = 0.45;
  private triggered = new Set<LiquidRevealStage>();

  private flowSource: AudioBufferSourceNode | null = null;
  private flowBp: BiquadFilterNode | null = null;
  private flowLp: BiquadFilterNode | null = null;
  private flowGain: GainNode | null = null;
  private flowLfo: OscillatorNode | null = null;
  private flowLfoGain: GainNode | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.activeVolume;
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
      if (!this.noiseBuffer) this.noiseBuffer = this.buildPinkNoise(this.ctx, 2.2);
      return this.ctx;
    } catch { return null; }
  }

  private buildPinkNoise(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.085;
      b6 = w * 0.115926;
    }
    const fade = Math.min(2048, Math.floor(len / 8));
    for (let i = 0; i < fade; i++) {
      const a = i / fade;
      data[i] = data[i] * a + data[len - fade + i] * (1 - a);
    }
    return buf;
  }

  private isAudible(v: number): boolean { return Number.isFinite(v) && v > 0.005; }
  private clampVol(v: number): number { return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0; }

  setVolume(volume: number): void {
    this.activeVolume = this.clampVol(volume);
    if (!this.ctx || !this.masterGain) return;
    try {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.activeVolume, now, 0.025);
      if (!this.isAudible(this.activeVolume)) this.stopFlow(0.02);
    } catch { /* ignore */ }
  }

  start(direction: LiquidDirection, volume: number): void {
    this.abort();
    this.activeVolume = this.clampVol(volume);
    if (!this.isAudible(this.activeVolume)) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    this.masterGain.gain.setValueAtTime(this.activeVolume, ctx.currentTime);
    this.triggered.add("pouring");
    this.playPourStart(ctx, direction);
  }

  onProgress(progress: number, stage: LiquidRevealStage, direction: LiquidDirection): void {
    if (!this.isAudible(this.activeVolume) || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    try {
      // Trigger splash+flow even if a heavy frame drop skipped straight from "pouring" to "rising"!
      if ((stage === "impact" || stage === "rising") && !this.triggered.has("impact")) {
        this.triggered.add("impact");
        this.playSplashAt(ctx, direction, ctx.currentTime);
        this.startFlow(ctx, direction);
      }
      if ((stage === "impact" || stage === "rising") && this.flowBp) {
        const norm = Math.max(0, Math.min(1, (progress - 0.25) / 0.72));
        this.flowBp.frequency.setTargetAtTime(direction === "to-dark" ? 420 - norm * 165 : 660 + norm * 560, ctx.currentTime, 0.06);
      }
      if (stage === "completing" && !this.triggered.has("completing")) {
        this.triggered.add("completing");
        this.stopFlow(0.11);
      }
    } catch { /* ignore */ }
  }

  complete(direction: LiquidDirection): void {
    this.stopFlow(0.08);
    if (this.isAudible(this.activeVolume) && this.ctx && this.masterGain) {
      try { this.playChimeAt(this.ctx, direction, this.ctx.currentTime); } catch { /* ignore */ }
    }
    this.triggered.clear();
  }

  abort(): void { this.triggered.clear(); this.stopFlow(0.025); }

  playReducedCue(direction: LiquidDirection, volume: number): void {
    this.activeVolume = this.clampVol(volume);
    if (!this.isAudible(this.activeVolume)) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    this.masterGain.gain.setValueAtTime(this.activeVolume, ctx.currentTime);
    try { this.playTone(ctx, ctx.currentTime, direction === "to-dark" ? 310 : 540, direction === "to-dark" ? 210 : 760, 0.1, 0.18); } catch { /* ignore */ }
  }

  preview(direction: LiquidDirection, volume: number): void {
    this.activeVolume = this.clampVol(volume);
    if (!this.isAudible(this.activeVolume)) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    this.masterGain.gain.setValueAtTime(this.activeVolume, ctx.currentTime);
    try {
      const t0 = ctx.currentTime;
      this.playPourStart(ctx, direction);
      this.playSplashAt(ctx, direction, t0 + 0.22);
      this.playChimeAt(ctx, direction, t0 + 0.46);
    } catch { /* ignore */ }
  }

  dispose(): void {
    this.abort();
    const old = this.ctx;
    this.ctx = null; this.masterGain = null; this.noiseBuffer = null;
    if (old) void old.close().catch(() => {});
  }

  private playPourStart(ctx: AudioContext, dir: LiquidDirection): void {
    if (dir === "to-dark") this.playTone(ctx, ctx.currentTime, 310, 165, 0.14, 0.22);
    else this.playTone(ctx, ctx.currentTime, 490, 810, 0.13, 0.18);
  }

  private playSplashAt(ctx: AudioContext, dir: LiquidDirection, t0: number): void {
    if (!this.masterGain || !this.noiseBuffer) return;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass";
    bp.frequency.setValueAtTime(dir === "to-dark" ? 560 : 1140, t0); bp.Q.setValueAtTime(1.6, t0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.22, t0 + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
    src.connect(bp); bp.connect(g); g.connect(this.masterGain);
    src.start(t0); src.stop(t0 + 0.2);
    const base = dir === "to-dark" ? 280 : 620;
    this.playTone(ctx, t0 + 0.015, base, base * 1.28, 0.065, 0.08);
    this.playTone(ctx, t0 + 0.055, base * 1.18, base * 1.45, 0.06, 0.06);
  }

  private startFlow(ctx: AudioContext, dir: LiquidDirection): void {
    if (!this.masterGain || !this.noiseBuffer) return;
    this.stopFlow(0.015);
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(dir === "to-dark" ? 950 : 2100, t0);
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.setValueAtTime(dir === "to-dark" ? 420 : 680, t0); bp.Q.setValueAtTime(1.15, t0);
    const lfo = ctx.createOscillator(); lfo.type = "sine"; lfo.frequency.setValueAtTime(3.2, t0);
    const lfoGain = ctx.createGain(); lfoGain.gain.setValueAtTime(dir === "to-dark" ? 45 : 90, t0);
    lfo.connect(lfoGain); lfoGain.connect(bp.frequency);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.14, t0 + 0.09);
    src.connect(lp); lp.connect(bp); bp.connect(g); g.connect(this.masterGain);
    src.start(t0); lfo.start(t0);
    this.flowSource = src; this.flowLp = lp; this.flowBp = bp; this.flowGain = g; this.flowLfo = lfo; this.flowLfoGain = lfoGain;
  }

  private stopFlow(fadeSec: number): void {
    const { ctx, flowSource: src, flowGain: g, flowLfo: lfo, flowLfoGain: lg, flowLp: lp, flowBp: bp } = this;
    this.flowSource = null; this.flowGain = null; this.flowLfo = null; this.flowLfoGain = null; this.flowLp = null; this.flowBp = null;
    if (!ctx || !g || !src) return;
    try {
      const now = ctx.currentTime;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
      const stopAt = now + fadeSec + 0.02;
      src.onended = () => {
        try { src.disconnect(); lp?.disconnect(); bp?.disconnect(); g.disconnect(); lfo?.disconnect(); lg?.disconnect(); } catch { /* ignore */ }
      };
      src.stop(stopAt); lfo?.stop(stopAt);
    } catch { /* ignore */ }
  }

  private playChimeAt(ctx: AudioContext, dir: LiquidDirection, t0: number): void {
    if (!this.masterGain) return;
    (dir === "to-dark" ? [220, 329.63] : [523.25, 783.99]).forEach((hz, idx) => {
      const osc = ctx.createOscillator(); osc.type = idx === 0 ? "sine" : "triangle"; osc.frequency.setValueAtTime(hz, t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(idx === 0 ? 0.09 : 0.045, t0 + 0.018); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
      osc.connect(g); g.connect(this.masterGain!); osc.start(t0); osc.stop(t0 + 0.26);
    });
  }

  private playTone(ctx: AudioContext, t0: number, f0: number, f1: number, dur: number, peak: number): void {
    if (!this.masterGain) return;
    const osc = ctx.createOscillator(); osc.type = "sine";
    osc.frequency.setValueAtTime(f0, t0); osc.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(peak, t0 + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.masterGain); osc.start(t0); osc.stop(t0 + dur + 0.02);
  }
}

export const sharedLiquidSound = new WebAudioLiquidSound();
