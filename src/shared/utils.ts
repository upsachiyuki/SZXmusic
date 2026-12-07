import type { LyricLineItem, TrackItem } from "./ipc/tauriBridge";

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
