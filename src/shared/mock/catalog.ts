import type { CrateItem, PendingParseItem, TrackItem } from "../ipc/tauriBridge";
export type { CrateItem, PendingParseItem, TrackItem };

function makeCoverSvg(bg1: string, bg2: string, accent: string, title: string, sub: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 360 360'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0%' stop-color='${bg1}'/><stop offset='100%' stop-color='${bg2}'/></linearGradient></defs><rect width='360' height='360' fill='url(#g)'/><circle cx='180' cy='158' r='86' fill='none' stroke='${accent}' stroke-opacity='.45' stroke-width='2'/><circle cx='180' cy='158' r='36' fill='${accent}' fill-opacity='.35'/><text x='24' y='306' fill='#faf9f5' font-family='Georgia,serif' font-size='24' font-weight='700'>${esc(title)}</text><text x='24' y='332' fill='#faf9f5' fill-opacity='.72' font-family='monospace' font-size='12'>${esc(sub)}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

let cachedCovers: Record<string, string> | null = null;
function covers(): Record<string, string> {
  if (!cachedCovers) {
    cachedCovers = {
      midnight: makeCoverSvg("#1f1e1d", "#3a251d", "#d97757", "Midnight Wax", "CITY POP · 1984"),
      harbor: makeCoverSvg("#1d262b", "#2e3c42", "#e0a458", "Harbor Echo", "LIVE · TOKYO"),
      amber: makeCoverSvg("#2c1e18", "#4d2f23", "#d97757", "Amber Tape", "LO-FI · ANALOG"),
      indigo: makeCoverSvg("#181c2b", "#2a3250", "#8fa8ff", "Indigo Mist", "VOCALOID · ACOUSTIC"),
      sakura: makeCoverSvg("#2d1f24", "#4d2f3b", "#e898a8", "Sakura Drift", "ANIME · OST"),
      forest: makeCoverSvg("#1b2620", "#2f4437", "#8ec49e", "Moss & Rain", "AMBIENT · PIANO"),
    };
  }
  return cachedCovers;
}

export function getDefaultFallbackCover(): string {
  return covers().midnight;
}

let cachedCrates: CrateItem[] | null = null;
export function getMockCrates(): CrateItem[] {
  if (cachedCrates) return cachedCrates;
  const c = covers();
  const mk = (
    id: string, bvid: string, title: string, artist: string, version: TrackItem["version"],
    dur: number, q: string, cov: string, bpm: number, key: string, nrg: number, tag: string,
    page = 1, pages?: TrackItem["pages"]
  ): TrackItem => ({
    id, bvid, page, pages, title, artist, version, durationSec: dur, qualityLabel: q,
    coverUrl: cov, bpm, musicalKey: key, energy: nrg, reasonTag: tag,
  });

  cachedCrates = [
    {
      id: "crate-late-night", title: "Late Night Wax", subtitle: "城市霓虹 · 模拟黑胶", kind: "favorite", sortKey: "L",
      covers: [c.midnight, c.amber, c.harbor, c.indigo],
      tracks: [
        mk("trk-1", "BV1GJ411x7h7", "晴天", "周杰伦", "Original", 269, "192K AAC", c.midnight, 137, "G major", 3, "华语经典 · Original"),
        mk("trk-2", "BV1xx411c7mD", "兰亭序", "周杰伦", "Live", 254, "Hi-Res FLAC", c.amber, 92, "E minor", 3, "演唱会 · Live"),
        mk("trk-3", "BV1v4411Y7kQ", "富士山下", "陈奕迅", "Original", 259, "192K AAC", c.harbor, 76, "D major", 2, "粤语精选 · Original"),
        mk("trk-4", "BV1zT4y1L7qA", "群青", "YOASOBI", "Live", 248, "192K AAC", c.indigo, 135, "Eb major", 5, "现场 · Live"),
      ],
    },
    {
      id: "crate-city-pop", title: "Tokyo 1984", subtitle: "City Pop · 港湾夜风", kind: "favorite", sortKey: "T",
      covers: [c.harbor, c.sakura, c.midnight, c.amber],
      tracks: [
        mk("trk-5", "BV1W4411b7r9", "Stay With Me", "松原みき", "Original", 312, "Hi-Res FLAC", c.harbor, 124, "Ab major", 4, "City Pop · Original"),
        mk("trk-6", "BV1kJ41197qE", "Plastic Love", "竹内まりや", "Original", 293, "192K AAC", c.sakura, 102, "A minor", 4, "80s 黑胶 · Original", 1, [
          { cid: 1001, page: 1, part: "01. Plastic Love (Original 1984)", duration: 293 },
          { cid: 1002, page: 2, part: "02. Plastic Love (Extended Club Mix)", duration: 472 },
          { cid: 1003, page: 3, part: "03. Plastic Love (Live Budokan)", duration: 318 },
        ]),
        mk("trk-7", "BV1qE411R7dN", "Sparkle", "山下達郎", "Original", 255, "192K AAC", c.amber, 122, "E major", 4, "电吉他 · Original"),
      ],
    },
    {
      id: "crate-ost", title: "Ambient & OST", subtitle: "雨声钢琴 · 器乐原声", kind: "season", sortKey: "A",
      covers: [c.forest, c.sakura, c.indigo, c.midnight],
      tracks: [
        mk("trk-8", "BV1naxt6LECN", "今昼如昨", "影之刃零", "Instrumental", 214, "Hi-Res FLAC", c.forest, 88, "D minor", 2, "游戏原声 · Instrumental"),
        mk("trk-9", "BV19t411T7f8", "千本桜", "初音ミク", "Cover", 243, "192K AAC", c.indigo, 154, "D minor", 5, "翻唱 · Cover"),
        mk("trk-10", "BV15s411E7pR", "打上花火", "DAOKO / 米津玄師", "Original", 290, "192K AAC", c.sakura, 96, "F major", 3, "动画电影 · Original"),
      ],
    },
    {
      id: "crate-amber-tape", title: "Amber Tape", subtitle: "午后低保真 · 温暖磁带", kind: "favorite", sortKey: "A",
      covers: [c.amber, c.midnight, c.forest, c.harbor],
      tracks: [
        mk("trk-11", "BV1GJ411x7h7", "稻香", "周杰伦", "Original", 223, "192K AAC", c.amber, 94, "A major", 3, "华语流行 · Original"),
        mk("trk-12", "BV1xx411c7mD", "夜曲", "周杰伦", "Original", 226, "192K AAC", c.midnight, 86, "Eb minor", 3, "经典 · Original"),
      ],
    },
    {
      id: "crate-indigo-mist", title: "Indigo Mist", subtitle: "夜色轻摇滚 · 现场精选", kind: "favorite", sortKey: "I",
      covers: [c.indigo, c.sakura, c.harbor, c.forest],
      tracks: [
        mk("trk-13", "BV1zT4y1L7qA", "夜に駆ける", "YOASOBI", "Original", 261, "192K AAC", c.indigo, 130, "Eb major", 5, "流行 · Original"),
        mk("trk-14", "BV1v4411Y7kQ", "Lemon", "米津玄師", "Live", 256, "192K AAC", c.sakura, 87, "B major", 3, "现场 · Live"),
      ],
    },
    {
      id: "crate-moss-rain", title: "Moss & Rain", subtitle: "雨夜钢琴 · 纯享静听", kind: "season", sortKey: "M",
      covers: [c.forest, c.amber, c.midnight, c.indigo],
      tracks: [
        mk("trk-15", "BV1naxt6LECN", "玉汝于成", "影之刃零", "Instrumental", 198, "Hi-Res FLAC", c.forest, 82, "D minor", 2, "原声 · Instrumental"),
        mk("trk-16", "BV19t411T7f8", "Summer", "久石让", "Instrumental", 218, "Hi-Res FLAC", c.harbor, 104, "D major", 3, "钢琴 · Instrumental"),
      ],
    },
  ];
  return cachedCrates;
}

export function getMockPending(): PendingParseItem[] {
  const c = covers();
  return [
    {
      id: "pend-1", rawTitle: "随手记录一段夜晚很安静的钢琴旋律也许能做成伴奏", owner: "深夜钢琴君",
      bvid: "BV1demo00001", coverUrl: c.forest, guessTitle: "夜晚很安静的钢琴旋律",
      guessArtist: "深夜钢琴君", version: "Instrumental", confidence: 0.48, reason: "未能命中规则，暂时以 UP 主作歌手兜底",
    },
    {
      id: "pend-2", rawTitle: "【收藏级】神级现场连唱三首听哭全场", owner: "音乐搬运站",
      bvid: "BV1demo00002", coverUrl: c.amber, guessTitle: "神级现场连唱三首听哭全场",
      guessArtist: "音乐搬运站", version: "Live", confidence: 0.52, reason: "前缀标签括号已剥离，需确认曲名",
    },
  ];
}
