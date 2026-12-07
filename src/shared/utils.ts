import type { LyricLineItem, PlayMode, TrackItem } from "./ipc/tauriBridge";

export function normalizePlayMode(raw: string | null | undefined): PlayMode {
  if (raw === "loop:all" || raw === "loop:one" || raw === "shuffle") return raw;
  if (raw === "radio") return "shuffle";
  return "shuffle";
}

export function formatPlayModeLabel(mode: PlayMode): string {
  if (mode === "loop:all") return "顺序循环";
  if (mode === "loop:one") return "单曲循环";
  return "黑胶内随机";
}

export function formatPlayModeShort(mode: PlayMode): string {
  if (mode === "loop:all") return "顺序";
  if (mode === "loop:one") return "单曲";
  return "随机";
}

/** Fisher-Yates unbiased shuffle with cycle-boundary non-repeat guarantee. */
export function createShuffledOrder(
  ids: readonly string[],
  avoidFirstId?: string,
  rng: () => number = Math.random
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  for (let i = out.length - 1; i > 0; i--) {
    const r = rng();
    const clamped = Number.isFinite(r) ? Math.min(0.999999999, Math.max(0, r)) : 0;
    const j = Math.floor(clamped * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (out.length > 1 && avoidFirstId && out[0] === avoidFirstId) {
    const r = rng();
    const clamped = Number.isFinite(r) ? Math.min(0.999999999, Math.max(0, r)) : 0;
    const swapIdx = 1 + Math.floor(clamped * (out.length - 1));
    [out[0], out[swapIdx]] = [out[swapIdx], out[0]];
  }
  return out;
}

/**
 * Picks the next track strictly within a single vinyl crate's playable tracks.
 * Plays every playable track once before reshuffling and never repeats `currentId` immediately.
 */
export function pickNextShuffleTrack(
  playableIds: readonly string[],
  currentId: string,
  existingDeck: readonly string[],
  rng: () => number = Math.random
): { nextId: string | null; nextDeck: string[] } {
  const unique: string[] = [];
  const validSet = new Set<string>();
  for (const id of playableIds) {
    if (id && !validSet.has(id)) {
      validSet.add(id);
      unique.push(id);
    }
  }
  if (unique.length === 0) return { nextId: null, nextDeck: [] };
  if (unique.length === 1) return { nextId: unique[0], nextDeck: [] };

  const deck: string[] = [];
  const deckSeen = new Set<string>();
  for (const id of existingDeck) {
    if (validSet.has(id) && id !== currentId && !deckSeen.has(id)) {
      deckSeen.add(id);
      deck.push(id);
    }
  }

  const activeDeck = deck.length > 0
    ? deck
    : createShuffledOrder(unique.filter((id) => id !== currentId), currentId, rng);

  const [nextId, ...rest] = activeDeck;
  return { nextId: nextId ?? unique[0], nextDeck: rest };
}

/** Safely clamps a remembered resume timestamp; resets to 0 near track end or on invalid input. */
export function clampResumePosition(posSec: number, durationSec: number): number {
  if (!Number.isFinite(posSec) || posSec <= 0) return 0;
  if (!Number.isFinite(durationSec) || durationSec <= 3) return 0;
  if (posSec >= durationSec - 2.5 || posSec / durationSec >= 0.985) return 0;
  return Math.round(posSec * 10) / 10;
}

export function formatTime(sec: number): string {
  const s = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0;
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** O(log N) binary search for active lyric index; returns -1 before the first timestamp. */
export function findActiveLyricIndex(lines: LyricLineItem[], positionSec: number, lookahead = 0.25): number {
  if (!lines.length || !Number.isFinite(positionSec)) return -1;
  const t = positionSec + lookahead;
  if (t < lines[0].timeSec) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeSec <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

const INSTRUMENTAL_KW = ["纯音乐", "伴奏", "instrumental", "off vocal", "无人声", "钢琴曲", "吉他曲", "大笛", "ost", "原声", "特典音乐集"];

export function isInstrumentalTrack(track: Pick<TrackItem, "title" | "rawTitle" | "version">): boolean {
  if (track.version === "Instrumental") return true;
  const hay = `${track.title} ${track.rawTitle ?? ""}`.toLowerCase();
  return INSTRUMENTAL_KW.some((k) => hay.includes(k));
}

export function inferSortLetter(title: string): string {
  for (const ch of title.trim()) {
    if (/[A-Za-z]/.test(ch)) return ch.toUpperCase();
    const code = ch.charCodeAt(0);
    if (code >= 0x4e00 && code <= 0x9fff) {
      const buckets = "ABCDEFGHJKLMNOPQRSTWXYZ";
      return buckets[(code - 0x4e00) % buckets.length];
    }
  }
  return "M";
}
