import { useEffect, useMemo, useState } from "react";
import { Heart, Home, Moon, MousePointerClick, Pause, Play, SkipBack, SkipForward, Sun } from "lucide-react";
import { GlassPanel } from "@shared/glass/GlassPanel";
import { RefractionFilterDefs } from "@shared/glass/RefractionFilter";
import { LiquidThemeStage } from "@shared/liquid-theme";
import {
  invokeCore, isTauriRuntime, subscribeTauriEvents,
  type SyncResult, type ThemeMode, type WidgetSize,
} from "@shared/ipc/tauriBridge";
import { subscribeBrowserSync, usePlayerStore, type SyncStatePayload } from "@shared/state/playerStore";
import { findActiveLyricIndex, formatTime, isInstrumentalTrack } from "@shared/utils";
import { usePlaybackShortcuts } from "@shared/hooks";

const UNICODE_BARS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
const BRAILLE_SPARK = ["⠀", "⣀", "⣤", "⣶", "⣿"];
const BLOCKS = 18;
const dbText = (lvl: number) => `${Math.max(-42, Math.round(20 * Math.log10(Math.max(0.008, lvl || 0.008))))}dB`;
const showArtist = (artist?: string, crateTitle?: string) => Boolean(artist && artist !== "未知艺人" && artist !== crateTitle);

/** Leaf subscriber for S-mode unicode spectrum + time (isolates 12Hz ticks). */
function WidgetMiniSpec() {
  const spectrum = usePlayerStore((s) => s.spectrum);
  const pos = usePlayerStore((s) => s.positionSec);
  const dur = usePlayerStore((s) => s.currentTrack.durationSec);
  const bars = spectrum.slice(0, 12).map((v) => UNICODE_BARS[Math.min(7, Math.max(0, Math.floor((v || 0) * 8)))]).join("");
  return (
    <div style={{ fontSize: 10, color: "var(--accent)", whiteSpace: "nowrap" }}>
      {bars} <span style={{ color: "var(--ink-dim)" }}>{formatTime(pos)}/{formatTime(dur)}</span>
    </div>
  );
}

/** Leaf subscriber for clickable 18-block progress bar using liquid.theme for accurate reveal color. */
function WidgetProgress({ visualTheme }: { visualTheme: ThemeMode }) {
  const pos = usePlayerStore((s) => s.positionSec);
  const dur = usePlayerStore((s) => s.currentTrack.durationSec);
  const seek = usePlayerStore((s) => s.seek);
  const ratio = dur > 0 ? Math.min(1, Math.max(0, pos / dur)) : 0;
  const filled = Math.round(ratio * BLOCKS);
  return (
    <div className="szx-w-row" style={{ paddingBottom: 4, flexShrink: 0 }}>
      <span style={{ fontSize: 10, minWidth: 26 }}>{Math.round(ratio * 100)}%</span>
      <div className="szx-w-prog" title="点击跳转播放进度">
        {Array.from({ length: BLOCKS }, (_, idx) => {
          const active = idx < filled;
          const tip = idx === filled - 1;
          return (
            <span
              key={idx}
              onClick={() => dur > 0 && seek(((idx + 0.5) / BLOCKS) * dur)}
              style={{ background: tip ? "var(--accent)" : active ? (visualTheme === "dark" ? "var(--ink)" : "var(--accent)") : "var(--line)" }}
            />
          );
        })}
      </div>
      <span style={{ fontSize: 10, color: "var(--ink-dim)", flexShrink: 0 }}>{formatTime(pos)}/{formatTime(dur)}</span>
    </div>
  );
}

/** Leaf subscriber for 22-bar SPEC + L/R stereo meters (isolates 12Hz ticks). */
function WidgetMeters() {
  const spectrum = usePlayerStore((s) => s.spectrum);
  const levelL = usePlayerStore((s) => s.levelL);
  const levelR = usePlayerStore((s) => s.levelR);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  return (
    <div className="szx-spec-grid">
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 9.5, color: "var(--ink-dim)", marginBottom: 3 }}>SPEC</div>
        <div className="szx-spec-bars">
          {spectrum.slice(0, 22).map((val, idx) => (
            <div
              key={idx}
              className="szx-spec-bar"
              style={{
                height: `${Math.round((val || 0) * 100)}%`,
                background: val > 0.68 ? "linear-gradient(180deg, var(--accent) 0%, var(--accent) 42%, var(--ink) 44%)" : "var(--ink)",
                opacity: isPlaying ? 0.92 : 0.4,
              }}
            />
          ))}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 6, minWidth: 0 }}>
        {([["L", levelL], ["R", levelR]] as const).map(([label, lvl]) => (
          <div key={label}>
            <div className="szx-w-row" style={{ fontSize: 9.5, color: "var(--ink-dim)", marginBottom: 2 }}>
              <span>{label}</span><span>{dbText(lvl)}</span>
            </div>
            <div className="szx-meter-track">
              <div className="szx-meter-fill" style={{ width: `${Math.round(Math.min(1, Math.max(0, lvl || 0)) * 100)}%`, background: lvl > 0.78 ? "var(--accent)" : "var(--ink)" }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** L-mode Braille energy history: timer runs ONLY while L-mode is mounted AND playing. */
function WidgetBrailleHistory() {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const [energies, setEnergies] = useState<number[]>(() => Array.from({ length: 22 }, () => 0.35));
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      const spec = usePlayerStore.getState().spectrum;
      const avg = spec.length > 0 ? spec.reduce((a, b) => a + b, 0) / spec.length : 0.2;
      setEnergies((prev) => [...prev.slice(1), avg]);
    }, 320);
    return () => window.clearInterval(id);
  }, [isPlaying]);
  const spark = energies.map((v) => BRAILLE_SPARK[Math.min(4, Math.max(0, Math.floor((v || 0) * 5)))]).join("");
  return (
    <div className="szx-w-row" style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
      <span style={{ color: "var(--ink-dim)", flexShrink: 0 }}>HIST</span>
      <span style={{ color: "var(--accent)", letterSpacing: "0.02em", overflow: "hidden" }}>{spark}</span>
    </div>
  );
}

/** L-mode synced 2-line lyrics box with binary-search lookup & reveal-layer fetch guard. */
function WidgetLyrics({ isRevealLayer }: { isRevealLayer: boolean }) {
  const track = usePlayerStore((s) => s.currentTrack);
  const bundle = usePlayerStore((s) => s.trackLyrics);
  const loading = usePlayerStore((s) => s.lyricsLoading);
  const fetchTrackLyrics = usePlayerStore((s) => s.fetchTrackLyrics);
  const pos = usePlayerStore((s) => s.positionSec);
  const inTauri = isTauriRuntime();

  useEffect(() => {
    if (isRevealLayer || !inTauri || !track.bvid.startsWith("BV")) return;
    void fetchTrackLyrics(track.bvid, track.cid, track.title, track.artist);
  }, [fetchTrackLyrics, inTauri, isRevealLayer, track.artist, track.bvid, track.cid, track.title]);

  const syncedSubs = useMemo(() => {
    if (!bundle || bundle.bvid !== track.bvid) return [];
    const instrumental = isInstrumentalTrack(track);
    return (bundle.lines ?? []).filter((l) => l.kind === "subtitle" || (!instrumental && l.kind === "lrc"));
  }, [bundle, track]);

  const idx = findActiveLyricIndex(syncedSubs, pos, 0);
  const active = idx >= 0 ? syncedSubs[idx] : syncedSubs[0] ?? null;
  const next = idx >= 0 ? syncedSubs[idx + 1] ?? null : syncedSubs[1] ?? null;

  return (
    <div className="szx-w-lyric-box">
      {loading ? (
        <div style={{ color: "var(--ink-dim)", fontSize: 10.5, textAlign: "center" }}>正在同步字幕轴…</div>
      ) : active ? (
        <>
          <div className="szx-w-ellip" style={{ color: "var(--ink)", fontSize: 11.5, fontWeight: 600 }} title={active.text}>{active.text}</div>
          {next && <div className="szx-w-ellip" style={{ color: "var(--ink-dim)", fontSize: 10 }} title={next.text}>{next.text}</div>}
        </>
      ) : (
        <div style={{ color: "var(--ink-muted)", fontSize: 11, textAlign: "center", letterSpacing: "0.06em" }}>♪ 纯音乐</div>
      )}
    </div>
  );
}

export function WidgetApp() {
  const theme = usePlayerStore((s) => s.theme);
  const crates = usePlayerStore((s) => s.crates);
  const activeCrateId = usePlayerStore((s) => s.activeCrateId);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const mode = usePlayerStore((s) => s.mode);
  const likedIds = usePlayerStore((s) => s.likedIds);
  const widgetSize = usePlayerStore((s) => s.widgetSize);
  const clickThrough = usePlayerStore((s) => s.clickThrough);
  const setTheme = usePlayerStore((s) => s.setTheme);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const stepTrack = usePlayerStore((s) => s.stepTrack);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const setWidgetSize = usePlayerStore((s) => s.setWidgetSize);
  const setClickThrough = usePlayerStore((s) => s.setClickThrough);
  const tickSimulation = usePlayerStore((s) => s.tickSimulation);
  const applyLiveTelemetry = usePlayerStore((s) => s.applyLiveTelemetry);
  const applyRemoteSync = usePlayerStore((s) => s.applyRemoteSync);
  const applyLibrarySnapshot = usePlayerStore((s) => s.applyLibrarySnapshot);
  const initBiliWorkspace = usePlayerStore((s) => s.initBiliWorkspace);

  const [bootDone, setBootDone] = useState(false);
  const [bootStep, setBootStep] = useState(0);
  const [syncToast, setSyncToast] = useState<string | null>(null);

  const inTauri = isTauriRuntime();
  const isLiked = likedIds.includes(currentTrack.id);

  usePlaybackShortcuts();

  useEffect(() => {
    const t1 = window.setTimeout(() => setBootStep(1), 160);
    const t2 = window.setTimeout(() => setBootStep(2), 340);
    const t3 = window.setTimeout(() => setBootDone(true), 580);
    return () => { window.clearTimeout(t1); window.clearTimeout(t2); window.clearTimeout(t3); };
  }, []);

  // Browser preview simulation loop (in Tauri, real telemetry arrives via player://telemetry)
  useEffect(() => {
    if (inTauri || !isPlaying) return;
    const id = window.setInterval(() => tickSimulation(0.12), 120);
    return () => window.clearInterval(id);
  }, [inTauri, isPlaying, tickSimulation]);

  // Lightweight init + StrictMode-safe cross-window sync
  useEffect(() => {
    void initBiliWorkspace(true);
    const unsubBrowser = subscribeBrowserSync();
    let toastTimer: number | undefined;
    const unsubTauri = subscribeTauriEvents([
      ["szx://state-sync", (p: SyncStatePayload) => applyRemoteSync(p)],
      ["player://telemetry", (p) => applyLiveTelemetry(p)],
      ["szx://library-synced", (res: SyncResult) => {
        applyLibrarySnapshot(res.snapshot);
        if (res.newTracksCount > 0) {
          setSyncToast(`+${res.newTracksCount} 首新曲目已同步`);
          window.clearTimeout(toastTimer);
          toastTimer = window.setTimeout(() => setSyncToast(null), 4500);
        }
      }],
    ]);
    return () => { window.clearTimeout(toastTimer); unsubBrowser(); unsubTauri(); };
  }, [applyLibrarySnapshot, applyLiveTelemetry, applyRemoteSync, initBiliWorkspace]);

  const openMainWindow = async () => {
    if (inTauri) await invokeCore("win_show_main");
    else window.open("/", "szx-main");
  };

  const activeCrate = useMemo(() => crates.find((c) => c.id === activeCrateId) ?? crates[0], [crates, activeCrateId]);
  const upcomingQueue = useMemo(() => {
    const list = activeCrate?.tracks ?? [];
    const cur = list.findIndex(
      (t) => t.id === currentTrack.id || (t.bvid === currentTrack.bvid && ((currentTrack.cid && t.cid === currentTrack.cid) || (currentTrack.page && t.page === currentTrack.page)))
    );
    return cur >= 0 ? [...list.slice(cur + 1), ...list.slice(0, cur)] : list.filter((t) => t.id !== currentTrack.id);
  }, [activeCrate, currentTrack.bvid, currentTrack.cid, currentTrack.id, currentTrack.page]);

  const nextTrack = upcomingQueue[0] ?? currentTrack;
  const safeEnergy = Math.max(0, Math.min(5, Math.round(currentTrack.energy || 3)));
  const titleLine = showArtist(currentTrack.artist, activeCrate?.title) ? `${currentTrack.title} — ${currentTrack.artist}` : currentTrack.title;

  return (
    <>
      <RefractionFilterDefs />
      <LiquidThemeStage theme={theme} onThemeChange={setTheme} layoutMode="fixed-app">
        {(liquid) => {
          const bodyContent = (
            <div className="szx-widget-root" style={liquid.isRevealLayer && inTauri ? { background: "var(--bg)" } : undefined}>
              <GlassPanel radius={14} style={{ height: "100%" }}>
                <div className="szx-widget-term">
                  <div className="szx-term-header is-locked">
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span style={{ width: 7, height: 7, borderRadius: "50%", flexShrink: 0, background: isPlaying ? "var(--accent)" : "var(--ink-dim)", boxShadow: isPlaying ? "0 0 8px var(--accent)" : "none" }} />
                      <span style={{ fontWeight: 700, letterSpacing: "0.04em" }}>SZXmusic</span>
                      {clickThrough && <span style={{ color: "var(--accent)", fontSize: 9.5 }}>[ALT]</span>}
                    </div>
                    <div className="szx-no-drag" style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                      {(["S", "M", "L"] as WidgetSize[]).map((sz) => (
                        <button key={sz} type="button" className={`szx-size-chip ${widgetSize === sz ? "is-active" : ""}`} onClick={() => setWidgetSize(sz)}>{sz}</button>
                      ))}
                      {inTauri && (
                        <button type="button" className="szx-widget-btn" style={{ width: 20, height: 18, color: clickThrough ? "var(--accent)" : undefined }} title="鼠标穿透（按 Alt 临时交互）" onClick={() => setClickThrough(!clickThrough)}>
                          <MousePointerClick size={11} />
                        </button>
                      )}
                      <button type="button" className="szx-widget-btn" style={{ width: 20, height: 18 }} title={liquid.theme === "dark" ? "切换到浅色（液体揭示）" : "切换到深色（液体揭示）"} tabIndex={liquid.isRevealLayer ? -1 : undefined} onClick={(e) => liquid.toggleTheme(e)}>
                        {liquid.theme === "dark" ? <Sun size={11} /> : <Moon size={11} />}
                      </button>
                    </div>
                  </div>

                  {!bootDone ? (
                    <div style={{ flex: 1, padding: "12px 2px", fontSize: 11, color: "var(--ink-dim)" }}>
                      <div>&gt; init audio.wasapi_sink ........ [OK]</div>
                      {bootStep >= 1 && <div>&gt; mount crate.index ............. [OK]</div>}
                      {bootStep >= 2 && <div style={{ color: "var(--accent)" }}>&gt; attach widget.overlay ......... [READY]<span className="szx-cursor" /></div>}
                    </div>
                  ) : widgetSize === "S" ? (
                    <div className="szx-w-row" style={{ flex: 1, minHeight: 0, gap: 8, paddingTop: 4 }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="szx-w-ellip" style={{ fontWeight: 600 }}>{titleLine}</div>
                        <WidgetMiniSpec />
                      </div>
                      <div className="szx-no-drag" style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
                        <button type="button" className="szx-widget-btn" onClick={() => togglePlay()}>{isPlaying ? <Pause size={13} /> : <Play size={13} />}</button>
                        <button type="button" className="szx-widget-btn" onClick={() => stepTrack(1)}><SkipForward size={13} /></button>
                        <button type="button" className="szx-widget-btn" onClick={openMainWindow}><Home size={13} /></button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div style={{ paddingTop: 4, paddingBottom: 2, flexShrink: 0, minWidth: 0 }}>
                        <div className="szx-w-ellip" style={{ fontSize: 15, fontWeight: 700, fontFamily: "var(--font-sans)" }} title={`${currentTrack.title} — ${currentTrack.artist}`}>{titleLine}</div>
                        <div className="szx-w-row" style={{ fontSize: 10, color: "var(--ink-dim)", marginTop: 2, whiteSpace: "nowrap" }}>
                          <span className="szx-w-ellip">{currentTrack.bvid} · P{currentTrack.page || 1}</span>
                          <span style={{ flexShrink: 0 }}>{currentTrack.qualityLabel}</span>
                        </div>
                      </div>

                      <WidgetProgress visualTheme={liquid.theme} />
                      <WidgetMeters />

                      <div className="szx-w-row" style={{ padding: "4px 0", borderBottom: "1px solid var(--line)", fontSize: 10, flexShrink: 0, whiteSpace: "nowrap" }}>
                        <span>
                          BPM {currentTrack.bpm || 100} &nbsp;KEY {currentTrack.musicalKey || "C"} &nbsp;NRG{" "}
                          <span style={{ color: "var(--accent)" }}>{"▮".repeat(safeEnergy)}</span>
                          <span style={{ color: "var(--line)" }}>{"▯".repeat(5 - safeEnergy)}</span>
                        </span>
                        <span style={{ color: "var(--ink-dim)" }}>{mode === "loop:all" ? "顺序" : mode === "loop:one" ? "单曲" : "漫游"}</span>
                      </div>

                      {widgetSize === "L" && (
                        <div className="szx-w-lbox">
                          <WidgetBrailleHistory />
                          <WidgetLyrics isRevealLayer={liquid.isRevealLayer} />
                          <div className="szx-no-drag szx-w-queue" data-liquid-scroll="widget-queue" onWheel={(e) => e.stopPropagation()}>
                            {upcomingQueue.length === 0 ? (
                              <div style={{ color: "var(--ink-dim)", fontSize: 10 }}>当前黑胶队列暂无更多曲目</div>
                            ) : upcomingQueue.map((q, idx) => {
                              const label = showArtist(q.artist, activeCrate?.title) ? `${q.title} — ${q.artist}` : q.title;
                              return (
                                <div key={q.id} className="szx-w-row" onClick={() => activeCrate && playTrack(q, activeCrate.id)} title={`${label}（点击播放）`} style={{ color: "var(--ink-dim)", fontSize: 10, cursor: "pointer", flexShrink: 0 }}>
                                  <span className="szx-w-ellip" style={{ flex: 1 }}>+{idx + 1} {label}</span>
                                  <span style={{ flexShrink: 0, color: "var(--accent)" }}>{formatTime(q.durationSec)}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="szx-w-ellip" style={{ padding: "3px 0", flexShrink: 0, fontSize: 10.5, color: syncToast ? "var(--accent)" : "var(--ink)" }}>
                        {syncToast ? `SYNC ${syncToast}` : <><span style={{ color: "var(--ink-dim)" }}>NEXT </span>{nextTrack.title}</>}
                      </div>

                      <div className="szx-no-drag szx-w-footer">
                        <button type="button" className="szx-widget-btn" title="上一首" onClick={() => stepTrack(-1)}><SkipBack size={14} /></button>
                        <button type="button" className="szx-widget-btn" title={isPlaying ? "暂停" : "播放"} onClick={() => togglePlay()} style={{ color: "var(--accent)" }}>{isPlaying ? <Pause size={15} /> : <Play size={15} />}</button>
                        <button type="button" className="szx-widget-btn" title="下一首" onClick={() => stepTrack(1)}><SkipForward size={14} /></button>
                        <button type="button" className="szx-widget-btn" title="喜欢" onClick={() => toggleLike(currentTrack.id)} style={{ color: isLiked ? "var(--accent)" : undefined }}><Heart size={14} fill={isLiked ? "currentColor" : "none"} /></button>
                        <button type="button" className="szx-widget-btn" title="打开 SZXmusic 主界面" onClick={openMainWindow}><Home size={14} /></button>
                      </div>
                    </>
                  )}
                </div>
              </GlassPanel>
            </div>
          );

          if (!inTauri) {
            return (
              <div className="szx-browser-stage" data-theme={liquid.theme as ThemeMode} style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
                <div style={{ width: widgetSize === "S" ? 340 : widgetSize === "L" ? 368 : 356, height: widgetSize === "S" ? 92 : widgetSize === "L" ? 468 : 336 }}>
                  {bodyContent}
                </div>
              </div>
            );
          }
          return bodyContent;
        }}
      </LiquidThemeStage>
    </>
  );
}
