import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { computeLiquidClipPath } from "./liquidPath";
import { sharedLiquidSound } from "./liquidAudio";
import { DEFAULT_SOUND_STORAGE_KEY, loadPersistedSoundPrefs, prefersReducedMotion, savePersistedSoundPrefs, supportsSvgClipPath } from "./themePersistence";
import type { LiquidDirection, LiquidOrigin, LiquidThemeContextValue, LiquidThemeMode, LiquidThemeStageProps } from "./types";

const LiquidThemeContext = createContext<LiquidThemeContextValue | null>(null);

export function useLiquidTheme(): LiquidThemeContextValue {
  const ctx = useContext(LiquidThemeContext);
  if (!ctx) throw new Error("useLiquidTheme must be used inside <LiquidThemeStage>");
  return ctx;
}

function getOriginFromTrigger(trigger?: MouseEvent<HTMLElement> | HTMLElement | null): LiquidOrigin {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const fallback: LiquidOrigin = { x: vw - 64, y: 42, width: 32, height: 32 };
  if (!trigger || typeof window === "undefined") return fallback;
  const el = "currentTarget" in trigger ? (trigger.currentTarget as HTMLElement | null) : trigger;
  if (!el || typeof el.getBoundingClientRect !== "function") return fallback;
  const r = el.getBoundingClientRect();
  return r.width === 0 && r.height === 0 ? fallback : { x: r.left + r.width / 2, y: r.bottom - 2, width: r.width, height: r.height };
}

export function LiquidThemeStage({
  theme, onThemeChange, durationMs = 1150, soundAdapter = sharedLiquidSound,
  soundEnabled: ctrlEnabled, onSoundEnabledChange, soundVolume: ctrlVolume, onSoundVolumeChange,
  soundPersistKey = DEFAULT_SOUND_STORAGE_KEY, layoutMode = "fixed-app", layerClassName = "", children,
}: LiquidThemeStageProps) {
  const clipId = `szx-liquid-clip-${useId().replace(/:/g, "")}`;
  const [initSound] = useState(() => loadPersistedSoundPrefs(soundPersistKey));
  const [uEnabled, setUEnabled] = useState(initSound.enabled);
  const [uVolume, setUVolume] = useState(initSound.volume);
  const soundEnabled = ctrlEnabled ?? uEnabled;
  const soundVolume = ctrlVolume ?? uVolume;
  const [revealTarget, setRevealTarget] = useState<LiquidThemeMode | null>(null);

  const themeRef = useRef(theme); themeRef.current = theme;
  const soundOnRef = useRef(soundEnabled); soundOnRef.current = soundEnabled;
  const soundVolRef = useRef(soundVolume); soundVolRef.current = soundVolume;
  const adapterRef = useRef(soundAdapter); adapterRef.current = soundAdapter;

  const baseRef = useRef<HTMLDivElement | null>(null);
  const revRef = useRef<HTMLDivElement | null>(null);
  const pathRef = useRef<SVGPathElement | null>(null);
  const scrollPairsRef = useRef<Array<[HTMLElement, HTMLElement]>>([]);
  const rafRef = useRef<number | null>(null);
  const animRef = useRef<{ active: boolean; startTime: number; duration: number; origin: LiquidOrigin; triggerEl: HTMLElement | null; vw: number; vh: number; direction: LiquidDirection; targetTheme: LiquidThemeMode } | null>(null);

  const setSoundEnabled = useCallback((next: boolean) => {
    if (ctrlEnabled === undefined) setUEnabled(next);
    onSoundEnabledChange?.(next);
    savePersistedSoundPrefs({ enabled: next, volume: soundVolRef.current }, soundPersistKey);
    if (!next) adapterRef.current?.abort();
  }, [ctrlEnabled, onSoundEnabledChange, soundPersistKey]);

  const setSoundVolume = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(1, next));
    if (ctrlVolume === undefined) setUVolume(clamped);
    onSoundVolumeChange?.(clamped);
    savePersistedSoundPrefs({ enabled: soundOnRef.current, volume: clamped }, soundPersistKey);
    adapterRef.current?.setVolume?.(clamped);
  }, [ctrlVolume, onSoundVolumeChange, soundPersistKey]);

  const cancelAnim = useCallback((abortSound: boolean) => {
    if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    animRef.current = null;
    if (abortSound) adapterRef.current?.abort();
  }, []);

  const commitNow = useCallback((nextTheme: LiquidThemeMode, natural: boolean) => {
    cancelAnim(!natural);
    if (natural && soundOnRef.current && soundVolRef.current > 0.005) {
      adapterRef.current?.complete(nextTheme === "dark" ? "to-dark" : "to-light");
    }
    onThemeChange(nextTheme);
    setRevealTarget(null);
  }, [cancelAnim, onThemeChange]);

  const syncScrolls = useCallback(() => {
    const base = baseRef.current, rev = revRef.current;
    if (!base || !rev) return;
    if (layoutMode === "document") { rev.scrollTop = window.scrollY; rev.scrollLeft = window.scrollX; }
    else { rev.scrollTop = base.scrollTop; rev.scrollLeft = base.scrollLeft; }
    for (const [b, r] of scrollPairsRef.current) { r.scrollTop = b.scrollTop; r.scrollLeft = b.scrollLeft; }
  }, [layoutMode]);

  useLayoutEffect(() => {
    const base = baseRef.current, rev = revRef.current;
    if (!revealTarget || !base || !rev) { scrollPairsRef.current = []; return; }
    (rev as HTMLElement & { inert: boolean }).inert = true;
    if (layoutMode === "document") {
      rev.style.width = `${document.documentElement.clientWidth}px`;
      rev.style.height = `${document.documentElement.clientHeight}px`;
    }
    // Cache [data-liquid-scroll] pairs ONCE on reveal mount (eliminates per-scroll querySelectorAll!)
    const bList = base.querySelectorAll<HTMLElement>("[data-liquid-scroll]");
    const rList = rev.querySelectorAll<HTMLElement>("[data-liquid-scroll]");
    const pairs: Array<[HTMLElement, HTMLElement]> = [];
    for (let i = 0; i < Math.min(bList.length, rList.length); i++) pairs.push([bList[i], rList[i]]);
    scrollPairsRef.current = pairs;
    syncScrolls();
  }, [layoutMode, revealTarget, syncScrolls]);

  useEffect(() => {
    if (!revealTarget) return;
    const onResize = () => {
      const st = animRef.current; if (!st) return;
      st.vw = document.documentElement.clientWidth || window.innerWidth;
      st.vh = document.documentElement.clientHeight || window.innerHeight;
      if (st.triggerEl?.isConnected) st.origin = getOriginFromTrigger(st.triggerEl);
      if (revRef.current && layoutMode === "document") { revRef.current.style.width = `${st.vw}px`; revRef.current.style.height = `${st.vh}px`; }
    };
    const onScroll = () => {
      syncScrolls();
      const st = animRef.current;
      if (st?.triggerEl?.isConnected) st.origin = getOriginFromTrigger(st.triggerEl);
    };
    const onVis = () => { if (document.hidden && animRef.current) commitNow(animRef.current.targetTheme, false); };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [commitNow, layoutMode, revealTarget, syncScrolls]);

  useEffect(() => () => cancelAnim(true), [cancelAnim]);

  const setThemeAnimated = useCallback((nextTheme: LiquidThemeMode, trigger?: MouseEvent<HTMLElement> | HTMLElement | null) => {
    if (nextTheme === themeRef.current && !animRef.current) return;
    const direction: LiquidDirection = nextTheme === "dark" ? "to-dark" : "to-light";
    if (animRef.current) {
      const prevTarget = animRef.current.targetTheme;
      cancelAnim(true);
      if (prevTarget !== nextTheme) { onThemeChange(prevTarget); themeRef.current = prevTarget; }
    }
    if (prefersReducedMotion() || !supportsSvgClipPath()) {
      if (soundOnRef.current && soundVolRef.current > 0.005) adapterRef.current?.playReducedCue?.(direction, soundVolRef.current);
      onThemeChange(nextTheme);
      setRevealTarget(null);
      return;
    }
    const triggerEl = trigger && "currentTarget" in trigger ? (trigger.currentTarget as HTMLElement | null) : trigger ?? null;
    const origin = getOriginFromTrigger(trigger);
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    pathRef.current?.setAttribute("d", computeLiquidClipPath({ progress: 0, vw, vh, origin }).pathD);
    if (soundOnRef.current && soundVolRef.current > 0.005) adapterRef.current?.start(direction, soundVolRef.current);

    animRef.current = { active: true, startTime: performance.now(), duration: Math.max(300, durationMs), origin, triggerEl, vw, vh, direction, targetTheme: nextTheme };
    setRevealTarget(nextTheme);

    const step = (now: number) => {
      const cur = animRef.current;
      if (!cur?.active) return;
      const progress = Math.min(1, Math.max(0, (now - cur.startTime) / cur.duration));
      const frame = computeLiquidClipPath({ progress, vw: cur.vw, vh: cur.vh, origin: cur.origin });
      pathRef.current?.setAttribute("d", frame.pathD);
      if (soundOnRef.current && soundVolRef.current > 0.005) adapterRef.current?.onProgress(progress, frame.stage, cur.direction);
      if (progress < 1) rafRef.current = requestAnimationFrame(step);
      else { rafRef.current = null; animRef.current = null; commitNow(cur.targetTheme, true); }
    };
    rafRef.current = requestAnimationFrame(step);
  }, [cancelAnim, commitNow, durationMs, onThemeChange]);

  const toggleTheme = useCallback((trigger?: MouseEvent<HTMLElement> | HTMLElement | null) => {
    const cur = animRef.current?.targetTheme ?? themeRef.current;
    setThemeAnimated(cur === "dark" ? "light" : "dark", trigger);
  }, [setThemeAnimated]);

  const previewSound = useCallback((dir?: LiquidDirection) => {
    adapterRef.current?.preview?.(dir ?? (themeRef.current === "dark" ? "to-light" : "to-dark"), Math.max(0.15, soundVolRef.current));
  }, []);

  const baseCtx = useMemo<LiquidThemeContextValue>(() => ({
    theme, isTransitioning: revealTarget !== null, isRevealLayer: false, direction: theme === "dark" ? "to-light" : "to-dark",
    soundEnabled, soundVolume, toggleTheme, setThemeAnimated, setSoundEnabled, setSoundVolume, previewSound,
  }), [previewSound, revealTarget, setSoundEnabled, setSoundVolume, setThemeAnimated, soundEnabled, soundVolume, theme, toggleTheme]);

  const revealCtx = useMemo<LiquidThemeContextValue>(() => ({ ...baseCtx, theme: revealTarget ?? theme, isRevealLayer: true }), [baseCtx, revealTarget, theme]);
  const layerStyle = layoutMode === "document" ? { width: "100%", minHeight: "100%" } : { width: "100%", height: "100%", overflow: "hidden" as const };

  return (
    <LiquidThemeContext.Provider value={baseCtx}>
      <svg aria-hidden="true" width="0" height="0" style={{ position: "fixed", top: 0, left: 0, pointerEvents: "none", zIndex: -1 }}>
        <defs><clipPath id={clipId} clipPathUnits="userSpaceOnUse"><path ref={pathRef} d="" /></clipPath></defs>
      </svg>
      <div ref={baseRef} data-theme={theme} className={`szx-lt-base ${layerClassName}`} style={layerStyle}>{children(baseCtx)}</div>
      {revealTarget && (
        <LiquidThemeContext.Provider value={revealCtx}>
          <div
            ref={revRef} data-theme={revealTarget} aria-hidden="true" className={`szx-lt-reveal ${layerClassName}`}
            style={{
              position: "fixed", top: 0, left: 0, width: "100vw", height: "100vh",
              overflow: layoutMode === "document" ? "auto" : "hidden", scrollbarWidth: "none",
              pointerEvents: "none", userSelect: "none", zIndex: 9999,
              clipPath: `url(#${clipId})`, WebkitClipPath: `url(#${clipId})`, willChange: "clip-path",
            }}
          >
            {children(revealCtx)}
          </div>
        </LiquidThemeContext.Provider>
      )}
    </LiquidThemeContext.Provider>
  );
}
