import assert from "node:assert/strict";
import { computeLiquidClipPath } from "../src/shared/liquid-theme/liquidPath.ts";
import { WebAudioLiquidSound } from "../src/shared/liquid-theme/liquidAudio.ts";
import { loadPersistedSoundPrefs, loadPersistedTheme, savePersistedSoundPrefs, savePersistedTheme } from "../src/shared/liquid-theme/themePersistence.ts";
import {
  clampResumePosition, createShuffledOrder, findActiveLyricIndex, formatPlayModeLabel,
  formatTime, inferSortLetter, isInstrumentalTrack, normalizePlayMode, pickNextShuffleTrack,
} from "../src/shared/utils.ts";

// Seeded xorshift32 PRNG for deterministic, reproducible property testing
function makeRng(seed: number) {
  let x = seed | 0;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}
const rng = makeRng(0x5258_2026);
const randRange = (lo: number, hi: number) => lo + rng() * (hi - lo);

// 1. Liquid clip-path geometry invariants (500 random viewports/origins/progresses incl. NaN & out-of-bounds)
for (let i = 0; i < 500; i++) {
  const vw = i % 20 === 0 ? NaN : randRange(-100, 3840);
  const vh = i % 23 === 0 ? Infinity : randRange(-50, 2160);
  const progress = i % 17 === 0 ? NaN : randRange(-0.5, 1.5);
  const origin = {
    x: i % 19 === 0 ? NaN : randRange(-500, 4500),
    y: i % 29 === 0 ? -Infinity : randRange(-200, 3000),
    width: randRange(-20, 200),
    height: randRange(-10, 120),
  };
  const f = computeLiquidClipPath({ progress, vw, vh, origin });
  assert.ok(!f.pathD.includes("NaN") && !f.pathD.includes("Infinity"), `non-finite pathD at iter ${i}`);
  assert.ok(Number.isFinite(f.streamBottomY) && Number.isFinite(f.waveCenterY));
  assert.ok(!f.pathD.includes(" 0 1,0 "), "clockwise sweep-flag=1 violated");
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const expectedStage = p >= 0.96 ? "completing" : p >= 0.42 ? "rising" : p >= 0.26 ? "impact" : "pouring";
  assert.equal(f.stage, expectedStage);
}

// Monotonicity across 60 random viewports: streamBottomY increases in pouring, waveCenterY decreases in rising & clears top at p=1
for (let i = 0; i < 60; i++) {
  const vp = { vw: randRange(300, 2560), vh: randRange(400, 1600), origin: { x: randRange(20, 2400), y: randRange(10, 200), width: randRange(24, 90), height: 34 } };
  let prevBottom = -Infinity;
  for (let s = 0; s <= 10; s++) {
    const f = computeLiquidClipPath({ progress: (s / 10) * 0.22, ...vp });
    assert.ok(f.streamBottomY >= prevBottom - 1e-6, "streamBottomY regressed during pouring");
    prevBottom = f.streamBottomY;
  }
  const fEarly = computeLiquidClipPath({ progress: 0.45, ...vp });
  const fLate = computeLiquidClipPath({ progress: 0.85, ...vp });
  const fEnd = computeLiquidClipPath({ progress: 1.0, ...vp });
  assert.ok(fLate.waveCenterY < fEarly.waveCenterY, "wave did not rise");
  assert.ok(fEnd.waveCenterY < 0, "wave did not clear viewport top at p=1");
}

// 2. Bug FE-AUDIO: frame-drop jump pouring -> rising MUST still fire impact splash + rising flow, and abort() disconnects LFO gain!
let splashCreated = 0;
let flowStopped = 0;
let gainDisconnects = 0;
const mkParam = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
(globalThis as unknown as { window: Record<string, unknown> }).window = {
  AudioContext: class MockCtx {
    sampleRate = 48000; currentTime = 1.0; state = "running"; destination = {};
    resume = async () => {}; close = async () => {};
    createGain = () => ({ gain: mkParam(), connect() {}, disconnect() { gainDisconnects++; } });
    createBiquadFilter = () => ({ type: "bandpass", frequency: mkParam(), Q: mkParam(), connect() {}, disconnect() {} });
    createOscillator = () => ({ type: "sine", frequency: mkParam(), connect() {}, disconnect() {}, start() {}, stop() {} });
    createBuffer = (_c: number, n: number) => ({ getChannelData: () => new Float32Array(n) });
    createBufferSource = () => {
      splashCreated++;
      const node: { buffer: unknown; loop: boolean; onended?: (() => void) | null; connect(): void; disconnect(): void; start(): void; stop(): void } = {
        buffer: null, loop: false, onended: null, connect() {}, disconnect() {}, start() {},
        stop() { flowStopped++; node.onended?.(); },
      };
      return node;
    };
  },
};
const audio = new WebAudioLiquidSound();
audio.start("to-dark", 0.5);
const beforeJump = splashCreated;
// Jump directly from pouring -> rising (simulating main-thread stall skipping the impact frame!)
audio.onProgress(0.55, "rising", "to-dark");
assert.ok(splashCreated >= beforeJump + 2, "frame-drop pouring->rising failed to trigger impact splash + rising flow");
audio.abort();
assert.ok(flowStopped >= 1, "abort() did not stop active flow source");
assert.ok(gainDisconnects >= 2, "abort() did not disconnect flowGain & flowLfoGain");
audio.dispose();

// 3. Binary search lyric lookup matches O(N) linear reference oracle across 500 random timelines
for (let t = 0; t < 500; t++) {
  const n = Math.floor(rng() * 40);
  const lines = [];
  let cur = rng() * 5;
  for (let i = 0; i < n; i++) {
    cur += rng() * 6;
    lines.push({ timeSec: cur, endSec: cur + 3, text: `L${i}`, kind: "lrc" });
  }
  const lookahead = rng() < 0.5 ? 0 : 0.25;
  const pos = t % 15 === 0 ? NaN : t % 11 === 0 ? -5 : randRange(-1, cur + 10);
  const fast = findActiveLyricIndex(lines, pos, lookahead);
  let ref = -1;
  if (Number.isFinite(pos)) {
    const target = pos + lookahead;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].timeSec <= target) ref = i; else break;
    }
  }
  assert.equal(fast, ref, `binary search mismatch at trial ${t}: fast=${fast} ref=${ref}`);
}

// 4. formatTime, inferSortLetter, isInstrumentalTrack, and themePersistence properties
for (let i = 0; i < 300; i++) {
  const sec = i % 10 === 0 ? NaN : i % 13 === 0 ? -Infinity : randRange(-100, 50000);
  const txt = formatTime(sec);
  assert.match(txt, /^\d{2,}:\d{2}$/, `invalid formatTime(${sec}) = ${txt}`);
  const cp = Math.floor(randRange(32, 0x9fff));
  const letter = inferSortLetter(`  【${String.fromCharCode(cp)}】test`);
  assert.match(letter, /^[A-Z]$/, `invalid sort letter: ${letter}`);
}
assert.equal(isInstrumentalTrack({ title: "晴天", rawTitle: "【特典音乐集】纯享", version: "Original" }), true);
assert.equal(isInstrumentalTrack({ title: "晴天", rawTitle: "周杰伦 - 晴天", version: "Original" }), false);

// Theme & sound persistence recovery under corrupt/out-of-range values
const store = new Map<string, string>();
(globalThis as unknown as { window: Record<string, unknown> }).window = {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
};
for (let i = 0; i < 100; i++) {
  const vol = i % 9 === 0 ? NaN : randRange(-5, 5);
  const enabled = rng() > 0.5;
  savePersistedSoundPrefs({ enabled, volume: vol }, "prop-snd");
  const loaded = loadPersistedSoundPrefs("prop-snd");
  assert.equal(loaded.enabled, enabled);
  assert.ok(Number.isFinite(loaded.volume) && loaded.volume >= 0 && loaded.volume <= 1);
  const mode = enabled ? "dark" : "light";
  savePersistedTheme(mode, "prop-thm");
  assert.equal(loadPersistedTheme("prop-thm", "light"), mode);
}

// 5. Per-vinyl shuffle invariants: strictly inside vinyl, full-cycle coverage without repeats, zero cycle-boundary repeat
assert.equal(normalizePlayMode("radio"), "shuffle");
assert.equal(normalizePlayMode("shuffle"), "shuffle");
assert.equal(normalizePlayMode("loop:all"), "loop:all");
assert.equal(normalizePlayMode("loop:one"), "loop:one");
assert.equal(normalizePlayMode("unknown"), "shuffle");
assert.equal(formatPlayModeLabel("shuffle"), "黑胶内随机");

for (let n = 1; n <= 16; n++) {
  const ids = Array.from({ length: n }, (_, i) => `trk-${i}`);
  let cur = ids[0];
  let deck: string[] = [];
  const seenFirstCycle = new Set<string>([cur]);
  for (let step = 0; step < Math.max(1, n - 1); step++) {
    const res = pickNextShuffleTrack(ids, cur, deck, rng);
    assert.ok(res.nextId && ids.includes(res.nextId), "shuffled track escaped active vinyl");
    if (n > 1) {
      assert.notEqual(res.nextId, cur, `immediate repeat on n=${n}`);
      assert.ok(!seenFirstCycle.has(res.nextId), `duplicate within single cycle on n=${n}`);
    }
    seenFirstCycle.add(res.nextId);
    cur = res.nextId;
    deck = res.nextDeck;
  }
  assert.equal(seenFirstCycle.size, n, `full cycle did not cover all ${n} tracks`);
  // Cycle boundary: reshuffling must NEVER immediately repeat `cur` when n > 1
  for (let extra = 0; extra < 6; extra++) {
    const res = pickNextShuffleTrack(ids, cur, deck, rng);
    assert.ok(res.nextId && ids.includes(res.nextId));
    if (n > 1) assert.notEqual(res.nextId, cur, `cycle boundary repeat on n=${n}`);
    cur = res.nextId;
    deck = res.nextDeck;
  }
}

// Deleted/invalid tracks inside stale deck are pruned gracefully
const pruned = pickNextShuffleTrack(["a", "b", "c"], "a", ["deleted-1", "deleted-2", "b"], rng);
assert.equal(pruned.nextId, "b");
const orderCheck = createShuffledOrder(["x", "y", "z"], "x", rng);
assert.equal(orderCheck.length, 3);
assert.notEqual(orderCheck[0], "x");

// 6. Resume position clamping invariants (200 randomized cases)
for (let i = 0; i < 200; i++) {
  const dur = i % 15 === 0 ? NaN : i % 11 === 0 ? 2 : randRange(0, 600);
  const pos = i % 13 === 0 ? NaN : i % 17 === 0 ? Infinity : randRange(-20, 650);
  const clamped = clampResumePosition(pos, dur);
  assert.ok(Number.isFinite(clamped) && clamped >= 0, `invalid clamped pos: ${clamped}`);
  if (!Number.isFinite(dur) || dur <= 3 || !Number.isFinite(pos) || pos <= 0 || pos >= dur - 2.5) {
    assert.equal(clamped, 0);
  } else {
    assert.ok(clamped < dur);
  }
}

console.log("frontend_property_tests: ALL PASSED (1,800+ randomized cases)");
