import { memo, useEffect, useMemo, useRef, useState, type MouseEvent, type WheelEvent } from "react";
import { ChevronDown, ChevronUp, Pencil, Plus, Shuffle, Trash2 } from "lucide-react";
import type { CrateItem } from "@shared/ipc/tauriBridge";
import { VinylDisc } from "./VinylDisc";

interface VinylCrateProps {
  crates: CrateItem[];
  activeCrateId: string;
  isPlaying: boolean;
  onSelectCrate: (crate: CrateItem) => void;
  onShuffleCrate: (crate: CrateItem) => void;
  onCreateCrate: () => void;
  onRenameCrate: (crate: CrateItem) => void;
  onDeleteCrate: (crate: CrateItem) => void;
  onContextMenuCrate: (e: MouseEvent, crate: CrateItem) => void;
}

const COLS = 3;
const TIERS = 2;
const PER_PAGE = COLS * TIERS;
const DEPTH_VISIBLE = 3;

export const VinylCrate = memo(function VinylCrate({
  crates, activeCrateId, isPlaying, onSelectCrate, onShuffleCrate,
  onCreateCrate, onRenameCrate, onDeleteCrate, onContextMenuCrate,
}: VinylCrateProps) {
  const [pageOffset, setPageOffset] = useState(0);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const lastWheelAt = useRef(0);

  const totalPages = Math.max(1, Math.ceil(crates.length / PER_PAGE));
  const safePage = Math.min(pageOffset, Math.max(0, totalPages - 1));

  // Keep the active vinyl visible when restored on startup or switched externally
  useEffect(() => {
    const idx = crates.findIndex((c) => c.id === activeCrateId);
    if (idx < 0) return;
    const targetPage = Math.floor(idx / PER_PAGE);
    setPageOffset((prev) => (prev === targetPage ? prev : targetPage));
  }, [activeCrateId, crates]);

  // Build 2 stacked frosted-glass tiers (top tier: slots 0..2, bottom tier: slots 3..5 per page)
  const tiers = useMemo(() => {
    return Array.from({ length: TIERS }, (_, tierIdx) => {
      const cols: Array<Array<{ crate: CrateItem; depth: number }>> = [[], [], []];
      for (let d = 0; d < DEPTH_VISIBLE; d++) {
        const p = safePage + d;
        if (p >= totalPages) break;
        const base = p * PER_PAGE + tierIdx * COLS;
        for (let c = 0; c < COLS; c++) {
          const item = crates[base + c];
          if (item) cols[c].push({ crate: item, depth: d });
        }
      }
      const frontRow = [0, 1, 2].map((c) => cols[c].find((e) => e.depth === 0)?.crate ?? null);
      return { tierIdx, cols, frontRow };
    });
  }, [crates, safePage, totalPages]);

  const stepPage = (d: number) => setPageOffset((prev) => Math.max(0, Math.min(Math.max(0, totalPages - 1), prev + d)));
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (totalPages <= 1 || Math.abs(e.deltaY) < 12) return;
    const now = Date.now();
    if (now - lastWheelAt.current < 160) return;
    lastWheelAt.current = now;
    stepPage(e.deltaY > 0 ? 1 : -1);
  };

  return (
    <div className="szx-crate-stage" onWheel={onWheel}>
      <div className="szx-between szx-crate-toolbar">
        <span className="szx-muted szx-mono">{crates.length} 张黑胶</span>
        <div className="szx-row">
          <button type="button" className="szx-icon-btn" onClick={onCreateCrate} title="新建黑胶">
            <Plus size={14} /><span>新建黑胶</span>
          </button>
          {totalPages > 1 && (
            <>
              <button type="button" className="szx-icon-btn" style={{ width: 28, padding: 0 }} disabled={safePage <= 0} onClick={() => stepPage(-1)} title="上一页"><ChevronUp size={15} /></button>
              <span className="szx-mono szx-muted">{safePage + 1}/{totalPages}</span>
              <button type="button" className="szx-icon-btn" style={{ width: 28, padding: 0 }} disabled={safePage >= totalPages - 1} onClick={() => stepPage(1)} title="下一页"><ChevronDown size={15} /></button>
            </>
          )}
        </div>
      </div>

      <div className="szx-crate-tiers">
        {tiers.map(({ tierIdx, cols, frontRow }) => {
          const hasAnyCrate = cols.some((col) => col.length > 0);
          return (
            <div key={tierIdx} className="szx-crate-tier">
              {cols.map((col, colIdx) => (
                <div key={colIdx} className="szx-col-slot">
                  {col.length === 0 && !hasAnyCrate && colIdx === 1 ? (
                    <button
                      type="button"
                      className="szx-empty-slot-btn"
                      onClick={onCreateCrate}
                      title="新建黑胶"
                    >
                      <Plus size={18} />
                    </button>
                  ) : (
                    [...col].reverse().map(({ crate, depth }) => {
                      const isFront = depth === 0;
                      const isActive = crate.id === activeCrateId;
                      const isHover = hoveredId === crate.id;
                      const ty = -depth * 18 - (isHover ? (isFront ? 14 : 8) : 0);
                      const sc = 1 - depth * 0.055;
                      const rx = -depth * 2.5;
                      const op = Math.max(0.32, 1 - depth * 0.26);
                      const peekY = isHover ? "-24%" : isActive && isFront ? "-13%" : "0%";

                      return (
                        <div
                          key={crate.id}
                          className="szx-sleeve-card"
                          style={{
                            zIndex: 20 - depth * 4 + (isHover ? 2 : 0),
                            opacity: op,
                            transform: `translate3d(0, ${ty}px, 0) scale(${sc}) rotateX(${rx}deg)`,
                          }}
                          onMouseEnter={() => setHoveredId(crate.id)}
                          onMouseLeave={() => setHoveredId((prev) => (prev === crate.id ? null : prev))}
                          onClick={() => onSelectCrate(crate)}
                          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onContextMenuCrate(e, crate); }}
                        >
                          <div className="szx-sleeve-peek" style={{ transform: `translate3d(0, ${peekY}, 0)`, opacity: isHover || (isActive && isFront) ? 1 : 0 }}>
                            <VinylDisc coverUrl={crate.covers[0]} size="84%" spinning={isHover || (isActive && isPlaying)} rpmSec={isHover ? 4.5 : 7.5} />
                          </div>
                          <div className={`szx-sleeve-face ${isActive ? "is-active" : ""}`}>
                            {crate.covers.length >= 4 ? (
                              <div className="szx-sleeve-collage">
                                {crate.covers.slice(0, 4).map((cov, idx) => (
                                  <img key={idx} src={cov} alt="" referrerPolicy="no-referrer" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                                ))}
                              </div>
                            ) : (
                              <img src={crate.covers[0]} alt="" referrerPolicy="no-referrer" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                            )}
                            {!isFront && (
                              <div className="szx-sleeve-caption">
                                <span className="szx-ellipsis" style={{ fontSize: 10.5, fontWeight: 600 }}>{crate.title}</span>
                                <span className="szx-mono" style={{ fontSize: 9.5, opacity: 0.78 }}>{crate.tracks.length}</span>
                              </div>
                            )}
                            {isFront && isHover && (
                              <div className="szx-sleeve-actions">
                                <button type="button" className="szx-icon-btn" style={{ width: 24, height: 24, padding: 0 }} title="黑胶内随机播放"
                                  onClick={(e) => { e.stopPropagation(); onShuffleCrate(crate); }}><Shuffle size={11} /></button>
                                <button type="button" className="szx-icon-btn" style={{ width: 24, height: 24, padding: 0 }} title="重命名黑胶"
                                  onClick={(e) => { e.stopPropagation(); onRenameCrate(crate); }}><Pencil size={11} /></button>
                                <button type="button" className="szx-icon-btn" style={{ width: 24, height: 24, padding: 0, color: "var(--warn)" }} title="删除黑胶"
                                  onClick={(e) => { e.stopPropagation(); onDeleteCrate(crate); }}><Trash2 size={11} /></button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              ))}

              <div className="szx-crate-glass-front">
                <div className="szx-crate-dividers"><div /><div /><div /></div>
                <div className="szx-crate-signatures">
                  {frontRow.map((crate, i) => (
                    <div key={i} className={`szx-glass-sig-slot ${crate && crate.id === activeCrateId ? "is-active" : ""}`}>
                      {crate && (
                        <>
                          <div className="szx-glass-sig-title">{crate.title}</div>
                          <div className="szx-glass-sig-meta">
                            {crate.tracks.length} 首{crate.newCount ? ` · +${crate.newCount}` : ""}
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
