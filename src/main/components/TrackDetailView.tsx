import { memo, useEffect, useMemo, useRef } from "react";
import { ArrowLeft, Heart, Layers, MessageSquare, Sparkles } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import type { LyricLineItem, TrackItem } from "@shared/ipc/tauriBridge";
import { isTauriRuntime } from "@shared/ipc/tauriBridge";
import { usePlayerStore } from "@shared/state/playerStore";
import { findActiveLyricIndex, formatTime } from "@shared/utils";

export type DetailViewMode = "subtitle" | "danmaku" | "info";

interface TrackDetailViewProps {
  mode: DetailViewMode;
  isRevealLayer?: boolean;
  onModeChange: (m: DetailViewMode) => void;
  onBack: () => void;
}

function buildFallbackSubtitles(track: TrackItem): LyricLineItem[] {
  return [
    { timeSec: 0, endSec: 6, text: `《${track.title}》 — ${track.artist}`, subText: "演示/本地回退视图", kind: "fallback" },
    { timeSec: 6, endSec: 18, text: "已优先检查视频原 CC 字幕与外部对齐歌词", subText: track.bvid, kind: "fallback" },
    { timeSec: 18, endSec: Math.max(30, track.durationSec), text: "在桌面端播放 B 站音源时将自动拉取实时字幕与弹幕", subText: null, kind: "fallback" },
  ];
}

function buildFallbackDanmaku(track: TrackItem): LyricLineItem[] {
  return [
    { timeSec: 2, endSec: 6, text: `循环播放《${track.title}》中`, subText: "弹幕预览", kind: "danmaku" },
    { timeSec: 10, endSec: 14, text: `${track.artist} 现场太稳了`, subText: "弹幕预览", kind: "danmaku" },
    { timeSec: 22, endSec: 26, text: "磨砂玻璃黑胶氛围拉满", subText: "弹幕预览", kind: "danmaku" },
  ];
}

/** Isolated lyric scroller so only lyric highlighting updates at 12Hz (never re-fetches or re-renders header/pages). */
const SyncedLyricBody = memo(function SyncedLyricBody({ lines, onSeek }: { lines: LyricLineItem[]; onSeek: (sec: number) => void }) {
  const positionSec = usePlayerStore((s) => s.positionSec);
  const activeIdx = useMemo(() => findActiveLyricIndex(lines, positionSec, 0.25), [lines, positionSec]);
  const activeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeIdx]);

  return (
    <div data-liquid-scroll="detail-lyrics" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "18px 24px", display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
      {lines.map((line, i) => {
        const active = i === activeIdx;
        return (
          <div
            key={`${line.timeSec}-${i}`}
            ref={active ? activeRef : undefined}
            onClick={() => onSeek(line.timeSec)}
            className="szx-kai"
            style={{
              textAlign: "center", cursor: "pointer", maxWidth: 560, transition: "all 200ms ease",
              fontSize: active ? 22 : 16, fontWeight: active ? 700 : 400,
              color: active ? "var(--accent)" : "var(--ink)", opacity: active ? 1 : 0.64,
              transform: active ? "scale(1.03)" : "scale(1)",
            }}
          >
            <div>{line.text}</div>
            {line.subText && <div className="szx-muted" style={{ fontSize: 11, marginTop: 2 }}>{line.subText}</div>}
          </div>
        );
      })}
    </div>
  );
});

const DanmakuWaterfall = memo(function DanmakuWaterfall({ items, onSeek }: { items: LyricLineItem[]; onSeek: (sec: number) => void }) {
  const positionSec = usePlayerStore((s) => s.positionSec);
  const cols = useMemo(() => {
    const out: [LyricLineItem[], LyricLineItem[], LyricLineItem[]] = [[], [], []];
    items.slice(0, 120).forEach((it, idx) => out[idx % 3].push(it));
    return out;
  }, [items]);

  return (
    <div data-liquid-scroll="detail-danmaku" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "12px 16px", display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
      {cols.map((col, ci) => (
        <div key={ci} className="szx-col" style={{ gap: 8, paddingTop: ci * 14 }}>
          {col.map((dm, idx) => {
            const hot = Math.abs(dm.timeSec - positionSec) <= 3.5;
            return (
              <div
                key={`${dm.timeSec}-${idx}`}
                className="szx-card szx-kai"
                onClick={() => onSeek(dm.timeSec)}
                style={{
                  cursor: "pointer", padding: "8px 10px", fontSize: 13.5,
                  borderColor: hot ? "var(--accent)" : "var(--glass-border)",
                  background: hot ? "var(--accent-soft)" : "var(--panel-glass)",
                }}
              >
                <div>{dm.text}</div>
                <div className="szx-mono szx-muted" style={{ fontSize: 10 }}>{formatTime(dm.timeSec)}</div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
});

export const TrackDetailView = memo(function TrackDetailView({ mode, isRevealLayer, onModeChange, onBack }: TrackDetailViewProps) {
  const { currentTrack, trackLyrics, lyricsLoading, likedIds, fetchTrackLyrics, seek, toggleLike, playRealBiliStream, selectLocalPage } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack, trackLyrics: s.trackLyrics, lyricsLoading: s.lyricsLoading,
      likedIds: s.likedIds, fetchTrackLyrics: s.fetchTrackLyrics, seek: s.seek,
      toggleLike: s.toggleLike, playRealBiliStream: s.playRealBiliStream, selectLocalPage: s.selectLocalPage,
    }))
  );

  // Never fire duplicate network fetch from the liquid reveal overlay!
  useEffect(() => {
    if (isRevealLayer) return;
    if (trackLyrics?.bvid === currentTrack.bvid && (!currentTrack.cid || trackLyrics.cid === currentTrack.cid)) return;
    void fetchTrackLyrics(currentTrack.bvid, currentTrack.cid, currentTrack.title, currentTrack.artist);
  }, [currentTrack.bvid, currentTrack.cid, currentTrack.title, currentTrack.artist, fetchTrackLyrics, isRevealLayer, trackLyrics?.bvid, trackLyrics?.cid]);

  const lines = trackLyrics?.lines.length ? trackLyrics.lines : buildFallbackSubtitles(currentTrack);
  const danmaku = trackLyrics?.danmaku.length ? trackLyrics.danmaku : buildFallbackDanmaku(currentTrack);
  const pages = trackLyrics?.pages.length ? trackLyrics.pages : (currentTrack.pages ?? []);
  const isLiked = likedIds.includes(currentTrack.id);

  const handleSelectPage = (p: { cid: number; page: number; duration: number }) => {
    if (isTauriRuntime() && currentTrack.bvid.startsWith("BV")) {
      void playRealBiliStream(currentTrack.bvid, p.cid, undefined, currentTrack.id, false);
    } else {
      selectLocalPage(p.page, p.cid, p.duration);
    }
  };

  return (
    <div className="szx-crate-stage" style={{ gap: 10 }}>
      <div className="szx-between">
        <div className="szx-row" style={{ minWidth: 0 }}>
          <button type="button" className="szx-icon-btn" onClick={onBack}><ArrowLeft size={14} /><span>返回唱片箱</span></button>
          <div style={{ minWidth: 0 }}>
            <div className="szx-ellipsis szx-serif" style={{ fontSize: 16, fontWeight: 700 }}>{currentTrack.title}</div>
            <div className="szx-ellipsis szx-muted szx-mono">{currentTrack.artist} · {trackLyrics?.sourceLabel || currentTrack.bvid}</div>
          </div>
        </div>
        <div className="szx-row">
          <div className="szx-zidan-pill">
            <button type="button" className={mode === "subtitle" ? "is-active" : ""} onClick={() => onModeChange("subtitle")}>字</button>
            <button type="button" className={mode === "danmaku" ? "is-active" : ""} onClick={() => onModeChange("danmaku")}>弹</button>
            <button type="button" className={mode === "info" ? "is-active" : ""} onClick={() => onModeChange("info")}>详情{pages.length > 1 ? `·${pages.length}P` : ""}</button>
          </div>
          <button type="button" className="szx-icon-btn" style={{ color: isLiked ? "var(--accent)" : undefined }} onClick={() => toggleLike()}>
            <Heart size={14} fill={isLiked ? "currentColor" : "none"} />
          </button>
        </div>
      </div>

      {lyricsLoading && !trackLyrics && (
        <div className="szx-muted szx-mono" style={{ textAlign: "center", padding: 12 }}>正在并行拉取 B 站字幕、歌词与弹幕分片...</div>
      )}

      {mode === "subtitle" && <SyncedLyricBody lines={lines} onSeek={seek} />}
      {mode === "danmaku" && <DanmakuWaterfall items={danmaku} onSeek={seek} />}
      {mode === "info" && (
        <div data-liquid-scroll="detail-info" className="szx-col" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "4px 4px 12px" }}>
          <div className="szx-card">
            <div className="szx-row"><Sparkles size={14} color="var(--accent)" /><strong>曲目元信息</strong></div>
            <div className="szx-muted szx-mono">原视频标题：{trackLyrics?.title || currentTrack.rawTitle || currentTrack.title}</div>
            <div className="szx-muted szx-mono">BV：{currentTrack.bvid} · CID：{currentTrack.cid ?? 0} · P{currentTrack.page || 1} · {currentTrack.version}</div>
            <div className="szx-muted szx-mono">音质：{currentTrack.qualityLabel} · {currentTrack.bpm} BPM · {currentTrack.musicalKey} · 能量 {currentTrack.energy}/5</div>
            {trackLyrics?.description && <div style={{ fontSize: 12, lineHeight: 1.5, whiteSpace: "pre-wrap", color: "var(--ink-dim)" }}>{trackLyrics.description}</div>}
          </div>
          {pages.length > 1 && (
            <div className="szx-card">
              <div className="szx-row"><Layers size={14} color="var(--accent)" /><strong>分 P 曲目 ({pages.length})</strong></div>
              <div className="szx-col" style={{ gap: 4 }}>
                {pages.map((p) => {
                  const active = (currentTrack.cid && p.cid === currentTrack.cid) || p.page === (currentTrack.page || 1);
                  return (
                    <button key={p.cid || p.page} type="button" className={`szx-btn ${active ? "szx-btn-accent" : ""}`} style={{ justifyContent: "space-between" }} onClick={() => handleSelectPage(p)}>
                      <span className="szx-ellipsis">P{p.page} · {p.part || currentTrack.title}</span>
                      <span className="szx-mono" style={{ fontSize: 11 }}>{formatTime(p.duration)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="szx-card">
            <div className="szx-row"><MessageSquare size={14} color="var(--accent)" /><strong>时间轴概况</strong></div>
            <div className="szx-muted szx-mono">字幕/歌词：{lines.length} 句 · 弹幕：{danmaku.length} 条</div>
          </div>
        </div>
      )}
    </div>
  );
});
