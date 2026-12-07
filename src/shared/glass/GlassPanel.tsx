import { useRef, type CSSProperties, type MouseEvent, type ReactNode } from "react";

export interface GlassPanelProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  radius?: number;
  dense?: boolean;
  refractRim?: boolean;
  isDragging?: boolean;
}

/**
 * Multi-layer Liquid Glass panel with zero-re-render rAF pointer sheen (mutates CSS vars directly).
 */
export function GlassPanel({
  children,
  className = "",
  style,
  radius = 14,
  dense = false,
  refractRim = true,
  isDragging = false,
}: GlassPanelProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const rafId = useRef(0);

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = panelRef.current;
    if (!el || rafId.current) return;
    const { clientX, clientY } = e;
    rafId.current = requestAnimationFrame(() => {
      rafId.current = 0;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        el.style.setProperty("--mx", `${(((clientX - r.left) / r.width) * 100).toFixed(1)}%`);
        el.style.setProperty("--my", `${(((clientY - r.top) / r.height) * 100).toFixed(1)}%`);
        el.style.setProperty("--sheen-op", "0.65");
      }
    });
  };

  const handleMouseLeave = () => {
    panelRef.current?.style.setProperty("--sheen-op", "0.25");
  };

  const blur = isDragging ? "none" : "blur(16px) saturate(130%)";
  return (
    <div
      ref={panelRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`szx-glass ${className}`}
      style={{
        borderRadius: radius,
        background: dense ? "var(--glass-bg-dense)" : "var(--glass-bg)",
        backdropFilter: blur,
        WebkitBackdropFilter: blur,
        ...style,
      }}
    >
      {refractRim && !isDragging && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute", inset: 0, borderRadius: radius, pointerEvents: "none", zIndex: 1,
            border: "1px solid var(--glass-top-edge)",
            background: "linear-gradient(135deg, rgba(255,255,255,0.06), transparent 45%, var(--glass-rim) 100%)",
            opacity: 0.45,
          }}
        />
      )}
      <div aria-hidden="true" className="szx-glass-sheen" style={{ borderRadius: radius }} />
      <div className="szx-glass-body">{children}</div>
    </div>
  );
}
