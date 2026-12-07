import type { LiquidOrigin, LiquidRevealStage } from "./types";

export interface LiquidPathFrame { pathD: string; stage: LiquidRevealStage; streamBottomY: number; waveCenterY: number }
export interface LiquidPathParams { progress: number; vw: number; vh: number; origin: LiquidOrigin }

const WAVE_SAMPLES = 32;
const COL_STEPS = 14;
const IMPACT_P = 0.26;
const POUR_END_P = 0.27;
const DROPLET_SEEDS: ReadonlyArray<readonly [number, number, number]> = [
  [-92, 118, 4.8], [-58, 155, 3.6], [-28, 132, 2.9], [26, 138, 3.2],
  [62, 162, 3.9], [96, 112, 4.4], [-124, 82, 2.6], [128, 76, 2.7],
];

// Reusable scratch buffers + interned integer string LUT (eliminates ~350 V8 Dragonbox float->str conversions/frame!)
const wx = new Float64Array(WAVE_SAMPLES + 1);
const wy = new Float64Array(WAVE_SAMPLES + 1);
const lx = new Float64Array(COL_STEPS + 1);
const rx = new Float64Array(COL_STEPS + 1);
const cyBuf = new Float64Array(COL_STEPS + 1);
const LUT_OFF = 512;
const LUT_LEN = 4608;
const INT_LUT: string[] = Array.from({ length: LUT_LEN }, (_, i) => String(i - LUT_OFF));

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const fin = (v: number, fb: number): number => (Number.isFinite(v) ? v : fb);
// O(1) interned integer coordinate lookup for viewport pixels (sub-0.5px invisible on moving liquid SVG)
const fi = (n: number): string => {
  const idx = Math.round(n) + LUT_OFF;
  return idx >= 0 && idx < LUT_LEN ? INT_LUT[idx] : String(Math.round(n));
};
const f1 = (n: number): number => Math.round(n * 10) / 10;

function circleSubpath(cx: number, cy: number, rX: number, rY: number): string {
  if (rX <= 0.4 || rY <= 0.4) return "";
  const fx = f1(rX), fy = f1(rY), d2 = f1(rX * 2);
  return `M${fi(cx - rX)},${fi(cy)}a${fx},${fy} 0 1,1 ${d2},0a${fx},${fy} 0 1,1 ${-d2},0Z`;
}

export function computeLiquidClipPath({ progress, vw, vh, origin }: LiquidPathParams): LiquidPathFrame {
  const p = clamp(fin(progress, 0), 0, 1);
  const w = Math.max(1, fin(vw, 1280));
  const h = Math.max(1, fin(vh, 720));
  const nozzleX = clamp(fin(origin.x, w - 64), 12, w - 12);
  const nozzleY = clamp(fin(origin.y, 42), 0, h - 20);
  const originW = Math.max(0, fin(origin.width, 32));
  const dropSpan = Math.max(40, h - nozzleY);

  const stage: LiquidRevealStage = p >= 0.96 ? "completing" : p >= 0.42 ? "rising" : p >= IMPACT_P ? "impact" : "pouring";
  const riseNorm = clamp((p - 0.23) / 0.77, 0, 1);
  const riseEase = 0.5 - 0.5 * Math.cos(Math.PI * Math.pow(riseNorm, 0.94));
  const waveBaseY = h + 16 - (h + 88) * riseEase;
  const settleOut = 1 - clamp((p - 0.88) / 0.12, 0, 1);
  const waveAmp = clamp((p - 0.23) / 0.14, 0, 1) * settleOut;
  const amp1 = 15 * waveAmp;
  const amp2 = 6.5 * waveAmp;
  const tSinceImpact = Math.max(0, p - IMPACT_P);
  const impactDecay = p >= IMPACT_P ? Math.exp(-tSinceImpact * 5.2) * settleOut * 20 : 0;
  const invW = 1 / w;
  const invSigma = 1 / Math.max(95, w * 0.16);
  const p105 = p * 10.5, p14 = p * 14.0 - 1.2, t26 = tSinceImpact * 26;
  const k1 = Math.PI * 2.8 * invW, k2 = Math.PI * 5.7 * invW;

  const waveYAt = (x: number): number => {
    if (p < 0.23) return h + 20;
    const dx = Math.abs(x - nozzleX);
    return (
      waveBaseY +
      Math.sin(x * k1 + p105) * amp1 +
      Math.sin(x * k2 - p14) * amp2 +
      (impactDecay > 0 ? impactDecay * Math.exp(-dx * invSigma) * Math.cos(dx * 0.055 - t26) : 0)
    );
  };

  let out = "";

  // 1) Rising Wave Pool Path using trig angle-addition recurrence (replaces 66 Math.sin/frame with 4 muls)
  if (p >= 0.23) {
    const stepX = (w + 28) / WAVE_SAMPLES;
    const a10 = -14 * k1 + p105, a20 = -14 * k2 - p14;
    let s1 = Math.sin(a10), c1 = Math.cos(a10);
    let s2 = Math.sin(a20), c2 = Math.cos(a20);
    const ds1 = Math.sin(stepX * k1), dc1 = Math.cos(stepX * k1);
    const ds2 = Math.sin(stepX * k2), dc2 = Math.cos(stepX * k2);
    for (let i = 0; i <= WAVE_SAMPLES; i++) {
      const x = -14 + stepX * i;
      wx[i] = x;
      let y = waveBaseY + s1 * amp1 + s2 * amp2;
      if (impactDecay > 0) {
        const dx = Math.abs(x - nozzleX);
        y += impactDecay * Math.exp(-dx * invSigma) * Math.cos(dx * 0.055 - t26);
      }
      wy[i] = y;
      const ns1 = s1 * dc1 + c1 * ds1; c1 = c1 * dc1 - s1 * ds1; s1 = ns1;
      const ns2 = s2 * dc2 + c2 * ds2; c2 = c2 * dc2 - s2 * ds2; s2 = ns2;
    }
    out = `M${fi(wx[0])},${fi(wy[0])}`;
    for (let i = 0; i < WAVE_SAMPLES; i++) {
      const i0 = i > 0 ? i - 1 : 0;
      const i2 = i + 1;
      const i3 = i2 < WAVE_SAMPLES ? i2 + 1 : WAVE_SAMPLES;
      const p1x = wx[i], p1y = wy[i], p2x = wx[i2], p2y = wy[i2];
      out += `C${fi(p1x + (p2x - wx[i0]) / 6)},${fi(p1y + (p2y - wy[i0]) / 6)} ${fi(p2x - (wx[i3] - p1x) / 6)},${fi(p2y - (wy[i3] - p1y) / 6)} ${fi(p2x)},${fi(p2y)}`;
    }
    out += `L${fi(w + 18)},${fi(h + 24)}L-18,${fi(h + 24)}Z`;
  }

  // 2) Pouring Liquid Column
  const rawTipY = nozzleY + dropSpan * Math.pow(clamp(p / POUR_END_P, 0, 1), 1.28);
  const waveCenterY = waveYAt(nozzleX);
  const streamBottomY = p < 0.23 ? rawTipY : Math.min(h + 12, waveCenterY + 14);

  if (waveCenterY > nozzleY - 6 && streamBottomY > nozzleY + 2) {
    const pinchFade = clamp((waveCenterY - (nozzleY - 6)) / 64, 0, 1);
    const baseHalfW = clamp(originW * 0.11, 3.6, 6.2) * (0.35 + 0.65 * pinchFade);
    const streamLen = streamBottomY - nozzleY;
    for (let i = 0; i <= COL_STEPS; i++) {
      const t = i / COL_STEPS;
      const sway = (Math.sin(t * 7.2 - p * 22) * 2.8 + Math.cos(t * 13.0 + p * 15) * 1.3) * Math.sin(t * Math.PI * 0.92);
      const necking = 1 - 0.26 * Math.sin(t * Math.PI);
      const tipBulb = p < 0.30 && t > 0.78 ? 1 + 0.52 * Math.sin(((t - 0.78) / 0.22) * Math.PI) : 1;
      const poolFillet = p >= 0.24 && t > 0.82 ? 1 + 1.45 * Math.pow((t - 0.82) / 0.18, 2) * pinchFade : 1;
      const hw = baseHalfW * necking * tipBulb * poolFillet;
      const cx = nozzleX + sway;
      lx[i] = cx - hw;
      rx[i] = cx + hw;
      cyBuf[i] = nozzleY + streamLen * t;
    }
    let col = `M${fi(rx[0])},${fi(cyBuf[0])}`;
    for (let i = 1; i <= COL_STEPS; i++) {
      col += `Q${fi(rx[i - 1])},${fi((cyBuf[i - 1] + cyBuf[i]) * 0.5)} ${fi(rx[i])},${fi(cyBuf[i])}`;
    }
    col += `Q${fi((lx[COL_STEPS] + rx[COL_STEPS]) * 0.5)},${fi(cyBuf[COL_STEPS] + baseHalfW * 1.3)} ${fi(lx[COL_STEPS])},${fi(cyBuf[COL_STEPS])}`;
    for (let i = COL_STEPS - 1; i >= 0; i--) {
      col += `Q${fi(lx[i + 1])},${fi((cyBuf[i + 1] + cyBuf[i]) * 0.5)} ${fi(lx[i])},${fi(cyBuf[i])}`;
    }
    out += (out ? " " : "") + col + "Z";

    // 3) Detached falling droplets
    if (p > 0.05 && p < 0.36) {
      const d1y = Math.min(h - 6, rawTipY + 14 + Math.sin(p * 30) * 4);
      const d1r = baseHalfW * 0.88 * (1 - clamp((p - 0.25) / 0.08, 0, 1));
      if (d1y < waveCenterY - 2) out += " " + circleSubpath(nozzleX + Math.sin(p * 28) * 3.5, d1y, d1r, d1r * 1.45);
      if (p > 0.11 && p < 0.33) {
        const d2y = nozzleY + streamLen * 0.58;
        if (d2y < waveCenterY - 4) out += " " + circleSubpath(nozzleX - 8 + Math.cos(p * 24) * 3, d2y, baseHalfW * 0.56, baseHalfW * 0.56 * 1.35);
      }
    }
  }

  // 4) Bottom Impact Splash Droplets
  if (p >= IMPACT_P && p <= 0.56) {
    const dt = clamp((p - IMPACT_P) / 0.28, 0, 1);
    const easeDt = 1 - (1 - dt) * (1 - dt);
    const fadeT = clamp((dt - 0.7) / 0.3, 0, 1);
    const fade = 1 - (1 - (1 - fadeT) * (1 - fadeT));
    const baseImpactY = Math.min(h - 4, waveCenterY + 4);
    for (let i = 0; i < DROPLET_SEEDS.length; i++) {
      const [vx, vy, r] = DROPLET_SEEDS[i];
      const cx = nozzleX + vx * easeDt;
      const cy = baseImpactY - (vy * dt - 145 * dt * dt);
      const rad = r * fade;
      if (cx > -10 && cx < w + 10 && cy < waveYAt(cx) + 4 && rad > 0.8) {
        out += " " + circleSubpath(cx, cy, rad, rad * 1.15);
      }
    }
  }

  return { pathD: out, stage, streamBottomY, waveCenterY };
}
