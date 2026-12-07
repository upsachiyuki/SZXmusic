import { create } from "zustand";
import { getDefaultFallbackCover, getMockCrates, getMockPending } from "../mock/catalog";
import { inferSortLetter } from "../utils";
import {
  emitAppEvent, invokeCore, isTauriRuntime,
  type AudioQualityOption, type BackendLibraryCrate, type BackendPendingParseItem,
  type BiliPlaySummary, type BiliUserInfo, type CrateItem, type CustomRuleDto,
  type LibrarySnapshot, type OnlinePlayResponse, type ParsedTrackPreview,
  type PendingParseItem, type PlayMode, type QrLoginStart, type QrPollResult,
  type SearchParsedItem, type SyncProgressEvent, type SyncResult,
  type ThemeMode, type TrackItem, type TrackLyricsBundle,
  type WidgetAnchor, type WidgetSize, type WinRegistryStatus,
} from "../ipc/tauriBridge";
import { loadPersistedTheme, savePersistedTheme } from "../liquid-theme/themePersistence";

export type LibrarySource = "demo" | "bili";

export interface SyncStatePayload {
  senderId: string;
  theme: ThemeMode;
  widgetSize: WidgetSize;
  widgetAnchor: WidgetAnchor;
  clickThrough: boolean;
  alwaysOnTop: boolean;
  crateGlassBlur: number;
  isPlaying: boolean;
  muted: boolean;
  positionSec: number;
  volume: number;
  mode: PlayMode;
  activeCrateId: string;
  currentTrack: TrackItem;
  likedIds: string[];
  liveStreamActive: boolean;
  streamStatus: string;
  preferredQuality: number;
  availableQualities: AudioQualityOption[];
  cratesVersion: number;
}

export interface PlayerStoreState {
  theme: ThemeMode;
  widgetSize: WidgetSize;
  widgetAnchor: WidgetAnchor;
  clickThrough: boolean;
  alwaysOnTop: boolean;
  autostart: boolean;
  registryStatus: WinRegistryStatus | null;
  registryBusy: boolean;
  crateGlassBlur: number;
  searchQuery: string;
  librarySource: LibrarySource;
  crates: CrateItem[];
  activeCrateId: string;
  currentTrack: TrackItem;
  isPlaying: boolean;
  positionSec: number;
  volume: number;
  muted: boolean;
  prevVolume: number;
  mode: PlayMode;
  likedIds: string[];
  pendingItems: PendingParseItem[];
  spectrum: number[];
  levelL: number;
  levelR: number;
  liveStreamActive: boolean;
  streamStatus: string;
  streamLoading: boolean;
  preferredQuality: number;
  availableQualities: AudioQualityOption[];
  biliUser: BiliUserInfo | null;
  qrLogin: QrLoginStart | null;
  qrStatusText: string;
  syncing: boolean;
  syncProgress: SyncProgressEvent | null;
  lastSyncAt: number;
  syncIntervalMin: number;
  biliSearchResults: SearchParsedItem[];
  biliSearching: boolean;
  customRules: CustomRuleDto[];
  trackLyrics: TrackLyricsBundle | null;
  lyricsLoading: boolean;
  cratesVersion: number;
  playHistory: TrackItem[];

  setTheme: (theme: ThemeMode, broadcast?: boolean) => void;
  toggleTheme: () => void;
  setWidgetSize: (size: WidgetSize, broadcast?: boolean) => void;
  setWidgetAnchor: (anchor: WidgetAnchor, broadcast?: boolean) => void;
  setClickThrough: (enabled: boolean) => void;
  setAlwaysOnTop: (enabled: boolean) => void;
  setAutostart: (enabled: boolean) => Promise<void>;
  registerWindowsApp: () => Promise<void>;
  unregisterWindowsApp: () => Promise<void>;
  setCrateGlassBlur: (px: number) => void;
  setSearchQuery: (q: string) => void;
  selectCrate: (crateId: string) => void;
  createCrate: (title: string, subtitle?: string) => Promise<string | null>;
  renameCrate: (crateId: string, title: string, subtitle?: string) => Promise<void>;
  deleteCrate: (crateId: string) => Promise<void>;
  addTrackToCrate: (crateId: string, track: TrackItem) => Promise<void>;
  removeTrackFromCrate: (crateId: string, trackId: string) => Promise<void>;
  transferTracksBetweenCrates: (fromId: string, toId: string, bvidFilter: string | null, moveTracks: boolean) => Promise<void>;
  createCrateAndTransfer: (title: string, subtitle: string, fromId: string, bvidFilter: string | null, moveTracks: boolean) => Promise<string | null>;
  playTrack: (track: TrackItem, crateId?: string) => void;
  selectLocalPage: (pageNo: number, cid: number, dur: number) => void;
  togglePlay: () => void;
  seek: (sec: number) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  cycleMode: () => void;
  stepTrack: (delta: 1 | -1) => void;
  toggleLike: (trackId?: string) => void;
  confirmPending: (id: string, title: string, artist: string, version: string) => void;
  dismissPending: (id: string) => void;
  dismissAllPending: () => Promise<void>;
  confirmAllPending: () => Promise<void>;
  tickSimulation: (dtSec: number) => void;
  applyLiveTelemetry: (p: { spectrum: number[]; levelL: number; levelR: number; positionSec: number; isPlaying: boolean; liveStreamActive: boolean; streamStatus: string; bpm?: number; musicalKey?: string; energy?: number }) => void;
  applyRemoteSync: (payload: Partial<SyncStatePayload>) => void;
  playRealBiliStream: (bvid: string, cid?: number, qualityOverride?: number, trackId?: string, overwriteCrate?: boolean) => Promise<BiliPlaySummary | null>;
  setPreferredQuality: (qualityId: number) => void;
  initBiliWorkspace: (lightweight?: boolean) => Promise<void>;
  refreshLibrarySnapshot: () => Promise<void>;
  startQrLogin: () => Promise<void>;
  pollQrLogin: () => Promise<string>;
  logoutBili: () => Promise<void>;
  syncFavoritesNow: (forceFull?: boolean) => Promise<SyncResult | null>;
  setSyncProgress: (ev: SyncProgressEvent | null) => void;
  applyLibrarySnapshot: (snap: LibrarySnapshot) => void;
  searchBiliOnline: (keyword: string) => Promise<void>;
  playOnlineBili: (input: string, cid?: number) => Promise<void>;
  fetchRelatedCrate: (bvid: string, seedTitle: string) => Promise<void>;
  addCustomRule: (mid: number, pattern: string, priority: number, desc: string) => Promise<void>;
  deleteCustomRule: (id: string) => Promise<void>;
  testTitleParser: (rawTitle: string, ownerName: string, ownerMid: number, tname: string, partName: string, customPattern?: string) => Promise<ParsedTrackPreview | null>;
  setSyncIntervalMin: (minutes: number) => Promise<void>;
  switchLibrarySource: (source: LibrarySource) => void;
  fetchTrackLyrics: (bvid: string, cid?: number, title?: string, artist?: string) => Promise<void>;
}

const SENDER_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
let lyricsReqSeq = 0;
const DEMO_CRATES_KEY = "szx_local_crates_v1";
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("szxmusic-sync") : null;

const loadNum = (k: string, fb: number, min: number, max: number) => {
  try { const n = Number(localStorage.getItem(k)); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fb; } catch { return fb; }
};
const loadStr = <T extends string>(k: string, allowed: readonly T[], fb: T): T => {
  try { const v = localStorage.getItem(k); return v && (allowed as readonly string[]).includes(v) ? (v as T) : fb; } catch { return fb; }
};
const prefTimers = new Map<string, ReturnType<typeof setTimeout>>();
const savePref = (k: string, v: string, debounceMs = 0) => {
  const write = () => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
  if (debounceMs <= 0) { write(); return; }
  const prev = prefTimers.get(k);
  if (prev) clearTimeout(prev);
  prefTimers.set(k, setTimeout(() => { prefTimers.delete(k); write(); }, debounceMs));
};

function loadInitialDemoCrates(): CrateItem[] {
  try {
    const raw = localStorage.getItem(DEMO_CRATES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CrateItem[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch { /* ignore */ }
  return getMockCrates();
}

const mapBackendCrate = (c: BackendLibraryCrate): CrateItem => ({
  id: c.id, title: c.title, subtitle: c.subtitle, kind: c.kind, sortKey: c.sortKey,
  covers: c.covers.length > 0 ? c.covers : [getDefaultFallbackCover()],
  remoteMediaId: c.remoteMediaId, newCount: c.newCount,
  tracks: c.tracks.map((t) => ({
    ...t, pages: t.pages && t.pages.length > 0 ? t.pages : undefined,
    coverUrl: t.coverUrl || c.covers[0] || getDefaultFallbackCover(),
  })),
});

const mapBackendPending = (p: BackendPendingParseItem): PendingParseItem => ({
  ...p, coverUrl: p.coverUrl || getDefaultFallbackCover(),
});

function broadcastSnapshot(s: PlayerStoreState) {
  const payload: SyncStatePayload = {
    senderId: SENDER_ID, theme: s.theme, widgetSize: s.widgetSize, widgetAnchor: s.widgetAnchor,
    clickThrough: s.clickThrough, alwaysOnTop: s.alwaysOnTop, crateGlassBlur: s.crateGlassBlur,
    isPlaying: s.isPlaying, muted: s.muted, positionSec: s.positionSec, volume: s.volume, mode: s.mode,
    activeCrateId: s.activeCrateId, currentTrack: s.currentTrack, likedIds: s.likedIds,
    liveStreamActive: s.liveStreamActive, streamStatus: s.streamStatus,
    preferredQuality: s.preferredQuality, availableQualities: s.availableQualities, cratesVersion: s.cratesVersion,
  };
  try { channel?.postMessage(payload); } catch { /* ignore */ }
  void emitAppEvent("szx://state-sync", payload);
}

const initCrates = loadInitialDemoCrates();
const initCrate = initCrates[0];
const initTrack = initCrate.tracks[0];
const initTheme = loadPersistedTheme("szxmusic-theme", "dark");
const initVol = loadNum("szx_volume", 72, 0, 100);
const initQuality = loadNum("szx_preferred_quality", 0, 0, 99999);
const initBlur = loadNum("szx_crate_glass_blur", 8, 0, 24);
const initSize = loadStr<WidgetSize>("szx_widget_size", ["S", "M", "L"], "M");
const initAnchor = loadStr<WidgetAnchor>("szx_widget_anchor", ["top-right", "bottom-right", "top-left", "bottom-left"], "top-right");

const makeInitialSpectrum = () => Array.from({ length: 28 }, (_, i) => Number((0.12 + Math.abs(Math.sin(i * 0.45)) * 0.2).toFixed(3)));

export const usePlayerStore = create<PlayerStoreState>((set, get) => {
  const runRegOp = async (cmd: string, args?: Record<string, unknown>) => {
    set({ registryBusy: true });
    try {
      const st = await invokeCore<WinRegistryStatus>(cmd, args);
      if (st) set({ registryStatus: st, autostart: st.autostart });
    } finally { set({ registryBusy: false }); }
  };

  const applyCrateUpdate = (nextCrates: CrateItem[], extra?: Partial<PlayerStoreState>) => {
    const ver = get().cratesVersion + 1;
    savePref(DEMO_CRATES_KEY, JSON.stringify(nextCrates), 150);
    set({ crates: nextCrates, cratesVersion: ver, ...extra });
    broadcastSnapshot(get());
  };

  return {
    theme: initTheme, widgetSize: initSize, widgetAnchor: initAnchor,
    clickThrough: false, alwaysOnTop: false, autostart: false,
    registryStatus: null, registryBusy: false, crateGlassBlur: initBlur,
    searchQuery: "", librarySource: isTauriRuntime() ? "bili" : "demo",
    crates: initCrates, activeCrateId: initCrate.id, currentTrack: initTrack,
    isPlaying: false, positionSec: 0, volume: initVol, muted: initVol === 0, prevVolume: initVol > 0 ? initVol : 72,
    mode: "radio", likedIds: [initTrack.id], pendingItems: getMockPending(),
    spectrum: makeInitialSpectrum(), levelL: 0.04, levelR: 0.04,
    liveStreamActive: false, streamStatus: "就绪 · 点击曲目即可实时解码播放", streamLoading: false,
    preferredQuality: initQuality, availableQualities: [],
    biliUser: null, qrLogin: null, qrStatusText: "", syncing: false, syncProgress: null,
    lastSyncAt: 0, syncIntervalMin: 15, biliSearchResults: [], biliSearching: false,
    customRules: [], trackLyrics: null, lyricsLoading: false, cratesVersion: 1, playHistory: [],

    setTheme: (theme, broadcast = true) => {
      document.documentElement.setAttribute("data-theme", theme);
      savePersistedTheme(theme, "szxmusic-theme");
      set({ theme });
      void invokeCore("win_set_theme", { dark: theme === "dark" });
      if (broadcast) broadcastSnapshot(get());
    },

    toggleTheme: () => get().setTheme(get().theme === "dark" ? "light" : "dark", true),

    setWidgetSize: (widgetSize, broadcast = true) => {
      savePref("szx_widget_size", widgetSize);
      set({ widgetSize });
      void invokeCore("win_resize_widget", { size: widgetSize });
      if (broadcast) broadcastSnapshot(get());
    },

    setWidgetAnchor: (widgetAnchor, broadcast = true) => {
      savePref("szx_widget_anchor", widgetAnchor);
      set({ widgetAnchor });
      void invokeCore("win_set_widget_anchor", { anchor: widgetAnchor });
      if (broadcast) broadcastSnapshot(get());
    },

    setClickThrough: (clickThrough) => {
      set({ clickThrough });
      void invokeCore("win_set_click_through", { enabled: clickThrough });
      broadcastSnapshot(get());
    },

    setAlwaysOnTop: (alwaysOnTop) => {
      set({ alwaysOnTop });
      void invokeCore("win_set_always_on_top", { enabled: alwaysOnTop });
      broadcastSnapshot(get());
    },

    setAutostart: async (enabled) => {
      set({ autostart: enabled });
      await runRegOp("win_set_autostart", { enabled });
    },
    registerWindowsApp: () => runRegOp("win_register_app"),
    unregisterWindowsApp: () => runRegOp("win_unregister_app"),

    setCrateGlassBlur: (px) => {
      const clamped = Math.max(0, Math.min(24, Math.round(px)));
      savePref("szx_crate_glass_blur", String(clamped), 120);
      document.documentElement.style.setProperty("--crate-glass-blur", `${clamped}px`);
      set({ crateGlassBlur: clamped });
      broadcastSnapshot(get());
    },

    setSearchQuery: (searchQuery) => set({ searchQuery }),
    selectCrate: (activeCrateId) => { set({ activeCrateId }); broadcastSnapshot(get()); },

    createCrate: async (title, subtitle = "自定义黑胶") => {
      const clean = title.trim();
      if (!clean) return null;
      if (isTauriRuntime() && get().librarySource === "bili") {
        const prevIds = new Set(get().crates.map((c) => c.id));
        const snap = await invokeCore<LibrarySnapshot>("lib_create_crate", { title: clean, subtitle });
        if (snap) {
          get().applyLibrarySnapshot(snap);
          const created = snap.crates.find((c) => !prevIds.has(c.id)) ?? snap.crates[0];
          if (created) set({ activeCrateId: created.id });
          broadcastSnapshot(get());
          return created?.id ?? null;
        }
      }
      const newCrate: CrateItem = {
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: clean, subtitle: subtitle.trim() || "自定义黑胶", kind: "custom",
        sortKey: inferSortLetter(clean), covers: [getDefaultFallbackCover()], tracks: [],
      };
      applyCrateUpdate([newCrate, ...get().crates], { activeCrateId: newCrate.id });
      return newCrate.id;
    },

    renameCrate: async (crateId, title, subtitle) => {
      const clean = title.trim();
      if (!clean) return;
      if (isTauriRuntime() && get().librarySource === "bili") {
        const snap = await invokeCore<LibrarySnapshot>("lib_rename_crate", { crateId, title: clean, subtitle: subtitle?.trim() || null });
        if (snap) { get().applyLibrarySnapshot(snap); broadcastSnapshot(get()); return; }
      }
      applyCrateUpdate(get().crates.map((c) => c.id === crateId ? { ...c, title: clean, subtitle: subtitle?.trim() || c.subtitle, sortKey: inferSortLetter(clean) } : c));
    },

    deleteCrate: async (crateId) => {
      const st = get();
      const deletingActive = st.activeCrateId === crateId;
      const deletingCurrent = st.crates.find((c) => c.id === crateId)?.tracks.some((t) => t.id === st.currentTrack.id) ?? false;
      if (deletingCurrent && st.liveStreamActive) {
        void invokeCore("player_stop_stream");
        set({ isPlaying: false, liveStreamActive: false });
      }
      if (isTauriRuntime() && st.librarySource === "bili") {
        const snap = await invokeCore<LibrarySnapshot>("lib_delete_crate", { crateId });
        if (snap) { get().applyLibrarySnapshot(snap); broadcastSnapshot(get()); return; }
      }
      const rem = st.crates.filter((c) => c.id !== crateId);
      if (rem.length === 0) return;
      applyCrateUpdate(rem, deletingActive ? { activeCrateId: rem[0].id } : undefined);
    },

    addTrackToCrate: async (crateId, track) => {
      if (isTauriRuntime() && get().librarySource === "bili") {
        const payload = {
          id: track.id, bvid: track.bvid, cid: track.cid ?? 0, page: track.page || 1, pages: track.pages ?? [],
          rawTitle: track.rawTitle || track.title, title: track.title, artist: track.artist, version: track.version || "Original",
          confidence: track.confidence ?? 1.0, ruleId: track.ruleId || "manual", reason: track.reason || "手动添加",
          tags: track.tags ?? [], durationSec: track.durationSec || 210, qualityLabel: track.qualityLabel || "DASH 音频",
          coverUrl: track.coverUrl || "", bpm: track.bpm || 108, musicalKey: track.musicalKey || "C major",
          energy: track.energy || 3, reasonTag: track.reasonTag || "自定义", isInvalid: Boolean(track.isInvalid), isNew: false,
        };
        const snap = await invokeCore<LibrarySnapshot>("lib_add_track_to_crate", { crateId, track: payload });
        if (snap) { get().applyLibrarySnapshot(snap); broadcastSnapshot(get()); return; }
      }
      applyCrateUpdate(get().crates.map((c) => {
        if (c.id !== crateId || c.tracks.some((t) => t.id === track.id)) return c;
        const tracks = [...c.tracks, track];
        return { ...c, tracks, covers: track.coverUrl && c.covers[0] === getDefaultFallbackCover() ? [track.coverUrl] : c.covers };
      }));
    },

    removeTrackFromCrate: async (crateId, trackId) => {
      if (isTauriRuntime() && get().librarySource === "bili") {
        const snap = await invokeCore<LibrarySnapshot>("lib_remove_track_from_crate", { crateId, trackId });
        if (snap) { get().applyLibrarySnapshot(snap); broadcastSnapshot(get()); return; }
      }
      applyCrateUpdate(get().crates.map((c) => c.id === crateId ? { ...c, tracks: c.tracks.filter((t) => t.id !== trackId) } : c));
    },

    transferTracksBetweenCrates: async (fromCrateId, toCrateId, bvidFilter, moveTracks) => {
      if (!fromCrateId || !toCrateId || fromCrateId === toCrateId) return;
      if (isTauriRuntime() && get().librarySource === "bili") {
        const snap = await invokeCore<LibrarySnapshot>("lib_transfer_tracks", { fromCrateId, toCrateId, bvidFilter: bvidFilter || null, moveTracks });
        if (snap) { get().applyLibrarySnapshot(snap); set({ activeCrateId: toCrateId }); broadcastSnapshot(get()); return; }
      }
      const st = get();
      const src = st.crates.find((c) => c.id === fromCrateId);
      if (!src) return;
      const picked = bvidFilter ? src.tracks.filter((t) => t.bvid === bvidFilter) : src.tracks;
      const pickedIds = new Set(picked.map((t) => t.id));
      applyCrateUpdate(st.crates.map((c) => {
        if (c.id === toCrateId) {
          const seen = new Set(c.tracks.map((t) => t.id));
          return { ...c, tracks: [...c.tracks, ...picked.filter((t) => !seen.has(t.id))] };
        }
        return moveTracks && c.id === fromCrateId ? { ...c, tracks: c.tracks.filter((t) => !pickedIds.has(t.id)) } : c;
      }), { activeCrateId: toCrateId });
    },

    createCrateAndTransfer: async (title, subtitle, fromCrateId, bvidFilter, moveTracks) => {
      const clean = title.trim();
      if (!clean) return null;
      if (isTauriRuntime() && get().librarySource === "bili") {
        const res = await invokeCore<[string, LibrarySnapshot]>("lib_create_crate_and_transfer", {
          title: clean, subtitle: subtitle.trim() || "自定义黑胶", fromCrateId, bvidFilter: bvidFilter || null, moveTracks,
        });
        if (res) {
          get().applyLibrarySnapshot(res[1]);
          set({ activeCrateId: res[0] });
          broadcastSnapshot(get());
          return res[0];
        }
      }
      const newId = await get().createCrate(clean, subtitle);
      if (newId) await get().transferTracksBetweenCrates(fromCrateId, newId, bvidFilter, moveTracks);
      return newId;
    },

    playTrack: (track, crateId) => {
      const prev = get();
      const history = prev.currentTrack.id !== track.id ? [...prev.playHistory.slice(-24), prev.currentTrack] : prev.playHistory;
      set({
        currentTrack: track, activeCrateId: crateId ?? prev.activeCrateId,
        isPlaying: true, positionSec: 0, liveStreamActive: false, playHistory: history,
      });
      broadcastSnapshot(get());
      if (isTauriRuntime() && track.bvid.startsWith("BV")) {
        void get().playRealBiliStream(track.bvid, track.cid, undefined, track.id, true);
      }
    },

    selectLocalPage: (pageNo, cid, dur) => {
      const cur = get().currentTrack;
      const pg = cur.pages?.find((p) => p.cid === cid || p.page === pageNo);
      const nextTrack: TrackItem = { ...cur, page: pageNo, cid, durationSec: dur > 0 ? dur : cur.durationSec, title: pg?.part || cur.title };
      set({ currentTrack: nextTrack, isPlaying: true, positionSec: 0 });
      broadcastSnapshot(get());
    },

    togglePlay: () => {
      const st = get();
      const next = !st.isPlaying;
      set({ isPlaying: next });
      if (st.liveStreamActive) {
        void invokeCore("player_set_paused", { paused: !next });
      } else if (next && isTauriRuntime() && st.currentTrack.bvid.startsWith("BV")) {
        void st.playRealBiliStream(st.currentTrack.bvid, st.currentTrack.cid, undefined, st.currentTrack.id, true);
      }
      broadcastSnapshot(get());
    },

    seek: (sec) => {
      const clamped = Math.max(0, Math.min(get().currentTrack.durationSec, sec));
      set({ positionSec: clamped });
      if (get().liveStreamActive) void invokeCore("player_seek", { positionSec: clamped });
      broadcastSnapshot(get());
    },

    setVolume: (vol) => {
      const clamped = Math.max(0, Math.min(100, Math.round(vol)));
      savePref("szx_volume", String(clamped), 120);
      set((s) => ({ volume: clamped, muted: clamped === 0, prevVolume: clamped > 0 ? clamped : s.prevVolume }));
      void invokeCore("player_set_volume", { volume: clamped / 100 });
      broadcastSnapshot(get());
    },

    toggleMute: () => {
      const { muted, volume, prevVolume } = get();
      if (muted || volume === 0) get().setVolume(prevVolume > 0 ? prevVolume : 72);
      else { set({ prevVolume: volume }); get().setVolume(0); }
    },

    cycleMode: () => {
      const order: PlayMode[] = ["radio", "loop:all", "loop:one"];
      set((s) => ({ mode: order[(order.indexOf(s.mode) + 1) % order.length] }));
      broadcastSnapshot(get());
    },

    stepTrack: (delta) => {
      const st = get();
      if (st.mode === "loop:one" && delta === 1) { get().seek(0); return; }

      const crate = st.crates.find((c) => c.id === st.activeCrateId) ?? st.crates[0];
      const tracks = crate && crate.tracks.length > 0 ? crate.tracks : st.crates.flatMap((c) => c.tracks);
      if (tracks.length === 0) return;

      // Multi-P progression when pages aren't expanded into separate rows
      const cur = st.currentTrack;
      const sameBvRows = tracks.filter((t) => t.bvid === cur.bvid && !t.isInvalid);
      if (cur.pages && cur.pages.length > 1 && sameBvRows.length <= 1) {
        const curIdx = cur.pages.findIndex((p) => (cur.cid && p.cid === cur.cid) || p.page === (cur.page || 1));
        const nextIdx = (curIdx >= 0 ? curIdx : 0) + delta;
        if (nextIdx >= 0 && nextIdx < cur.pages.length) {
          const np = cur.pages[nextIdx];
          if (isTauriRuntime() && cur.bvid.startsWith("BV")) {
            void st.playRealBiliStream(cur.bvid, np.cid, undefined, cur.id, false);
          } else {
            st.selectLocalPage(np.page, np.cid, np.duration);
          }
          return;
        }
      }

      if (st.mode === "radio" && delta === -1 && st.playHistory.length > 0) {
        const prevTrack = st.playHistory[st.playHistory.length - 1];
        set({ playHistory: st.playHistory.slice(0, -1) });
        st.playTrack(prevTrack, st.activeCrateId);
        return;
      }

      const playable = tracks.filter((t) => !t.isInvalid);
      const list = playable.length > 0 ? playable : tracks;
      const curIdx = list.findIndex((t) => t.id === cur.id);
      let nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
      if (st.mode === "radio" && delta === 1 && list.length > 2) {
        const curPos = curIdx >= 0 ? curIdx : 0;
        if (list[(curPos + 1) % list.length]?.bvid === cur.bvid) {
          nextIdx = (curPos + 1) % list.length;
        } else {
          do { nextIdx = Math.floor(Math.random() * list.length); } while (nextIdx === curPos);
        }
      }
      st.playTrack(list[nextIdx], crate?.id ?? st.activeCrateId);
    },

    toggleLike: (trackId) => {
      const target = trackId ?? get().currentTrack.id;
      set((s) => ({ likedIds: s.likedIds.includes(target) ? s.likedIds.filter((i) => i !== target) : [...s.likedIds, target] }));
      if (isTauriRuntime() && get().librarySource === "bili") {
        void invokeCore<string[]>("lib_toggle_like", { trackId: target }).then((ids) => {
          if (ids) { set({ likedIds: ids }); broadcastSnapshot(get()); }
        });
      } else {
        broadcastSnapshot(get());
      }
    },

    confirmPending: (id, title, artist, version) => {
      if (isTauriRuntime() && get().librarySource === "bili") {
        void invokeCore<LibrarySnapshot>("lib_confirm_pending", { trackId: id, title, artist, version }).then((snap) => {
          if (snap) { get().applyLibrarySnapshot(snap); broadcastSnapshot(get()); }
        });
        return;
      }
      set((s) => ({ pendingItems: s.pendingItems.filter((p) => p.id !== id) }));
    },

    dismissPending: (id) => {
      if (isTauriRuntime() && get().librarySource === "bili") {
        void invokeCore<LibrarySnapshot>("lib_dismiss_pending", { trackId: id }).then((snap) => {
          if (snap) { get().applyLibrarySnapshot(snap); broadcastSnapshot(get()); }
        });
        return;
      }
      set((s) => ({ pendingItems: s.pendingItems.filter((p) => p.id !== id) }));
    },

    dismissAllPending: async () => {
      if (isTauriRuntime() && get().librarySource === "bili") {
        const snap = await invokeCore<LibrarySnapshot>("lib_dismiss_all_pending");
        if (snap) { get().applyLibrarySnapshot(snap); broadcastSnapshot(get()); return; }
      }
      set({ pendingItems: [] });
    },

    confirmAllPending: async () => {
      if (isTauriRuntime() && get().librarySource === "bili") {
        const snap = await invokeCore<LibrarySnapshot>("lib_confirm_all_pending");
        if (snap) { get().applyLibrarySnapshot(snap); broadcastSnapshot(get()); return; }
      }
      set({ pendingItems: [] });
    },

    tickSimulation: (dtSec) => {
      const s = get();
      if (!s.isPlaying || s.liveStreamActive) return;
      const nextPos = s.positionSec + dtSec;
      if (s.currentTrack.durationSec > 0 && nextPos >= s.currentTrack.durationSec) { get().stepTrack(1); return; }
      const phase = nextPos * 3.1;
      const energyScale = 0.45 + (s.currentTrack.energy / 5) * 0.5;
      const spectrum = s.spectrum.map((_, i) => {
        const bass = i < 6 ? 1.18 : i < 16 ? 0.94 : 0.72;
        const w = 0.5 + 0.34 * Math.sin(phase + i * 0.52) + 0.16 * Math.cos(phase * 1.9 - i * 0.31);
        return Number(Math.max(0.06, Math.min(0.98, w * bass * energyScale)).toFixed(3));
      });
      const avg = spectrum.slice(0, 12).reduce((a, b) => a + b, 0) / 12;
      set({
        positionSec: nextPos, spectrum,
        levelL: Math.min(0.98, Math.max(0.08, avg + Math.sin(phase) * 0.08)),
        levelR: Math.min(0.98, Math.max(0.08, avg + Math.cos(phase * 1.1) * 0.08)),
      });
    },

    applyLiveTelemetry: (p) => set((s) => {
      const nextBpm = p.bpm && p.bpm > 0 ? p.bpm : s.currentTrack.bpm;
      const nextKey = p.musicalKey || s.currentTrack.musicalKey;
      const nextEnergy = p.energy && p.energy > 0 ? p.energy : s.currentTrack.energy;
      const changed = nextBpm !== s.currentTrack.bpm || nextKey !== s.currentTrack.musicalKey || nextEnergy !== s.currentTrack.energy;
      return {
        spectrum: Array.isArray(p.spectrum) && p.spectrum.length === 28 ? p.spectrum : s.spectrum,
        levelL: p.levelL, levelR: p.levelR, positionSec: p.positionSec,
        isPlaying: p.isPlaying, liveStreamActive: p.liveStreamActive, streamStatus: p.streamStatus,
        ...(changed ? { currentTrack: { ...s.currentTrack, bpm: nextBpm, musicalKey: nextKey, energy: nextEnergy } } : {}),
      };
    }),

    applyRemoteSync: (payload) => {
      if (payload.senderId === SENDER_ID) return; // Suppress self-echo!
      if (payload.theme) {
        document.documentElement.setAttribute("data-theme", payload.theme);
        savePersistedTheme(payload.theme, "szxmusic-theme");
      }
      if (typeof payload.crateGlassBlur === "number") {
        document.documentElement.style.setProperty("--crate-glass-blur", `${payload.crateGlassBlur}px`);
      }
      const needReloadCrates = typeof payload.cratesVersion === "number" && payload.cratesVersion > get().cratesVersion && isTauriRuntime();
      set((s) => ({
        ...s,
        theme: payload.theme ?? s.theme,
        widgetSize: payload.widgetSize ?? s.widgetSize,
        widgetAnchor: payload.widgetAnchor ?? s.widgetAnchor,
        clickThrough: payload.clickThrough ?? s.clickThrough,
        alwaysOnTop: payload.alwaysOnTop ?? s.alwaysOnTop,
        crateGlassBlur: payload.crateGlassBlur ?? s.crateGlassBlur,
        isPlaying: payload.isPlaying ?? s.isPlaying,
        muted: payload.muted ?? s.muted,
        positionSec: payload.positionSec ?? s.positionSec,
        volume: payload.volume ?? s.volume,
        mode: payload.mode ?? s.mode,
        activeCrateId: payload.activeCrateId ?? s.activeCrateId,
        currentTrack: payload.currentTrack ?? s.currentTrack,
        likedIds: payload.likedIds ?? s.likedIds,
        liveStreamActive: payload.liveStreamActive ?? s.liveStreamActive,
        streamStatus: payload.streamStatus ?? s.streamStatus,
        preferredQuality: payload.preferredQuality ?? s.preferredQuality,
        availableQualities: payload.availableQualities ?? s.availableQualities,
        cratesVersion: payload.cratesVersion ?? s.cratesVersion,
      }));
      if (needReloadCrates) void get().refreshLibrarySnapshot();
    },

    playRealBiliStream: async (bvid, cid, qualityOverride, trackId, overwriteCrate = true) => {
      if (!isTauriRuntime()) {
        set({ streamStatus: "浏览器预览模式（需 Tauri 桌面端拉流）", liveStreamActive: false });
        return null;
      }
      const targetQ = qualityOverride !== undefined ? qualityOverride : get().preferredQuality;
      set({ streamLoading: true, streamStatus: `正在拉流 ${bvid}...` });
      try {
        const summary = await invokeCore<BiliPlaySummary>("player_play_bili_stream", {
          bvid, cid: cid && cid > 0 ? cid : null, preferredQuality: targetQ > 0 ? targetQ : null,
        });
        if (!summary) return null;
        void invokeCore("player_set_volume", { volume: get().volume / 100 });
        const st = get();
        const base = (trackId && st.crates.flatMap((c) => c.tracks).find((t) => t.id === trackId)) || st.currentTrack;
        const resolvedPage = summary.page ?? base.page ?? 1;
        const liveTrack: TrackItem = overwriteCrate
          ? {
              ...base, bvid: summary.bvid, cid: summary.cid, page: resolvedPage,
              pages: summary.pages?.length ? summary.pages : base.pages,
              coverUrl: summary.cover_url || base.coverUrl,
              durationSec: Math.max(1, Math.round(summary.duration_sec)),
              qualityLabel: summary.quality_label,
              bpm: summary.bpm ?? base.bpm, musicalKey: summary.musical_key ?? base.musicalKey, energy: summary.energy ?? base.energy,
            }
          : {
              ...base, id: `probe-${summary.bvid}-${summary.cid}`, bvid: summary.bvid, cid: summary.cid,
              page: resolvedPage, pages: summary.pages, title: summary.title, artist: summary.owner,
              coverUrl: summary.cover_url || base.coverUrl, durationSec: Math.max(1, Math.round(summary.duration_sec)),
              qualityLabel: summary.quality_label, bpm: summary.bpm ?? base.bpm,
              musicalKey: summary.musical_key ?? base.musicalKey, energy: summary.energy ?? base.energy,
            };

        // Only update matching crate row when overwriteCrate && page matches (never corrupt P1's cid with P2!)
        const updatedCrates = overwriteCrate
          ? st.crates.map((c) => ({
              ...c,
              tracks: c.tracks.map((t) =>
                t.id === liveTrack.id && (t.page || 1) === resolvedPage
                  ? { ...t, cid: liveTrack.cid, pages: liveTrack.pages ?? t.pages, coverUrl: liveTrack.coverUrl || t.coverUrl, durationSec: liveTrack.durationSec, qualityLabel: liveTrack.qualityLabel, bpm: liveTrack.bpm, musicalKey: liveTrack.musicalKey, energy: liveTrack.energy }
                  : t.bvid === liveTrack.bvid && liveTrack.pages?.length && !t.pages?.length
                    ? { ...t, pages: liveTrack.pages }
                    : t
              ),
            }))
          : st.crates;

        set({
          crates: updatedCrates, currentTrack: liveTrack, isPlaying: true, positionSec: 0,
          liveStreamActive: true, streamLoading: false, availableQualities: summary.available_qualities ?? [],
          streamStatus: `LIVE ${summary.quality_label} · ${summary.codec}${summary.from_cache ? " [缓存]" : ""}`,
        });
        broadcastSnapshot(get());
        return summary;
      } catch (err) {
        set({ streamLoading: false, liveStreamActive: false, streamStatus: `拉流失败: ${String(err)}` });
        return null;
      }
    },

    setPreferredQuality: (qualityId) => {
      savePref("szx_preferred_quality", String(qualityId));
      set({ preferredQuality: qualityId });
      const s = get();
      if (s.liveStreamActive && isTauriRuntime() && s.currentTrack.bvid.startsWith("BV")) {
        void s.playRealBiliStream(s.currentTrack.bvid, s.currentTrack.cid, qualityId, s.currentTrack.id, true);
      } else {
        broadcastSnapshot(get());
      }
    },

    initBiliWorkspace: async (lightweight = false) => {
      document.documentElement.style.setProperty("--crate-glass-blur", `${get().crateGlassBlur}px`);
      if (!isTauriRuntime()) return;
      // Sync Acrylic window theme on startup so persisted light theme doesn't show dark Acrylic!
      void invokeCore("win_set_theme", { dark: get().theme === "dark" });
      void invokeCore("player_set_volume", { volume: get().volume / 100 });
      try {
        const snap = await invokeCore<LibrarySnapshot>("lib_get_snapshot");
        if (snap && snap.crates.length > 0) get().applyLibrarySnapshot(snap);
        if (lightweight) return; // Widget skips duplicate network/rules/registry startup IPC!
        const [user, rules, interval, reg] = await Promise.all([
          invokeCore<BiliUserInfo>("bili_get_account_status").catch(() => null),
          invokeCore<CustomRuleDto[]>("lib_list_rules").catch(() => null),
          invokeCore<number>("lib_get_sync_interval").catch(() => null),
          invokeCore<WinRegistryStatus>("win_get_registry_status").catch(() => null),
        ]);
        set((s) => ({
          biliUser: user ?? s.biliUser,
          customRules: rules ?? s.customRules,
          syncIntervalMin: typeof interval === "number" ? interval : s.syncIntervalMin,
          registryStatus: reg ?? s.registryStatus,
          autostart: reg ? reg.autostart : s.autostart,
        }));
      } catch { /* fallback */ }
    },

    refreshLibrarySnapshot: async () => {
      if (!isTauriRuntime()) return;
      const snap = await invokeCore<LibrarySnapshot>("lib_get_snapshot").catch(() => null);
      if (snap && snap.crates.length > 0) get().applyLibrarySnapshot(snap);
    },

    startQrLogin: async () => {
      if (!isTauriRuntime()) { set({ qrStatusText: "需在 Tauri 桌面端扫码登录 B 站" }); return; }
      set({ qrStatusText: "正在生成 B 站登录二维码..." });
      try {
        const qr = await invokeCore<QrLoginStart>("bili_auth_qr_start");
        set({ qrLogin: qr, qrStatusText: "请使用 B 站手机 App 扫码确认登录" });
      } catch (err) { set({ qrStatusText: `二维码获取失败: ${String(err)}` }); }
    },

    pollQrLogin: async () => {
      const qr = get().qrLogin;
      if (!qr || !isTauriRuntime()) return "idle";
      try {
        const res = await invokeCore<QrPollResult>("bili_auth_qr_poll", { qrcodeKey: qr.qrcode_key });
        if (!res) return "error";
        const [poll, user] = res;
        if (poll.status === "confirmed") {
          set({ biliUser: user, qrLogin: null, qrStatusText: `已登录：${user?.uname ?? "B站用户"}` });
          void get().syncFavoritesNow(false);
        } else if (poll.status === "scanned") set({ qrStatusText: "已扫码，请在手机端点击确认登录" });
        else if (poll.status === "expired") set({ qrStatusText: "二维码已过期，请点击刷新" });
        return poll.status;
      } catch (err) { set({ qrStatusText: `轮询异常: ${String(err)}` }); return "error"; }
    },

    logoutBili: async () => {
      if (!isTauriRuntime()) return;
      const user = await invokeCore<BiliUserInfo>("bili_auth_logout");
      set({ biliUser: user, qrLogin: null, qrStatusText: "已退出登录" });
    },

    syncFavoritesNow: async (forceFull = false) => {
      if (!isTauriRuntime()) return null;
      set({ syncing: true, syncProgress: { stage: "starting", current: 0, total: 1, folderTitle: "正在连接 B 站收藏夹...", addedCount: 0 } });
      try {
        const res = await invokeCore<SyncResult>("bili_sync_favorites", { forceFull });
        if (res?.snapshot) { get().applyLibrarySnapshot(res.snapshot); broadcastSnapshot(get()); }
        set({ syncing: false });
        return res;
      } catch (err) {
        set({ syncing: false, syncProgress: null, streamStatus: `同步失败: ${String(err)}` });
        return null;
      }
    },

    setSyncProgress: (syncProgress) => set({ syncProgress }),

    applyLibrarySnapshot: (snap) => {
      const mapped = snap.crates.map(mapBackendCrate);
      const pending = snap.pending.map(mapBackendPending);
      if (mapped.length === 0) {
        set({ pendingItems: pending, likedIds: snap.likedIds, lastSyncAt: snap.lastSyncAt });
        return;
      }
      set((s) => {
        const activeId = mapped.some((c) => c.id === s.activeCrateId) ? s.activeCrateId : mapped[0].id;
        const dbMatch = mapped.flatMap((c) => c.tracks).find((t) => t.id === s.currentTrack.id);
        // Preserve active runtime multi-P page/cid/pages/audio-features across background auto-sync!
        const nextTrack = dbMatch
          ? s.liveStreamActive
            ? {
                ...dbMatch,
                cid: s.currentTrack.cid ?? dbMatch.cid,
                page: s.currentTrack.page || dbMatch.page,
                pages: s.currentTrack.pages?.length ? s.currentTrack.pages : dbMatch.pages,
                qualityLabel: s.currentTrack.qualityLabel || dbMatch.qualityLabel,
                durationSec: s.currentTrack.durationSec || dbMatch.durationSec,
                bpm: s.currentTrack.bpm || dbMatch.bpm,
                musicalKey: s.currentTrack.musicalKey || dbMatch.musicalKey,
                energy: s.currentTrack.energy || dbMatch.energy,
              }
            : dbMatch
          : s.liveStreamActive
            ? s.currentTrack
            : mapped.find((c) => c.id === activeId)?.tracks[0] ?? mapped[0].tracks[0] ?? s.currentTrack;

        return {
          librarySource: "bili", crates: mapped, activeCrateId: activeId, currentTrack: nextTrack,
          pendingItems: pending, likedIds: snap.likedIds, lastSyncAt: snap.lastSyncAt, cratesVersion: s.cratesVersion + 1,
        };
      });
    },

    searchBiliOnline: async (keyword) => {
      if (!keyword.trim() || !isTauriRuntime()) return;
      set({ biliSearching: true });
      try { set({ biliSearchResults: (await invokeCore<SearchParsedItem[]>("bili_search_and_parse", { keyword: keyword.trim(), page: 1 })) ?? [], biliSearching: false }); }
      catch (err) { set({ biliSearching: false, streamStatus: `搜索失败: ${String(err)}` }); }
    },

    playOnlineBili: async (input, cid) => {
      if (!isTauriRuntime()) return;
      set({ streamLoading: true, liveStreamActive: false, streamStatus: `正在解析并拉流 ${input}...` });
      try {
        const res = await invokeCore<OnlinePlayResponse>("bili_play_online", {
          input, cid: cid && cid > 0 ? cid : null, preferredQuality: get().preferredQuality > 0 ? get().preferredQuality : null,
        });
        if (!res) return;
        get().applyLibrarySnapshot(res.snapshot);
        void invokeCore("player_set_volume", { volume: get().volume / 100 });
        const t = res.track;
        const liveTrack: TrackItem = {
          ...t, pages: res.summary.pages?.length ? res.summary.pages : t.pages,
          durationSec: Math.max(1, Math.round(res.summary.duration_sec)),
          qualityLabel: res.summary.quality_label, coverUrl: res.summary.cover_url || t.coverUrl || getDefaultFallbackCover(),
          bpm: res.summary.bpm ?? t.bpm, musicalKey: res.summary.musical_key ?? t.musicalKey, energy: res.summary.energy ?? t.energy,
        };
        set({
          currentTrack: liveTrack, activeCrateId: "crate-online-picks", isPlaying: true, positionSec: 0,
          liveStreamActive: true, streamLoading: false, availableQualities: res.summary.available_qualities ?? [],
          streamStatus: `LIVE ${res.summary.quality_label} · ${res.summary.codec}${res.summary.from_cache ? " [缓存]" : ""}`,
        });
        broadcastSnapshot(get());
      } catch (err) { set({ streamLoading: false, liveStreamActive: false, streamStatus: `点播失败: ${String(err)}` }); }
    },

    fetchRelatedCrate: async (bvid, seedTitle) => {
      if (!isTauriRuntime()) return;
      set({ streamStatus: `正在生成「${seedTitle}」相似黑胶箱...` });
      try {
        const snap = await invokeCore<LibrarySnapshot>("bili_fetch_related_crate", { bvid, seedTitle });
        if (snap) {
          get().applyLibrarySnapshot(snap);
          const id = `similar-${bvid}`;
          if (snap.crates.some((c) => c.id === id)) set({ activeCrateId: id });
          set({ streamStatus: `已生成相似推荐黑胶箱「相似 · ${seedTitle}」` });
          broadcastSnapshot(get());
        }
      } catch (err) { set({ streamStatus: `相似推荐失败: ${String(err)}` }); }
    },

    addCustomRule: async (uploaderMid, pattern, priority, description) => {
      if (!isTauriRuntime()) return;
      const rules = await invokeCore<CustomRuleDto[]>("lib_add_rule", { uploaderMid, pattern, priority, description });
      if (rules) set({ customRules: rules });
      await get().refreshLibrarySnapshot();
    },

    deleteCustomRule: async (id) => {
      if (!isTauriRuntime()) return;
      const rules = await invokeCore<CustomRuleDto[]>("lib_delete_rule", { id });
      if (rules) set({ customRules: rules });
      await get().refreshLibrarySnapshot();
    },

    testTitleParser: async (rawTitle, ownerName, ownerMid, tname, partName, customPattern) => {
      if (!isTauriRuntime()) return null;
      return invokeCore<ParsedTrackPreview>("lib_test_parser", { rawTitle, ownerName, ownerMid, tname, partName, customPattern: customPattern?.trim() || null });
    },

    setSyncIntervalMin: async (minutes) => {
      set({ syncIntervalMin: minutes });
      if (isTauriRuntime()) await invokeCore("lib_set_sync_interval", { minutes });
    },

    switchLibrarySource: (source) => {
      if (source === "demo") {
        const demo = loadInitialDemoCrates();
        set({ librarySource: "demo", crates: demo, activeCrateId: demo[0].id, currentTrack: demo[0].tracks[0], pendingItems: getMockPending() });
      } else {
        set({ librarySource: "bili" });
        void get().refreshLibrarySnapshot();
      }
    },

    fetchTrackLyrics: async (bvid, cid, title, artist) => {
      const reqId = ++lyricsReqSeq;
      if (!isTauriRuntime() || !bvid.startsWith("BV")) { set({ trackLyrics: null, lyricsLoading: false }); return; }
      const existing = get().trackLyrics;
      if (existing && existing.bvid === bvid && (!cid || existing.cid === cid)) return;
      set({ lyricsLoading: true });
      try {
        const bundle = await invokeCore<TrackLyricsBundle>("bili_get_track_lyrics", {
          bvid, cid: cid && cid > 0 ? cid : null, title: title || null, artist: artist || null,
        });
        if (reqId === lyricsReqSeq) set({ trackLyrics: bundle ?? null, lyricsLoading: false });
      } catch { if (reqId === lyricsReqSeq) set({ trackLyrics: null, lyricsLoading: false }); }
    },
  };
});

export function subscribeBrowserSync(): () => void {
  if (!channel) return () => {};
  const handler = (ev: MessageEvent<Partial<SyncStatePayload>>) => {
    if (ev.data) usePlayerStore.getState().applyRemoteSync(ev.data);
  };
  channel.addEventListener("message", handler);
  return () => channel.removeEventListener("message", handler);
}
