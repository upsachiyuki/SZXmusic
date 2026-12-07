import { memo, useMemo, useState, type MouseEvent, type WheelEvent } from "react";
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from "lucide-react";
import type { CrateItem } from "@shared/ipc/tauriBridge";
import { VinylDisc } from "./VinylDisc";

interface VinylCrateProps {
  crates: CrateItem[];
  activeCrateId: string;
  isPlaying: boolean;
  onSelectCrate: (crate: CrateItem) => void;
  onCreateCrate: () => void;
  onRenameCrate: (crate: CrateItem) => void;
  onDeleteCrate: (crate: CrateItem) => void;
  onContextMenuCrate: (e: MouseEvent, crate: CrateItem) => void;
}

const COLS = 3;
const DEPTH_VISIBLE = 4;

export const VinylCrate = memo(function VinylCrate({
  crates, activeCrateId, isPlaying, onSelectCrate, onCreateCrate, onRenameCrate, onDeleteCrate, onContextMenuCrate,
}: VinylCrateProps) {
  const [rowOffset, setRowOffset] = useState(0);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const totalRows = Math.max(1, Math.ceil(crates.length / COLS));
  const safeOffset = Math.min(rowOffset, Math.max(0, totalRows - 1));

  const columns = useMemo(() => {
    const out: Array<Array<{ crate: CrateItem; depth: number }>> = [[], [], []];
    for (let d = 0; d < DEPTH_VISIBLE; d++) {
      const r = safeOffset + d;
      if (r >= totalRows) break;
      for (let c = 0; c < COLS; c++) {
        const item = crates[r * COLS + c];
        if (item) out[c].push({ crate: item, depth: d });
      }
    }
    return out;
  }, [crates, safeOffset, totalRows]);

  const frontRow = [0, 1, 2].map((c) => columns[c].find((e) => e.depth === 0)?.crate ?? null);
  const stepRow = (d: number) => setRowOffset((prev) => Math.max(0, Math.min(Math.max(0, totalRows - 1), prev + d)));
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) < 12) return;
    stepRow(e.deltaY > 0 ? 1 : -1);
  };

  return (
    <div className="szx-crate-stage" onWheel={onWheel}>
      <div className="szx-between">
        <div>
          <div className="szx-serif" style={{ fontSize: 18, fontWeight: 700, letterSpacing: "0.02em" }}>磨砂玻璃唱片箱</div>
          <div className="szx-muted szx-mono">{crates.length} 张黑胶 · 滚轮翻找前排/后排 · 右键管理</div>
        </div>
        <div className="szx-row">
          <button type="button" className="szx-icon-btn" onClick={onCreateCrate} title="新建黑胶唱片箱">
            <Plus size={14} /><span>新建黑胶</span>
          </button>
          {totalRows > 1 && (
            <>
              <button type="button" className="szx-icon-btn" disabled={safeOffset <= 0} onClick={() => stepRow(-1)} title="上一排"><ChevronUp size={15} /></button>
              <span className="szx-mono szx-muted">{safeOffset + 1}/{totalRows}</span>
              <button type="button" className="szx-icon-btn" disabled={safeOffset >= totalRows - 1} onClick={() => stepRow(1)} title="下一排"><ChevronDown size={15} /></button>
            </>
          )}
        </div>
      </div>

      <div className="szx-crate-box">
        {columns.map((col, colIdx) => (
          <div key={colIdx} className="szx-col-slot">
            {[...col].reverse().map(({ crate, depth }) => {
              const isFront = depth === 0;
              const isActive = crate.id === activeCrateId;
              const isHover = hoveredId === crate.id;
              const ty = -depth * 32 - (isHover ? (isFront ? 22 : 12) : 0);
              const sc = 1 - depth * 0.055;
              const rx = -depth * 3;
              const op = Math.max(0.28, 1 - depth * 0.22);
              const peekY = isHover ? -44 : isActive && isFront ? -20 : 0;

              return (
                <div
                  key={crate.id}
                  className="szx-sleeve-card"
                  style={{ zIndex: 20 - depth * 4 + (isHover ? 2 : 0), opacity: op, transform: `translate3d(0, ${ty}px, 0) scale(${sc}) rotateX(${rx}deg)` }}
                  onMouseEnter={() => setHoveredId(crate.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === crate.id ? null : prev))}
                  onClick={() => onSelectCrate(crate)}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onContextMenuCrate(e, crate); }}
                >
                  <div className="szx-sleeve-peek" style={{ transform: `translate3d(0, ${peekY}px, 0)`, opacity: isHover || (isActive && isFront) ? 1 : 0 }}>
                    <VinylDisc coverUrl={crate.covers[0]} size={156} spinning={isHover || (isActive && isPlaying)} rpmSec={isHover ? 4.5 : 7.5} />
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
                        <span className="szx-ellipsis" style={{ fontSize: 11, fontWeight: 600 }}>{crate.title}</span>
                        <span className="szx-mono" style={{ fontSize: 10, opacity: 0.78 }}>{crate.tracks.length}</span>
                      </div>
                    )}
                    {isFront && isHover && (
                      <div style={{ position: "absolute", top: 6, right: 6, display: "flex", gap: 4, zIndex: 6 }}>
                        <button type="button" className="szx-icon-btn" style={{ width: 24, height: 24, padding: 0 }} title="重命名黑胶"
                          onClick={(e) => { e.stopPropagation(); onRenameCrate(crate); }}><Pencil size={11} /></button>
                        <button type="button" className="szx-icon-btn" style={{ width: 24, height: 24, padding: 0, color: "var(--warn)" }} title="删除黑胶"
                          onClick={(e) => { e.stopPropagation(); onDeleteCrate(crate); }}><Trash2 size={11} /></button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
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

      <div className="szx-between szx-muted szx-mono" style={{ fontSize: 10.5 }}>
        <span>A-Z 索引 · 悬停抽碟 · 点击开播</span>
        <span>磨砂玻璃强度可在设置实时调节</span>
      </div>
    </div>
  );
});
