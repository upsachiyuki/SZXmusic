import { memo, useMemo, type MouseEvent } from "react";
import { ArrowRightLeft, FolderPlus, Heart, Pause, Pencil, Play, Plus, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Sparkles, Trash2, Volume2, VolumeX } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import type { CrateItem, TrackItem } from "@shared/ipc/tauriBridge";
import { usePlayerStore } from "@shared/state/playerStore";
import { formatPlayModeLabel, formatTime } from "@shared/utils";
import { VinylDisc } from "./VinylDisc";

export { formatTime };

interface TurntablePanelProps {
  crate: CrateItem;
  detailOpen: boolean;
  detailMode: "subtitle" | "danmaku" | "info";
  isRevealLayer?: boolean;
  onOpenDetail: (mode?: "subtitle" | "danmaku" | "info") => void;
  onContextMenuTurntable: (e: MouseEvent) => void;
  onContextMenuTrack: (e: MouseEvent, track: TrackItem) => void;
  onFetchRelated: (track: TrackItem) => void;
  onOpenAddTrack: () => void;
  onOpenTransfer: () => void;
  onRenameCrate: () => void;
  onDeleteCrate: () => void;
}

/** Isolated high-frequency subscriber (positionSec/volume/streamStatus) so tracklist has ZERO 12Hz re-renders! */
const PlayheadBar = memo(function PlayheadBar({ durationSec, isRevealLayer }: { durationSec: number; isRevealLayer?: boolean }) {
  const { positionSec, volume, muted, streamStatus, liveStreamActive, seek, setVolume, toggleMute } = usePlayerStore(
    useShallow((s) => ({
      positionSec: s.positionSec, volume: s.volume, muted: s.muted,
      streamStatus: s.streamStatus, liveStreamActive: s.liveStreamActive,
      seek: s.seek, setVolume: s.setVolume, toggleMute: s.toggleMute,
    }))
  );
  return (
    <div className="szx-col" style={{ gap: 6, flexShrink: 0 }}>
      <div className="szx-row" style={{ gap: 6 }}>
        <span className="szx-mono szx-muted" style={{ fontSize: 10.5, width: 34 }}>{formatTime(positionSec)}</span>
        <input
          type="range" min={0} max={Math.max(1, durationSec)} step={0.5} value={Math.min(durationSec, positionSec)}
          readOnly={isRevealLayer} tabIndex={isRevealLayer ? -1 : undefined}
          onChange={(e) => !isRevealLayer && seek(Number(e.target.value))}
          style={{ flex: 1, accentColor: "var(--accent)", cursor: "pointer" }}
        />
        <span className="szx-mono szx-muted" style={{ fontSize: 10.5, width: 34, textAlign: "right" }}>{formatTime(durationSec)}</span>
      </div>
      <div className="szx-between">
        <div className="szx-row" style={{ gap: 5, width: 112 }}>
          <button type="button" className="szx-icon-btn" style={{ width: 24, height: 24, padding: 0 }} onClick={toggleMute} title={muted ? "取消静音 (M)" : "静音 (M)"}>
            {muted || volume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
          </button>
          <input
            type="range" min={0} max={100} value={volume}
            readOnly={isRevealLayer} tabIndex={isRevealLayer ? -1 : undefined}
            onChange={(e) => !isRevealLayer && setVolume(Number(e.target.value))}
            style={{ width: 76, accentColor: "var(--accent)", cursor: "pointer" }}
          />
        </div>
        {streamStatus && (
          <span className="szx-mono szx-ellipsis" style={{ fontSize: 10, color: liveStreamActive ? "var(--accent)" : "var(--ink-dim)", maxWidth: 195 }} title={streamStatus}>
            {streamStatus}
          </span>
        )}
      </div>
    </div>
  );
});

const TrackRowProgress = memo(function TrackRowProgress({ durationSec }: { durationSec: number }) {
  const pos = usePlayerStore((s) => s.positionSec);
  const pct = Math.min(100, Math.max(0, (pos / Math.max(1, durationSec)) * 100));
  return (
    <div style={{ position: "absolute", left: 0, bottom: 0, height: 2, width: `${pct}%`, background: "var(--accent)", borderRadius: 2, pointerEvents: "none" }} />
  );
});

export const TurntablePanel = memo(function TurntablePanel({
  crate, detailOpen, detailMode, isRevealLayer, onOpenDetail,
  onContextMenuTurntable, onContextMenuTrack, onFetchRelated,
  onOpenAddTrack, onOpenTransfer, onRenameCrate, onDeleteCrate,
}: TurntablePanelProps) {
  const {
    currentTrack, isPlaying, mode, likedIds, preferredQuality, availableQualities,
    playTrack, togglePlay, stepTrack, cycleMode, shufflePlayCrate, toggleLike, setPreferredQuality, removeTrackFromCrate,
  } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack, isPlaying: s.isPlaying, mode: s.mode, likedIds: s.likedIds,
      preferredQuality: s.preferredQuality, availableQualities: s.availableQualities,
      playTrack: s.playTrack, togglePlay: s.togglePlay, stepTrack: s.stepTrack, cycleMode: s.cycleMode,
      shufflePlayCrate: s.shufflePlayCrate, toggleLike: s.toggleLike, setPreferredQuality: s.setPreferredQuality,
      removeTrackFromCrate: s.removeTrackFromCrate,
    }))
  );

  const isLiked = likedIds.includes(currentTrack.id);
  const bvidCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of crate.tracks) m.set(t.bvid, (m.get(t.bvid) ?? 0) + 1);
    return m;
  }, [crate.tracks]);

  return (
    <aside className="szx-right-pane">
      {/* Turntable + Tonearm + Calligraphic 字/弹 Pill */}
      <div className="szx-turntable-card" onContextMenu={(e) => { e.preventDefault(); onContextMenuTurntable(e); }}>
        <div className="szx-zidan-pill" style={{ position: "absolute", top: 10, right: 10, zIndex: 6 }}>
          <button type="button" className={detailOpen && detailMode === "subtitle" ? "is-active" : ""} onClick={() => onOpenDetail("subtitle")}>字</button>
          <span style={{ opacity: 0.35, fontSize: 11 }}>/</span>
          <button type="button" className={detailOpen && detailMode === "danmaku" ? "is-active" : ""} onClick={() => onOpenDetail("danmaku")}>弹</button>
        </div>

        <div onClick={() => onOpenDetail("subtitle")} style={{ cursor: "pointer" }} title="点击打开字幕/弹幕与曲目详情">
          <VinylDisc coverUrl={currentTrack.coverUrl} size={184} spinning={isPlaying} />
        </div>

        <svg className="szx-tonearm" viewBox="0 0 96 165" style={{ transform: isPlaying ? "rotate(18deg)" : "rotate(0deg)" }}>
          <circle cx="72" cy="24" r="14" fill="var(--panel)" stroke="var(--accent)" strokeWidth="2" />
          <circle cx="72" cy="24" r="4" fill="var(--accent)" />
          <path d="M72 24 L56 122 L38 144" fill="none" stroke="var(--ink)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="31" y="138" width="12" height="18" rx="3" transform="rotate(32 37 147)" fill="var(--accent)" />
        </svg>

        <select
          className="szx-select szx-mono"
          style={{ position: "absolute", right: 10, bottom: 6, width: "auto", padding: "2px 6px", fontSize: 10 }}
          value={preferredQuality}
          disabled={isRevealLayer}
          onChange={(e) => setPreferredQuality(Number(e.target.value))}
          title="切换音质"
        >
          <option value={0}>自动 ({currentTrack.qualityLabel})</option>
          {availableQualities.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
          {availableQualities.length === 0 && (
            <>
              <option value={30280}>192K AAC</option>
              <option value={30232}>132K AAC</option>
              <option value={30251}>Hi-Res FLAC</option>
            </>
          )}
        </select>
      </div>

      {/* Now Playing Info + Transport */}
      <div className="szx-between" style={{ flexShrink: 0 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="szx-ellipsis" style={{ fontSize: 14, fontWeight: 700, cursor: "pointer" }} onClick={() => onOpenDetail("info")}>
            {currentTrack.title}
          </div>
          <div className="szx-ellipsis szx-muted">{currentTrack.artist}{currentTrack.page > 1 ? ` · P${currentTrack.page}` : ""}</div>
        </div>
        <div className="szx-row" style={{ gap: 4 }}>
          <button type="button" className="szx-icon-btn" style={{ width: 28, height: 28, padding: 0, color: isLiked ? "var(--accent)" : undefined }} onClick={() => toggleLike()} title="红心收藏 (L)">
            <Heart size={14} fill={isLiked ? "currentColor" : "none"} />
          </button>
          <button type="button" className="szx-icon-btn" style={{ width: 28, height: 28, padding: 0 }} onClick={() => stepTrack(-1)} title="上一首 (Ctrl+←)"><SkipBack size={14} /></button>
          <button type="button" className="szx-icon-btn szx-btn-accent" style={{ width: 32, height: 32, padding: 0 }} onClick={togglePlay} title="播放/暂停 (Space)">
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <button type="button" className="szx-icon-btn" style={{ width: 28, height: 28, padding: 0 }} onClick={() => stepTrack(1)} title="下一首 (Ctrl+→)"><SkipForward size={14} /></button>
          <button
            type="button"
            className="szx-icon-btn"
            style={{ width: 28, height: 28, padding: 0, color: mode !== "loop:all" ? "var(--accent)" : undefined }}
            onClick={cycleMode}
            title={`播放模式：${formatPlayModeLabel(mode)} (S)`}
          >
            {mode === "shuffle" ? <Shuffle size={13} /> : mode === "loop:one" ? <Repeat1 size={13} /> : <Repeat size={13} />}
          </button>
        </div>
      </div>

      <PlayheadBar durationSec={currentTrack.durationSec} isRevealLayer={isRevealLayer} />

      {/* Crate Header & Actions */}
      <div className="szx-between" style={{ paddingTop: 4, borderTop: "1px solid var(--line)", flexShrink: 0 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="szx-ellipsis" style={{ fontSize: 12.5, fontWeight: 600 }}>{crate.title}</div>
          <div className="szx-muted szx-mono">{crate.tracks.length} 首</div>
        </div>
        <div className="szx-row" style={{ gap: 4 }}>
          <button type="button" className="szx-icon-btn" style={{ width: 26, height: 26, padding: 0, color: mode === "shuffle" ? "var(--accent)" : undefined }} onClick={() => shufflePlayCrate(crate.id)} title="黑胶内随机播放"><Shuffle size={12} /></button>
          <button type="button" className="szx-icon-btn" style={{ width: 26, height: 26, padding: 0 }} onClick={() => onFetchRelated(currentTrack)} title="生成相似黑胶箱"><Sparkles size={12} /></button>
          <button type="button" className="szx-icon-btn" style={{ width: 26, height: 26, padding: 0 }} onClick={onOpenAddTrack} title="添加曲目到此黑胶"><Plus size={13} /></button>
          <button type="button" className="szx-icon-btn" style={{ width: 26, height: 26, padding: 0 }} onClick={onOpenTransfer} title="转移/复制到其他黑胶"><ArrowRightLeft size={12} /></button>
          <button type="button" className="szx-icon-btn" style={{ width: 26, height: 26, padding: 0 }} onClick={onRenameCrate} title="重命名黑胶"><Pencil size={12} /></button>
          <button type="button" className="szx-icon-btn" style={{ width: 26, height: 26, padding: 0, color: "var(--warn)" }} onClick={onDeleteCrate} title="删除黑胶"><Trash2 size={12} /></button>
        </div>
      </div>

      {/* Scrollable Tracklist (does NOT re-render on 12Hz telemetry!) */}
      <div data-liquid-scroll="turntable-tracks" style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 3 }}>
        {crate.tracks.length === 0 ? (
          <div className="szx-col szx-muted" style={{ alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center" }}>
            <FolderPlus size={20} />
            <span>此黑胶箱暂无曲目</span>
            <button type="button" className="szx-btn szx-btn-sm" onClick={onOpenAddTrack}>添加曲目</button>
          </div>
        ) : crate.tracks.map((t, idx) => {
          const isCur = t.id === currentTrack.id;
          const multiP = (t.pages?.length ?? 0) > 1 || (bvidCounts.get(t.bvid) ?? 0) > 1 || t.page > 1;
          return (
            <div
              key={t.id}
              className={`szx-track-row ${isCur ? "is-current" : ""}`}
              style={{ position: "relative", opacity: t.isInvalid ? 0.5 : 1 }}
              onClick={() => !t.isInvalid && playTrack(t, crate.id)}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onContextMenuTrack(e, t); }}
            >
              <span className="szx-mono szx-muted" style={{ fontSize: 11 }}>{String(idx + 1).padStart(2, "0")}</span>
              <div style={{ minWidth: 0 }}>
                <div className="szx-ellipsis" style={{ textDecoration: t.isInvalid ? "line-through" : undefined, fontWeight: isCur ? 600 : 400 }}>
                  {t.title}
                </div>
                <div className="szx-ellipsis szx-muted" style={{ fontSize: 10.5 }}>
                  {t.artist}{multiP ? ` · P${t.page || 1}` : ""}{t.isInvalid ? " · 已失效" : ""}
                </div>
              </div>
              <div className="szx-row" style={{ gap: 4 }}>
                <span className="szx-mono szx-muted" style={{ fontSize: 10.5 }}>{formatTime(t.durationSec)}</span>
                <button
                  type="button" className="szx-track-remove-btn" title="移出此黑胶"
                  onClick={(e) => { e.stopPropagation(); void removeTrackFromCrate(crate.id, t.id); }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
              {isCur && <TrackRowProgress durationSec={t.durationSec} />}
            </div>
          );
        })}
      </div>
    </aside>
  );
});
