use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use bili_api::{BiliClient, FavMediaItem, VideoDetail, VideoPage};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use title_parser::{is_generic_part_name, MainRule, ParseContext, ParsedTrack, TitleParser, UploaderRule};

const PENDING_THRESHOLD: f32 = 0.72;
const SCHEMA_VERSION: i32 = 3;
const DEFAULT_CRATE_COVER: &str = "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80";

pub fn format_multipage_title(parsed_title: &str, part_name: &str, raw_title: &str, page_no: u32, total_pages: usize) -> String {
    let p_trim = part_name.trim();
    if (total_pages > 1 || page_no > 1) && (p_trim.is_empty() || p_trim == raw_title.trim() || is_generic_part_name(p_trim)) {
        let suffix = format!(" (P{page_no})");
        if parsed_title.ends_with(&suffix) { parsed_title.to_string() } else { format!("{parsed_title}{suffix}") }
    } else {
        parsed_title.to_string()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryTrack {
    pub id: String, pub bvid: String, pub cid: u64, pub page: u32,
    #[serde(default)] pub pages: Arc<[VideoPage]>,
    pub raw_title: String, pub title: String, pub artist: String, pub version: String,
    pub confidence: f32, pub rule_id: String, pub reason: String, pub tags: Vec<String>,
    pub duration_sec: u64, pub quality_label: String, pub cover_url: String,
    pub bpm: u32, pub musical_key: String, pub energy: u8, pub reason_tag: String,
    pub is_invalid: bool, pub is_new: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryCrate {
    pub id: String, pub title: String, pub subtitle: String, pub kind: String, pub sort_key: String,
    pub covers: Vec<String>, pub tracks: Vec<LibraryTrack>, pub remote_media_id: u64, pub new_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingParseItem {
    pub id: String, pub raw_title: String, pub owner: String, pub owner_mid: u64, pub bvid: String,
    pub cover_url: String, pub guess_title: String, pub guess_artist: String, pub version: String,
    pub confidence: f32, pub rule_id: String, pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub crates: Vec<LibraryCrate>, pub pending: Vec<PendingParseItem>,
    pub liked_ids: Vec<String>, pub last_sync_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncProgressEvent { pub stage: String, pub current: u32, pub total: u32, pub folder_title: String, pub added_count: u32 }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub crates_count: usize, pub tracks_count: usize, pub new_tracks_count: u32,
    pub folder_summaries: Vec<String>, pub snapshot: LibrarySnapshot,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomRuleDto { pub id: String, pub uploader_mid: u64, pub pattern: String, pub priority: i32, pub description: String }

#[derive(Debug, Clone)]
pub struct ParsedSeedMedia {
    pub aid: u64, pub bvid: String, pub cid: u64, pub raw_title: String, pub owner_mid: u64,
    pub owner_name: String, pub cover_url: String, pub duration_sec: u64, pub tname: String,
}

pub struct LibraryStore {
    conn: Mutex<Connection>,
    cached_parser: RwLock<Option<Arc<TitleParser>>>,
    cached_snapshot: RwLock<Option<Arc<LibrarySnapshot>>>,
    id_seq: AtomicU64,
}

fn now_secs() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() }
fn now_millis() -> u128 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() }

pub fn infer_sort_key(title: &str) -> String {
    for ch in title.trim().chars() {
        if ch.is_ascii_alphabetic() { return ch.to_ascii_uppercase().to_string(); }
        let code = ch as u32;
        if (0x4E00..=0x9FFF).contains(&code) {
            const BUCKETS: &[u8] = b"ABCDEFGHJKLMNOPQRSTWXYZ";
            return (BUCKETS[((code - 0x4E00) as usize) % BUCKETS.len()] as char).to_string();
        }
    }
    "M".to_string()
}

fn fnv_track_features(id: &str, title: &str, cid: u64, page: u32, dur: u64) -> (u32, String, u8) {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in id.bytes().chain(title.bytes()).chain(cid.to_le_bytes()).chain(page.to_le_bytes()).chain(dur.to_le_bytes()) {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    const KEYS: [&str; 12] = ["C major", "A minor", "G major", "E minor", "D major", "B minor", "F major", "D minor", "Bb major", "G minor", "Eb major", "C minor"];
    (74 + ((h & 0xFFFF) as u32 % 78), KEYS[((h >> 16) as usize) % KEYS.len()].into(), (2 + (((h >> 32) as usize) % 4)) as u8)
}

fn split_custom_rules(rules: Vec<CustomRuleDto>) -> (Vec<MainRule>, Vec<UploaderRule>) {
    let (mut main_ex, mut up_ex) = (Vec::new(), Vec::new());
    for r in rules {
        if r.uploader_mid > 0 {
            up_ex.push(UploaderRule { id: r.id, mid: r.uploader_mid, pattern: r.pattern, description: Some(r.description) });
        } else {
            main_ex.push(MainRule { id: r.id, priority: r.priority, pattern: r.pattern, artist_from: None });
        }
    }
    (main_ex, up_ex)
}

fn load_pages_by_bvid(conn: &Connection) -> HashMap<String, Arc<[VideoPage]>> {
    let mut map = HashMap::new();
    if let Ok(mut stmt) = conn.prepare_cached("SELECT bvid, pages_json FROM tracks WHERE pages_json != '[]' ORDER BY page ASC") {
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
            for (bvid, pj) in rows.flatten() {
                if !map.contains_key(&bvid) {
                    if let Ok(v) = serde_json::from_str::<Vec<VideoPage>>(&pj) {
                        if !v.is_empty() { map.insert(bvid, Arc::<[VideoPage]>::from(v)); }
                    }
                }
            }
        }
    }
    map
}

struct TrackRow<'a> {
    id: &'a str, bvid: &'a str, aid: u64, cid: u64, page: u32, raw_title: &'a str,
    title: &'a str, artist: &'a str, version: &'a str, tags_json: &'a str,
    confidence: f32, rule_id: &'a str, reason: &'a str, manual: bool,
    duration_sec: u64, quality_label: &'a str, cover_url: &'a str,
    owner_mid: u64, owner_name: &'a str, tname: &'a str,
    is_invalid: bool, fav_time: u64, is_new: bool, now: u64, pages_json: &'a str,
}

enum ConflictMode { KeepExisting, OnlineUpdate, FavSync }

fn upsert_track(conn: &Connection, t: &TrackRow<'_>, mode: ConflictMode) -> rusqlite::Result<()> {
    let sql = match mode {
        ConflictMode::KeepExisting =>
            "INSERT INTO tracks (id,bvid,aid,cid,page,raw_title,title,artist,version,tags_json,confidence,rule_id,reason,manual,duration_sec,quality_label,cover_url,owner_mid,owner_name,tname,is_invalid,fav_time,is_new,created_at,pages_json,dismissed)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,0)
             ON CONFLICT(id) DO UPDATE SET
               cid = CASE WHEN excluded.cid > 0 THEN excluded.cid ELSE tracks.cid END,
               cover_url = CASE WHEN excluded.cover_url != '' THEN excluded.cover_url ELSE tracks.cover_url END,
               dismissed = 0",
        ConflictMode::OnlineUpdate =>
            "INSERT INTO tracks (id,bvid,aid,cid,page,raw_title,title,artist,version,tags_json,confidence,rule_id,reason,manual,duration_sec,quality_label,cover_url,owner_mid,owner_name,tname,is_invalid,fav_time,is_new,created_at,pages_json,dismissed)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,0)
             ON CONFLICT(id) DO UPDATE SET
               cid = CASE WHEN excluded.cid > 0 THEN excluded.cid ELSE tracks.cid END,
               duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE tracks.duration_sec END,
               cover_url = CASE WHEN excluded.cover_url != '' THEN excluded.cover_url ELSE tracks.cover_url END,
               pages_json = CASE WHEN excluded.pages_json != '[]' THEN excluded.pages_json ELSE tracks.pages_json END,
               title = CASE WHEN tracks.manual = 0 THEN excluded.title ELSE tracks.title END,
               artist = CASE WHEN tracks.manual = 0 THEN excluded.artist ELSE tracks.artist END,
               dismissed = 0",
        ConflictMode::FavSync =>
            "INSERT INTO tracks (id,bvid,aid,cid,page,raw_title,title,artist,version,tags_json,confidence,rule_id,reason,manual,duration_sec,quality_label,cover_url,owner_mid,owner_name,tname,is_invalid,fav_time,is_new,created_at,pages_json)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25)
             ON CONFLICT(id) DO UPDATE SET
               cid = CASE WHEN excluded.cid > 0 THEN excluded.cid ELSE tracks.cid END,
               is_invalid = excluded.is_invalid,
               cover_url = CASE WHEN excluded.cover_url != '' THEN excluded.cover_url ELSE tracks.cover_url END,
               pages_json = CASE WHEN excluded.pages_json != '[]' THEN excluded.pages_json ELSE tracks.pages_json END,
               title = CASE WHEN tracks.manual = 0 THEN excluded.title ELSE tracks.title END,
               artist = CASE WHEN tracks.manual = 0 THEN excluded.artist ELSE tracks.artist END,
               version = CASE WHEN tracks.manual = 0 THEN excluded.version ELSE tracks.version END,
               confidence = CASE WHEN tracks.manual = 0 THEN excluded.confidence ELSE tracks.confidence END,
               rule_id = CASE WHEN tracks.manual = 0 THEN excluded.rule_id ELSE tracks.rule_id END,
               reason = CASE WHEN tracks.manual = 0 THEN excluded.reason ELSE tracks.reason END",
    };
    let mut stmt = conn.prepare_cached(sql)?;
    stmt.execute(params![
        t.id, t.bvid, t.aid as i64, t.cid as i64, t.page.max(1) as i64, t.raw_title, t.title, t.artist,
        t.version, t.tags_json, t.confidence, t.rule_id, t.reason, i32::from(t.manual), t.duration_sec as i64,
        t.quality_label, t.cover_url, t.owner_mid as i64, t.owner_name, t.tname, i32::from(t.is_invalid),
        t.fav_time as i64, i32::from(t.is_new), t.now as i64, t.pages_json
    ])?;
    Ok(())
}

impl LibraryStore {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        if let Some(parent) = path.as_ref().parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        // Check schema version BEFORE running PRAGMA journal_mode = WAL (which takes an exclusive NTFS lock on every warm open!)
        let ver: i32 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap_or(0);
        conn.execute_batch(
            "PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -2000; PRAGMA mmap_size = 67108864; PRAGMA busy_timeout = 5000;",
        )
        .map_err(|e| e.to_string())?;

        if ver < SCHEMA_VERSION {
            conn.execute_batch(r#"
                PRAGMA journal_mode = WAL;
                CREATE TABLE IF NOT EXISTS crates (
                    id TEXT PRIMARY KEY, title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '',
                    kind TEXT NOT NULL DEFAULT 'favorite', cover TEXT NOT NULL DEFAULT '',
                    remote_media_id INTEGER NOT NULL DEFAULT 0, remote_count INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0, last_sync_at INTEGER NOT NULL DEFAULT 0,
                    custom_title INTEGER NOT NULL DEFAULT 0, is_deleted INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS tracks (
                    id TEXT PRIMARY KEY, bvid TEXT NOT NULL, aid INTEGER NOT NULL DEFAULT 0,
                    cid INTEGER NOT NULL DEFAULT 0, page INTEGER NOT NULL DEFAULT 1,
                    raw_title TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL,
                    version TEXT NOT NULL DEFAULT 'Original', tags_json TEXT NOT NULL DEFAULT '[]',
                    confidence REAL NOT NULL DEFAULT 0.5, rule_id TEXT NOT NULL DEFAULT '',
                    reason TEXT NOT NULL DEFAULT '', manual INTEGER NOT NULL DEFAULT 0,
                    duration_sec INTEGER NOT NULL DEFAULT 0, quality_label TEXT NOT NULL DEFAULT 'DASH AAC',
                    cover_url TEXT NOT NULL DEFAULT '', owner_mid INTEGER NOT NULL DEFAULT 0,
                    owner_name TEXT NOT NULL DEFAULT '', tname TEXT NOT NULL DEFAULT '',
                    is_invalid INTEGER NOT NULL DEFAULT 0, fav_time INTEGER NOT NULL DEFAULT 0,
                    is_new INTEGER NOT NULL DEFAULT 0, liked INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL DEFAULT 0, pages_json TEXT NOT NULL DEFAULT '[]',
                    dismissed INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS crate_tracks (
                    crate_id TEXT NOT NULL, track_id TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (crate_id, track_id)
                );
                CREATE TABLE IF NOT EXISTS custom_rules (
                    id TEXT PRIMARY KEY, uploader_mid INTEGER NOT NULL DEFAULT 0,
                    pattern TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 95, description TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE IF NOT EXISTS app_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
            "#).map_err(|e| e.to_string())?;
            for alter in [
                "ALTER TABLE crates ADD COLUMN custom_title INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE crates ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE tracks ADD COLUMN pages_json TEXT NOT NULL DEFAULT '[]'",
                "ALTER TABLE tracks ADD COLUMN dismissed INTEGER NOT NULL DEFAULT 0",
            ] { let _ = conn.execute(alter, []); }
            conn.execute_batch(r#"
                CREATE INDEX IF NOT EXISTS idx_tracks_bvid ON tracks(bvid);
                CREATE INDEX IF NOT EXISTS idx_crate_tracks_track ON crate_tracks(track_id);
                CREATE INDEX IF NOT EXISTS idx_crate_tracks_crate_pos ON crate_tracks(crate_id, pos);
                CREATE INDEX IF NOT EXISTS idx_tracks_liked ON tracks(id) WHERE liked = 1;
                CREATE INDEX IF NOT EXISTS idx_tracks_pages ON tracks(bvid, page) WHERE pages_json != '[]';
                CREATE INDEX IF NOT EXISTS idx_tracks_dismissed ON tracks(bvid) WHERE dismissed = 1;
                CREATE INDEX IF NOT EXISTS idx_tracks_pending ON tracks(created_at DESC) WHERE manual = 0 AND dismissed = 0 AND is_invalid = 0;
                UPDATE custom_rules SET id = 'custom-rule-' || rowid WHERE id IS NULL OR id = '';
                UPDATE tracks SET pages_json = '[]' WHERE page > 1 AND pages_json != '[]';
            "#).map_err(|e| e.to_string())?;
        }

        let store = Self { conn: Mutex::new(conn), cached_parser: RwLock::new(None), cached_snapshot: RwLock::new(None), id_seq: AtomicU64::new(1) };
        if ver < SCHEMA_VERSION {
            store.repair_multipage_titles_once();
            if let Ok(c) = store.conn.lock() { let _ = c.execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION};")); }
        }
        Ok(store)
    }

    fn next_unique_id(&self, prefix: &str) -> String {
        let seq = self.id_seq.fetch_add(1, Ordering::Relaxed);
        format!("{prefix}-{}-{seq}", now_millis())
    }

    fn lock_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.conn.lock().map_err(|e| e.to_string())
    }

    fn invalidate_parser_cache(&self) {
        if let Ok(mut g) = self.cached_parser.write() { *g = None; }
    }

    fn invalidate_snapshot_cache(&self) {
        if let Ok(mut g) = self.cached_snapshot.write() { *g = None; }
    }

    fn get_parser(&self) -> Result<Arc<TitleParser>, String> {
        if let Ok(g) = self.cached_parser.read() {
            if let Some(p) = g.as_ref() { return Ok(Arc::clone(p)); }
        }
        let rules = self.list_custom_rules()?;
        let parser = if rules.is_empty() {
            TitleParser::default_shared()
        } else {
            let (m, u) = split_custom_rules(rules);
            Arc::new(TitleParser::from_default_with_extras(m, u))
        };
        if let Ok(mut g) = self.cached_parser.write() { *g = Some(Arc::clone(&parser)); }
        Ok(parser)
    }

    fn repair_multipage_titles_once(&self) {
        if self.get_setting("multipage_repair_v2").as_deref() == Some("1") { return; }
        if let Ok(c) = self.conn.lock() {
            let _ = c.execute("UPDATE tracks SET manual = 0 WHERE manual = 1 AND rule_id != 'manual'", []);
        }
        self.reapply_rules_to_tracks();
        let _ = self.set_setting("multipage_repair_v2", "1");
    }

    pub fn parse_preview(
        &self, raw_title: &str, owner_name: &str, owner_mid: u64, tname: &str, part_name: &str, custom_pattern: Option<&str>,
    ) -> Result<ParsedTrack, String> {
        let ctx = ParseContext {
            owner_name: owner_name.into(), owner_mid, tname: tname.into(), part_name: part_name.into(), desc: String::new(),
        };
        let Some(pat) = custom_pattern.map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok(self.get_parser()?.parse(raw_title, &ctx));
        };
        TitleParser::validate_pattern(pat)?;
        let (mut m, mut u) = split_custom_rules(self.list_custom_rules()?);
        if owner_mid > 0 {
            u.insert(0, UploaderRule { id: "live-test-pattern".into(), mid: owner_mid, pattern: pat.into(), description: Some("当前调试正则".into()) });
        } else {
            m.push(MainRule { id: "live-test-pattern".into(), priority: 999, pattern: pat.into(), artist_from: None });
        }
        Ok(TitleParser::from_default_with_extras(m, u).parse(raw_title, &ctx))
    }

    fn reapply_rules_to_tracks(&self) {
        let Ok(parser) = self.get_parser() else { return };
        // Read phase under lock, parse phase lock-free, commit phase in a single transaction!
        let (pages_by_bvid, rows) = {
            let Ok(conn) = self.conn.lock() else { return };
            let pages = load_pages_by_bvid(&conn);
            let rows: Vec<(String, String, String, String, u64, String, u32, String)> = conn
                .prepare_cached("SELECT id, bvid, raw_title, owner_name, owner_mid, tname, page, rule_id FROM tracks WHERE dismissed = 0 AND manual = 0")
                .and_then(|mut s| {
                    let it = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get::<_, i64>(4)? as u64, r.get(5)?, r.get::<_, i64>(6)? as u32, r.get(7)?)))?;
                    Ok(it.flatten().collect())
                })
                .unwrap_or_default();
            (pages, rows)
        };
        if rows.is_empty() { return; }

        let mut counts_by_bvid: HashMap<&str, usize> = HashMap::new();
        for (_, bvid, ..) in &rows { *counts_by_bvid.entry(bvid.as_str()).or_insert(0) += 1; }

        let updates: Vec<(String, String, String, String, f32, String, String, String)> = rows.iter().filter_map(|(tid, bvid, raw, oname, omid, tname, page, rule_id)| {
            if rule_id == "manual" { return None; }
            let pages_opt = pages_by_bvid.get(bvid);
            let total_pages = pages_opt.map_or(0, |v| v.len()).max(*counts_by_bvid.get(bvid.as_str()).unwrap_or(&1));
            let part_name = pages_opt.and_then(|ps| ps.iter().find(|p| p.page == *page)).map_or("", |p| p.part.as_str());
            let parsed = parser.parse(raw, &ParseContext { owner_name: oname.clone(), owner_mid: *omid, tname: tname.clone(), part_name: part_name.into(), desc: String::new() });
            let final_title = format_multipage_title(&parsed.title, part_name, raw, *page, total_pages);
            let tags_json = serde_json::to_string(&parsed.tags).unwrap_or_else(|_| "[]".into());
            Some((final_title, parsed.artist_display, parsed.version, tags_json, parsed.confidence, parsed.rule_id, parsed.reason, tid.clone()))
        }).collect();

        let Ok(mut conn) = self.conn.lock() else { return };
        let Ok(tx) = conn.transaction() else { return };
        if let Ok(mut stmt) = tx.prepare_cached(
            "UPDATE tracks SET title=?1, artist=?2, version=?3, tags_json=?4, confidence=?5, rule_id=?6, reason=?7 WHERE id=?8 AND manual=0",
        ) {
            for (title, artist, ver, tags, conf, rid, reason, tid) in updates {
                let _ = stmt.execute(params![title, artist, ver, tags, conf, rid, reason, tid]);
            }
        }
        let _ = tx.commit();
        drop(conn);
        self.invalidate_snapshot_cache();
    }

    pub fn get_setting(&self, key: &str) -> Option<String> {
        let conn = self.conn.lock().ok()?;
        let val = conn.prepare_cached("SELECT v FROM app_kv WHERE k = ?1").ok()?.query_row(params![key], |r| r.get(0)).ok();
        val
    }

    pub fn set_setting(&self, key: &str, val: &str) -> Result<(), String> {
        let conn = self.lock_conn()?;
        conn.prepare_cached("INSERT INTO app_kv (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v")
            .and_then(|mut s| s.execute(params![key, val]))
            .map_err(|e| e.to_string())?;
        drop(conn);
        if key == "last_sync_at" { self.invalidate_snapshot_cache(); }
        Ok(())
    }

    pub fn list_custom_rules(&self) -> Result<Vec<CustomRuleDto>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare_cached("SELECT COALESCE(id, 'custom-rule-' || rowid), uploader_mid, pattern, priority, description FROM custom_rules ORDER BY priority DESC").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok(CustomRuleDto { id: r.get(0)?, uploader_mid: r.get::<_, i64>(1)? as u64, pattern: r.get(2)?, priority: r.get(3)?, description: r.get(4)? })).map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn add_custom_rule(&self, uploader_mid: u64, pattern: &str, priority: i32, description: &str) -> Result<Vec<CustomRuleDto>, String> {
        let clean_pat = pattern.trim();
        TitleParser::validate_pattern(clean_pat)?;
        let id = self.next_unique_id("custom");
        {
            let conn = self.lock_conn()?;
            let updated = conn.execute(
                "UPDATE custom_rules SET priority = ?1, description = ?2, id = COALESCE(NULLIF(id,''), ?3) WHERE uploader_mid = ?4 AND pattern = ?5",
                params![priority, description.trim(), id, uploader_mid as i64, clean_pat],
            ).map_err(|e| e.to_string())?;
            if updated == 0 {
                conn.execute(
                    "INSERT INTO custom_rules (id, uploader_mid, pattern, priority, description) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![id, uploader_mid as i64, clean_pat, priority, description.trim()],
                ).map_err(|e| e.to_string())?;
            }
        }
        self.invalidate_parser_cache();
        self.reapply_rules_to_tracks();
        self.list_custom_rules()
    }

    pub fn delete_custom_rule(&self, id: &str) -> Result<Vec<CustomRuleDto>, String> {
        {
            let conn = self.lock_conn()?;
            conn.execute("DELETE FROM custom_rules WHERE id = ?1 OR ('custom-rule-' || rowid) = ?1", params![id]).map_err(|e| e.to_string())?;
        }
        self.invalidate_parser_cache();
        self.reapply_rules_to_tracks();
        self.list_custom_rules()
    }

    pub fn toggle_like(&self, track_id: &str) -> Result<Vec<String>, String> {
        let out = {
            let conn = self.lock_conn()?;
            conn.prepare_cached("UPDATE tracks SET liked = CASE WHEN liked = 0 THEN 1 ELSE 0 END WHERE id = ?1")
                .and_then(|mut s| s.execute(params![track_id])).map_err(|e| e.to_string())?;
            let mut stmt = conn.prepare_cached("SELECT id FROM tracks WHERE liked = 1 AND dismissed = 0").map_err(|e| e.to_string())?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
            rows.flatten().collect()
        };
        self.invalidate_snapshot_cache();
        Ok(out)
    }

    fn mutate_and_snapshot<F: FnOnce(&mut Connection) -> rusqlite::Result<()>>(&self, f: F) -> Result<LibrarySnapshot, String> {
        {
            let mut conn = self.lock_conn()?;
            f(&mut conn).map_err(|e| e.to_string())?;
        }
        self.invalidate_snapshot_cache();
        self.load_snapshot()
    }

    pub fn confirm_pending(&self, track_id: &str, title: &str, artist: &str, version: &str) -> Result<LibrarySnapshot, String> {
        self.mutate_and_snapshot(|c| {
            c.execute("UPDATE tracks SET title=?1, artist=?2, version=?3, confidence=1.0, manual=1, dismissed=0, rule_id='manual', is_new=0 WHERE id=?4",
                params![title.trim(), artist.trim(), version.trim(), track_id])?;
            Ok(())
        })
    }

    pub fn dismiss_pending(&self, track_id: &str) -> Result<LibrarySnapshot, String> {
        self.mutate_and_snapshot(|c| {
            let tx = c.transaction()?;
            tx.execute("DELETE FROM crate_tracks WHERE track_id = ?1", params![track_id])?;
            tx.execute("UPDATE tracks SET dismissed = 1, manual = 1 WHERE id = ?1", params![track_id])?;
            tx.commit()
        })
    }

    pub fn dismiss_all_pending(&self) -> Result<LibrarySnapshot, String> {
        self.mutate_and_snapshot(|c| {
            let tx = c.transaction()?;
            tx.execute("DELETE FROM crate_tracks WHERE track_id IN (SELECT id FROM tracks WHERE manual=0 AND dismissed=0 AND is_invalid=0 AND confidence<?1)", params![PENDING_THRESHOLD])?;
            tx.execute("UPDATE tracks SET dismissed=1, manual=1 WHERE manual=0 AND dismissed=0 AND is_invalid=0 AND confidence<?1", params![PENDING_THRESHOLD])?;
            tx.commit()
        })
    }

    pub fn confirm_all_pending(&self) -> Result<LibrarySnapshot, String> {
        self.mutate_and_snapshot(|c| {
            c.execute("UPDATE tracks SET confidence=1.0, manual=1, rule_id='manual', is_new=0 WHERE manual=0 AND dismissed=0 AND is_invalid=0 AND confidence<?1", params![PENDING_THRESHOLD])?;
            Ok(())
        })
    }

    pub fn create_crate(&self, title: &str, subtitle: &str) -> Result<LibrarySnapshot, String> {
        let clean_title = title.trim();
        if clean_title.is_empty() { return Err("黑胶名称不能为空".into()); }
        let clean_sub = if subtitle.trim().is_empty() { "自定义黑胶" } else { subtitle.trim() };
        let id = self.next_unique_id("custom");
        self.mutate_and_snapshot(|c| {
            c.execute("INSERT INTO crates (id,title,subtitle,kind,cover,remote_media_id,remote_count,sort_order,last_sync_at,custom_title,is_deleted) VALUES (?1,?2,?3,'custom',?4,0,0,0,?5,1,0)",
                params![id, clean_title, clean_sub, DEFAULT_CRATE_COVER, now_secs() as i64])?;
            Ok(())
        })
    }

    pub fn rename_crate(&self, crate_id: &str, title: &str, subtitle: Option<&str>) -> Result<LibrarySnapshot, String> {
        let clean = title.trim();
        if clean.is_empty() { return Err("黑胶名称不能为空".into()); }
        self.mutate_and_snapshot(|c| {
            if let Some(sub) = subtitle.map(str::trim).filter(|s| !s.is_empty()) {
                c.execute("UPDATE crates SET title=?1, subtitle=?2, custom_title=1, is_deleted=0 WHERE id=?3", params![clean, sub, crate_id])?;
            } else {
                c.execute("UPDATE crates SET title=?1, custom_title=1, is_deleted=0 WHERE id=?2", params![clean, crate_id])?;
            }
            Ok(())
        })
    }

    pub fn delete_crate(&self, crate_id: &str) -> Result<LibrarySnapshot, String> {
        self.mutate_and_snapshot(|c| {
            let tx = c.transaction()?;
            tx.execute("DELETE FROM crate_tracks WHERE crate_id = ?1", params![crate_id])?;
            // Tombstone remote crates so incremental sync skips them; hard-delete pure custom crates
            let kind: Option<String> = tx.query_row("SELECT kind FROM crates WHERE id = ?1", params![crate_id], |r| r.get(0)).ok();
            if kind.as_deref() == Some("custom") {
                tx.execute("DELETE FROM crates WHERE id = ?1", params![crate_id])?;
            } else {
                tx.execute("UPDATE crates SET is_deleted = 1 WHERE id = ?1", params![crate_id])?;
            }
            tx.commit()
        })
    }

    pub fn add_track_to_crate(&self, crate_id: &str, track: &LibraryTrack) -> Result<LibrarySnapshot, String> {
        let now = now_secs();
        self.mutate_and_snapshot(|c| {
            let tx = c.transaction()?;
            let max_pos: i64 = tx.query_row("SELECT COALESCE(MAX(pos), 0) FROM crate_tracks WHERE crate_id = ?1", params![crate_id], |r| r.get(0)).unwrap_or(0);
            if track.cid == 0 && track.bvid.starts_with("BV") {
                let existing: Vec<(String, String)> = {
                    let mut s = tx.prepare_cached("SELECT id, cover_url FROM tracks WHERE bvid=?1 AND dismissed=0 AND id NOT LIKE 'custom-trk-%' ORDER BY page ASC")?;
                    let rows = s.query_map(params![track.bvid], |r| Ok((r.get(0)?, r.get(1)?)))?;
                    rows.flatten().collect()
                };
                if !existing.is_empty() {
                    let mut ins = tx.prepare_cached("INSERT OR REPLACE INTO crate_tracks (crate_id, track_id, pos) VALUES (?1, ?2, ?3)")?;
                    for (idx, (tid, cov)) in existing.iter().enumerate() {
                        ins.execute(params![crate_id, tid, max_pos + ((idx as i64) + 1) * 10])?;
                        if idx == 0 && !cov.is_empty() {
                            let _ = tx.execute("UPDATE crates SET cover=?1 WHERE id=?2 AND (cover='' OR cover=?3)", params![cov, crate_id, DEFAULT_CRATE_COVER]);
                        }
                    }
                    drop(ins);
                    return tx.commit();
                }
            }
            let tags_json = serde_json::to_string(&track.tags).unwrap_or_else(|_| "[]".into());
            let pages_json = if track.page <= 1 { serde_json::to_string(&track.pages).unwrap_or_else(|_| "[]".into()) } else { "[]".into() };
            upsert_track(&tx, &TrackRow {
                id: &track.id, bvid: &track.bvid, aid: 0, cid: track.cid, page: track.page.max(1),
                raw_title: &track.raw_title, title: &track.title, artist: &track.artist, version: &track.version,
                tags_json: &tags_json, confidence: track.confidence.max(0.95), rule_id: &track.rule_id,
                reason: &track.reason, manual: track.rule_id == "manual", duration_sec: track.duration_sec,
                quality_label: &track.quality_label, cover_url: &track.cover_url, owner_mid: 0,
                owner_name: &track.artist, tname: "", is_invalid: track.is_invalid, fav_time: now,
                is_new: false, now, pages_json: &pages_json,
            }, ConflictMode::KeepExisting)?;
            tx.execute("INSERT OR REPLACE INTO crate_tracks (crate_id, track_id, pos) VALUES (?1, ?2, ?3)", params![crate_id, track.id, max_pos + 10])?;
            if !track.cover_url.is_empty() {
                let _ = tx.execute("UPDATE crates SET cover=?1 WHERE id=?2 AND (cover='' OR cover=?3)", params![track.cover_url, crate_id, DEFAULT_CRATE_COVER]);
            }
            tx.commit()
        })
    }

    fn transfer_tracks_tx(tx: &Connection, from_id: &str, to_id: &str, bvid_filter: Option<&str>, move_tracks: bool) -> rusqlite::Result<()> {
        if from_id == to_id { return Ok(()); }
        let bvid_clean = bvid_filter.map(str::trim).filter(|s| !s.is_empty());
        let track_rows: Vec<(String, String)> = {
            let mut stmt = tx.prepare_cached(
                "SELECT t.id, t.cover_url FROM tracks t INNER JOIN crate_tracks ct ON t.id = ct.track_id
                 WHERE ct.crate_id = ?1 AND (?2 IS NULL OR t.bvid = ?2) ORDER BY ct.pos ASC, t.page ASC",
            )?;
            let rows = stmt.query_map(params![from_id, bvid_clean], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.flatten().collect()
        };
        let max_pos: i64 = tx.query_row("SELECT COALESCE(MAX(pos), 0) FROM crate_tracks WHERE crate_id = ?1", params![to_id], |r| r.get(0)).unwrap_or(0);
        let mut ins = tx.prepare_cached("INSERT OR REPLACE INTO crate_tracks (crate_id, track_id, pos) VALUES (?1, ?2, ?3)")?;
        let mut del = tx.prepare_cached("DELETE FROM crate_tracks WHERE crate_id = ?1 AND track_id = ?2")?;
        for (idx, (tid, cov)) in track_rows.iter().enumerate() {
            ins.execute(params![to_id, tid, max_pos + ((idx as i64) + 1) * 10])?;
            if idx == 0 && !cov.is_empty() {
                let _ = tx.execute("UPDATE crates SET cover=?1 WHERE id=?2 AND (cover='' OR cover=?3)", params![cov, to_id, DEFAULT_CRATE_COVER]);
            }
            if move_tracks { del.execute(params![from_id, tid])?; }
        }
        Ok(())
    }

    pub fn transfer_tracks(&self, from_crate_id: &str, to_crate_id: &str, bvid_filter: Option<&str>, move_tracks: bool) -> Result<LibrarySnapshot, String> {
        if from_crate_id.trim().is_empty() || to_crate_id.trim().is_empty() { return Err("源黑胶或目标黑胶不能为空".into()); }
        self.mutate_and_snapshot(|c| {
            let tx = c.transaction()?;
            Self::transfer_tracks_tx(&tx, from_crate_id, to_crate_id, bvid_filter, move_tracks)?;
            tx.commit()
        })
    }

    pub fn create_crate_and_transfer(
        &self, title: &str, subtitle: &str, from_crate_id: &str, bvid_filter: Option<&str>, move_tracks: bool,
    ) -> Result<(String, LibrarySnapshot), String> {
        let clean = title.trim();
        if clean.is_empty() { return Err("黑胶名称不能为空".into()); }
        let clean_sub = if subtitle.trim().is_empty() { "自定义黑胶" } else { subtitle.trim() };
        let new_id = self.next_unique_id("custom");
        let snap = self.mutate_and_snapshot(|c| {
            let tx = c.transaction()?;
            tx.execute("INSERT INTO crates (id,title,subtitle,kind,cover,remote_media_id,remote_count,sort_order,last_sync_at,custom_title,is_deleted) VALUES (?1,?2,?3,'custom',?4,0,0,0,?5,1,0)",
                params![new_id, clean, clean_sub, DEFAULT_CRATE_COVER, now_secs() as i64])?;
            Self::transfer_tracks_tx(&tx, from_crate_id, &new_id, bvid_filter, move_tracks)?;
            tx.commit()
        })?;
        Ok((new_id, snap))
    }

    pub fn remove_track_from_crate(&self, crate_id: &str, track_id: &str) -> Result<LibrarySnapshot, String> {
        self.mutate_and_snapshot(|c| { c.execute("DELETE FROM crate_tracks WHERE crate_id=?1 AND track_id=?2", params![crate_id, track_id])?; Ok(()) })
    }

    pub fn upsert_related_crate(&self, crate_id: &str, crate_title: &str, tracks: &[ParsedSeedMedia]) -> Result<LibrarySnapshot, String> {
        let parser = self.get_parser()?;
        let now = now_secs();
        let prepared: Vec<_> = tracks.iter().enumerate().map(|(pos, item)| {
            let parsed = parser.parse(&item.raw_title, &ParseContext { owner_name: item.owner_name.clone(), owner_mid: item.owner_mid, tname: item.tname.clone(), part_name: String::new(), desc: String::new() });
            let tags_json = serde_json::to_string(&parsed.tags).unwrap_or_else(|_| "[]".into());
            (pos, item, format!("bili-{}-p1", item.bvid), parsed, tags_json)
        }).collect();

        self.mutate_and_snapshot(|c| {
            let tx = c.transaction()?;
            tx.execute(
                "INSERT INTO crates (id,title,subtitle,kind,cover,remote_media_id,remote_count,sort_order,last_sync_at,is_deleted) VALUES (?1,?2,?3,'similar',?4,0,?5,2,?6,0)
                 ON CONFLICT(id) DO UPDATE SET title=excluded.title, subtitle=excluded.subtitle, cover=excluded.cover, remote_count=excluded.remote_count, last_sync_at=excluded.last_sync_at, is_deleted=0",
                params![crate_id, crate_title, format!("相似推荐 · {} 首", tracks.len()), tracks.first().map_or("", |t| t.cover_url.as_str()), tracks.len() as i64, now as i64],
            )?;
            tx.execute("DELETE FROM crate_tracks WHERE crate_id = ?1", params![crate_id])?;
            let mut ct_ins = tx.prepare_cached("INSERT OR REPLACE INTO crate_tracks (crate_id, track_id, pos) VALUES (?1, ?2, ?3)")?;
            for (pos, item, tid, parsed, tags_json) in &prepared {
                upsert_track(&tx, &TrackRow {
                    id: tid, bvid: &item.bvid, aid: item.aid, cid: item.cid, page: 1, raw_title: &item.raw_title,
                    title: &parsed.title, artist: &parsed.artist_display, version: &parsed.version, tags_json,
                    confidence: parsed.confidence.max(0.84), rule_id: &parsed.rule_id, reason: &parsed.reason, manual: false,
                    duration_sec: item.duration_sec, quality_label: "DASH 音频", cover_url: &item.cover_url,
                    owner_mid: item.owner_mid, owner_name: &item.owner_name, tname: &item.tname,
                    is_invalid: false, fav_time: now, is_new: false, now, pages_json: "[]",
                }, ConflictMode::KeepExisting)?;
                ct_ins.execute(params![crate_id, tid, *pos as i64])?;
            }
            drop(ct_ins);
            tx.commit()
        })
    }

    pub fn upsert_online_track(&self, detail: &VideoDetail, cid: u64, part_name: &str, page_no: u32) -> Result<(LibraryTrack, LibrarySnapshot), String> {
        let parser = self.get_parser()?;
        let crate_id = "crate-online-picks";
        let now = now_secs();
        let pages_json = serde_json::to_string(&detail.pages).unwrap_or_else(|_| "[]".into());
        let mut target_tid = format!("bili-{}-p{}", detail.bvid, page_no.max(1));

        // Parse lock-free before opening transaction
        let rows: Vec<(String, u64, u32, String, ParsedTrack, String, u64, String, bool)> = if detail.pages.len() > 1 {
            if !detail.pages.iter().any(|p| p.page.max(1) == page_no.max(1)) {
                target_tid = format!("bili-{}-p{}", detail.bvid, detail.pages[0].page.max(1));
            }
            detail.pages.iter().map(|p| {
                let p_no = p.page.max(1);
                let parsed = parser.parse(&detail.title, &ParseContext { owner_name: detail.owner_name.clone(), owner_mid: detail.owner_mid, tname: detail.tname.clone(), part_name: p.part.clone(), desc: detail.desc.clone() });
                let title = format_multipage_title(&parsed.title, &p.part, &detail.title, p_no, detail.pages.len());
                let cover = p.first_frame.as_deref().filter(|s| !s.is_empty()).unwrap_or(&detail.pic).to_string();
                let tags = serde_json::to_string(&parsed.tags).unwrap_or_else(|_| "[]".into());
                let dur = if p.duration > 0 { p.duration } else { detail.duration_sec };
                (format!("bili-{}-p{p_no}", detail.bvid), p.cid, p_no, title, parsed, tags, dur, cover, p_no == 1)
            }).collect()
        } else {
            let parsed = parser.parse(&detail.title, &ParseContext { owner_name: detail.owner_name.clone(), owner_mid: detail.owner_mid, tname: detail.tname.clone(), part_name: part_name.into(), desc: detail.desc.clone() });
            let p_no = detail.pages.first().map(|p| p.page.max(1)).unwrap_or_else(|| page_no.max(1));
            target_tid = format!("bili-{}-p{p_no}", detail.bvid);
            let title = format_multipage_title(&parsed.title, part_name, &detail.title, p_no, detail.pages.len().max(1));
            let tags = serde_json::to_string(&parsed.tags).unwrap_or_else(|_| "[]".into());
            let dur = detail.pages.iter().find(|p| p.cid == cid).or_else(|| detail.pages.first()).map(|p| p.duration).filter(|&d| d > 0).unwrap_or(detail.duration_sec);
            vec![(target_tid.clone(), cid, p_no, title, parsed, tags, dur, detail.pic.clone(), true)]
        };

        let snap = self.mutate_and_snapshot(|c| {
            let tx = c.transaction()?;
            tx.execute(
                "INSERT INTO crates (id,title,subtitle,kind,cover,remote_media_id,remote_count,sort_order,last_sync_at,is_deleted)
                 VALUES (?1,'在线点播 · B站音源','直接点播或搜索收录','smart',?2,0,0,1,?3,0)
                 ON CONFLICT(id) DO UPDATE SET cover=CASE WHEN excluded.cover!='' THEN excluded.cover ELSE crates.cover END, last_sync_at=excluded.last_sync_at, is_deleted=0",
                params![crate_id, detail.pic, now as i64],
            )?;
            let max_pos: i64 = tx.query_row("SELECT COALESCE(MAX(pos), 0) FROM crate_tracks WHERE crate_id = ?1", params![crate_id], |r| r.get(0)).unwrap_or(0);
            let mut ct_ins = tx.prepare_cached("INSERT OR IGNORE INTO crate_tracks (crate_id, track_id, pos) VALUES (?1, ?2, ?3)")?;
            for (tid, p_cid, p_no, title, parsed, tags, dur, cover, store_pages) in &rows {
                upsert_track(&tx, &TrackRow {
                    id: tid, bvid: &detail.bvid, aid: detail.aid, cid: *p_cid, page: *p_no, raw_title: &detail.title,
                    title, artist: &parsed.artist_display, version: &parsed.version, tags_json: tags,
                    confidence: parsed.confidence, rule_id: &parsed.rule_id, reason: &parsed.reason, manual: false,
                    duration_sec: *dur, quality_label: "DASH 音频", cover_url: cover, owner_mid: detail.owner_mid,
                    owner_name: &detail.owner_name, tname: &detail.tname, is_invalid: false, fav_time: now, is_new: true, now,
                    pages_json: if *store_pages { &pages_json } else { "[]" },
                }, ConflictMode::OnlineUpdate)?;
                ct_ins.execute(params![crate_id, tid, max_pos + (*p_no as i64) * 10])?;
            }
            drop(ct_ins);
            tx.commit()
        })?;
        let track = snap.crates.iter().flat_map(|c| c.tracks.iter()).find(|t| t.id == target_tid).cloned().ok_or_else(|| "插入曲目读取失败".to_string())?;
        Ok((track, snap))
    }

    pub async fn sync_favorites<F: FnMut(SyncProgressEvent)>(
        &self, client: &BiliClient, mid: u64, force_full: bool, mut on_progress: F,
    ) -> Result<SyncResult, String> {
        let folders = client.list_all_favorites(mid).await.map_err(|e| e.to_string())?;

        let total_folders = folders.len() as u32;
        let parser = self.get_parser()?;
        let (mut total_new, mut folder_summaries, now) = (0u32, Vec::new(), now_secs());

        for (idx, folder) in folders.iter().enumerate() {
            on_progress(SyncProgressEvent { stage: "syncing".into(), current: (idx + 1) as u32, total: total_folders.max(1), folder_title: folder.title.clone(), added_count: total_new });
            let crate_id = if folder.is_season { format!("season-{}", folder.media_id) } else { format!("fav-{}", folder.media_id) };
            let (is_del, prev_count, local_tracks, dismissed_ids) = self.read_crate_sync_state(&crate_id)?;
            if !force_full && is_del { continue; }

            let existing_ids: HashSet<String> = local_tracks.iter().map(|(id, _, _)| id.clone()).chain(dismissed_ids.iter().cloned()).collect();
            let local_bvids: HashSet<String> = local_tracks.iter().map(|(_, b, _)| b.clone()).collect();
            let mut need_fetch = force_full || prev_count != folder.media_count;
            let mut removed_ids = HashSet::new();

            if !folder.is_season && !force_full && prev_count == folder.media_count && prev_count > 0 {
                if let Ok(remote_ids) = client.get_favorite_resource_ids(folder.media_id).await {
                    let remote_bvids: HashSet<&str> = remote_ids.iter().map(|r| r.bvid.as_str()).collect();
                    let local_matches = local_bvids.len() == remote_bvids.len() && local_bvids.iter().all(|b| remote_bvids.contains(b.as_str()));
                    if !local_matches {
                        need_fetch = true;
                        for (tid, bvid, _) in &local_tracks {
                            if !remote_bvids.contains(bvid.as_str()) { removed_ids.insert(tid.clone()); }
                        }
                    }
                }
            }
            if !need_fetch { continue; }

            let (mut fetched, mut meta) = (Vec::<FavMediaItem>::new(), folder.clone());
            if folder.is_season {
                for pn in 1..=6 {
                    let (mf, items, more) = client.get_season_archives(folder.mid, folder.media_id, pn, 30).await.map_err(|e| e.to_string())?;
                    if pn == 1 && !mf.cover.is_empty() { meta.cover = mf.cover; }
                    fetched.extend(items);
                    if !more { break; }
                }
            } else {
                for pn in 1..=8 {
                    let pg = client.get_favorite_list_page(folder.media_id, pn, 20).await.map_err(|e| e.to_string())?;
                    if pn == 1 && !pg.folder.cover.is_empty() { meta.cover = pg.folder.cover; }
                    let n = pg.medias.len();
                    fetched.extend(pg.medias);
                    if !pg.has_more || n == 0 { break; }
                }
            }

            // Compute unfavorited removals whenever folder was fetched (even when media_count changed!)
            let fetched_bvids: HashSet<&str> = fetched.iter().map(|m| m.bvid.as_str()).filter(|b| !b.is_empty()).collect();
            for (tid, bvid, _) in &local_tracks {
                if !fetched_bvids.contains(bvid.as_str()) { removed_ids.insert(tid.clone()); }
            }

            // Group already-expanded local multi-P tracks by bvid so incremental sync never clobbers P1..Pn!
            let mut local_by_bvid: HashMap<&str, Vec<(String, u32)>> = HashMap::new();
            for (tid, bvid, page) in &local_tracks { local_by_bvid.entry(bvid.as_str()).or_default().push((tid.clone(), *page)); }

            let mut added_in_folder = 0u32;
            let mut track_order: Vec<(String, usize)> = Vec::new();
            struct PendingUpsert {
                tid: String, item: FavMediaItem, cid: u64, page: u32, dur: u64, tname: String,
                parsed: ParsedTrack, tags_json: String, is_invalid: bool, is_new: bool, pages_json: String,
            }
            let mut upserts: Vec<PendingUpsert> = Vec::new();

            for (pos, item) in fetched.iter().enumerate() {
                if item.bvid.is_empty() { continue; }
                let is_invalid = item.attr != 0 || item.title == "已失效视频";
                let p2_known = existing_ids.contains(&format!("bili-{}-p2", item.bvid));

                if item.page_count > 1 && item.page_count <= 200 && !is_invalid {
                    if p2_known && !force_full {
                        // Already expanded locally: preserve all expanded P1..Pn rows without clobbering P1!
                        if let Some(existing_pages) = local_by_bvid.get(item.bvid.as_str()) {
                            for (tid, p_no) in existing_pages {
                                track_order.push((tid.clone(), pos * 1000 + *p_no as usize));
                            }
                            continue;
                        }
                    }
                    if let Ok(detail) = client.get_video_detail(&item.bvid).await {
                        let pages_json = serde_json::to_string(&detail.pages).unwrap_or_else(|_| "[]".into());
                        for p in &detail.pages {
                            let p_no = p.page.max(1);
                            let tid = format!("bili-{}-p{p_no}", item.bvid);
                            let is_new = !existing_ids.contains(&tid);
                            if is_new { added_in_folder += 1; }
                            let mut parsed = parser.parse(&item.title, &ParseContext { owner_name: detail.owner_name.clone(), owner_mid: detail.owner_mid, tname: detail.tname.clone(), part_name: p.part.clone(), desc: detail.desc.clone() });
                            parsed.title = format_multipage_title(&parsed.title, &p.part, &item.title, p_no, detail.pages.len());
                            let tags_json = serde_json::to_string(&parsed.tags).unwrap_or_else(|_| "[]".into());
                            let mut page_item = item.clone();
                            if let Some(ff) = p.first_frame.as_ref().filter(|s| !s.is_empty()) { page_item.cover = ff.clone(); }
                            upserts.push(PendingUpsert {
                                tid: tid.clone(), item: page_item, cid: p.cid, page: p_no,
                                dur: if p.duration > 0 { p.duration } else { item.duration },
                                tname: detail.tname.clone(), parsed, tags_json, is_invalid, is_new,
                                pages_json: if p_no == 1 { pages_json.clone() } else { "[]".into() },
                            });
                            track_order.push((tid, pos * 1000 + p_no as usize));
                        }
                        continue;
                    }
                }

                let tid = format!("bili-{}-p1", item.bvid);
                let is_new = !existing_ids.contains(&tid);
                if is_new && !is_invalid { added_in_folder += 1; }
                let parsed = parser.parse(&item.title, &ParseContext { owner_name: item.owner_name.clone(), owner_mid: item.owner_mid, tname: String::new(), part_name: String::new(), desc: item.intro.clone() });
                let tags_json = serde_json::to_string(&parsed.tags).unwrap_or_else(|_| "[]".into());
                upserts.push(PendingUpsert { tid: tid.clone(), item: item.clone(), cid: 0, page: 1, dur: item.duration, tname: String::new(), parsed, tags_json, is_invalid, is_new, pages_json: "[]".into() });
                track_order.push((tid, pos * 1000));
            }

            // Single atomic transaction for ALL track upserts + crate_tracks + invalidation of this folder!
            let crate_kind = if folder.is_season { "season" } else { "favorite" };
            let subtitle = format!("{} · {} 首", if folder.is_season { "合集" } else if folder.is_collected { "订阅收藏" } else { "收藏夹" }, meta.media_count.max(track_order.len() as u32));
            {
                let mut conn = self.lock_conn()?;
                let tx = conn.transaction().map_err(|e| e.to_string())?;
                for u in &upserts {
                    upsert_track(&tx, &TrackRow {
                        id: &u.tid, bvid: &u.item.bvid, aid: u.item.aid, cid: u.cid, page: u.page, raw_title: &u.item.title,
                        title: &u.parsed.title, artist: &u.parsed.artist_display, version: &u.parsed.version, tags_json: &u.tags_json,
                        confidence: u.parsed.confidence, rule_id: &u.parsed.rule_id, reason: &u.parsed.reason, manual: false,
                        duration_sec: u.dur, quality_label: "DASH 音频", cover_url: &u.item.cover, owner_mid: u.item.owner_mid,
                        owner_name: &u.item.owner_name, tname: &u.tname, is_invalid: u.is_invalid, fav_time: u.item.fav_time,
                        is_new: u.is_new, now, pages_json: &u.pages_json,
                    }, ConflictMode::FavSync).map_err(|e| e.to_string())?;
                }
                tx.execute(
                    "INSERT INTO crates (id,title,subtitle,kind,cover,remote_media_id,remote_count,sort_order,last_sync_at,custom_title,is_deleted)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,0,0)
                     ON CONFLICT(id) DO UPDATE SET
                       title=CASE WHEN crates.custom_title=0 THEN excluded.title ELSE crates.title END,
                       subtitle=CASE WHEN crates.custom_title=0 THEN excluded.subtitle ELSE crates.subtitle END,
                       cover=CASE WHEN excluded.cover!='' THEN excluded.cover ELSE crates.cover END,
                       remote_count=excluded.remote_count, last_sync_at=excluded.last_sync_at, is_deleted=0",
                    params![crate_id, meta.title, subtitle, crate_kind, meta.cover, meta.media_id as i64, meta.media_count as i64, idx as i32 + 10, now as i64],
                ).map_err(|e| e.to_string())?;
                let mut ct_stmt = tx.prepare_cached(
                    "INSERT INTO crate_tracks (crate_id, track_id, pos) SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM tracks WHERE id=?2 AND dismissed=1)
                     ON CONFLICT(crate_id, track_id) DO UPDATE SET pos=excluded.pos",
                ).map_err(|e| e.to_string())?;
                for (tid, pos) in &track_order { ct_stmt.execute(params![crate_id, tid, *pos as i64]).map_err(|e| e.to_string())?; }
                drop(ct_stmt);
                let mut inv_stmt = tx.prepare_cached(
                    "UPDATE tracks SET is_invalid = 1 WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM crate_tracks ct JOIN crates c ON c.id=ct.crate_id WHERE ct.track_id=?1 AND ct.crate_id!=?2 AND c.is_deleted=0)",
                ).map_err(|e| e.to_string())?;
                for rid in &removed_ids { inv_stmt.execute(params![rid, crate_id]).map_err(|e| e.to_string())?; }
                drop(inv_stmt);
                tx.commit().map_err(|e| e.to_string())?;
            }
            if added_in_folder > 0 {
                total_new += added_in_folder;
                folder_summaries.push(format!("+{} synced from「{}」", added_in_folder, folder.title));
            }
        }

        self.set_setting("last_sync_at", &now.to_string())?;
        self.invalidate_snapshot_cache();
        let snapshot = self.load_snapshot()?;
        let tracks_count = snapshot.crates.iter().map(|c| c.tracks.len()).sum();
        on_progress(SyncProgressEvent { stage: "done".into(), current: total_folders.max(1), total: total_folders.max(1), folder_title: "同步完成".into(), added_count: total_new });
        Ok(SyncResult { crates_count: snapshot.crates.len(), tracks_count, new_tracks_count: total_new, folder_summaries, snapshot })
    }

    fn read_crate_sync_state(&self, crate_id: &str) -> Result<(bool, u32, Vec<(String, String, u32)>, HashSet<String>), String> {
        let conn = self.lock_conn()?;
        let (is_del, prev_count): (bool, u32) = conn
            .prepare_cached("SELECT is_deleted, remote_count FROM crates WHERE id = ?1")
            .and_then(|mut s| s.query_row(params![crate_id], |r| Ok((r.get::<_, i64>(0)? != 0, r.get::<_, i64>(1)? as u32))))
            .unwrap_or((false, 0));
        let local_tracks = {
            let mut s = conn.prepare_cached("SELECT t.id, t.bvid, t.page FROM tracks t INNER JOIN crate_tracks ct ON t.id = ct.track_id WHERE ct.crate_id = ?1 ORDER BY ct.pos ASC, t.page ASC").map_err(|e| e.to_string())?;
            let rows = s.query_map(params![crate_id], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? as u32))).map_err(|e| e.to_string())?;
            rows.flatten().collect()
        };
        let dismissed = {
            let mut s = conn.prepare_cached("SELECT id FROM tracks WHERE dismissed = 1").map_err(|e| e.to_string())?;
            let rows = s.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
            rows.flatten().collect()
        };
        Ok((is_del, prev_count, local_tracks, dismissed))
    }

    pub fn load_snapshot_arc(&self) -> Result<Arc<LibrarySnapshot>, String> {
        if let Ok(g) = self.cached_snapshot.read() {
            if let Some(s) = g.as_ref() { return Ok(Arc::clone(s)); }
        }
        let fresh = Arc::new(self.load_snapshot_uncached()?);
        if let Ok(mut g) = self.cached_snapshot.write() { *g = Some(Arc::clone(&fresh)); }
        Ok(fresh)
    }

    pub fn load_snapshot(&self) -> Result<LibrarySnapshot, String> {
        Ok((*self.load_snapshot_arc()?).clone())
    }

    fn load_snapshot_uncached(&self) -> Result<LibrarySnapshot, String> {
        let conn = self.lock_conn()?;
        let raw_crates: Vec<(String, String, String, String, String, u64)> = {
            let mut s = conn.prepare_cached("SELECT id, title, subtitle, kind, cover, remote_media_id FROM crates WHERE is_deleted = 0 ORDER BY sort_order ASC, last_sync_at DESC").map_err(|e| e.to_string())?;
            let rows = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get::<_, i64>(5)? as u64))).map_err(|e| e.to_string())?;
            rows.flatten().collect()
        };
        let pages_by_bvid = load_pages_by_bvid(&conn);
        let empty_pages: Arc<[VideoPage]> = Arc::from([]);

        // Single joined query eliminates N+1 crate queries!
        let mut tracks_by_crate: HashMap<String, Vec<LibraryTrack>> = HashMap::with_capacity(raw_crates.len());
        {
            let mut s = conn.prepare_cached(
                "SELECT ct.crate_id, t.id, t.bvid, t.cid, t.page, t.raw_title, t.title, t.artist, t.version,
                        t.tags_json, t.confidence, t.rule_id, t.reason, t.duration_sec, t.quality_label,
                        t.cover_url, t.tname, t.is_invalid, t.is_new
                 FROM crate_tracks ct INNER JOIN tracks t ON t.id = ct.track_id INNER JOIN crates c ON c.id = ct.crate_id
                 WHERE c.is_deleted = 0 AND t.dismissed = 0 ORDER BY ct.crate_id, ct.pos ASC",
            ).map_err(|e| e.to_string())?;
            let rows = s.query_map([], |r| {
                let crate_id: String = r.get(0)?;
                let id: String = r.get(1)?;
                let bvid: String = r.get(2)?;
                let cid = r.get::<_, i64>(3)? as u64;
                let page = r.get::<_, i64>(4)? as u32;
                let title: String = r.get(6)?;
                let version: String = r.get(8)?;
                let tags_str: String = r.get(9)?;
                let conf: f32 = r.get(10)?;
                let dur = r.get::<_, i64>(13)? as u64;
                let tname: String = r.get(16)?;
                // O(1) Arc refcount clone instead of O(P^2) Vec<VideoPage> cloning!
                let pages = pages_by_bvid.get(&bvid).map(Arc::clone).unwrap_or_else(|| Arc::clone(&empty_pages));
                let (bpm, musical_key, energy) = fnv_track_features(&id, &title, cid, page, dur);
                let reason_tag = if !tname.is_empty() { format!("{tname} · {version}") } else { format!("置信度 {}%", (conf * 100.0).round() as u32) };
                Ok((crate_id, LibraryTrack {
                    id, bvid, cid, page, pages, raw_title: r.get(5)?, title, artist: r.get(7)?, version,
                    confidence: conf, rule_id: r.get(11)?, reason: r.get(12)?,
                    tags: if tags_str == "[]" { Vec::new() } else { serde_json::from_str(&tags_str).unwrap_or_default() },
                    duration_sec: dur, quality_label: r.get(14)?, cover_url: r.get(15)?,
                    bpm, musical_key, energy, reason_tag, is_invalid: r.get::<_, i64>(17)? != 0, is_new: r.get::<_, i64>(18)? != 0,
                }))
            }).map_err(|e| e.to_string())?;
            for (cid, trk) in rows.flatten() { tracks_by_crate.entry(cid).or_default().push(trk); }
        }

        let crates = raw_crates.into_iter().map(|(id, title, subtitle, kind, fallback_cover, remote_media_id)| {
            let tracks = tracks_by_crate.remove(&id).unwrap_or_default();
            // O(1) short-circuiting cover collector (max 4 distinct valid covers)
            let mut covers: Vec<String> = Vec::with_capacity(4);
            for t in &tracks {
                if !t.is_invalid && !t.cover_url.is_empty() && !covers.iter().any(|c| c == &t.cover_url) {
                    covers.push(t.cover_url.clone());
                    if covers.len() == 4 { break; }
                }
            }
            if covers.len() < 4 && covers.len() > 1 { covers.truncate(1); }
            if covers.is_empty() { covers.push(if !fallback_cover.is_empty() { fallback_cover } else { DEFAULT_CRATE_COVER.into() }); }
            let new_count = tracks.iter().filter(|t| t.is_new).count() as u32;
            let sort_key = infer_sort_key(&title);
            LibraryCrate { id, title, subtitle, kind, sort_key, covers, tracks, remote_media_id, new_count }
        }).collect();

        let pending = {
            let mut s = conn.prepare_cached(
                "SELECT DISTINCT t.id, t.raw_title, t.owner_name, t.owner_mid, t.bvid, t.cover_url, t.title, t.artist, t.version, t.confidence, t.rule_id, t.reason
                 FROM tracks t INNER JOIN crate_tracks ct ON t.id = ct.track_id INNER JOIN crates c ON ct.crate_id = c.id
                 WHERE c.is_deleted = 0 AND t.manual = 0 AND t.dismissed = 0 AND t.is_invalid = 0 AND t.confidence < ?1
                 ORDER BY t.created_at DESC LIMIT 60",
            ).map_err(|e| e.to_string())?;
            let rows = s.query_map(params![PENDING_THRESHOLD], |r| Ok(PendingParseItem {
                id: r.get(0)?, raw_title: r.get(1)?, owner: r.get(2)?, owner_mid: r.get::<_, i64>(3)? as u64,
                bvid: r.get(4)?, cover_url: r.get(5)?, guess_title: r.get(6)?, guess_artist: r.get(7)?,
                version: r.get(8)?, confidence: r.get(9)?, rule_id: r.get(10)?, reason: r.get(11)?,
            })).map_err(|e| e.to_string())?;
            rows.flatten().collect()
        };
        let liked_ids = {
            let mut s = conn.prepare_cached("SELECT id FROM tracks WHERE liked = 1 AND dismissed = 0").map_err(|e| e.to_string())?;
            let rows = s.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
            rows.flatten().collect()
        };
        let last_sync_at = conn.prepare_cached("SELECT v FROM app_kv WHERE k = 'last_sync_at'").ok()
            .and_then(|mut s| s.query_row([], |r| r.get::<_, String>(0)).ok())
            .and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);

        Ok(LibrarySnapshot { crates, pending, liked_ids, last_sync_at })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cleanup(p: &Path) {
        let _ = std::fs::remove_file(p);
        let _ = std::fs::remove_file(p.with_extension("db-wal"));
        let _ = std::fs::remove_file(p.with_extension("db-shm"));
    }

    #[test]
    fn stores_confirms_pending_and_likes_locally() {
        let tmp = std::env::temp_dir().join(format!("szx_lib_test_{}_{}.db", std::process::id(), now_millis()));
        cleanup(&tmp);
        let store = LibraryStore::open(&tmp).expect("open db");
        let detail = VideoDetail { bvid: "BV1GJ411x7h7".into(), aid: 123, cid: 456, title: "一段未按标准格式命名的夜间钢琴随想".into(), owner_name: "某钢琴UP".into(), owner_mid: 888, pic: "https://i0.hdslb.com/test.jpg".into(), duration_sec: 180, tname: "演奏".into(), desc: String::new(), pages: vec![] };
        let (trk, snap1) = store.upsert_online_track(&detail, 456, "", 1).expect("insert online");
        assert!(!snap1.crates.is_empty() && snap1.pending.len() == 1 && snap1.pending[0].id == trk.id);
        let snap2 = store.confirm_pending(&trk.id, "夜间钢琴随想", "某钢琴UP", "Instrumental").expect("confirm");
        assert!(snap2.pending.is_empty() && snap2.crates[0].tracks[0].title == "夜间钢琴随想" && snap2.crates[0].tracks[0].version == "Instrumental");
        assert_eq!(store.toggle_like(&trk.id).expect("like"), vec![trk.id]);
        cleanup(&tmp);
    }

    #[test]
    fn transfers_and_creates_crate_cleanly() {
        let tmp = std::env::temp_dir().join(format!("szx_lib_tr_{}_{}.db", std::process::id(), now_millis()));
        cleanup(&tmp);
        let store = LibraryStore::open(&tmp).expect("open db");
        let detail = VideoDetail { bvid: "BV1naxt6LECN".into(), aid: 9001, cid: 1001, title: "影之刃零 OST 合集".into(), owner_name: "灵游坊".into(), owner_mid: 777, pic: "https://i0.hdslb.com/cover.jpg".into(), duration_sec: 180, tname: "游戏原声".into(), desc: String::new(), pages: vec![] };
        store.upsert_online_track(&detail, 1001, "第一幕", 1).expect("p1");
        store.upsert_online_track(&detail, 1002, "第二幕", 2).expect("p2");
        let online_id = "crate-online-picks";
        let (new_id, snap) = store.create_crate_and_transfer("影之刃OST", "合集转移", online_id, Some("BV1naxt6LECN"), true).expect("transfer");
        assert!(snap.crates.iter().find(|c| c.id == online_id).unwrap().tracks.is_empty());
        assert_eq!(snap.crates.iter().find(|c| c.id == new_id).unwrap().tracks.len(), 2);
        let snap2 = store.transfer_tracks(&new_id, online_id, None, false).expect("copy back");
        assert_eq!(snap2.crates.iter().find(|c| c.id == online_id).unwrap().tracks.len(), 2);
        cleanup(&tmp);
    }

    #[test]
    fn multipage_titles_preserved_across_rule_reapply_and_reload() {
        let tmp = std::env::temp_dir().join(format!("szx_lib_mp_{}_{}.db", std::process::id(), now_millis()));
        cleanup(&tmp);
        let store = LibraryStore::open(&tmp).expect("open db");
        let detail = VideoDetail {
            bvid: "BV1naxt6LECN".into(), aid: 11754, cid: 101, title: "【影之刃零】特典音乐集·Hi-Res无损OST".into(),
            owner_name: "影之刃零".into(), owner_mid: 888, pic: "https://i0.hdslb.com/cover.jpg".into(), duration_sec: 220, tname: "游戏原声".into(), desc: String::new(),
            pages: vec![
                VideoPage { cid: 101, page: 1, part: "01 - 玉汝于成".into(), duration: 76, first_frame: None },
                VideoPage { cid: 102, page: 2, part: "02 - 今昼如昨".into(), duration: 144, first_frame: None },
            ],
        };
        store.upsert_online_track(&detail, 101, "01 - 玉汝于成", 1).expect("upsert multipage");
        store.add_custom_rule(0, "(?P<artist>[^《]+)《(?P<title>[^》]+)》", 110, "test").expect("add rule");
        let snap = store.load_snapshot().expect("snapshot");
        let c = snap.crates.first().expect("crate");
        assert_eq!(c.tracks.len(), 2);
        assert_eq!((c.tracks[0].title.as_str(), c.tracks[1].title.as_str()), ("玉汝于成", "今昼如昨"));
        assert_eq!((c.tracks[0].pages.len(), c.tracks[1].pages.len()), (2, 2));
        cleanup(&tmp);
    }
}
