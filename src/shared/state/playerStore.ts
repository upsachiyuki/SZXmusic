import { create } from "zustand";
import { getDefaultFallbackCover, getMockCrates, getMockPending } from "../mock/catalog";
import {
  clampResumePosition, createShuffledOrder, inferSortLetter, normalizePlayMode, pickNextShuffleTrack,
} from "../utils";
import {
  emitAppEvent, invokeCore, isTauriRuntime,
  type AudioQualityOption, type BackendLibraryCrate, type BackendPendingParseItem,
  type BiliPlaySummary, type BiliUserInfo, type CrateItem, type CratePlaybackMemory,
  type CustomRuleDto, type LibrarySnapshot, type OnlinePlayResponse, type ParsedTrackPreview,
  type PendingParseItem, type PlaybackMemorySnapshot, type PlayMode, type QrLoginStart,
  type QrPollResult, type SearchParsedItem, type SyncProgressEvent, type SyncResult,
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
  autoResumeOnStartup: boolean;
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
  activeShuffleDeck: string[];
}

export interface PlayerStoreState {
  theme: ThemeMode;
  widgetSize: WidgetSize;
  widgetAnchor: WidgetAnchor;
  clickThrough: boolean;
  alwaysOnTop: boolean;
  autostart: boolean;
  autoResumeOnStartup: boolean;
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
  playHistory: Array<{ track: TrackItem; crateId: string }>;
  crateMemories: Record<string, CratePlaybackMemory>;
  shuffleDecks: Record<string, string[]>;

  setTheme: (theme: ThemeMode, broadcast?: boolean) => void;
  toggleTheme: () => void;
  setWidgetSize: (size: WidgetSize, broadcast?: boolean) => void;
  setWidgetAnchor: (anchor: WidgetAnchor, broadcast?: boolean) => void;
  setClickThrough: (enabled: boolean) => void;
  setAlwaysOnTop: (enabled: boolean) => void;
  setAutostart: (enabled: boolean) => Promise<void>;
  setAutoResumeOnStartup: (enabled: boolean) => void;
  registerWindowsApp: () => Promise<void>;
  unregisterWindowsApp: () => Promise<void>;
  setCrateGlassBlur: (px: number) => void;
  setSearchQuery: (q: string) => void;
  selectCrate: (crateId: string) => void;
  selectAndResumeCrate: (crateId: string) => void;
  shufflePlayCrate: (crateId: string) => void;
  createCrate: (title: string, subtitle?: string) => Promise<string | null>;
  renameCrate: (crateId: string, title: string, subtitle?: string) => Promise<void>;
  deleteCrate: (crateId: string) => Promise<void>;
  addTrackToCrate: (crateId: string, track: TrackItem) => Promise<void>;
  removeTrackFromCrate: (crateId: string, trackId: string) => Promise<void>;
  transferTracksBetweenCrates: (fromId: string, toId: string, bvidFilter: string | null, moveTracks: boolean) => Promise<void>;
  createCrateAndTransfer: (title: string, subtitle: string, fromId: string, bvidFilter: string | null, moveTracks: boolean) => Promise<string | null>;
  playTrack: (track: TrackItem, crateId?: string, opts?: { startPositionSec?: number; skipHistory?: boolean }) => void;
  selectLocalPage: (pageNo: number, cid: number, dur: number) => void;
  togglePlay: () => void;
  seek: (sec: number) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  cycleMode: () => void;
  stepTrack: (delta: 1 | -1, opts?: { autoAdvance?: boolean }) => void;
  toggleLike: (trackId?: string) => void;
  confirmPending: (id: string, title: string, artist: string, version: string) => void;
  dismissPending: (id: string) => void;
  dismissAllPending: () => Promise<void>;
  confirmAllPending: () => Promise<void>;
  tickSimulation: (dtSec: number) => void;
  applyLiveTelemetry: (p: { spectrum: number[]; levelL: number; levelR: number; positionSec: number; isPlaying: boolean; liveStreamActive: boolean; streamStatus: string; bpm?: number; musicalKey?: string; energy?: number }) => void;
  applyRemoteSync: (payload: Partial<SyncStatePayload>) => void;
  playRealBiliStream: (bvid: string, cid?: number, qualityOverride?: number, trackId?: string, overwriteCrate?: boolean, startPositionSec?: number) => Promise<BiliPlaySummary | null>;
  setPreferredQuality: (qualityId: number) => void;
  initBiliWorkspace: (lightweight?: boolean) => Promise<void>;
  flushPlaybackMemory: () => void;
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
let streamReqSeq = 0;
let startupResumeHandled = false;
let lastMemoryTickAt = 0;
let lastMemoryTickPos = -1;
let backendMemoryTimer: ReturnType<typeof setTimeout> | null = null;
const DEMO_CRATES_KEY = "szx_local_crates_v1";
const PLAYBACK_MEMORY_KEY = "szx_playback_memory_v1";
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

function parsePlaybackMemory(raw: string | null | undefined): PlaybackMemorySnapshot | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Partial<PlaybackMemorySnapshot> | null;
    if (!obj || typeof obj !== "object") return null;
    const memories: Record<string, CratePlaybackMemory> = {};
    if (obj.crateMemories && typeof obj.crateMemories === "object") {
      for (const [cid, m] of Object.entries(obj.crateMemories)) {
        if (!m || typeof m !== "object" || typeof m.trackId !== "string") continue;
        memories[cid] = {
          trackId: m.trackId,
          bvid: typeof m.bvid === "string" ? m.bvid : "",
          cid: typeof m.cid === "number" && Number.isFinite(m.cid) ? m.cid : 0,
          page: typeof m.page === "number" && m.page >= 1 ? Math.floor(m.page) : 1,
          positionSec: typeof m.positionSec === "number" && Number.isFinite(m.positionSec) ? Math.max(0, m.positionSec) : 0,
          updatedAt: typeof m.updatedAt === "number" && Number.isFinite(m.updatedAt) ? m.updatedAt : 0,
        };
      }
    }
    return {
      activeCrateId: typeof obj.activeCrateId === "string" ? obj.activeCrateId : "",
      currentTrackId: typeof obj.currentTrackId === "string" ? obj.currentTrackId : "",
      bvid: typeof obj.bvid === "string" ? obj.bvid : "",
      cid: typeof obj.cid === "number" && Number.isFinite(obj.cid) ? obj.cid : 0,
      page: typeof obj.page === "number" && obj.page >= 1 ? Math.floor(obj.page) : 1,
      positionSec: typeof obj.positionSec === "number" && Number.isFinite(obj.positionSec) ? Math.max(0, obj.positionSec) : 0,
      mode: normalizePlayMode(obj.mode),
      updatedAt: typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
      crateMemories: memories,
    };
  } catch {
    return null;
  }
}

function loadLocalPlaybackMemory(): PlaybackMemorySnapshot | null {
  try { return parsePlaybackMemory(localStorage.getItem(PLAYBACK_MEMORY_KEY)); } catch { return null; }
}

function mergePlaybackMemories(a: PlaybackMemorySnapshot | null, b: PlaybackMemorySnapshot | null): PlaybackMemorySnapshot | null {
  if (!a) return b;
  if (!b) return a;
  const primary = b.updatedAt > a.updatedAt ? b : a;
  const secondary = primary === b ? a : b;
  const mergedCrates: Record<string, CratePlaybackMemory> = { ...secondary.crateMemories };
  for (const [k, v] of Object.entries(primary.crateMemories)) {
    const prev = mergedCrates[k];
    if (!prev || v.updatedAt >= prev.updatedAt) mergedCrates[k] = v;
  }
  return { ...primary, crateMemories: mergedCrates };
}

function findTrackByMemory(tracks: TrackItem[], mem: { trackId: string; bvid: string; cid: number; page: number } | undefined): TrackItem | null {
  if (!mem) return null;
  const playable = tracks.filter((t) => !t.isInvalid);
  if (playable.length === 0) return null;
  return playable.find((t) => t.id === mem.trackId)
    ?? (mem.bvid ? playable.find((t) => t.bvid === mem.bvid && ((mem.cid > 0 && t.cid === mem.cid) || (t.page || 1) === (mem.page || 1))) : undefined)
    ?? (mem.bvid ? playable.find((t) => t.bvid === mem.bvid) : undefined)
    ?? null;
}

function upsertCrateMemory(
  memories: Record<string, CratePlaybackMemory>,
  crateId: string,
  track: TrackItem,
  positionSec: number
): Record<string, CratePlaybackMemory> {
  if (!crateId || !track?.id) return memories;
  const next: Record<string, CratePlaybackMemory> = {
    ...memories,
    [crateId]: {
      trackId: track.id,
      bvid: track.bvid,
      cid: track.cid ?? 0,
      page: track.page || 1,
      positionSec: Math.max(0, Number.isFinite(positionSec) ? Math.round(positionSec * 10) / 10 : 0),
      updatedAt: Date.now(),
    },
  };
  const entries = Object.entries(next);
  if (entries.length > 64) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    return Object.fromEntries(entries.slice(0, 64));
  }
  return next;
}

function persistMemorySnapshot(s: PlayerStoreState, immediate = false) {
  const now = Date.now();
  const memories = upsertCrateMemory(s.crateMemories, s.activeCrateId, s.currentTrack, s.positionSec);
  const payload: PlaybackMemorySnapshot = {
    activeCrateId: s.activeCrateId,
    currentTrackId: s.currentTrack.id,
    bvid: s.currentTrack.bvid,
    cid: s.currentTrack.cid ?? 0,
    page: s.currentTrack.page || 1,
    positionSec: Math.max(0, Number.isFinite(s.positionSec) ? Math.round(s.positionSec * 10) / 10 : 0),
    mode: s.mode,
    updatedAt: now,
    crateMemories: memories,
  };
  const json = JSON.stringify(payload);
  try { localStorage.setItem(PLAYBACK_MEMORY_KEY, json); } catch { /* ignore */ }
  lastMemoryTickAt = now;
  lastMemoryTickPos = s.positionSec;
  if (!isTauriRuntime()) return;
  if (immediate) {
    if (backendMemoryTimer) { clearTimeout(backendMemoryTimer); backendMemoryTimer = null; }
    void invokeCore("lib_save_playback_memory", { payload: json }).catch(() => {});
  } else {
    if (backendMemoryTimer) clearTimeout(backendMemoryTimer);
    backendMemoryTimer = setTimeout(() => {
      backendMemoryTimer = null;
      void invokeCore("lib_save_playback_memory", { payload: json }).catch(() => {});
    }, 650);
  }
}

function broadcastSnapshot(s: PlayerStoreState) {
  const payload: SyncStatePayload = {
    senderId: SENDER_ID, theme: s.theme, widgetSize: s.widgetSize, widgetAnchor: s.widgetAnchor,
    clickThrough: s.clickThrough, alwaysOnTop: s.alwaysOnTop, crateGlassBlur: s.crateGlassBlur,
    autoResumeOnStartup: s.autoResumeOnStartup,
    isPlaying: s.isPlaying, muted: s.muted, positionSec: s.positionSec, volume: s.volume, mode: s.mode,
    activeCrateId: s.activeCrateId, currentTrack: s.currentTrack, likedIds: s.likedIds,
    liveStreamActive: s.liveStreamActive, streamStatus: s.streamStatus,
    preferredQuality: s.preferredQuality, availableQualities: s.availableQualities, cratesVersion: s.cratesVersion,
    activeShuffleDeck: s.shuffleDecks[s.activeCrateId] ?? [],
  };
  try { channel?.postMessage(payload); } catch { /* ignore */ }
  void emitAppEvent("szx://state-sync", payload);
}

const initCrates = loadInitialDemoCrates();
const initMemory = loadLocalPlaybackMemory();
const initCrate = (!isTauriRuntime() && initMemory?.activeCrateId && initCrates.find((c) => c.id === initMemory.activeCrateId)) || initCrates[0];
const initTrack = (!isTauriRuntime() && initMemory && findTrackByMemory(initCrate.tracks, {
  trackId: initMemory.currentTrackId, bvid: initMemory.bvid, cid: initMemory.cid, page: initMemory.page,
})) || initCrate.tracks[0];
const initPos = !isTauriRuntime() && initMemory ? clampResumePosition(initMemory.positionSec, initTrack.durationSec) : 0;
const initTheme = loadPersistedTheme("szxmusic-theme", "dark");
const initVol = loadNum("szx_volume", 72, 0, 100);
const initQuality = loadNum("szx_preferred_quality", 0, 0, 99999);
const initBlur = loadNum("szx_crate_glass_blur", 8, 0, 24);
const initSize = loadStr<WidgetSize>("szx_widget_size", ["S", "M", "L"], "M");
const initAnchor = loadStr<WidgetAnchor>("szx_widget_anchor", ["top-right", "bottom-right", "top-left", "bottom-left"], "top-right");
const initMode: PlayMode = (() => {
  try { return normalizePlayMode(localStorage.getItem("szx_play_mode") ?? initMemory?.mode); } catch { return "shuffle"; }
})();
const initAutoResume: boolean = (() => {
  try { return localStorage.getItem("szx_auto_resume") !== "0"; } catch { return true; }
})();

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
    clickThrough: false, alwaysOnTop: false, autostart: false, autoResumeOnStartup: initAutoResume,
    registryStatus: null, registryBusy: false, crateGlassBlur: initBlur,
    searchQuery: "", librarySource: isTauriRuntime() ? "bili" : "demo",
    crates: initCrates, activeCrateId: initCrate.id, currentTrack: initTrack,
    isPlaying: false, positionSec: initPos, volume: initVol, muted: initVol === 0, prevVolume: initVol > 0 ? initVol : 72,
    mode: initMode, likedIds: [initTrack.id], pendingItems: getMockPending(),
    spectrum: makeInitialSpectrum(), levelL: 0.04, levelR: 0.04,
    liveStreamActive: false, streamStatus: "", streamLoading: false,
    preferredQuality: initQuality, availableQualities: [],
    biliUser: null, qrLogin: null, qrStatusText: "", syncing: false, syncProgress: null,
    lastSyncAt: 0, syncIntervalMin: 15, biliSearchResults: [], biliSearching: false,
    customRules: [], trackLyrics: null, lyricsLoading: false, cratesVersion: 1,
    playHistory: [], crateMemories: initMemory?.crateMemories ?? {}, shuffleDecks: {},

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
    setAutoResumeOnStartup: (enabled) => {
      savePref("szx_auto_resume", enabled ? "1" : "0");
      set({ autoResumeOnStartup: enabled });
      broadcastSnapshot(get());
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
    selectCrate: (activeCrateId) => {
      const st = get();
      const memories = upsertCrateMemory(st.crateMemories, st.activeCrateId, st.currentTrack, st.positionSec);
      set({ activeCrateId, crateMemories: memories });
      persistMemorySnapshot(get(), true);
      broadcastSnapshot(get());
    },

    selectAndResumeCrate: (crateId) => {
      const st = get();
      const target = st.crates.find((c) => c.id === crateId);
      if (!target) return;

      // Clicking the already-active crate: keep playing or resume from current position
      if (crateId === st.activeCrateId) {
        if (!st.isPlaying) {
          const curInCrate = target.tracks.find((t) => t.id === st.currentTrack.id && !t.isInvalid);
          if (curInCrate) {
            st.togglePlay();
          } else {
            const first = target.tracks.find((t) => !t.isInvalid) ?? target.tracks[0];
            if (first) st.playTrack(first, crateId);
          }
        }
        return;
      }

      // Save outgoing vinyl's track & timestamp before switching
      const nextMemories = upsertCrateMemory(st.crateMemories, st.activeCrateId, st.currentTrack, st.positionSec);
      const playable = target.tracks.filter((t) => !t.isInvalid);
      const candidates = playable.length > 0 ? playable : target.tracks;
      if (candidates.length === 0) {
        set({ activeCrateId: crateId, crateMemories: nextMemories });
        persistMemorySnapshot(get(), true);
        broadcastSnapshot(get());
        return;
      }

      const remembered = findTrackByMemory(candidates, nextMemories[crateId]);
      if (remembered) {
        const resumeSec = clampResumePosition(nextMemories[crateId].positionSec, remembered.durationSec);
        set({ crateMemories: nextMemories });
        get().playTrack(remembered, crateId, { startPositionSec: resumeSec });
        return;
      }

      // Brand-new vinyl with no prior memory: respect shuffle mode or start from track 1
      if (st.mode === "shuffle" && candidates.length > 1) {
        const { nextId, nextDeck } = pickNextShuffleTrack(candidates.map((t) => t.id), "", st.shuffleDecks[crateId] ?? []);
        const chosen = candidates.find((t) => t.id === nextId) ?? candidates[0];
        set((s) => ({ crateMemories: nextMemories, shuffleDecks: { ...s.shuffleDecks, [crateId]: nextDeck } }));
        get().playTrack(chosen, crateId, { startPositionSec: 0 });
      } else {
        set({ crateMemories: nextMemories });
        get().playTrack(candidates[0], crateId, { startPositionSec: 0 });
      }
    },

    shufflePlayCrate: (crateId) => {
      const st = get();
      const target = st.crates.find((c) => c.id === crateId);
      if (!target) return;
      const playable = target.tracks.filter((t) => !t.isInvalid);
      const candidates = playable.length > 0 ? playable : target.tracks;
      if (candidates.length === 0) {
        st.selectCrate(crateId);
        return;
      }
      const nextMemories = crateId !== st.activeCrateId
        ? upsertCrateMemory(st.crateMemories, st.activeCrateId, st.currentTrack, st.positionSec)
        : st.crateMemories;
      const avoidId = crateId === st.activeCrateId ? st.currentTrack.id : undefined;
      const order = createShuffledOrder(candidates.map((t) => t.id), avoidId);
      const firstId = order[0];
      const chosen = candidates.find((t) => t.id === firstId) ?? candidates[0];
      savePref("szx_play_mode", "shuffle");
      set((s) => ({
        mode: "shuffle",
        crateMemories: nextMemories,
        shuffleDecks: { ...s.shuffleDecks, [crateId]: order.slice(1) },
      }));
      get().playTrack(chosen, crateId, { startPositionSec: 0 });
    },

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

    playTrack: (track, crateId, opts) => {
      const prev = get();
      const targetCrateId = crateId ?? prev.activeCrateId;
      let memories = prev.crateMemories;
      if (targetCrateId !== prev.activeCrateId) {
        memories = upsertCrateMemory(memories, prev.activeCrateId, prev.currentTrack, prev.positionSec);
      }
      const startSec = clampResumePosition(opts?.startPositionSec ?? 0, track.durationSec);
      memories = upsertCrateMemory(memories, targetCrateId, track, startSec);

      const history = !opts?.skipHistory && prev.currentTrack.id !== track.id
        ? [...prev.playHistory.slice(-40), { track: prev.currentTrack, crateId: prev.activeCrateId }]
        : prev.playHistory;

      const prevDeck = prev.shuffleDecks[targetCrateId];
      const nextDecks = prevDeck
        ? { ...prev.shuffleDecks, [targetCrateId]: prevDeck.filter((id) => id !== track.id) }
        : prev.shuffleDecks;

      set({
        currentTrack: track, activeCrateId: targetCrateId,
        isPlaying: true, positionSec: startSec, liveStreamActive: false,
        playHistory: history, crateMemories: memories, shuffleDecks: nextDecks,
      });
      persistMemorySnapshot(get(), true);
      broadcastSnapshot(get());
      if (isTauriRuntime() && track.bvid.startsWith("BV")) {
        void get().playRealBiliStream(track.bvid, track.cid, undefined, track.id, true, startSec);
      }
    },

    selectLocalPage: (pageNo, cid, dur) => {
      const st = get();
      const cur = st.currentTrack;
      const pg = cur.pages?.find((p) => p.cid === cid || p.page === pageNo);
      const nextTrack: TrackItem = { ...cur, page: pageNo, cid, durationSec: dur > 0 ? dur : cur.durationSec, title: pg?.part || cur.title };
      const memories = upsertCrateMemory(st.crateMemories, st.activeCrateId, nextTrack, 0);
      set({ currentTrack: nextTrack, isPlaying: true, positionSec: 0, crateMemories: memories });
      persistMemorySnapshot(get(), true);
      broadcastSnapshot(get());
    },

    togglePlay: () => {
      const st = get();
      const next = !st.isPlaying;
      const resumeSec = clampResumePosition(st.positionSec, st.currentTrack.durationSec);
      const memories = upsertCrateMemory(st.crateMemories, st.activeCrateId, st.currentTrack, st.positionSec);
      set({ isPlaying: next, crateMemories: memories });
      if (st.liveStreamActive) {
        void invokeCore("player_set_paused", { paused: !next });
      } else if (next && isTauriRuntime() && st.currentTrack.bvid.startsWith("BV")) {
        void st.playRealBiliStream(st.currentTrack.bvid, st.currentTrack.cid, undefined, st.currentTrack.id, true, resumeSec);
      }
      persistMemorySnapshot(get(), true);
      broadcastSnapshot(get());
    },

    seek: (sec) => {
      const st = get();
      const clamped = Math.max(0, Math.min(st.currentTrack.durationSec, sec));
      const memories = upsertCrateMemory(st.crateMemories, st.activeCrateId, st.currentTrack, clamped);
      set({ positionSec: clamped, crateMemories: memories });
      if (st.liveStreamActive) void invokeCore("player_seek", { positionSec: clamped });
      persistMemorySnapshot(get(), false);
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
      const order: PlayMode[] = ["shuffle", "loop:all", "loop:one"];
      const st = get();
      const nextMode = order[(order.indexOf(st.mode) + 1) % order.length];
      savePref("szx_play_mode", nextMode);
      // Pre-populate upcoming shuffle deck when entering shuffle mode so widget queue updates immediately
      let nextDecks = st.shuffleDecks;
      if (nextMode === "shuffle") {
        const crate = st.crates.find((c) => c.id === st.activeCrateId);
        if (crate && crate.tracks.length > 1) {
          const playableIds = crate.tracks.filter((t) => !t.isInvalid).map((t) => t.id);
          const existing = st.shuffleDecks[crate.id] ?? [];
          if (existing.length === 0) {
            nextDecks = { ...st.shuffleDecks, [crate.id]: createShuffledOrder(playableIds.filter((id) => id !== st.currentTrack.id), st.currentTrack.id) };
          }
        }
      }
      set({ mode: nextMode, shuffleDecks: nextDecks });
      persistMemorySnapshot(get(), true);
      broadcastSnapshot(get());
    },

    stepTrack: (delta, opts) => {
      const st = get();
      const autoAdvance = Boolean(opts?.autoAdvance);

      // Single-track loop repeats current track cleanly on natural end (restarting stream if ended)
      if (st.mode === "loop:one" && delta === 1 && autoAdvance) {
        if (st.liveStreamActive) {
          get().seek(0);
        } else {
          get().playTrack(st.currentTrack, st.activeCrateId, { startPositionSec: 0, skipHistory: true });
        }
        return;
      }

      const crate = st.crates.find((c) => c.id === st.activeCrateId) ?? st.crates[0];
      const crateId = crate?.id ?? st.activeCrateId;
      const tracks = crate && crate.tracks.length > 0 ? crate.tracks : st.crates.flatMap((c) => c.tracks);
      if (tracks.length === 0) return;

      // Multi-P progression when pages aren't expanded into separate rows
      const cur = st.currentTrack;
      const sameBvRows = tracks.filter((t) => t.bvid === cur.bvid && !t.isInvalid);
      if (cur.pages && cur.pages.length > 1 && sameBvRows.length <= 1) {
        const curIdx = cur.pages.findIndex((p) => (cur.cid && p.cid === cur.cid) || p.page === (cur.page || 1));
        let nextIdx = (curIdx >= 0 ? curIdx : 0) + delta;
        if (st.mode === "shuffle" && delta === 1) {
          const otherIdxs = cur.pages.map((_, idx) => idx).filter((idx) => idx !== curIdx);
          if (otherIdxs.length > 0) nextIdx = otherIdxs[Math.floor(Math.random() * otherIdxs.length)];
        }
        if (nextIdx >= 0 && nextIdx < cur.pages.length) {
          const np = cur.pages[nextIdx];
          if (isTauriRuntime() && cur.bvid.startsWith("BV")) {
            void st.playRealBiliStream(cur.bvid, np.cid, undefined, cur.id, false, 0);
          } else {
            st.selectLocalPage(np.page, np.cid, np.duration);
          }
          return;
        }
      }

      // Shuffle mode Prev walks back cleanly through history without re-pushing popped entries
      if (st.mode === "shuffle" && delta === -1 && st.playHistory.length > 0) {
        const prevEntry = st.playHistory[st.playHistory.length - 1];
        set({ playHistory: st.playHistory.slice(0, -1) });
        get().playTrack(prevEntry.track, prevEntry.crateId, { startPositionSec: 0, skipHistory: true });
        return;
      }

      const playable = tracks.filter((t) => !t.isInvalid);
      const list = playable.length > 0 ? playable : tracks;

      // Strict per-vinyl Fisher-Yates shuffle (covers multi-P albums & 2-track vinyls too)
      if (st.mode === "shuffle" && delta === 1) {
        const { nextId, nextDeck } = pickNextShuffleTrack(
          list.map((t) => t.id),
          cur.id,
          st.shuffleDecks[crateId] ?? []
        );
        const nextTrack = list.find((t) => t.id === nextId) ?? list[0];
        set((s) => ({ shuffleDecks: { ...s.shuffleDecks, [crateId]: nextDeck } }));
        get().playTrack(nextTrack, crateId, { startPositionSec: 0 });
        return;
      }

      const curIdx = list.findIndex((t) => t.id === cur.id);
      const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
      get().playTrack(list[nextIdx], crateId, { startPositionSec: 0 });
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
      if (s.currentTrack.durationSec > 0 && nextPos >= s.currentTrack.durationSec) { get().stepTrack(1, { autoAdvance: true }); return; }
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
      const now = Date.now();
      if (now - lastMemoryTickAt >= 2500 && Math.abs(nextPos - lastMemoryTickPos) >= 1.5) {
        const cur = get();
        const memories = upsertCrateMemory(cur.crateMemories, cur.activeCrateId, cur.currentTrack, nextPos);
        set({ crateMemories: memories });
        persistMemorySnapshot(get(), false);
      }
    },

    applyLiveTelemetry: (p) => {
      set((s) => {
        const nextBpm = p.bpm && p.bpm > 0 ? p.bpm : s.currentTrack.bpm;
        const nextKey = p.musicalKey || s.currentTrack.musicalKey;
        const nextEnergy = p.energy && p.energy > 0 ? p.energy : s.currentTrack.energy;
        const changed = nextBpm !== s.currentTrack.bpm || nextKey !== s.currentTrack.musicalKey || nextEnergy !== s.currentTrack.energy;
        return {
          spectrum: Array.isArray(p.spectrum) && p.spectrum.length === 28 ? p.spectrum : s.spectrum,
          levelL: p.levelL, levelR: p.levelR, positionSec: p.positionSec,
          isPlaying: p.isPlaying, liveStreamActive: p.liveStreamActive,
          streamStatus: s.streamLoading ? s.streamStatus : "",
          ...(changed ? { currentTrack: { ...s.currentTrack, bpm: nextBpm, musicalKey: nextKey, energy: nextEnergy } } : {}),
        };
      });
      if (p.isPlaying && p.liveStreamActive) {
        const now = Date.now();
        if (now - lastMemoryTickAt >= 2500 && Math.abs(p.positionSec - lastMemoryTickPos) >= 1.5) {
          const cur = get();
          const memories = upsertCrateMemory(cur.crateMemories, cur.activeCrateId, cur.currentTrack, p.positionSec);
          set({ crateMemories: memories });
          persistMemorySnapshot(get(), false);
        }
      }
    },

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
      set((s) => {
        const nextActiveId = payload.activeCrateId ?? s.activeCrateId;
        const nextDecks = Array.isArray(payload.activeShuffleDeck)
          ? { ...s.shuffleDecks, [nextActiveId]: payload.activeShuffleDeck }
          : s.shuffleDecks;
        return {
          ...s,
          theme: payload.theme ?? s.theme,
          widgetSize: payload.widgetSize ?? s.widgetSize,
          widgetAnchor: payload.widgetAnchor ?? s.widgetAnchor,
          clickThrough: payload.clickThrough ?? s.clickThrough,
          alwaysOnTop: payload.alwaysOnTop ?? s.alwaysOnTop,
          crateGlassBlur: payload.crateGlassBlur ?? s.crateGlassBlur,
          autoResumeOnStartup: payload.autoResumeOnStartup ?? s.autoResumeOnStartup,
          isPlaying: payload.isPlaying ?? s.isPlaying,
          muted: payload.muted ?? s.muted,
          positionSec: payload.positionSec ?? s.positionSec,
          volume: payload.volume ?? s.volume,
          mode: payload.mode ? normalizePlayMode(payload.mode) : s.mode,
          activeCrateId: nextActiveId,
          currentTrack: payload.currentTrack ?? s.currentTrack,
          likedIds: payload.likedIds ?? s.likedIds,
          liveStreamActive: payload.liveStreamActive ?? s.liveStreamActive,
          streamStatus: payload.streamStatus ?? s.streamStatus,
          preferredQuality: payload.preferredQuality ?? s.preferredQuality,
          availableQualities: payload.availableQualities ?? s.availableQualities,
          cratesVersion: payload.cratesVersion ?? s.cratesVersion,
          shuffleDecks: nextDecks,
        };
      });
      if (needReloadCrates) void get().refreshLibrarySnapshot();
    },

    playRealBiliStream: async (bvid, cid, qualityOverride, trackId, overwriteCrate = true, startPositionSec = 0) => {
      if (!isTauriRuntime()) {
        set({ streamStatus: "", liveStreamActive: false });
        return null;
      }
      const reqId = ++streamReqSeq;
      const targetQ = qualityOverride !== undefined ? qualityOverride : get().preferredQuality;
      const startSec = Number.isFinite(startPositionSec) && startPositionSec > 0 ? startPositionSec : 0;
      set({ streamLoading: true, streamStatus: "加载中..." });
      try {
        const summary = await invokeCore<BiliPlaySummary>("player_play_bili_stream", {
          bvid,
          cid: cid && cid > 0 ? cid : null,
          preferredQuality: targetQ > 0 ? targetQ : null,
          startPositionSec: startSec > 0 ? startSec : null,
        });
        if (!summary || reqId !== streamReqSeq) return null;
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

        const effectivePos = clampResumePosition(startSec, liveTrack.durationSec);
        const memories = upsertCrateMemory(st.crateMemories, st.activeCrateId, liveTrack, effectivePos);
        set({
          crates: updatedCrates, currentTrack: liveTrack, isPlaying: true, positionSec: effectivePos,
          liveStreamActive: true, streamLoading: false, availableQualities: summary.available_qualities ?? [],
          streamStatus: "", crateMemories: memories,
        });
        persistMemorySnapshot(get(), true);
        broadcastSnapshot(get());
        return summary;
      } catch (err) {
        if (reqId !== streamReqSeq || String(err).includes("已切换到新曲目")) return null;
        set({ streamLoading: false, liveStreamActive: false, isPlaying: false, streamStatus: `播放失败: ${String(err)}` });
        return null;
      }
    },

    setPreferredQuality: (qualityId) => {
      savePref("szx_preferred_quality", String(qualityId));
      set({ preferredQuality: qualityId });
      const s = get();
      if (s.liveStreamActive && isTauriRuntime() && s.currentTrack.bvid.startsWith("BV")) {
        void s.playRealBiliStream(s.currentTrack.bvid, s.currentTrack.cid, qualityId, s.currentTrack.id, true, s.positionSec);
      } else {
        broadcastSnapshot(get());
      }
    },

    flushPlaybackMemory: () => {
      const s = get();
      const memories = upsertCrateMemory(s.crateMemories, s.activeCrateId, s.currentTrack, s.positionSec);
      set({ crateMemories: memories });
      persistMemorySnapshot(get(), true);
    },

    initBiliWorkspace: async (lightweight = false) => {
      document.documentElement.style.setProperty("--crate-glass-blur", `${get().crateGlassBlur}px`);

      const applyStartupResume = (memory: PlaybackMemorySnapshot | null) => {
        if (lightweight || startupResumeHandled) return;
        startupResumeHandled = true;
        if (!memory) return;
        const st = get();
        const mode = normalizePlayMode(memory.mode);
        const mergedMemories = { ...st.crateMemories, ...memory.crateMemories };
        let targetCrate = st.crates.find((c) => c.id === memory.activeCrateId);
        if (!targetCrate && memory.currentTrackId) {
          targetCrate = st.crates.find((c) => c.tracks.some((t) => t.id === memory.currentTrackId));
        }
        const targetTrack = targetCrate
          ? findTrackByMemory(targetCrate.tracks, {
              trackId: memory.currentTrackId, bvid: memory.bvid, cid: memory.cid, page: memory.page,
            }) ?? findTrackByMemory(targetCrate.tracks, mergedMemories[targetCrate.id])
          : null;

        set({ mode, crateMemories: mergedMemories });
        if (!targetCrate || !targetTrack) return;

        const resumeSec = clampResumePosition(memory.positionSec, targetTrack.durationSec);
        if (st.autoResumeOnStartup) {
          get().playTrack(targetTrack, targetCrate.id, { startPositionSec: resumeSec, skipHistory: true });
        } else {
          set({ activeCrateId: targetCrate.id, currentTrack: targetTrack, positionSec: resumeSec, isPlaying: false });
          broadcastSnapshot(get());
        }
      };

      if (!isTauriRuntime()) {
        applyStartupResume(loadLocalPlaybackMemory());
        return;
      }

      // Sync Acrylic window theme on startup so persisted light theme doesn't show dark Acrylic!
      void invokeCore("win_set_theme", { dark: get().theme === "dark" });
      void invokeCore("player_set_volume", { volume: get().volume / 100 });
      try {
        const [snap, rawMem] = await Promise.all([
          invokeCore<LibrarySnapshot>("lib_get_snapshot").catch(() => null),
          lightweight ? Promise.resolve(null) : invokeCore<string | null>("lib_get_playback_memory").catch(() => null),
        ]);
        if (snap && snap.crates.length > 0) get().applyLibrarySnapshot(snap);
        if (lightweight) return; // Widget skips duplicate network/rules/registry startup IPC!
        const mergedMem = mergePlaybackMemories(loadLocalPlaybackMemory(), parsePlaybackMemory(rawMem));
        applyStartupResume(mergedMem);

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
      const reqId = ++streamReqSeq;
      const prev = get();
      const memoriesBefore = upsertCrateMemory(prev.crateMemories, prev.activeCrateId, prev.currentTrack, prev.positionSec);
      set({ streamLoading: true, liveStreamActive: false, streamStatus: "加载中...", crateMemories: memoriesBefore });
      try {
        const res = await invokeCore<OnlinePlayResponse>("bili_play_online", {
          input, cid: cid && cid > 0 ? cid : null, preferredQuality: get().preferredQuality > 0 ? get().preferredQuality : null,
        });
        if (!res || reqId !== streamReqSeq) return;
        get().applyLibrarySnapshot(res.snapshot);
        void invokeCore("player_set_volume", { volume: get().volume / 100 });
        const t = res.track;
        const liveTrack: TrackItem = {
          ...t, pages: res.summary.pages?.length ? res.summary.pages : t.pages,
          durationSec: Math.max(1, Math.round(res.summary.duration_sec)),
          qualityLabel: res.summary.quality_label, coverUrl: res.summary.cover_url || t.coverUrl || getDefaultFallbackCover(),
          bpm: res.summary.bpm ?? t.bpm, musicalKey: res.summary.musical_key ?? t.musicalKey, energy: res.summary.energy ?? t.energy,
        };
        const memoriesAfter = upsertCrateMemory(get().crateMemories, "crate-online-picks", liveTrack, 0);
        set({
          currentTrack: liveTrack, activeCrateId: "crate-online-picks", isPlaying: true, positionSec: 0,
          liveStreamActive: true, streamLoading: false, availableQualities: res.summary.available_qualities ?? [],
          streamStatus: "", crateMemories: memoriesAfter,
        });
        persistMemorySnapshot(get(), true);
        broadcastSnapshot(get());
      } catch (err) {
        if (reqId !== streamReqSeq || String(err).includes("已切换到新曲目")) return;
        set({ streamLoading: false, liveStreamActive: false, streamStatus: `点播失败: ${String(err)}` });
      }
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
