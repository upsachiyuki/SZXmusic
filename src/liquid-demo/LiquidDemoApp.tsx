import { useEffect, useMemo, useState } from "react";
import { Droplets, Moon, Pause, Play, Sun, Volume2, VolumeX } from "lucide-react";
import { LiquidThemeStage, type LiquidThemeMode } from "@shared/liquid-theme";

const DEMO_THEME_KEY = "orlune-liquid-demo-theme";
const TRACKS = [
  { rank: "01", title: "Glasshouse", artist: "Mira Vale", bpm: "124 BPM · A minor", plays: "812,440", city: "Lisbon", color: "var(--d-ink-strong)", dur: "3:48" },
  { rank: "02", title: "Lowlight", artist: "Mira Vale, Joon Park", bpm: "118 BPM · F# minor", plays: "604,118", city: "Berlin", color: "var(--d-orange)", dur: "4:12" },
  { rank: "03", title: "Night Swim", artist: "Mira Vale", bpm: "102 BPM · D major", plays: "388,902", city: "Seoul", color: "var(--d-blue)", dur: "3:29" },
  { rank: "04", title: "Paper Moons", artist: "Mira Vale, Ines Ruiz", bpm: "96 BPM · C minor", plays: "241,665", city: "Mexico City", color: "var(--d-teal)", dur: "4:04" },
];
const COLS: Record<"7d" | "30d" | "90d", number[]> = {
  "7d": [2, 3, 5, 4, 6, 8, 7, 5, 4, 6, 7, 8, 6, 4, 5, 7, 9, 8],
  "30d": [3, 4, 5, 5, 6, 4, 3, 3, 4, 5, 6, 7, 8, 7, 6, 4, 4, 3],
  "90d": [4, 5, 6, 7, 6, 5, 4, 5, 6, 7, 7, 8, 9, 8, 7, 6, 5, 6],
};
const PALETTE = ["#F1F0ED", "#141319", "#060609", "#F4F2F8", "#E07A2E", "#2F6BFF", "#14A3A8"];

export function LiquidDemoApp() {
  const [theme, setTheme] = useState<LiquidThemeMode>(() => {
    try { const s = localStorage.getItem(DEMO_THEME_KEY); if (s === "light" || s === "dark") return s; } catch { /* ignore */ }
    return "light";
  });
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState("01");
  const [range, setRange] = useState<"7d" | "30d" | "90d">("30d");
  const [playing, setPlaying] = useState(true);
  const [durationMs, setDurationMs] = useState(1150);
  const [notes, setNotes] = useState("Lisbon & Berlin midnight premiere · lossless WAV master verified.");

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem(DEMO_THEME_KEY, theme); } catch { /* ignore */ }
  }, [theme]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? TRACKS.filter((t) => `${t.title} ${t.artist} ${t.city}`.toLowerCase().includes(q)) : TRACKS;
  }, [filter]);

  const kpi = range === "7d" ? "642K" : range === "90d" ? "6.91M" : "2.48M";

  return (
    <div className="orlune-stage">
      <LiquidThemeStage theme={theme} onThemeChange={setTheme} durationMs={durationMs} layoutMode="document" soundPersistKey="orlune-liquid-demo-sound">
        {(liquid) => {
          const ro = liquid.isRevealLayer;
          const tab = ro ? -1 : undefined;
          return (
            <div className="orlune-layer" data-theme={liquid.theme}>
              <header className="orlune-header">
                <div className="orlune-header-inner">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 16 }}>
                    <Droplets size={18} style={{ color: "var(--d-blue)" }} />
                    <span>orlune · Liquid Theme Reveal</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <a href="/" tabIndex={tab} className="orlune-chip" style={{ textDecoration: "none" }}>返回 SZXmusic</a>
                    <button
                      type="button" tabIndex={tab} data-testid={ro ? undefined : "theme-toggle-btn"}
                      className="orlune-theme-switch" aria-label="Toggle theme with liquid reveal"
                      onClick={(e) => !ro && liquid.toggleTheme(e)}
                    >
                      <span className={`orlune-theme-slot ${liquid.theme === "light" ? "is-knob" : ""}`}><Sun size={14} /></span>
                      <span className={`orlune-theme-slot ${liquid.theme === "dark" ? "is-knob" : ""}`}><Moon size={14} /></span>
                    </button>
                  </div>
                </div>
              </header>

              <main className="orlune-container">
                <section className="orlune-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <button
                      type="button" tabIndex={tab} data-testid={ro ? undefined : "sound-toggle-btn"}
                      className={`orlune-chip ${liquid.soundEnabled ? "is-active" : ""}`}
                      onClick={() => !ro && liquid.setSoundEnabled(!liquid.soundEnabled)}
                    >
                      {liquid.soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                      <span>{liquid.soundEnabled ? "液体音效：已开启" : "液体音效：默认关闭"}</span>
                    </button>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--d-ink-muted)" }}>
                      <span>音量 {Math.round(liquid.soundVolume * 100)}%</span>
                      <input type="range" min={0} max={100} value={Math.round(liquid.soundVolume * 100)} tabIndex={tab} onChange={(e) => !ro && liquid.setSoundVolume(Number(e.target.value) / 100)} />
                    </label>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--d-ink-muted)" }}>
                      <span>时长 {durationMs}ms</span>
                      <input type="range" min={600} max={2200} step={50} value={durationMs} tabIndex={tab} onChange={(e) => !ro && setDurationMs(Number(e.target.value))} />
                    </label>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {PALETTE.map((hex) => <span key={hex} title={hex} style={{ width: 18, height: 18, borderRadius: 6, background: hex, border: "1px solid var(--d-line)" }} />)}
                  </div>
                </section>

                <div className="orlune-grid">
                  <section className="orlune-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                      <div>
                        <div style={{ fontSize: 12, color: "var(--d-ink-muted)" }}>TOTAL STREAMS ({range})</div>
                        <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: "-0.03em" }}>{kpi}</div>
                      </div>
                      <div style={{ display: "flex", gap: 4 }}>
                        {(["7d", "30d", "90d"] as const).map((r) => (
                          <button key={r} type="button" tabIndex={tab} className={`orlune-chip ${range === r ? "is-active" : ""}`} onClick={() => !ro && setRange(r)}>{r}</button>
                        ))}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 90 }}>
                      {COLS[range].map((h, i) => <div key={i} className="orlune-bar" style={{ height: `${h * 10}%`, background: i % 3 === 0 ? "var(--d-orange)" : i % 2 === 0 ? "var(--d-blue)" : "var(--d-teal)" }} />)}
                    </div>
                  </section>

                  <section className="orlune-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>表单与滚动状态跨液体切换保持测试</div>
                    <input className="orlune-input" value={filter} readOnly={ro} tabIndex={tab} placeholder="筛选曲目（切换主题时保留输入）…" onChange={(e) => !ro && setFilter(e.target.value)} />
                    <textarea className="orlune-input" rows={2} value={notes} readOnly={ro} tabIndex={tab} onChange={(e) => !ro && setNotes(e.target.value)} />
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 12, color: "var(--d-ink-muted)" }}>当前选中 #{selected}</span>
                      <button type="button" tabIndex={tab} className="orlune-chip is-active" onClick={() => !ro && setPlaying((v) => !v)}>
                        {playing ? <Pause size={13} /> : <Play size={13} />}<span>{playing ? "暂停预览" : "播放预览"}</span>
                      </button>
                    </div>
                  </section>
                </div>

                <section className="orlune-card">
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>Top Tracks（支持滚动同步 `data-liquid-scroll`）</div>
                  <div data-liquid-scroll="demo-tracks" style={{ maxHeight: 220, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
                    {filtered.map((t) => (
                      <div key={t.rank} className={`orlune-track-row ${selected === t.rank ? "is-active" : ""}`} onClick={() => !ro && setSelected(t.rank)}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 13.5 }}><span style={{ color: t.color, marginRight: 8 }}>{t.rank}</span>{t.title}</div>
                          <div style={{ fontSize: 11.5, color: "var(--d-ink-muted)" }}>{t.artist} · {t.bpm} · {t.city}</div>
                        </div>
                        <div style={{ textAlign: "right", fontSize: 12 }}>
                          <div style={{ fontWeight: 700 }}>{t.plays}</div>
                          <div style={{ color: "var(--d-ink-muted)" }}>{t.dur}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </main>
            </div>
          );
        }}
      </LiquidThemeStage>
    </div>
  );
}
