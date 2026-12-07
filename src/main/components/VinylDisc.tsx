import { memo, type CSSProperties } from "react";

interface VinylDiscProps {
  coverUrl: string;
  size?: number;
  spinning?: boolean;
  rpmSec?: number;
  style?: CSSProperties;
}

export const VinylDisc = memo(function VinylDisc({ coverUrl, size = 188, spinning = false, rpmSec = 7.5, style }: VinylDiscProps) {
  const labelSize = Math.round(size * 0.42);
  const holeSize = Math.max(8, Math.round(size * 0.055));
  return (
    <div
      style={{
        width: size, height: size, borderRadius: "50%", position: "relative",
        display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
        background: `repeating-radial-gradient(circle at center, #111110 0px, #111110 2px, #1e1d1b 2.5px, #141413 4px)`,
        boxShadow: "0 14px 32px rgba(0,0,0,0.52), inset 0 0 0 1.5px rgba(255,248,240,0.14)",
        animation: `szx-spin ${rpmSec}s linear infinite`,
        animationPlayState: spinning ? "running" : "paused",
        ...style,
      }}
    >
      <div style={{
        position: "absolute", inset: 0, borderRadius: "50%", pointerEvents: "none",
        background: "conic-gradient(from 35deg, rgba(255,255,255,0.16) 0deg, transparent 42deg, transparent 150deg, rgba(255,255,255,0.12) 195deg, transparent 235deg, transparent 360deg)",
      }} />
      <div style={{
        width: labelSize, height: labelSize, borderRadius: "50%", overflow: "hidden",
        border: "2px solid var(--accent)", boxShadow: "0 0 0 2px rgba(0,0,0,0.45)", position: "relative", zIndex: 2,
      }}>
        <img src={coverUrl} alt="" referrerPolicy="no-referrer" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      </div>
      <div style={{
        position: "absolute", width: holeSize, height: holeSize, borderRadius: "50%",
        background: "var(--bg)", border: "1px solid rgba(255,255,255,0.28)", zIndex: 3,
      }} />
    </div>
  );
});
