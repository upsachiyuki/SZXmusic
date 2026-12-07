import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, Copy, Disc3, FolderPlus, Heart, Layers, Pause, Pencil, Play, Plus, RefreshCw, Shuffle, Sparkles, Trash2, X } from "lucide-react";
import { GlassPanel } from "@shared/glass/GlassPanel";
import type { CrateItem, TrackItem } from "@shared/ipc/tauriBridge";
import { isTauriRuntime } from "@shared/ipc/tauriBridge";

export type ContextMenuTarget =
  | { kind: "crate"; x: number; y: number; crate: CrateItem }
  | { kind: "track"; x: number; y: number; crate: CrateItem; track: TrackItem }
  | { kind: "turntable"; x: number; y: number; track: TrackItem }
  | { kind: "global"; x: number; y: number };

export type CrateModalState =
  | { kind: "create" }
  | { kind: "rename"; crate: CrateItem }
  | { kind: "add-track"; crate: CrateItem }
  | { kind: "transfer"; fromCrate: CrateItem; bvidFilter?: string | null; label?: string };

interface ContextMenuOverlayProps {
  menu: ContextMenuTarget | null;
  crates: CrateItem[];
  isPlaying: boolean;
  likedIds: string[];
  onClose: () => void;
  onSelectAndPlayCrate: (crate: CrateItem) => void;
  onShufflePlayCrate: (crate: CrateItem) => void;
  onPlayTrack: (track: TrackItem, crateId: string) => void;
  onTogglePlay: () => void;
  onToggleLike: (trackId: string) => void;
  onOpenDetail: (mode: "subtitle" | "danmaku" | "info") => void;
  onOpenModal: (modal: CrateModalState) => void;
  onDeleteCrate: (crate: CrateItem) => void;
  onRemoveTrack: (crateId: string, trackId: string) => void;
  onAddTrackToCrate: (crateId: string, track: TrackItem) => void;
  onFetchRelated: (track: TrackItem) => void;
  onSyncNow: () => void;
  onToggleTheme: () => void;
}

export function ContextMenuOverlay({
  menu, crates, isPlaying, likedIds, onClose, onSelectAndPlayCrate, onShufflePlayCrate, onPlayTrack,
  onTogglePlay, onToggleLike, onOpenDetail, onOpenModal, onDeleteCrate,
  onRemoveTrack, onAddTrackToCrate, onFetchRelated, onSyncNow, onToggleTheme,
}: ContextMenuOverlayProps) {
  useEffect(() => {
    if (!menu) return;
    const onDown = () => onClose();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [menu, onClose]);

  if (!menu) return null;
  const x = Math.max(8, Math.min(menu.x, window.innerWidth - 236));
  const y = Math.max(8, Math.min(menu.y, window.innerHeight - 340));
  const run = (fn: () => void) => { fn(); onClose(); };

  return (
    <div style={{ position: "fixed", left: x, top: y, width: 224, zIndex: 99 }} onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <GlassPanel dense radius={11} refractRim={false} style={{ padding: 6 }}>
        {menu.kind === "crate" && (
          <>
            <button type="button" className="szx-menu-item" onClick={() => run(() => onSelectAndPlayCrate(menu.crate))}><Play size={13} />打开并续播此黑胶</button>
            <button type="button" className="szx-menu-item" onClick={() => run(() => onShufflePlayCrate(menu.crate))}><Shuffle size={13} />黑胶内随机播放</button>
            <button type="button" className="szx-menu-item" onClick={() => run(() => onOpenModal({ kind: "add-track", crate: menu.crate }))}><Plus size={13} />添加曲目到此黑胶</button>
            <button type="button" className="szx-menu-item" onClick={() => run(() => onOpenModal({ kind: "transfer", fromCrate: menu.crate, label: `整箱 · ${menu.crate.title}` }))}><ArrowRightLeft size={13} />转移 / 复制整箱曲目</button>
            <button type="button" className="szx-menu-item" onClick={() => run(() => onOpenModal({ kind: "rename", crate: menu.crate }))}><Pencil size={13} />重命名黑胶</button>
            <div className="szx-menu-sep" />
            <button type="button" className="szx-menu-item is-danger" onClick={() => run(() => onDeleteCrate(menu.crate))}><Trash2 size={13} />删除此黑胶</button>
          </>
        )}

        {menu.kind === "track" && (() => {
          const sameBvCount = menu.crate.tracks.filter((t) => t.bvid === menu.track.bvid).length;
          const liked = likedIds.includes(menu.track.id);
          const others = crates.filter((c) => c.id !== menu.crate.id).slice(0, 4);
          return (
            <>
              <button type="button" className="szx-menu-item" onClick={() => run(() => onPlayTrack(menu.track, menu.crate.id))}><Play size={13} />立即播放</button>
              <button type="button" className="szx-menu-item" onClick={() => run(() => onToggleLike(menu.track.id))}><Heart size={13} fill={liked ? "currentColor" : "none"} />{liked ? "取消红心" : "加入红心"}</button>
              <button type="button" className="szx-menu-item" onClick={() => run(() => onOpenDetail("subtitle"))}><Disc3 size={13} />查看字幕 / 弹幕</button>
              <button type="button" className="szx-menu-item" onClick={() => run(() => onFetchRelated(menu.track))}><Sparkles size={13} />生成相似黑胶箱</button>
              <button type="button" className="szx-menu-item" onClick={() => run(() => void navigator.clipboard?.writeText(menu.track.bvid))}><Copy size={13} />复制 BV ({menu.track.bvid})</button>
              {sameBvCount > 1 && (
                <button type="button" className="szx-menu-item" onClick={() => run(() => onOpenModal({ kind: "transfer", fromCrate: menu.crate, bvidFilter: menu.track.bvid, label: `同 BV 全部 ${sameBvCount} P` }))}>
                  <Layers size={13} />批量转移同 BV ({sameBvCount}P)
                </button>
              )}
              {others.length > 0 && (
                <>
                  <div className="szx-menu-sep" />
                  {others.map((c) => (
                    <button key={c.id} type="button" className="szx-menu-item" onClick={() => run(() => onAddTrackToCrate(c.id, menu.track))}>
                      <FolderPlus size={12} /><span className="szx-ellipsis">加入「{c.title}」</span>
                    </button>
                  ))}
                </>
              )}
              <div className="szx-menu-sep" />
              <button type="button" className="szx-menu-item is-danger" onClick={() => run(() => onRemoveTrack(menu.crate.id, menu.track.id))}><Trash2 size={13} />从此黑胶移出</button>
            </>
          );
        })()}

        {menu.kind === "turntable" && (
          <>
            <button type="button" className="szx-menu-item" onClick={() => run(onTogglePlay)}>{isPlaying ? <Pause size={13} /> : <Play size={13} />}{isPlaying ? "暂停播放" : "继续播放"}</button>
            <button type="button" className="szx-menu-item" onClick={() => run(() => onOpenDetail("subtitle"))}><Disc3 size={13} />查看字幕 / 歌词</button>
            <button type="button" className="szx-menu-item" onClick={() => run(() => onOpenDetail("danmaku"))}><Sparkles size={13} />查看实时弹幕</button>
            <button type="button" className="szx-menu-item" onClick={() => run(() => onFetchRelated(menu.track))}><FolderPlus size={13} />基于当前曲目找相似</button>
            <button type="button" className="szx-menu-item" onClick={() => run(() => void navigator.clipboard?.writeText(menu.track.bvid))}><Copy size={13} />复制当前 BV 号</button>
          </>
        )}

        {menu.kind === "global" && (
          <>
            <button type="button" className="szx-menu-item" onClick={() => run(() => onOpenModal({ kind: "create" }))}><Plus size={13} />新建黑胶</button>
            <button type="button" className="szx-menu-item" onClick={() => run(onSyncNow)}><RefreshCw size={13} />同步 B 站收藏夹</button>
            <button type="button" className="szx-menu-item" onClick={() => run(onToggleTheme)}><Sparkles size={13} />切换深浅主题</button>
          </>
        )}
      </GlassPanel>
    </div>
  );
}

interface CrateActionModalProps {
  modal: CrateModalState | null;
  crates: CrateItem[];
  onClose: () => void;
  onCreateCrate: (title: string, subtitle: string) => Promise<string | null>;
  onRenameCrate: (crateId: string, title: string, subtitle: string) => Promise<void>;
  onAddTrackToCrate: (crateId: string, track: TrackItem) => Promise<void>;
  onPlayOnline: (input: string) => Promise<void>;
  onTransfer: (fromId: string, toId: string, bvidFilter: string | null, moveTracks: boolean) => Promise<void>;
  onCreateAndTransfer: (title: string, subtitle: string, fromId: string, bvidFilter: string | null, moveTracks: boolean) => Promise<string | null>;
}

export function CrateActionModal({
  modal, crates, onClose, onCreateCrate, onRenameCrate, onAddTrackToCrate, onPlayOnline, onTransfer, onCreateAndTransfer,
}: CrateActionModalProps) {
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [bvid, setBvid] = useState("");
  const [trkTitle, setTrkTitle] = useState("");
  const [trkArtist, setTrkArtist] = useState("");
  const [poolQuery, setPoolQuery] = useState("");
  const [targetId, setTargetId] = useState("__new__");
  const [moveTracks, setMoveTracks] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!modal) return;
    setBusy(false); setPoolQuery(""); setBvid(""); setTrkTitle(""); setTrkArtist("");
    if (modal.kind === "rename") { setTitle(modal.crate.title); setSubtitle(modal.crate.subtitle); }
    else if (modal.kind === "transfer") {
      const other = crates.find((c) => c.id !== modal.fromCrate.id);
      setTargetId(other ? other.id : "__new__");
      setTitle(`${modal.fromCrate.title} · 精选`);
      setSubtitle("整理新建黑胶");
      setMoveTracks(true);
    } else { setTitle(""); setSubtitle("自定义黑胶"); }
  }, [modal, crates]);

  useEffect(() => {
    if (!modal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, onClose]);

  const targetCrate = modal?.kind === "add-track" ? crates.find((c) => c.id === modal.crate.id) ?? modal.crate : null;
  const targetTrackIds = useMemo(() => new Set(targetCrate?.tracks.map((t) => t.id) ?? []), [targetCrate]);
  const poolTracks = useMemo(() => {
    if (modal?.kind !== "add-track") return [];
    const seen = new Set<string>();
    const q = poolQuery.trim().toLowerCase();
    const out: TrackItem[] = [];
    for (const c of crates) {
      for (const t of c.tracks) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        if (!q || t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q) || t.bvid.toLowerCase().includes(q)) {
          out.push(t);
          if (out.length >= 80) return out;
        }
      }
    }
    return out;
  }, [crates, modal?.kind, poolQuery]);

  if (!modal) return null;

  const submitMain = async () => {
    setBusy(true);
    try {
      if (modal.kind === "create") {
        if (title.trim()) { await onCreateCrate(title.trim(), subtitle.trim()); onClose(); }
      } else if (modal.kind === "rename") {
        if (title.trim()) { await onRenameCrate(modal.crate.id, title.trim(), subtitle.trim()); onClose(); }
      } else if (modal.kind === "transfer") {
        if (targetId === "__new__") {
          if (title.trim()) { await onCreateAndTransfer(title.trim(), subtitle.trim(), modal.fromCrate.id, modal.bvidFilter ?? null, moveTracks); onClose(); }
        } else {
          await onTransfer(modal.fromCrate.id, targetId, modal.bvidFilter ?? null, moveTracks);
          onClose();
        }
      }
    } finally { setBusy(false); }
  };

  const addManual = async () => {
    if (modal.kind !== "add-track") return;
    const bvMatch = bvid.match(/BV[0-9A-Za-z]{10}/);
    const bv = bvMatch ? bvMatch[0] : bvid.trim();
    if (!bv && !trkTitle.trim()) return;
    setBusy(true);
    try {
      await onAddTrackToCrate(modal.crate.id, {
        id: `custom-trk-${Date.now()}`, bvid: bv || `LOCAL-${Date.now()}`, cid: 0, page: 1,
        title: trkTitle.trim() || bv, artist: trkArtist.trim() || "手动添加", version: "Original",
        durationSec: 210, qualityLabel: "DASH 音频", coverUrl: "", bpm: 108, musicalKey: "C major", energy: 3, reasonTag: "自定义",
      });
      setBvid(""); setTrkTitle(""); setTrkArtist("");
    } finally { setBusy(false); }
  };

  return (
    <div className="szx-modal-backdrop" onMouseDown={onClose}>
      <div style={{ width: modal.kind === "add-track" ? 480 : 380, maxWidth: "94vw", maxHeight: "84vh" }} onMouseDown={(e) => e.stopPropagation()}>
        <GlassPanel dense radius={14}>
          <div className="szx-drawer-head">
            <strong>
              {modal.kind === "create" ? "新建黑胶唱片箱" : modal.kind === "rename" ? "重命名黑胶唱片箱" : modal.kind === "add-track" ? `添加曲目到「${modal.crate.title}」` : `转移曲目 (${modal.label || modal.fromCrate.title})`}
            </strong>
            <button type="button" className="szx-icon-btn" style={{ width: 28, height: 28, padding: 0 }} onClick={onClose}><X size={14} /></button>
          </div>

          <div className="szx-drawer-body" style={{ maxHeight: "70vh" }}>
            {(modal.kind === "create" || modal.kind === "rename") && (
              <>
                <input className="szx-input" autoFocus value={title} placeholder="黑胶名称" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submitMain()} />
                <input className="szx-input" value={subtitle} placeholder="副标题 / 风格备注" onChange={(e) => setSubtitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submitMain()} />
                <div className="szx-row" style={{ justifyContent: "flex-end" }}>
                  <button type="button" className="szx-btn" onClick={onClose}>取消</button>
                  <button type="button" className="szx-btn szx-btn-accent" disabled={busy || !title.trim()} onClick={() => void submitMain()}>确定</button>
                </div>
              </>
            )}

            {modal.kind === "transfer" && (
              <>
                <div className="szx-row">
                  <button type="button" className={`szx-btn ${moveTracks ? "szx-btn-accent" : ""}`} style={{ flex: 1 }} onClick={() => setMoveTracks(true)}>移动（从原箱移除）</button>
                  <button type="button" className={`szx-btn ${!moveTracks ? "szx-btn-accent" : ""}`} style={{ flex: 1 }} onClick={() => setMoveTracks(false)}>复制（保留原箱）</button>
                </div>
                <select className="szx-select" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                  <option value="__new__">+ 新建目标黑胶箱</option>
                  {crates.filter((c) => c.id !== modal.fromCrate.id).map((c) => <option key={c.id} value={c.id}>{c.title} ({c.tracks.length}首)</option>)}
                </select>
                {targetId === "__new__" && (
                  <>
                    <input className="szx-input" value={title} placeholder="新黑胶名称" onChange={(e) => setTitle(e.target.value)} />
                    <input className="szx-input" value={subtitle} placeholder="新黑胶副标题" onChange={(e) => setSubtitle(e.target.value)} />
                  </>
                )}
                <div className="szx-row" style={{ justifyContent: "flex-end" }}>
                  <button type="button" className="szx-btn" onClick={onClose}>取消</button>
                  <button type="button" className="szx-btn szx-btn-accent" disabled={busy || (targetId === "__new__" && !title.trim())} onClick={() => void submitMain()}>执行转移</button>
                </div>
              </>
            )}

            {modal.kind === "add-track" && (
              <>
                <div className="szx-card" style={{ gap: 6 }}>
                  <div className="szx-muted">手动输入 BV 号（已有多 P 缓存时将自动整组收录）</div>
                  <input className="szx-input szx-mono" value={bvid} placeholder="BV1... 或 B站链接" onChange={(e) => setBvid(e.target.value)} />
                  <div className="szx-row">
                    <input className="szx-input" value={trkTitle} placeholder="曲名（可选）" onChange={(e) => setTrkTitle(e.target.value)} />
                    <input className="szx-input" value={trkArtist} placeholder="歌手（可选）" onChange={(e) => setTrkArtist(e.target.value)} />
                  </div>
                  <div className="szx-row">
                    <button type="button" className="szx-btn szx-btn-accent" style={{ flex: 1 }} disabled={busy} onClick={() => void addManual()}><Plus size={12} />收录到此黑胶</button>
                    {isTauriRuntime() && bvid.trim() && (
                      <button type="button" className="szx-btn" onClick={() => { void onPlayOnline(bvid.trim()); onClose(); }}><Play size={12} />直接拉流</button>
                    )}
                  </div>
                </div>
                <input className="szx-input" value={poolQuery} placeholder="或从曲库中搜索已有曲目一键加入..." onChange={(e) => setPoolQuery(e.target.value)} />
                <div className="szx-col" style={{ gap: 4, maxHeight: 240, overflowY: "auto" }}>
                  {poolTracks.map((trk) => {
                    const exists = targetTrackIds.has(trk.id);
                    return (
                      <div key={trk.id} className="szx-between" style={{ padding: "5px 8px", borderRadius: 7, background: "var(--bg-soft)", fontSize: 12 }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="szx-ellipsis">{trk.title}</div>
                          <div className="szx-ellipsis szx-muted szx-mono" style={{ fontSize: 10 }}>{trk.artist} · {trk.bvid}</div>
                        </div>
                        <button type="button" className={`szx-btn szx-btn-sm ${exists ? "" : "szx-btn-accent"}`} disabled={exists} onClick={() => void onAddTrackToCrate(modal.crate.id, trk)}>
                          {exists ? "已在箱内" : "加入"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </GlassPanel>
      </div>
    </div>
  );
}
