import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Disc3, Inbox, Maximize2, Minimize2, Minus, Moon, PanelRight, RefreshCw, Search, Settings, Sun, User, Volume2, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { GlassPanel } from "@shared/glass/GlassPanel";
import { RefractionFilterDefs } from "@shared/glass/RefractionFilter";
import { isTauriRuntime, invokeCore, subscribeTauriEvents, type SyncProgressEvent, type SyncResult, type WidgetAnchor, type WidgetSize } from "@shared/ipc/tauriBridge";
import { LiquidThemeStage, type LiquidThemeContextValue } from "@shared/liquid-theme";
import { subscribeBrowserSync, usePlayerStore, type SyncStatePayload } from "@shared/state/playerStore";
import { usePlaybackShortcuts } from "@shared/hooks";
import { AccountSyncDrawer, PendingParserDrawer, SearchResultsDrawer } from "./components/BiliDrawers";
import { ContextMenuOverlay, CrateActionModal, type ContextMenuTarget, type CrateModalState } from "./components/CrateAndContextMenu";
import { TrackDetailView, type DetailViewMode } from "./components/TrackDetailView";
import { TurntablePanel } from "./components/TurntablePanel";
import { VinylCrate } from "./components/VinylCrate";
import "./main.css";

type ActiveDrawer = null | "account" | "search" | "pending" | "settings";

function ToggleRow({ label, sub, checked, onToggle }: { label: string; sub: string; checked: boolean; onToggle: () => void }) {
  return (
    <div className="szx-toggle">
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12.5, fontWeight: 600 }}>{label}</div>
        <div className="szx-muted">{sub}</div>
      </div>
      <button type="button" className={`szx-switch ${checked ? "is-on" : ""}`} onClick={onToggle} aria-pressed={checked} />
    </div>
  );
}

function SettingsDrawer({ liquid, onClose }: { liquid: LiquidThemeContextValue; onClose: () => void }) {
  const {
    widgetSize, widgetAnchor, alwaysOnTop, clickThrough, autostart, autoResumeOnStartup, registryStatus, registryBusy,
    crateGlassBlur, preferredQuality, setWidgetSize, setWidgetAnchor, setAlwaysOnTop, setClickThrough,
    setAutostart, setAutoResumeOnStartup, registerWindowsApp, unregisterWindowsApp, setCrateGlassBlur, setPreferredQuality, playRealBiliStream,
  } = usePlayerStore(useShallow((s) => ({
    widgetSize: s.widgetSize, widgetAnchor: s.widgetAnchor, alwaysOnTop: s.alwaysOnTop,
    clickThrough: s.clickThrough, autostart: s.autostart, autoResumeOnStartup: s.autoResumeOnStartup,
    registryStatus: s.registryStatus, registryBusy: s.registryBusy, crateGlassBlur: s.crateGlassBlur,
    preferredQuality: s.preferredQuality, setWidgetSize: s.setWidgetSize, setWidgetAnchor: s.setWidgetAnchor,
    setAlwaysOnTop: s.setAlwaysOnTop, setClickThrough: s.setClickThrough, setAutostart: s.setAutostart,
    setAutoResumeOnStartup: s.setAutoResumeOnStartup, registerWindowsApp: s.registerWindowsApp,
    unregisterWindowsApp: s.unregisterWindowsApp, setCrateGlassBlur: s.setCrateGlassBlur,
    setPreferredQuality: s.setPreferredQuality, playRealBiliStream: s.playRealBiliStream,
  })));
  const [probeBvid, setProbeBvid] = useState("BV1GJ411x7h7");
  const inTauri = isTauriRuntime();

  return (
    <div className="szx-drawer-wrap" style={{ width: 356 }}>
      <GlassPanel dense radius={14} style={{ width: "100%", height: "100%" }}>
        <div className="szx-drawer-head">
          <strong>设置与桌面小部件</strong>
          <button type="button" className="szx-icon-btn" style={{ width: 28, height: 28, padding: 0 }} onClick={onClose}><X size={14} /></button>
        </div>
        <div className="szx-drawer-body" data-liquid-scroll="drawer-settings">
          <div className="szx-card">
            <strong style={{ fontSize: 12.5 }}>桌面壁纸层挂件尺寸与停靠</strong>
            <div className="szx-row">
              {(["S", "M", "L"] as WidgetSize[]).map((sz) => (
                <button key={sz} type="button" className={`szx-btn ${widgetSize === sz ? "szx-btn-accent" : ""}`} style={{ flex: 1 }} onClick={() => setWidgetSize(sz)}>
                  {sz === "S" ? "S 极简" : sz === "M" ? "M 频谱" : "L 歌词队列"}
                </button>
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
              {([["top-left", "左上角"], ["top-right", "右上角"], ["bottom-left", "左下角"], ["bottom-right", "右下角"]] as Array<[WidgetAnchor, string]>).map(([a, lbl]) => (
                <button key={a} type="button" className={`szx-btn szx-btn-sm ${widgetAnchor === a ? "szx-btn-accent" : ""}`} onClick={() => setWidgetAnchor(a)}>{lbl}</button>
              ))}
            </div>
            <ToggleRow label="置顶悬浮（关闭则贴合壁纸）" sub="全屏游戏或看视频时自动隐藏" checked={alwaysOnTop} onToggle={() => setAlwaysOnTop(!alwaysOnTop)} />
            <ToggleRow label="鼠标穿透" sub="按住 Alt 键可临时恢复点击" checked={clickThrough} onToggle={() => setClickThrough(!clickThrough)} />
            <ToggleRow label="开机自动启动挂件" sub="开机后自动在桌面显示小挂件" checked={autostart} onToggle={() => void setAutostart(!autostart)} />
          </div>

          <div className="szx-card">
            <strong style={{ fontSize: 12.5 }}>播放与音质</strong>
            <ToggleRow label="启动时自动续播" sub="重新打开软件时，接着上次听的位置继续播放" checked={autoResumeOnStartup} onToggle={() => setAutoResumeOnStartup(!autoResumeOnStartup)} />
            <div className="szx-between">
              <span className="szx-muted">唱片箱前玻璃磨砂</span>
              <span className="szx-mono" style={{ fontSize: 11 }}>{crateGlassBlur}px</span>
            </div>
            <input type="range" min={0} max={24} value={crateGlassBlur} readOnly={liquid.isRevealLayer} tabIndex={liquid.isRevealLayer ? -1 : undefined}
              onChange={(e) => !liquid.isRevealLayer && setCrateGlassBlur(Number(e.target.value))} style={{ accentColor: "var(--accent)" }} />
            <div className="szx-between">
              <span className="szx-muted">默认音质</span>
              <select className="szx-select szx-mono" style={{ width: 150 }} value={preferredQuality} disabled={liquid.isRevealLayer}
                onChange={(e) => setPreferredQuality(Number(e.target.value))}>
                <option value={0}>自动（优先 192K）</option>
                <option value={30280}>192K AAC</option>
                <option value={30232}>132K AAC</option>
                <option value={30216}>64K AAC</option>
                <option value={30251}>Hi-Res FLAC</option>
              </select>
            </div>
          </div>

          <div className="szx-card">
            <strong style={{ fontSize: 12.5 }}>主题水声</strong>
            <ToggleRow label="切换主题水声" sub="切换深浅主题时播放轻柔水声" checked={liquid.soundEnabled} onToggle={() => liquid.setSoundEnabled(!liquid.soundEnabled)} />
            <div className="szx-row">
              <Volume2 size={13} color="var(--ink-dim)" />
              <input type="range" min={0} max={1} step={0.05} value={liquid.soundVolume}
                readOnly={liquid.isRevealLayer} tabIndex={liquid.isRevealLayer ? -1 : undefined}
                onChange={(e) => !liquid.isRevealLayer && liquid.setSoundVolume(Number(e.target.value))}
                style={{ flex: 1, accentColor: "var(--accent)" }} />
              <button type="button" className="szx-btn szx-btn-sm" onClick={() => liquid.previewSound("to-dark")}>暗声</button>
              <button type="button" className="szx-btn szx-btn-sm" onClick={() => liquid.previewSound("to-light")}>亮声</button>
            </div>
            {!inTauri && <a href="/demo.html" className="szx-btn szx-btn-sm" style={{ textDecoration: "none" }}>打开主题展示页</a>}
          </div>

          {inTauri && (
            <div className="szx-card">
              <strong style={{ fontSize: 12.5 }}>系统关联与快捷启动</strong>
              <div className="szx-muted szx-mono">
                应用关联 {registryStatus?.appRegistered ? "✓" : "×"} · 链接唤起 {registryStatus?.protocolRegistered ? "✓" : "×"} · 快捷路径 {registryStatus?.appPathsRegistered ? "✓" : "×"}
              </div>
              <div className="szx-row">
                <button type="button" className="szx-btn szx-btn-sm szx-btn-accent" disabled={registryBusy} onClick={() => void registerWindowsApp()}>开启关联</button>
                <button type="button" className="szx-btn szx-btn-sm szx-btn-warn" disabled={registryBusy} onClick={() => void unregisterWindowsApp()}>清理卸载</button>
              </div>
            </div>
          )}

          <div className="szx-card">
            <strong style={{ fontSize: 12.5 }}>链接点播与快捷键</strong>
            <div className="szx-row">
              <input className="szx-input szx-mono" value={probeBvid} readOnly={liquid.isRevealLayer} onChange={(e) => setProbeBvid(e.target.value)} />
              <button type="button" className="szx-btn szx-btn-sm szx-btn-accent" onClick={() => void playRealBiliStream(probeBvid.trim(), undefined, undefined, undefined, false)}>播放</button>
            </div>
            <div className="szx-muted szx-mono" style={{ lineHeight: 1.55 }}>
              Space 播/停 · ←/→ 快退进5s · Ctrl+←/→ 切歌 · ↑/↓ 音量 · S 随机/循环 · M 静音 · L 红心 · Esc 关闭
            </div>
          </div>
        </div>
      </GlassPanel>
    </div>
  );
}

export function App() {
  // Granular selector: NO positionSec / spectrum / levelL / levelR -> 0 re-renders/sec during playback!
  const {
    theme, crates, activeCrateId, currentTrack, isPlaying, likedIds, pendingItems,
    searchQuery, biliUser, syncing, liveStreamActive,
    setTheme, setSearchQuery, selectAndResumeCrate, shufflePlayCrate, playTrack, togglePlay, toggleLike,
    createCrate, renameCrate, deleteCrate, addTrackToCrate, removeTrackFromCrate,
    transferTracksBetweenCrates, createCrateAndTransfer, syncFavoritesNow,
    searchBiliOnline, playOnlineBili, fetchRelatedCrate,
  } = usePlayerStore(useShallow((s) => ({
    theme: s.theme, crates: s.crates, activeCrateId: s.activeCrateId, currentTrack: s.currentTrack,
    isPlaying: s.isPlaying, likedIds: s.likedIds, pendingItems: s.pendingItems, searchQuery: s.searchQuery,
    biliUser: s.biliUser, syncing: s.syncing, liveStreamActive: s.liveStreamActive,
    setTheme: s.setTheme, setSearchQuery: s.setSearchQuery, selectAndResumeCrate: s.selectAndResumeCrate,
    shufflePlayCrate: s.shufflePlayCrate, playTrack: s.playTrack, togglePlay: s.togglePlay, toggleLike: s.toggleLike,
    createCrate: s.createCrate, renameCrate: s.renameCrate, deleteCrate: s.deleteCrate,
    addTrackToCrate: s.addTrackToCrate, removeTrackFromCrate: s.removeTrackFromCrate,
    transferTracksBetweenCrates: s.transferTracksBetweenCrates, createCrateAndTransfer: s.createCrateAndTransfer,
    syncFavoritesNow: s.syncFavoritesNow, searchBiliOnline: s.searchBiliOnline, playOnlineBili: s.playOnlineBili,
    fetchRelatedCrate: s.fetchRelatedCrate,
  })));

  const [drawer, setDrawer] = useState<ActiveDrawer>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailMode, setDetailMode] = useState<DetailViewMode>("subtitle");
  const [contextMenu, setContextMenu] = useState<ContextMenuTarget | null>(null);
  const [modal, setModal] = useState<CrateModalState | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const inTauri = isTauriRuntime();

  const onEscape = useCallback(() => {
    if (contextMenu) setContextMenu(null);
    else if (modal) setModal(null);
    else if (drawer) setDrawer(null);
    else if (detailOpen) setDetailOpen(false);
  }, [contextMenu, detailOpen, drawer, modal]);

  usePlaybackShortcuts({ ignoreInputs: true, onEscape });

  // Demo simulation ticks ONLY when playing outside live Rust stream (0 timers when paused or live!)
  useEffect(() => {
    if (!isPlaying || liveStreamActive) return;
    const id = window.setInterval(() => usePlayerStore.getState().tickSimulation(0.15), 150);
    return () => window.clearInterval(id);
  }, [isPlaying, liveStreamActive]);

  // Startup initialization + StrictMode-safe Tauri & browser sync listeners
  useEffect(() => {
    const store = usePlayerStore.getState();
    void store.initBiliWorkspace(false);
    const unsubBrowser = subscribeBrowserSync();
    if (inTauri) void getCurrentWindow().isMaximized().then(setIsMaximized).catch(() => {});

    const flush = () => usePlayerStore.getState().flushPlaybackMemory();
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);

    const unsubTauri = subscribeTauriEvents([
      ["szx://window-maximized", (m: boolean) => setIsMaximized(Boolean(m))],
      ["szx://state-sync", (p: Partial<SyncStatePayload>) => usePlayerStore.getState().applyRemoteSync(p)],
      ["player://telemetry", (t: any) => usePlayerStore.getState().applyLiveTelemetry(t)],
      ["import://progress", (ev: SyncProgressEvent) => usePlayerStore.getState().setSyncProgress(ev)],
      ["szx://library-synced", (res: SyncResult) => { if (res?.snapshot) usePlayerStore.getState().applyLibrarySnapshot(res.snapshot); }],
      ["player://track-ended", () => usePlayerStore.getState().stepTrack(1, { autoAdvance: true })],
    ]);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      unsubBrowser();
      unsubTauri();
    };
  }, [inTauri]);

  const filteredCrates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return crates;
    const matched = crates.filter((c) =>
      c.title.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q)
      || c.tracks.some((t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q) || t.bvid.toLowerCase().includes(q))
    );
    return matched.length > 0 ? matched : crates;
  }, [crates, searchQuery]);

  const activeCrate = useMemo(() => crates.find((c) => c.id === activeCrateId) ?? crates[0], [crates, activeCrateId]);

  const handleSelectAndPlayCrate = useCallback((crate: typeof crates[number]) => {
    selectAndResumeCrate(crate.id);
  }, [selectAndResumeCrate]);

  const handleShufflePlayCrate = useCallback((crate: typeof crates[number]) => {
    shufflePlayCrate(crate.id);
  }, [shufflePlayCrate]);

  const handleOpenDetail = useCallback((m: DetailViewMode = "subtitle") => {
    setDetailMode(m);
    setDetailOpen(true);
  }, []);

  const handleDragStart = (e: MouseEvent<HTMLElement>) => {
    if (!inTauri || (e.target as HTMLElement).closest(".szx-no-drag")) return;
    if (e.detail === 2) void invokeCore<boolean>("win_toggle_maximize_main").then((m) => typeof m === "boolean" && setIsMaximized(m));
    else void getCurrentWindow().startDragging().catch(() => {});
  };

  const triggerBiliSearch = () => {
    setDrawer("search");
    if (searchQuery.trim()) void searchBiliOnline(searchQuery.trim());
  };

  return (
    <div className={inTauri ? undefined : "szx-browser-stage"} style={{ width: "100%", height: "100%" }}>
      <RefractionFilterDefs />
      <LiquidThemeStage theme={theme} onThemeChange={(next) => setTheme(next, true)} layoutMode="fixed-app">
        {(liquid) => (
          <div className="szx-main-shell" onContextMenu={(e) => { if (!liquid.isRevealLayer) { e.preventDefault(); setContextMenu({ kind: "global", x: e.clientX, y: e.clientY }); } }}>
            <GlassPanel radius={isMaximized ? 0 : 16} style={{ width: "100%", height: "100%" }}>
              {/* Top Bar */}
              <header className="szx-topbar" onMouseDown={handleDragStart}>
                <div className="szx-row szx-no-drag" style={{ gap: 8 }}>
                  <Disc3 size={18} color="var(--accent)" />
                  <span className="szx-serif" style={{ fontWeight: 700, fontSize: 16, letterSpacing: "0.03em" }}>SZXmusic</span>
                </div>

                <div className="szx-search-pill szx-no-drag">
                  <Search size={14} />
                  <input
                    value={searchQuery} placeholder="筛选黑胶 / 搜歌名或粘贴 BV 号"
                    readOnly={liquid.isRevealLayer} tabIndex={liquid.isRevealLayer ? -1 : undefined}
                    onChange={(e) => !liquid.isRevealLayer && setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && triggerBiliSearch()}
                  />
                  <button type="button" className="szx-btn szx-btn-sm" style={{ border: "none", padding: "2px 6px" }} onClick={triggerBiliSearch}>搜B站</button>
                </div>

                <div className="szx-row szx-no-drag" style={{ gap: 6 }}>
                  <button type="button" className="szx-icon-btn" onClick={() => setDrawer((d) => (d === "account" ? null : "account"))} title="B站账号与同步">
                    {biliUser?.face ? <img src={biliUser.face} alt="" referrerPolicy="no-referrer" style={{ width: 18, height: 18, borderRadius: "50%" }} /> : <User size={14} />}
                    {biliUser?.is_login && <span className="szx-ellipsis" style={{ maxWidth: 68 }}>{biliUser.uname}</span>}
                  </button>
                  <button type="button" className="szx-icon-btn" disabled={syncing} onClick={() => void syncFavoritesNow(false)} title="增量同步收藏夹">
                    <RefreshCw size={14} style={syncing ? { animation: "szx-spin 1s linear infinite" } : undefined} />
                  </button>
                  <button type="button" className="szx-icon-btn" onClick={() => setDrawer((d) => (d === "pending" ? null : "pending"))} title="待确认解析与正则调试">
                    <Inbox size={14} />
                    {pendingItems.length > 0 && <span className="szx-badge-dot">{pendingItems.length}</span>}
                  </button>
                  <button type="button" className="szx-icon-btn" onClick={() => void invokeCore("win_toggle_widget")} title="显示/隐藏桌面挂件"><PanelRight size={14} /></button>
                  <button type="button" className="szx-icon-btn" onClick={() => setDrawer((d) => (d === "settings" ? null : "settings"))} title="设置"><Settings size={14} /></button>
                  <button type="button" className="szx-icon-btn" tabIndex={liquid.isRevealLayer ? -1 : undefined}
                    onClick={(e) => !liquid.isRevealLayer && liquid.toggleTheme(e)} title="切换液体主题">
                    {liquid.theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
                  </button>
                  {inTauri && (
                    <>
                      <button type="button" className="szx-icon-btn" style={{ width: 28, padding: 0 }} onClick={() => void invokeCore("win_minimize_main")} title="最小化"><Minus size={13} /></button>
                      <button type="button" className="szx-icon-btn" style={{ width: 28, padding: 0 }}
                        onClick={() => void invokeCore<boolean>("win_toggle_maximize_main").then((m) => typeof m === "boolean" && setIsMaximized(m))} title="最大化/还原">
                        {isMaximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                      </button>
                      <button type="button" className="szx-icon-btn" style={{ width: 28, padding: 0 }} onClick={() => { usePlayerStore.getState().flushPlaybackMemory(); void getCurrentWindow().hide(); }} title="最小化到托盘（双击托盘图标可重新打开）"><X size={13} /></button>
                    </>
                  )}
                </div>
              </header>

              {/* Main Split Pane */}
              <div style={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>
                {detailOpen ? (
                  <TrackDetailView mode={detailMode} isRevealLayer={liquid.isRevealLayer} onModeChange={setDetailMode} onBack={() => setDetailOpen(false)} />
                ) : (
                  <VinylCrate
                    crates={filteredCrates} activeCrateId={activeCrate.id} isPlaying={isPlaying}
                    onSelectCrate={handleSelectAndPlayCrate}
                    onShuffleCrate={handleShufflePlayCrate}
                    onCreateCrate={() => setModal({ kind: "create" })}
                    onRenameCrate={(c) => setModal({ kind: "rename", crate: c })}
                    onDeleteCrate={(c) => void deleteCrate(c.id)}
                    onContextMenuCrate={(e, c) => setContextMenu({ kind: "crate", x: e.clientX, y: e.clientY, crate: c })}
                  />
                )}

                <TurntablePanel
                  crate={activeCrate} detailOpen={detailOpen} detailMode={detailMode} isRevealLayer={liquid.isRevealLayer}
                  onOpenDetail={handleOpenDetail}
                  onContextMenuTurntable={(e) => setContextMenu({ kind: "turntable", x: e.clientX, y: e.clientY, track: currentTrack })}
                  onContextMenuTrack={(e, t) => setContextMenu({ kind: "track", x: e.clientX, y: e.clientY, crate: activeCrate, track: t })}
                  onFetchRelated={(t) => void fetchRelatedCrate(t.bvid, t.title)}
                  onOpenAddTrack={() => setModal({ kind: "add-track", crate: activeCrate })}
                  onOpenTransfer={() => setModal({ kind: "transfer", fromCrate: activeCrate })}
                  onRenameCrate={() => setModal({ kind: "rename", crate: activeCrate })}
                  onDeleteCrate={() => void deleteCrate(activeCrate.id)}
                />
              </div>

              {/* Drawers */}
              {drawer === "account" && <AccountSyncDrawer onClose={() => setDrawer(null)} isRevealLayer={liquid.isRevealLayer} />}
              {drawer === "search" && <SearchResultsDrawer initialQuery={searchQuery} onClose={() => setDrawer(null)} isRevealLayer={liquid.isRevealLayer} />}
              {drawer === "pending" && <PendingParserDrawer onClose={() => setDrawer(null)} isRevealLayer={liquid.isRevealLayer} />}
              {drawer === "settings" && <SettingsDrawer liquid={liquid} onClose={() => setDrawer(null)} />}

              {/* Modals & Context Menus (base layer only) */}
              {!liquid.isRevealLayer && (
                <>
                  <ContextMenuOverlay
                    menu={contextMenu} crates={crates} isPlaying={isPlaying} likedIds={likedIds}
                    onClose={() => setContextMenu(null)} onSelectAndPlayCrate={handleSelectAndPlayCrate}
                    onShufflePlayCrate={handleShufflePlayCrate}
                    onPlayTrack={playTrack} onTogglePlay={togglePlay} onToggleLike={toggleLike}
                    onOpenDetail={handleOpenDetail} onOpenModal={setModal}
                    onDeleteCrate={(c) => void deleteCrate(c.id)}
                    onRemoveTrack={(cid, tid) => void removeTrackFromCrate(cid, tid)}
                    onAddTrackToCrate={(cid, t) => void addTrackToCrate(cid, t)}
                    onFetchRelated={(t) => void fetchRelatedCrate(t.bvid, t.title)}
                    onSyncNow={() => void syncFavoritesNow(false)}
                    onToggleTheme={() => liquid.toggleTheme()}
                  />
                  <CrateActionModal
                    modal={modal} crates={crates} onClose={() => setModal(null)}
                    onCreateCrate={createCrate} onRenameCrate={renameCrate}
                    onAddTrackToCrate={addTrackToCrate} onPlayOnline={playOnlineBili}
                    onTransfer={transferTracksBetweenCrates} onCreateAndTransfer={createCrateAndTransfer}
                  />
                </>
              )}
            </GlassPanel>
          </div>
        )}
      </LiquidThemeStage>
    </div>
  );
}
