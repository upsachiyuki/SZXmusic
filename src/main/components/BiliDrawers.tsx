import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, LogOut, Play, Plus, RefreshCw, Search, Sparkles, Trash2, Wand2, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { GlassPanel } from "@shared/glass/GlassPanel";
import { usePlayerStore } from "@shared/state/playerStore";
import { formatTime } from "@shared/utils";
import type { ParsedTrackPreview } from "@shared/ipc/tauriBridge";

const REGEX_PRESETS = [
  { label: "歌手《歌名》", pattern: "(?P<artist>[^《]*)《(?P<title>[^》]+)》", desc: "书名号提取歌名与歌手" },
  { label: "【歌手】歌名", pattern: "^【(?P<artist>[^】]{1,24})】\\s*(?P<title>.+)$", desc: "方括号歌手前置" },
  { label: "歌手 - 歌名", pattern: "^(?P<artist>[^\\d|-][^|-]{0,24}?)\\s*[-–—]\\s*(?P<title>.+)$", desc: "连字符分隔" },
  { label: "前缀｜歌名", pattern: "^.{2,18}?[丨|｜]\\s*(?P<title>.+?)\\s*$", desc: "竖线右侧提取歌名" },
];

export function AccountSyncDrawer({ onClose, isRevealLayer }: { onClose: () => void; isRevealLayer?: boolean }) {
  const {
    biliUser, qrLogin, qrStatusText, syncing, syncProgress, lastSyncAt, syncIntervalMin, librarySource,
    startQrLogin, pollQrLogin, logoutBili, syncFavoritesNow, setSyncIntervalMin, switchLibrarySource,
  } = usePlayerStore(useShallow((s) => ({
    biliUser: s.biliUser, qrLogin: s.qrLogin, qrStatusText: s.qrStatusText, syncing: s.syncing,
    syncProgress: s.syncProgress, lastSyncAt: s.lastSyncAt, syncIntervalMin: s.syncIntervalMin,
    librarySource: s.librarySource, startQrLogin: s.startQrLogin, pollQrLogin: s.pollQrLogin,
    logoutBili: s.logoutBili, syncFavoritesNow: s.syncFavoritesNow,
    setSyncIntervalMin: s.setSyncIntervalMin, switchLibrarySource: s.switchLibrarySource,
  })));

  const pollingRef = useRef(false);

  useEffect(() => {
    if (isRevealLayer || biliUser?.is_login || qrLogin) return;
    void startQrLogin();
  }, [biliUser?.is_login, isRevealLayer, qrLogin, startQrLogin]);

  useEffect(() => {
    if (isRevealLayer || !qrLogin || biliUser?.is_login) return;
    const id = window.setInterval(async () => {
      if (pollingRef.current) return; // In-flight guard prevents stacked poll calls
      pollingRef.current = true;
      try { await pollQrLogin(); } finally { pollingRef.current = false; }
    }, 1500);
    return () => window.clearInterval(id);
  }, [biliUser?.is_login, isRevealLayer, pollQrLogin, qrLogin]);

  return (
    <div className="szx-drawer-wrap" style={{ width: 348 }}>
      <GlassPanel dense radius={14} style={{ width: "100%", height: "100%" }}>
        <div className="szx-drawer-head">
          <strong>B 站账号与收藏同步</strong>
          <button type="button" className="szx-icon-btn" style={{ width: 28, height: 28, padding: 0 }} onClick={onClose}><X size={14} /></button>
        </div>
        <div className="szx-drawer-body" data-liquid-scroll="drawer-account">
          {biliUser?.is_login ? (
            <div className="szx-card">
              <div className="szx-between">
                <div className="szx-row">
                  {biliUser.face && <img src={biliUser.face} alt="" referrerPolicy="no-referrer" style={{ width: 40, height: 40, borderRadius: "50%" }} />}
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{biliUser.uname}</div>
                    <div className="szx-muted szx-mono">MID {biliUser.mid} · {biliUser.vip_label}</div>
                  </div>
                </div>
                <button type="button" className="szx-btn szx-btn-sm" onClick={() => void logoutBili()}><LogOut size={12} />退出</button>
              </div>
              <div className="szx-muted">凭据已通过 Windows DPAPI 本地加密，不向 B 站上报播放历史。</div>
            </div>
          ) : (
            <div className="szx-card" style={{ alignItems: "center", textAlign: "center" }}>
              {qrLogin?.svg ? (
                <div style={{ width: 176, height: 176, padding: 8, borderRadius: 10, background: "#faf9f5" }} dangerouslySetInnerHTML={{ __html: qrLogin.svg }} />
              ) : (
                <div className="szx-muted" style={{ padding: 24 }}>点击刷新生成登录二维码</div>
              )}
              <div className="szx-muted">{qrStatusText || "请使用 B 站手机 App 扫码"}</div>
              <button type="button" className="szx-btn szx-btn-sm" onClick={() => void startQrLogin()}><RefreshCw size={12} />刷新二维码</button>
            </div>
          )}

          <div className="szx-card">
            <div className="szx-between">
              <strong style={{ fontSize: 12.5 }}>收藏夹增量同步</strong>
              <span className="szx-muted szx-mono">{lastSyncAt ? new Date(lastSyncAt * 1000).toLocaleTimeString() : "尚未同步"}</span>
            </div>
            {syncProgress && (
              <div className="szx-col" style={{ gap: 4 }}>
                <div className="szx-between szx-muted szx-mono">
                  <span className="szx-ellipsis">{syncProgress.folderTitle}</span>
                  <span>{syncProgress.current}/{syncProgress.total}</span>
                </div>
                <div style={{ height: 4, borderRadius: 2, background: "var(--line)", overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${Math.min(100, (syncProgress.current / Math.max(1, syncProgress.total)) * 100)}%`, background: "var(--accent)" }} />
                </div>
              </div>
            )}
            <div className="szx-row">
              <button type="button" className="szx-btn szx-btn-accent" style={{ flex: 1 }} disabled={syncing} onClick={() => void syncFavoritesNow(false)}>
                <RefreshCw size={13} />{syncing ? "同步中..." : "增量同步"}
              </button>
              <button type="button" className="szx-btn" disabled={syncing} onClick={() => void syncFavoritesNow(true)}>全量重建</button>
            </div>
            <div className="szx-between">
              <span className="szx-muted">自动同步间隔</span>
              <select className="szx-select szx-mono" style={{ width: 110 }} value={syncIntervalMin} onChange={(e) => void setSyncIntervalMin(Number(e.target.value))}>
                {[0, 5, 15, 30, 60].map((m) => <option key={m} value={m}>{m === 0 ? "关闭" : `每 ${m} 分钟`}</option>)}
              </select>
            </div>
          </div>

          <div className="szx-card">
            <strong style={{ fontSize: 12.5 }}>曲库数据源</strong>
            <div className="szx-row">
              {(["bili", "demo"] as const).map((src) => (
                <button key={src} type="button" className={`szx-btn ${librarySource === src ? "szx-btn-accent" : ""}`} style={{ flex: 1 }} onClick={() => switchLibrarySource(src)}>
                  {src === "bili" ? "B 站本地库 (SQLite)" : "本地演示唱片箱"}
                </button>
              ))}
            </div>
          </div>
        </div>
      </GlassPanel>
    </div>
  );
}

export function SearchResultsDrawer({ initialQuery, onClose, isRevealLayer }: { initialQuery: string; onClose: () => void; isRevealLayer?: boolean }) {
  const { results, searching, searchBiliOnline, playOnlineBili, fetchRelatedCrate } = usePlayerStore(useShallow((s) => ({
    results: s.biliSearchResults, searching: s.biliSearching,
    searchBiliOnline: s.searchBiliOnline, playOnlineBili: s.playOnlineBili, fetchRelatedCrate: s.fetchRelatedCrate,
  })));
  const [kw, setKw] = useState(initialQuery);
  useEffect(() => { setKw(initialQuery); }, [initialQuery]);

  const submit = () => {
    const q = kw.trim();
    if (!q) return;
    if (/BV[0-9A-Za-z]{10}/.test(q)) void playOnlineBili(q);
    else void searchBiliOnline(q);
  };

  return (
    <div className="szx-drawer-wrap" style={{ width: 392 }}>
      <GlassPanel dense radius={14} style={{ width: "100%", height: "100%" }}>
        <div className="szx-drawer-head">
          <strong>搜索 B 站音源 / BV 点播</strong>
          <button type="button" className="szx-icon-btn" style={{ width: 28, height: 28, padding: 0 }} onClick={onClose}><X size={14} /></button>
        </div>
        <div className="szx-drawer-body" data-liquid-scroll="drawer-search">
          <div className="szx-row">
            <input
              className="szx-input" value={kw} placeholder="歌名 / 歌手 / BV号 / B站链接..."
              readOnly={isRevealLayer} tabIndex={isRevealLayer ? -1 : undefined}
              onChange={(e) => setKw(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
            <button type="button" className="szx-btn szx-btn-accent" disabled={searching} onClick={submit}>
              <Search size={13} />{searching ? "..." : "搜索"}
            </button>
          </div>
          {results.length === 0 ? (
            <div className="szx-muted" style={{ textAlign: "center", padding: 24 }}>输入关键词搜索 B 站视频，或直接粘贴 BV 号即时拉流点播。</div>
          ) : results.map(({ video, parsed }) => (
            <div key={video.bvid} className="szx-card" style={{ gap: 6 }}>
              <div className="szx-row" style={{ alignItems: "flex-start" }}>
                {video.pic && <img src={video.pic} alt="" referrerPolicy="no-referrer" style={{ width: 56, height: 42, borderRadius: 6, objectFit: "cover", flexShrink: 0 }} />}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="szx-ellipsis" style={{ fontWeight: 600, fontSize: 12.5 }}>{parsed.title}</div>
                  <div className="szx-ellipsis szx-muted szx-mono">{parsed.artist_display} · {formatTime(video.duration_sec)} · {parsed.version}</div>
                  <div className="szx-ellipsis szx-muted" style={{ fontSize: 10.5 }}>{video.title}</div>
                </div>
              </div>
              <div className="szx-between">
                <span className="szx-muted szx-mono" style={{ fontSize: 10 }}>{video.bvid} · 置信 {Math.round(parsed.confidence * 100)}%</span>
                <div className="szx-row" style={{ gap: 5 }}>
                  <button type="button" className="szx-btn szx-btn-sm" onClick={() => void fetchRelatedCrate(video.bvid, parsed.title)}><Sparkles size={11} />相似箱</button>
                  <button type="button" className="szx-btn szx-btn-sm szx-btn-accent" onClick={() => void playOnlineBili(video.bvid)}><Play size={11} />点播</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </GlassPanel>
    </div>
  );
}

export function PendingParserDrawer({ onClose, isRevealLayer }: { onClose: () => void; isRevealLayer?: boolean }) {
  const {
    pendingItems, customRules, confirmPending, dismissPending, confirmAllPending, dismissAllPending,
    addCustomRule, deleteCustomRule, testTitleParser,
  } = usePlayerStore(useShallow((s) => ({
    pendingItems: s.pendingItems, customRules: s.customRules, confirmPending: s.confirmPending,
    dismissPending: s.dismissPending, confirmAllPending: s.confirmAllPending, dismissAllPending: s.dismissAllPending,
    addCustomRule: s.addCustomRule, deleteCustomRule: s.deleteCustomRule, testTitleParser: s.testTitleParser,
  })));

  const [drafts, setDrafts] = useState<Record<string, { title: string; artist: string; version: string }>>({});
  const [debugOpen, setDebugOpen] = useState(false);
  const [testTitle, setTestTitle] = useState("周杰伦《晴天》4K 修复");
  const [testOwner, setTestOwner] = useState("周杰伦");
  const [testMid, setTestMid] = useState("0");
  const [testPattern, setTestPattern] = useState("(?P<artist>[^《]+)《(?P<title>[^》]+)》");
  const [testDesc, setTestDesc] = useState("书名号自定义规则");
  const [preview, setPreview] = useState<ParsedTrackPreview | null>(null);
  const [feedback, setFeedback] = useState("");
  const fbTimer = useRef<number | null>(null);

  useEffect(() => () => { if (fbTimer.current) clearTimeout(fbTimer.current); }, []);

  const flash = (msg: string) => {
    setFeedback(msg);
    if (fbTimer.current) clearTimeout(fbTimer.current);
    fbTimer.current = window.setTimeout(() => setFeedback(""), 3500);
  };

  const runTest = async (pat = testPattern) => {
    try {
      const res = await testTitleParser(testTitle, testOwner, Number(testMid) || 0, "", "", pat);
      setPreview(res);
      if (!res) flash("仅桌面端支持后端正则测试");
    } catch (e) { flash(`正则错误: ${String(e)}`); }
  };

  const saveRule = async () => {
    try {
      await addCustomRule(Number(testMid) || 0, testPattern, 95, testDesc);
      flash("规则已保存并重算曲库");
    } catch (e) { flash(`保存失败: ${String(e)}`); }
  };

  return (
    <div className="szx-drawer-wrap" style={{ width: 410 }}>
      <GlassPanel dense radius={14} style={{ width: "100%", height: "100%" }}>
        <div className="szx-drawer-head">
          <strong>待确认识别 ({pendingItems.length}) 与正则调试</strong>
          <button type="button" className="szx-icon-btn" style={{ width: 28, height: 28, padding: 0 }} onClick={onClose}><X size={14} /></button>
        </div>
        <div className="szx-drawer-body" data-liquid-scroll="drawer-pending">
          {pendingItems.length > 0 && (
            <div className="szx-row">
              <button type="button" className="szx-btn szx-btn-accent" style={{ flex: 1 }} onClick={() => void confirmAllPending()}><Check size={13} />全部确认</button>
              <button type="button" className="szx-btn szx-btn-warn" onClick={() => void dismissAllPending()}><Trash2 size={13} />一键删除未确认</button>
            </div>
          )}

          {pendingItems.length === 0 ? (
            <div className="szx-card szx-muted" style={{ textAlign: "center" }}>当前没有低置信度待确认曲目</div>
          ) : pendingItems.map((item) => {
            const d = drafts[item.id] ?? { title: item.guessTitle, artist: item.guessArtist, version: item.version };
            const patch = (p: Partial<typeof d>) => setDrafts((prev) => ({ ...prev, [item.id]: { ...d, ...p } }));
            return (
              <div key={item.id} className="szx-card" style={{ gap: 6 }}>
                <div className="szx-ellipsis" style={{ fontSize: 11.5, fontWeight: 600 }}>{item.rawTitle}</div>
                <div className="szx-muted szx-mono">{item.owner} · {item.bvid} · {Math.round(item.confidence * 100)}%</div>
                <div className="szx-row">
                  <input className="szx-input" value={d.title} placeholder="歌名" readOnly={isRevealLayer} onChange={(e) => patch({ title: e.target.value })} />
                  <input className="szx-input" value={d.artist} placeholder="歌手" readOnly={isRevealLayer} onChange={(e) => patch({ artist: e.target.value })} />
                </div>
                <div className="szx-between">
                  <select className="szx-select" style={{ width: 120 }} value={d.version} disabled={isRevealLayer} onChange={(e) => patch({ version: e.target.value })}>
                    {["Original", "Live", "Cover", "Remix", "Instrumental"].map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                  <div className="szx-row" style={{ gap: 5 }}>
                    <button type="button" className="szx-btn szx-btn-sm szx-btn-warn" onClick={() => dismissPending(item.id)}>移除</button>
                    <button type="button" className="szx-btn szx-btn-sm szx-btn-accent" onClick={() => confirmPending(item.id, d.title, d.artist, d.version)}>确认</button>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Collapsible Regex Debugger */}
          <div className="szx-card">
            <button type="button" className="szx-between" style={{ border: "none", background: "transparent", color: "var(--ink)", cursor: "pointer", padding: 0 }}
              onClick={() => { setDebugOpen((o) => !o); setFeedback(""); }}>
              <span className="szx-row"><Wand2 size={14} color="var(--accent)" /><strong>标题正则解析调试器</strong></span>
              {debugOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            {debugOpen && (
              <div className="szx-col" style={{ gap: 7, paddingTop: 4 }}>
                <div className="szx-row" style={{ flexWrap: "wrap", gap: 4 }}>
                  {REGEX_PRESETS.map((pr) => (
                    <button key={pr.label} type="button" className="szx-btn szx-btn-sm" onClick={() => { setTestPattern(pr.pattern); setTestDesc(pr.desc); void runTest(pr.pattern); }}>
                      {pr.label}
                    </button>
                  ))}
                </div>
                <input className="szx-input" value={testTitle} placeholder="测试原视频标题" readOnly={isRevealLayer} onChange={(e) => setTestTitle(e.target.value)} />
                <div className="szx-row">
                  <input className="szx-input" value={testOwner} placeholder="UP 主名" readOnly={isRevealLayer} onChange={(e) => setTestOwner(e.target.value)} />
                  <input className="szx-input szx-mono" style={{ width: 110 }} value={testMid} placeholder="MID(0=全局)" readOnly={isRevealLayer} onChange={(e) => setTestMid(e.target.value)} />
                </div>
                <input className="szx-input szx-mono" value={testPattern} placeholder="正则需含 (?P<title>...) 与可选 (?P<artist>...)" readOnly={isRevealLayer} onChange={(e) => setTestPattern(e.target.value)} />
                <input className="szx-input" value={testDesc} placeholder="规则备注" readOnly={isRevealLayer} onChange={(e) => setTestDesc(e.target.value)} />
                <div className="szx-row">
                  <button type="button" className="szx-btn" style={{ flex: 1 }} onClick={() => void runTest()}>测试预览</button>
                  <button type="button" className="szx-btn szx-btn-accent" style={{ flex: 1 }} onClick={() => void saveRule()}><Plus size={12} />保存规则</button>
                </div>
                {feedback && <div className="szx-mono" style={{ fontSize: 11, color: "var(--accent)" }}>{feedback}</div>}
                {preview && (
                  <div className="szx-card szx-mono" style={{ fontSize: 11, padding: 8 }}>
                    <div>歌名：{preview.title} · 歌手：{preview.artist_display}</div>
                    <div className="szx-muted">规则：{preview.rule_id} · 置信 {Math.round(preview.confidence * 100)}% · {preview.version}</div>
                  </div>
                )}
                {customRules.length > 0 && (
                  <div className="szx-col" style={{ gap: 4 }}>
                    <div className="szx-muted">已保存自定义规则 ({customRules.length})</div>
                    {customRules.map((r) => (
                      <div key={r.id} className="szx-between szx-mono" style={{ fontSize: 11, padding: "4px 6px", borderRadius: 6, background: "var(--bg-soft)" }}>
                        <span className="szx-ellipsis">[{r.uploaderMid === 0 ? "全局" : `MID:${r.uploaderMid}`}] {r.description || r.pattern}</span>
                        <button type="button" className="szx-btn szx-btn-sm szx-btn-warn" onClick={() => void deleteCustomRule(r.id).catch((e) => flash(String(e)))}>
                          <Trash2 size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </GlassPanel>
    </div>
  );
}
