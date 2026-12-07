import { useEffect } from "react";
import { usePlayerStore } from "./state/playerStore";

/** Global playback keyboard shortcuts bound ONCE (reads getState() — zero re-binds on positionSec ticks!). */
export function usePlaybackShortcuts(opts?: { ignoreInputs?: boolean; onEscape?: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (opts?.ignoreInputs) {
        const el = e.target as HTMLElement | null;
        if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) {
          if (e.key === "Escape") opts.onEscape?.();
          return;
        }
      }
      const s = usePlayerStore.getState();
      if (e.code === "Space") { e.preventDefault(); s.togglePlay(); }
      else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) s.stepTrack(1); else s.seek(s.positionSec + 5);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) s.stepTrack(-1); else s.seek(s.positionSec - 5);
      } else if (e.key === "ArrowUp") { e.preventDefault(); s.setVolume(s.volume + 5); }
      else if (e.key === "ArrowDown") { e.preventDefault(); s.setVolume(s.volume - 5); }
      else if (e.key === "m" || e.key === "M") { e.preventDefault(); s.toggleMute(); }
      else if (e.key === "l" || e.key === "L") { e.preventDefault(); s.toggleLike(); }
      else if (e.key === "s" || e.key === "S") { e.preventDefault(); s.cycleMode(); }
      else if (e.key === "Escape") { opts?.onEscape?.(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [opts?.ignoreInputs, opts?.onEscape]);
}
