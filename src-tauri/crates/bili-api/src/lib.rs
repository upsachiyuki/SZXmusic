use std::borrow::Cow;
use std::collections::{BTreeMap, HashSet};
use std::io::Read;
use std::sync::RwLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use md5::{Digest, Md5};
use qrcode::{render::svg, QrCode};
use reqwest::header::{HeaderMap, HeaderValue, COOKIE, ORIGIN, REFERER, SET_COOKIE, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;

const DESKTOP_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MIXIN_KEY_ENC_TAB: [usize; 64] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19,
    29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

#[derive(Debug, Error)]
pub enum BiliError {
    #[error("HTTP 请求失败: {0}")]
    Http(#[from] reqwest::Error),
    #[error("B站接口返回错误 ({code}): {message}")]
    Api { code: i64, message: String },
    #[error("缺少必要字段: {0}")]
    MissingField(&'static str),
    #[error("登录凭据无效或已过期，请重新扫码")]
    Unauthorized,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BiliCredentials {
    pub sessdata: String, pub bili_jct: String, pub dede_user_id: String,
    pub refresh_token: String, pub buvid3: Option<String>, pub buvid4: Option<String>,
}
impl BiliCredentials {
    pub fn is_logged_in(&self) -> bool { !self.sessdata.trim().is_empty() && !self.dede_user_id.trim().is_empty() }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrLoginStart { pub qrcode_key: String, pub url: String, pub svg: String }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrPollStatus {
    pub status: String, pub code: i64, pub message: String,
    #[serde(skip_serializing)] pub credentials: Option<BiliCredentials>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BiliUserInfo { pub is_login: bool, pub mid: u64, pub uname: String, pub face: String, pub vip_type: u8, pub vip_label: String }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FavFolder { pub media_id: u64, pub title: String, pub cover: String, pub media_count: u32, pub is_collected: bool, pub is_season: bool, pub mid: u64 }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FavResourceId { pub aid: u64, pub bvid: String, pub rtype: i64 }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FavMediaItem {
    pub aid: u64, pub bvid: String, pub title: String, pub cover: String, pub duration: u64,
    pub owner_mid: u64, pub owner_name: String, pub fav_time: u64, pub attr: i64, pub page_count: u32, pub intro: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FavListPage { pub folder: FavFolder, pub medias: Vec<FavMediaItem>, pub has_more: bool }

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct VideoPage { pub cid: u64, pub page: u32, pub part: String, pub duration: u64, pub first_frame: Option<String> }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoDetail {
    pub bvid: String, pub aid: u64, pub cid: u64, pub title: String, pub owner_name: String,
    pub owner_mid: u64, pub pic: String, pub duration_sec: u64, pub tname: String, pub desc: String, pub pages: Vec<VideoPage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioStreamCandidate {
    pub id: u32, pub quality_label: String, pub codec: String, pub mime_type: String,
    pub bandwidth: u64, pub base_url: String, pub backup_urls: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchVideoItem {
    pub bvid: String, pub aid: u64, pub title: String, pub author: String,
    pub mid: u64, pub pic: String, pub duration_sec: u64, pub play: u64, pub tag: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelatedVideoItem {
    pub bvid: String, pub aid: u64, pub cid: u64, pub title: String, pub owner_name: String,
    pub owner_mid: u64, pub pic: String, pub duration_sec: u64, pub tname: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLineItem { pub time_sec: f64, pub end_sec: f64, pub text: String, pub sub_text: Option<String>, pub kind: String }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackLyricsBundle {
    pub bvid: String, pub cid: u64, pub title: String, pub owner_name: String, pub duration_sec: u64,
    pub source_label: String, pub description: String, pub pages: Vec<VideoPage>,
    pub lines: Vec<LyricLineItem>, pub danmaku: Vec<LyricLineItem>,
}

#[derive(Debug, Clone)]
pub struct WbiKeys { pub img_key: String, pub sub_key: String }

impl WbiKeys {
    pub fn mixin_key(&self) -> String {
        let (a, b) = (self.img_key.as_bytes(), self.sub_key.as_bytes());
        let mut out = String::with_capacity(32);
        for &idx in &MIXIN_KEY_ENC_TAB {
            let byte = if idx < a.len() { a.get(idx) } else { b.get(idx - a.len()) };
            if let Some(&ch) = byte {
                out.push(ch as char);
                if out.len() == 32 { break; }
            }
        }
        out
    }
}

// Compact JSON extraction helpers (replaces 36 private wire DTO structs & serde monomorphizations)
fn js(v: &Value, k: &str) -> String { v.get(k).and_then(Value::as_str).unwrap_or("").to_string() }
fn js_opt<'a>(v: &'a Value, k1: &str, k2: &str) -> Option<&'a str> {
    v.get(k1).or_else(|| v.get(k2)).and_then(Value::as_str).filter(|s| !s.is_empty())
}
fn ju(v: &Value, k: &str) -> u64 { v.get(k).and_then(Value::as_u64).unwrap_or(0) }
fn ji(v: &Value, k: &str) -> i64 { v.get(k).and_then(Value::as_i64).unwrap_or(0) }
fn jf(v: &Value, k: &str) -> f64 { v.get(k).and_then(Value::as_f64).unwrap_or(0.0) }
fn jarr<'a>(v: &'a Value, k: &str) -> &'a [Value] { v.get(k).and_then(Value::as_array).map_or(&[], Vec::as_slice) }

fn format_cookie_header(c: &BiliCredentials) -> Option<String> {
    let mut out = String::new();
    for (k, v) in [
        ("buvid3", c.buvid3.as_deref().unwrap_or("")), ("buvid4", c.buvid4.as_deref().unwrap_or("")),
        ("SESSDATA", c.sessdata.as_str()), ("bili_jct", c.bili_jct.as_str()), ("DedeUserID", c.dede_user_id.as_str()),
    ] {
        if !v.is_empty() {
            if !out.is_empty() { out.push_str("; "); }
            out.push_str(k); out.push('='); out.push_str(v);
        }
    }
    (!out.is_empty()).then_some(out)
}

fn enc_q(s: &str) -> String { url::form_urlencoded::byte_serialize(s.as_bytes()).collect() }

pub struct BiliClient {
    http: reqwest::Client,
    creds: RwLock<BiliCredentials>,
    cached_cookie: RwLock<Option<(String, HeaderValue)>>,
    cached_wbi: RwLock<Option<(WbiKeys, String, Instant)>>,
    last_api_at: tokio::sync::Mutex<Option<Instant>>,
}

impl BiliClient {
    pub fn new() -> Result<Self, BiliError> {
        let mut h = HeaderMap::new();
        h.insert(USER_AGENT, HeaderValue::from_static(DESKTOP_UA));
        h.insert(REFERER, HeaderValue::from_static("https://www.bilibili.com/"));
        h.insert(ORIGIN, HeaderValue::from_static("https://www.bilibili.com"));
        let http = reqwest::Client::builder().default_headers(h).connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(20)).build()?;
        Ok(Self { http, creds: RwLock::new(BiliCredentials::default()), cached_cookie: RwLock::new(None), cached_wbi: RwLock::new(None), last_api_at: tokio::sync::Mutex::new(None) })
    }

    pub fn http(&self) -> &reqwest::Client { &self.http }

    fn refresh_cookie(&self, c: &BiliCredentials) {
        let built = format_cookie_header(c).and_then(|s| HeaderValue::from_str(&s).ok().map(|hv| (s, hv)));
        if let Ok(mut g) = self.cached_cookie.write() { *g = built; }
    }

    pub fn set_credentials(&self, creds: BiliCredentials) {
        self.refresh_cookie(&creds);
        if let Ok(mut g) = self.creds.write() { *g = creds; }
        if let Ok(mut w) = self.cached_wbi.write() { *w = None; }
    }

    pub fn clear_credentials(&self) {
        let next = {
            let mut g = self.creds.write().unwrap_or_else(|e| e.into_inner());
            let next = BiliCredentials { buvid3: g.buvid3.take(), buvid4: g.buvid4.take(), ..Default::default() };
            *g = next.clone();
            next
        };
        self.refresh_cookie(&next);
        if let Ok(mut w) = self.cached_wbi.write() { *w = None; }
    }

    pub fn credentials(&self) -> BiliCredentials { self.creds.read().map(|g| g.clone()).unwrap_or_default() }
    pub fn cookie_header(&self) -> Option<String> { self.cached_cookie.read().ok().and_then(|g| g.as_ref().map(|(s, _)| s.clone())) }
    fn cookie_hv(&self) -> Option<HeaderValue> { self.cached_cookie.read().ok().and_then(|g| g.as_ref().map(|(_, h)| h.clone())) }

    pub async fn init_fingerprint(&self) -> Result<(), BiliError> {
        if self.creds.read().is_ok_and(|c| c.buvid3.is_some()) { return Ok(()); }
        let v: Value = self.http.get("https://api.bilibili.com/x/frontend/finger/spi").send().await?.json().await?;
        if ji(&v, "code") == 0 {
            if let Some(d) = v.get("data") {
                let updated = {
                    let mut g = self.creds.write().unwrap_or_else(|e| e.into_inner());
                    g.buvid3 = Some(js(d, "b_3"));
                    g.buvid4 = Some(js(d, "b_4"));
                    g.clone()
                };
                self.refresh_cookie(&updated);
            }
        }
        Ok(())
    }

    async fn send_with_backoff(&self, url: &str) -> Result<reqwest::Response, BiliError> {
        {
            let mut last = self.last_api_at.lock().await;
            if let Some(prev) = *last {
                let elapsed = prev.elapsed();
                if elapsed < Duration::from_millis(120) { tokio::time::sleep(Duration::from_millis(120) - elapsed).await; }
            }
            *last = Some(Instant::now());
        }
        let cookie = self.cookie_hv();
        for attempt in 0..2 {
            let mut req = self.http.get(url);
            if let Some(c) = &cookie { req = req.header(COOKIE, c); }
            let resp = req.send().await?;
            if attempt == 0 && matches!(resp.status().as_u16(), 412 | 429) {
                tokio::time::sleep(Duration::from_millis(850)).await;
                continue;
            }
            return Ok(resp);
        }
        unreachable!()
    }

    async fn get_data(&self, url: &str, field: &'static str) -> Result<Value, BiliError> {
        let v: Value = self.send_with_backoff(url).await?.json().await?;
        let code = ji(&v, "code");
        if code == -101 { return Err(BiliError::Unauthorized); }
        if code != 0 { return Err(BiliError::Api { code, message: js(&v, "message") }); }
        v.get("data").filter(|d| !d.is_null()).cloned().ok_or(BiliError::MissingField(field))
    }

    async fn get_wbi_data(&self, endpoint: &str, params: &[(&str, String)], field: &'static str) -> Result<Value, BiliError> {
        let _ = self.init_fingerprint().await;
        for attempt in 0..2 {
            let (_, mixin) = self.fetch_wbi_keys_and_mixin().await?;
            let mut pairs: Vec<(&str, &str)> = params.iter().map(|(k, v)| (*k, v.as_str())).collect();
            pairs.sort_unstable_by_key(|(k, _)| *k);
            let url = format!("{endpoint}?{}", sign_wbi_sorted(&pairs, &mixin, &now_unix_secs_str()));
            let v: Value = self.send_with_backoff(&url).await?.json().await?;
            let code = ji(&v, "code");
            if attempt == 0 && matches!(code, -352 | -412) {
                if let Ok(mut w) = self.cached_wbi.write() { *w = None; }
                continue;
            }
            if code != 0 { return Err(BiliError::Api { code, message: js(&v, "message") }); }
            return v.get("data").filter(|d| !d.is_null()).cloned().ok_or(BiliError::MissingField(field));
        }
        unreachable!()
    }

    pub async fn qr_generate(&self) -> Result<QrLoginStart, BiliError> {
        let _ = self.init_fingerprint().await;
        let d = self.get_data("https://passport.bilibili.com/x/passport-login/web/qrcode/generate", "qr.data").await?;
        let (url, qrcode_key) = (js(&d, "url"), js(&d, "qrcode_key"));
        let qr = QrCode::new(url.as_bytes()).map_err(|_| BiliError::MissingField("qr.svg"))?;
        let svg_str = qr.render().min_dimensions(200, 200).dark_color(svg::Color("#141413")).light_color(svg::Color("#faf9f5")).build();
        Ok(QrLoginStart { qrcode_key, url, svg: svg_str })
    }

    pub async fn qr_poll(&self, qrcode_key: &str) -> Result<QrPollStatus, BiliError> {
        let url = format!("https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key={}", enc_q(qrcode_key));
        let resp = self.send_with_backoff(&url).await?;
        let (mut sessdata, mut bili_jct, mut dede_user_id) = (String::new(), String::new(), String::new());
        for val in resp.headers().get_all(SET_COOKIE) {
            if let Some((k, v)) = val.to_str().ok().and_then(|s| s.split(';').next()?.split_once('=')) {
                let v = v.trim();
                if v.is_empty() { continue; }
                match k.trim() { "SESSDATA" => sessdata = v.into(), "bili_jct" => bili_jct = v.into(), "DedeUserID" => dede_user_id = v.into(), _ => {} }
            }
        }
        let body: Value = resp.json().await?;
        let top_code = ji(&body, "code");
        if top_code != 0 { return Err(BiliError::Api { code: top_code, message: js(&body, "message") }); }
        let d = body.get("data").filter(|x| !x.is_null()).ok_or(BiliError::MissingField("qr.poll.data"))?;
        let code = ji(d, "code");
        let status = match code { 0 => "confirmed", 86101 => "waiting", 86090 => "scanned", 86038 => "expired", _ => "error" }.to_string();

        let credentials = if code == 0 {
            if let Ok(parsed) = url::Url::parse(&js(d, "url")) {
                for (k, v) in parsed.query_pairs() {
                    if v.is_empty() { continue; }
                    match k.as_ref() {
                        "SESSDATA" if sessdata.is_empty() => sessdata = v.into_owned(),
                        "bili_jct" if bili_jct.is_empty() => bili_jct = v.into_owned(),
                        "DedeUserID" if dede_user_id.is_empty() => dede_user_id = v.into_owned(),
                        _ => {}
                    }
                }
            }
            let prev = self.credentials();
            let creds = BiliCredentials { sessdata, bili_jct, dede_user_id, refresh_token: js(d, "refresh_token"), buvid3: prev.buvid3, buvid4: prev.buvid4 };
            self.set_credentials(creds.clone());
            Some(creds)
        } else { None };
        Ok(QrPollStatus { status, code, message: js(d, "message"), credentials })
    }

    async fn fetch_nav_raw(&self) -> Result<(i64, Value), BiliError> {
        let _ = self.init_fingerprint().await;
        let v: Value = self.send_with_backoff("https://api.bilibili.com/x/web-interface/nav").await?.json().await?;
        let data = v.get("data").filter(|d| !d.is_null()).cloned().ok_or(BiliError::MissingField("nav.data"))?;
        if let Some(wbi) = data.get("wbi_img") {
            let keys = WbiKeys { img_key: extract_key_from_url(&js(wbi, "img_url")), sub_key: extract_key_from_url(&js(wbi, "sub_url")) };
            let mixin = keys.mixin_key();
            if let Ok(mut g) = self.cached_wbi.write() { *g = Some((keys, mixin, Instant::now())); }
        }
        Ok((ji(&v, "code"), data))
    }

    pub async fn get_nav_user(&self) -> Result<BiliUserInfo, BiliError> {
        let (code, d) = self.fetch_nav_raw().await?;
        let vip_type = ju(&d, "vipType") as u8;
        let vip_label = d.pointer("/vip_label/text").and_then(Value::as_str).filter(|t| !t.is_empty()).map(str::to_string)
            .unwrap_or_else(|| match vip_type { 2.. => "年度大会员", 1 => "大会员", 0 => "正式会员" }.into());
        Ok(BiliUserInfo {
            is_login: d.get("isLogin").and_then(Value::as_bool).unwrap_or(false) && code == 0,
            mid: ju(&d, "mid"), uname: js(&d, "uname"), face: normalize_bili_image_url(&js(&d, "face")), vip_type, vip_label,
        })
    }

    async fn fetch_wbi_keys_and_mixin(&self) -> Result<(WbiKeys, String), BiliError> {
        if let Ok(g) = self.cached_wbi.read() {
            if let Some((keys, mixin, ts)) = g.as_ref() {
                if ts.elapsed() < Duration::from_secs(6 * 3600) { return Ok((keys.clone(), mixin.clone())); }
            }
        }
        let (_, d) = self.fetch_nav_raw().await?;
        let wbi = d.get("wbi_img").ok_or(BiliError::MissingField("nav.wbi_img"))?;
        let keys = WbiKeys { img_key: extract_key_from_url(&js(wbi, "img_url")), sub_key: extract_key_from_url(&js(wbi, "sub_url")) };
        let mixin = keys.mixin_key();
        if let Ok(mut g) = self.cached_wbi.write() { *g = Some((keys.clone(), mixin.clone(), Instant::now())); }
        Ok((keys, mixin))
    }

    pub async fn fetch_wbi_keys(&self) -> Result<WbiKeys, BiliError> { Ok(self.fetch_wbi_keys_and_mixin().await?.0) }

    pub async fn list_created_favorites(&self, mid: u64) -> Result<Vec<FavFolder>, BiliError> {
        let d = self.get_data(&format!("https://api.bilibili.com/x/v3/fav/folder/created/list-all?up_mid={mid}"), "fav.created").await?;
        Ok(jarr(&d, "list").iter().map(|f| FavFolder {
            media_id: ju(f, "id"), title: js(f, "title"), cover: normalize_bili_image_url(&js(f, "cover")),
            media_count: ju(f, "media_count") as u32, is_collected: false, is_season: false,
            mid: { let m = ju(f, "mid"); if m == 0 { mid } else { m } },
        }).collect())
    }

    pub async fn list_collected_folders(&self, mid: u64) -> Result<Vec<FavFolder>, BiliError> {
        let mut out = Vec::new();
        for pn in 1..=3 {
            let v: Value = self.send_with_backoff(&format!("https://api.bilibili.com/x/v3/fav/folder/collected/list?up_mid={mid}&pn={pn}&ps=50&platform=web")).await?.json().await?;
            if ji(&v, "code") != 0 { break; }
            let list = v.get("data").map_or(&[][..], |d| jarr(d, "list"));
            out.extend(list.iter().map(|f| FavFolder {
                media_id: ju(f, "id"), title: js(f, "title"), cover: normalize_bili_image_url(&js(f, "cover")),
                media_count: ju(f, "media_count") as u32, is_collected: true, is_season: ji(f, "type") == 21, mid: ju(f, "mid"),
            }));
            if list.len() < 50 { break; }
        }
        Ok(out)
    }

    pub async fn list_all_favorites(&self, mid: u64) -> Result<Vec<FavFolder>, BiliError> {
        let (created_res, collected_res) = tokio::join!(self.list_created_favorites(mid), self.list_collected_folders(mid));
        let mut folders = created_res?;
        if let Ok(collected) = collected_res {
            for f in collected {
                if !folders.iter().any(|e| e.media_id == f.media_id && e.is_season == f.is_season) {
                    folders.push(f);
                }
            }
        }
        Ok(folders)
    }

    pub async fn get_favorite_resource_ids(&self, media_id: u64) -> Result<Vec<FavResourceId>, BiliError> {
        let d = self.get_data(&format!("https://api.bilibili.com/x/v3/fav/resource/ids?media_id={media_id}"), "fav.ids").await?;
        Ok(d.as_array().into_iter().flatten().filter_map(|i| {
            Some(FavResourceId { aid: ju(i, "id"), bvid: js_opt(i, "bvid", "bv_id")?.into(), rtype: ji(i, "type") })
        }).collect())
    }

    pub async fn get_favorite_list_page(&self, media_id: u64, pn: u32, ps: u32) -> Result<FavListPage, BiliError> {
        let d = self.get_data(&format!("https://api.bilibili.com/x/v3/fav/resource/list?media_id={media_id}&pn={pn}&ps={ps}&platform=web"), "fav.resource.data").await?;
        let info = d.get("info").filter(|x| !x.is_null()).ok_or(BiliError::MissingField("fav.resource.info"))?;
        let folder = FavFolder {
            media_id: ju(info, "id"), title: js(info, "title"), cover: normalize_bili_image_url(&js(info, "cover")),
            media_count: ju(info, "media_count") as u32, is_collected: false, is_season: false, mid: ju(info, "mid"),
        };
        let medias = jarr(&d, "medias").iter().filter_map(|m| {
            let bvid = js_opt(m, "bvid", "bv_id")?.to_string();
            let up = m.get("upper");
            Some(FavMediaItem {
                aid: ju(m, "id"), bvid, title: js(m, "title"), cover: normalize_bili_image_url(&js(m, "cover")),
                duration: ju(m, "duration"), owner_mid: up.map_or(0, |u| ju(u, "mid")),
                owner_name: up.map(|u| js(u, "name")).filter(|s| !s.is_empty()).unwrap_or_else(|| "未知UP主".into()),
                fav_time: ju(m, "fav_time"), attr: ji(m, "attr"), page_count: (ju(m, "page") as u32).max(1), intro: js(m, "intro"),
            })
        }).collect();
        Ok(FavListPage { folder, medias, has_more: d.get("has_more").and_then(Value::as_bool).unwrap_or(false) })
    }

    pub async fn get_season_archives(&self, mid: u64, season_id: u64, pn: u32, ps: u32) -> Result<(FavFolder, Vec<FavMediaItem>, bool), BiliError> {
        let d = self.get_data(&format!("https://api.bilibili.com/x/polymer/web-space/seasons_archives_list?mid={mid}&season_id={season_id}&sort_reverse=false&page_num={pn}&page_size={ps}"), "season.data").await?;
        let meta = d.get("meta").filter(|x| !x.is_null()).ok_or(BiliError::MissingField("season.meta"))?;
        let fmid = { let m = ju(meta, "mid"); if m == 0 { mid } else { m } };
        let folder = FavFolder {
            media_id: ju(meta, "season_id"), title: js(meta, "name"), cover: normalize_bili_image_url(&js(meta, "cover")),
            media_count: ju(meta, "total") as u32, is_collected: true, is_season: true, mid: fmid,
        };
        let has_more = d.get("page").is_some_and(|p| ju(p, "page_num").saturating_mul(ju(p, "page_size")) < ju(p, "total"));
        let items = jarr(&d, "archives").iter().map(|a| FavMediaItem {
            aid: ju(a, "aid"), bvid: js(a, "bvid"), title: js(a, "title"), cover: normalize_bili_image_url(&js(a, "pic")),
            duration: ju(a, "duration"), owner_mid: fmid, owner_name: String::new(), fav_time: ju(a, "pubdate"), attr: 0, page_count: 1, intro: String::new(),
        }).collect();
        Ok((folder, items, has_more))
    }

    pub async fn get_video_detail(&self, bvid: &str) -> Result<VideoDetail, BiliError> {
        let _ = self.init_fingerprint().await;
        let d = self.get_data(&format!("https://api.bilibili.com/x/web-interface/view?bvid={}", enc_q(bvid)), "view.data").await?;
        let pages = jarr(&d, "pages").iter().map(|p| VideoPage {
            cid: ju(p, "cid"), page: ju(p, "page") as u32, part: js(p, "part"), duration: ju(p, "duration"),
            first_frame: p.get("first_frame").and_then(Value::as_str).filter(|s| !s.trim().is_empty()).map(normalize_bili_image_url),
        }).collect();
        let owner = d.get("owner");
        Ok(VideoDetail {
            bvid: js(&d, "bvid"), aid: ju(&d, "aid"), cid: ju(&d, "cid"), title: js(&d, "title"),
            owner_name: owner.map_or_else(String::new, |o| js(o, "name")), owner_mid: owner.map_or(0, |o| ju(o, "mid")),
            pic: normalize_bili_image_url(&js(&d, "pic")), duration_sec: ju(&d, "duration"), tname: js(&d, "tname"), desc: js(&d, "desc"), pages,
        })
    }

    pub async fn search_videos(&self, keyword: &str, pn: u32) -> Result<Vec<SearchVideoItem>, BiliError> {
        let d = self.get_wbi_data("https://api.bilibili.com/x/web-interface/wbi/search/type", &[
            ("search_type", "video".into()), ("keyword", keyword.into()), ("page", pn.max(1).to_string()), ("page_size", "20".into()),
        ], "search.data").await?;
        Ok(jarr(&d, "result").iter().filter(|i| !js(i, "bvid").is_empty()).map(|i| SearchVideoItem {
            bvid: js(i, "bvid"), aid: ju(i, "aid"), title: strip_search_highlight(&js(i, "title")), author: js(i, "author"),
            mid: ju(i, "mid"), pic: normalize_bili_image_url(&js(i, "pic")), duration_sec: parse_duration_str(&js(i, "duration")),
            play: ju(i, "play"), tag: js(i, "tag"),
        }).collect())
    }

    pub async fn get_related_videos(&self, bvid: &str) -> Result<Vec<RelatedVideoItem>, BiliError> {
        let _ = self.init_fingerprint().await;
        let d = self.get_data(&format!("https://api.bilibili.com/x/web-interface/archive/related?bvid={}", enc_q(bvid)), "related.data").await?;
        Ok(d.as_array().into_iter().flatten().filter(|r| !js(r, "bvid").is_empty()).map(|r| {
            let o = r.get("owner");
            RelatedVideoItem {
                bvid: js(r, "bvid"), aid: ju(r, "aid"), cid: ju(r, "cid"), title: js(r, "title"),
                owner_name: o.map(|x| js(x, "name")).filter(|s| !s.is_empty()).unwrap_or_else(|| "未知UP主".into()),
                owner_mid: o.map_or(0, |x| ju(x, "mid")), pic: normalize_bili_image_url(&js(r, "pic")),
                duration_sec: ju(r, "duration"), tname: js(r, "tname"),
            }
        }).collect())
    }

    pub async fn get_dash_audio_streams(&self, bvid: &str, cid: u64) -> Result<Vec<AudioStreamCandidate>, BiliError> {
        let d = self.get_wbi_data("https://api.bilibili.com/x/player/wbi/playurl", &[
            ("bvid", bvid.into()), ("cid", cid.to_string()), ("qn", "120".into()), ("fnval", "4048".into()), ("fnver", "0".into()), ("fourk", "1".into()),
        ], "playurl.data").await?;
        let dash = d.get("dash").filter(|x| !x.is_null()).ok_or(BiliError::MissingField("playurl.data.dash"))?;
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        if let Some(flac) = dash.pointer("/flac/audio").and_then(parse_dash_stream) {
            seen.insert(flac.id);
            out.push(flac);
        }
        let mut std_streams: Vec<_> = jarr(dash, "audio").iter().filter_map(parse_dash_stream)
            .filter(|s| s.id != 30250 && seen.insert(s.id)).collect();
        std_streams.sort_by_key(|s| std::cmp::Reverse(quality_rank(s.id, s.bandwidth)));
        out.extend(std_streams);
        if out.is_empty() { return Err(BiliError::MissingField("dash.audio")); }
        Ok(out)
    }

    pub async fn get_track_lyrics_bundle(
        &self, bvid: &str, cid_override: Option<u64>, title_hint: &str, artist_hint: &str,
    ) -> Result<TrackLyricsBundle, BiliError> {
        let detail = self.get_video_detail(bvid).await?;
        let target_cid = cid_override.filter(|&c| c > 0).unwrap_or(detail.cid);
        let target_page = detail.pages.iter().find(|p| p.cid == target_cid);
        let target_duration = target_page.map(|p| p.duration).filter(|&d| d > 0).unwrap_or(detail.duration_sec);
        let part_hint = target_page.map(|p| p.part.as_str()).unwrap_or("");
        let (target_song, inferred_artist) = extract_song_and_artist_hint(&detail.title, title_hint, part_hint, artist_hint);
        let skip_lyrics = is_strict_instrumental(&target_song, part_hint, &detail.title);

        let lyrics_fut = async {
            let mut metas = self.fetch_subtitles_meta(&detail.bvid, target_cid).await;
            metas.sort_by_key(|(lan, doc, _, ai)| subtitle_priority_rank(lan, doc, *ai));
            for (lan, lan_doc, raw_url, ai_type) in metas {
                let sub_url = normalize_bili_image_url(&raw_url);
                if sub_url.is_empty() { continue; }
                let Ok(resp) = self.http.get(&sub_url).header(REFERER, "https://www.bilibili.com/").timeout(Duration::from_secs(6)).send().await else { continue };
                if !resp.status().is_success() { continue; }
                let Ok(body) = resp.json::<Value>().await else { continue };
                let parsed: Vec<LyricLineItem> = jarr(&body, "body").iter().filter_map(|b| {
                    let text = js(b, "content");
                    let t = text.trim();
                    let from = jf(b, "from");
                    if t.is_empty() || !from.is_finite() || from < 0.0 { return None; }
                    let to = jf(b, "to");
                    Some(LyricLineItem {
                        time_sec: from,
                        end_sec: (if to.is_finite() { to } else { from + 1.2 }).max(from + 1.2),
                        text: t.to_string(),
                        sub_text: (!lan_doc.is_empty()).then(|| lan_doc.clone()),
                        kind: "subtitle".into(),
                    })
                }).collect();
                if !parsed.is_empty() {
                    let badge = if lan.starts_with("ai-") || ai_type != 0 { "AI 原视频字幕" } else { "原视频 CC 字幕" };
                    let lang = if lan_doc.is_empty() { lan.as_str() } else { lan_doc.as_str() };
                    return (format!("{badge} ({lang})"), parsed);
                }
            }
            if !target_song.is_empty() && !skip_lyrics {
                if let Some(found) = self.search_aligned_lyrics(&target_song, &inferred_artist, target_duration).await {
                    return found;
                }
            }
            (String::new(), Vec::new())
        };

        let ((mut source_label, lines), danmaku_res) = tokio::join!(lyrics_fut, self.fetch_danmaku_lines(detail.aid, target_cid, target_duration));
        let danmaku = danmaku_res.unwrap_or_default();
        if lines.is_empty() {
            source_label = if skip_lyrics { "纯音乐 / 器乐曲目（无原字幕）" } else { "暂无视频原字幕，未匹配到对齐歌词" }.into();
        }
        if !danmaku.is_empty() { source_label = format!("{source_label} · 含 {} 条 B 站时间轴弹幕", danmaku.len()); }
        Ok(TrackLyricsBundle {
            bvid: detail.bvid, cid: target_cid, title: detail.title, owner_name: detail.owner_name,
            duration_sec: target_duration, source_label, description: detail.desc, pages: detail.pages, lines, danmaku,
        })
    }

    async fn fetch_subtitles_meta(&self, bvid: &str, cid: u64) -> Vec<(String, String, String, i32)> {
        let extract = |v: &Value| -> Vec<(String, String, String, i32)> {
            v.pointer("/subtitle/subtitles").and_then(Value::as_array).into_iter().flatten()
                .map(|m| (js(m, "lan"), js(m, "lan_doc"), js(m, "subtitle_url"), ji(m, "ai_type") as i32)).collect()
        };
        if let Ok(d) = self.get_wbi_data("https://api.bilibili.com/x/player/wbi/v2", &[("bvid", bvid.into()), ("cid", cid.to_string())], "player.v2").await {
            let subs = extract(&d);
            if !subs.is_empty() { return subs; }
        }
        let fb = format!("https://api.bilibili.com/x/player/v2?bvid={}&cid={cid}", enc_q(bvid));
        if let Ok(resp) = self.send_with_backoff(&fb).await {
            if let Ok(v) = resp.json::<Value>().await {
                if let Some(d) = v.get("data") { return extract(d); }
            }
        }
        Vec::new()
    }

    async fn search_aligned_lyrics(&self, song_title: &str, artist: &str, target_duration: u64) -> Option<(String, Vec<LyricLineItem>)> {
        let (kt, ka_t) = (normalize_match_key(song_title), normalize_match_key(artist));
        if kt.is_empty() { return None; }
        let mut best: Option<(i32, String, Vec<LyricLineItem>)> = None;

        let enc_t = enc_q(song_title);
        let mut urls = Vec::with_capacity(3);
        if !artist.is_empty() {
            urls.push(format!("https://lrclib.net/api/search?track_name={enc_t}&artist_name={}", enc_q(artist)));
            urls.push(format!("https://lrclib.net/api/search?q={}", enc_q(&format!("{song_title} {artist}"))));
        }
        urls.push(format!("https://lrclib.net/api/search?q={enc_t}"));

        for url in urls {
            let Ok(resp) = self.http.get(&url).timeout(Duration::from_millis(3500)).send().await else { continue };
            if !resp.status().is_success() { continue; }
            let Ok(items) = resp.json::<Vec<Value>>().await else { continue };
            for hit in items {
                let Some(synced) = hit.get("syncedLyrics").and_then(Value::as_str).filter(|s| !s.is_empty()) else { continue };
                let cand_title = js(&hit, "trackName");
                let Some(base) = score_keys_and_duration(&kt, &normalize_match_key(&cand_title), target_duration, jf(&hit, "duration")) else { continue };
                let parsed = parse_lrc_lines(synced, target_duration as f64);
                let cand_artist = js(&hit, "artistName");
                if let Some(score) = finish_lyric_score(base, &ka_t, &cand_artist, &parsed) {
                    if best.as_ref().is_none_or(|b| score > b.0) {
                        let lbl = if cand_artist.is_empty() { format!("对齐歌词 · {cand_title} (LRCLIB)") } else { format!("对齐歌词 · {cand_title} - {cand_artist} (LRCLIB)") };
                        best = Some((score, lbl, parsed));
                    }
                }
            }
            if best.as_ref().is_some_and(|b| b.0 >= 120) { break; }
        }
        if best.is_none() {
            let kw = if artist.is_empty() { song_title.to_string() } else { format!("{song_title} {artist}") };
            best = self.search_netease_lyrics(&kw, &kt, &ka_t, target_duration).await;
        }
        best.map(|(_, l, lines)| (l, lines))
    }

    async fn search_netease_lyrics(&self, query: &str, kt: &str, ka_t: &str, target_duration: u64) -> Option<(i32, String, Vec<LyricLineItem>)> {
        let resp = self.http.post("https://music.163.com/api/search/get").header(REFERER, "https://music.163.com/")
            .form(&[("s", query), ("type", "1"), ("limit", "5")]).timeout(Duration::from_millis(3500)).send().await.ok()?;
        if !resp.status().is_success() { return None; }
        let v: Value = resp.json().await.ok()?;
        let songs = v.pointer("/result/songs").and_then(Value::as_array)?;
        let mut best: Option<(i32, String, Vec<LyricLineItem>)> = None;
        for s in songs.iter().take(4) {
            let name = js(s, "name");
            let cand_dur = ju(s, "duration") as f64 / 1000.0;
            let Some(base) = score_keys_and_duration(kt, &normalize_match_key(&name), target_duration, cand_dur) else { continue };
            let cand_artist = jarr(s, "artists").iter().map(|a| js(a, "name")).filter(|n| !n.is_empty()).collect::<Vec<_>>().join(" / ");
            let lrc_url = format!("https://music.163.com/api/song/lyric?id={}&lv=1&kv=1&tv=-1", ju(s, "id"));
            let Ok(r) = self.http.get(&lrc_url).header(REFERER, "https://music.163.com/").timeout(Duration::from_millis(3000)).send().await else { continue };
            let Ok(lv) = r.json::<Value>().await else { continue };
            let Some(raw_lrc) = lv.pointer("/lrc/lyric").and_then(Value::as_str).filter(|s| !s.is_empty()) else { continue };
            let parsed = parse_lrc_lines(raw_lrc, target_duration as f64);
            if let Some(score) = finish_lyric_score(base, ka_t, &cand_artist, &parsed) {
                if best.as_ref().is_none_or(|b| score > b.0) {
                    let lbl = if cand_artist.is_empty() { format!("对齐歌词 · {name} (云音乐)") } else { format!("对齐歌词 · {name} - {cand_artist} (云音乐)") };
                    best = Some((score, lbl, parsed));
                }
            }
        }
        best
    }

    async fn fetch_danmaku_lines(&self, aid: u64, cid: u64, duration_sec: u64) -> Result<Vec<LyricLineItem>, BiliError> {
        let _ = self.init_fingerprint().await;
        if aid > 0 && cid > 0 {
            let max_seg = if duration_sec > 720 { 3 } else if duration_sec > 360 { 2 } else { 1 };
            let mut seg_items = Vec::new();
            for seg in 1..=max_seg {
                let url = format!("https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid={cid}&pid={aid}&segment_index={seg}");
                if let Ok(r) = self.send_with_backoff(&url).await {
                    if r.status().is_success() {
                        if let Ok(bytes) = r.bytes().await { parse_danmaku_seg_proto_raw(&bytes, &mut seg_items); }
                    }
                }
            }
            if !seg_items.is_empty() { return Ok(dedup_and_cap_danmaku(seg_items)); }
        }
        for url in [format!("https://comment.bilibili.com/{cid}.xml"), format!("https://api.bilibili.com/x/v1/dm/list.so?oid={cid}")] {
            if let Ok(r) = self.send_with_backoff(&url).await {
                if r.status().is_success() {
                    if let Ok(bytes) = r.bytes().await {
                        let items = parse_danmaku_xml(&decode_danmaku_bytes(&bytes));
                        if !items.is_empty() { return Ok(items); }
                    }
                }
            }
        }
        Ok(Vec::new())
    }
}

fn parse_dash_stream(v: &Value) -> Option<AudioStreamCandidate> {
    let base_url = js_opt(v, "baseUrl", "base_url")?.to_string();
    let id = ju(v, "id") as u32;
    let backup_urls = v.get("backupUrl").or_else(|| v.get("backup_url")).and_then(Value::as_array)
        .into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect();
    Some(AudioStreamCandidate {
        id,
        quality_label: match id { 30251 => "Hi-Res FLAC".into(), 30280 => "192K AAC".into(), 30232 => "132K AAC".into(), 30216 => "64K AAC".into(), o => format!("ID-{o}") },
        codec: js(v, "codecs"),
        mime_type: js_opt(v, "mimeType", "mime_type").unwrap_or("").into(),
        bandwidth: ju(v, "bandwidth"),
        base_url,
        backup_urls,
    })
}

pub fn normalize_bili_image_url(raw: &str) -> String {
    let t = raw.trim();
    if t.is_empty() { String::new() }
    else if t.starts_with("//") { format!("https:{t}") }
    else if let Some(rest) = t.strip_prefix("http://") { format!("https://{rest}") }
    else { t.to_string() }
}

/// Single-pass UTF-8-safe XML entity & highlight stripper (first-byte dispatch, zero double-decode, zero-copy fast path).
fn clean_entities_and_highlight(s: &str, strip_em: bool) -> Cow<'_, str> {
    if !s.as_bytes().iter().any(|&b| b == b'&' || (strip_em && b == b'<')) {
        return Cow::Borrowed(s.trim());
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while !rest.is_empty() {
        let b0 = rest.as_bytes()[0];
        if strip_em && b0 == b'<' {
            if let Some(a) = rest.strip_prefix("<em class=\"keyword\">").or_else(|| rest.strip_prefix("<em>")).or_else(|| rest.strip_prefix("</em>")) {
                rest = a; continue;
            }
        } else if b0 == b'&' && rest.len() >= 4 {
            let matched = match rest.as_bytes()[1] {
                b'a' => rest.strip_prefix("&amp;").map(|a| ("&", a)).or_else(|| rest.strip_prefix("&apos;").map(|a| ("'", a))),
                b'l' => rest.strip_prefix("&lt;").map(|a| ("<", a)),
                b'g' => rest.strip_prefix("&gt;").map(|a| (">", a)),
                b'q' => rest.strip_prefix("&quot;").map(|a| ("\"", a)),
                b'#' => rest.strip_prefix("&#39;").map(|a| ("'", a)),
                b'n' => rest.strip_prefix("&nbsp;").map(|a| (" ", a)),
                _ => None,
            };
            if let Some((rep, a)) = matched { out.push_str(rep); rest = a; continue; }
        }
        let next = rest.as_bytes()[1..].iter().position(|&b| b == b'&' || (strip_em && b == b'<')).map_or(rest.len(), |p| p + 1);
        out.push_str(&rest[..next]);
        rest = &rest[next..];
    }
    let trimmed = out.trim();
    if trimmed.len() == out.len() { Cow::Owned(out) } else { Cow::Owned(trimmed.to_string()) }
}

pub fn strip_search_highlight(s: &str) -> String { clean_entities_and_highlight(s, true).into_owned() }

pub fn parse_duration_str(s: &str) -> u64 {
    let t = s.trim();
    if t.is_empty() { return 0; }
    let (mut parts, mut n) = ([0u64; 3], 0usize);
    for seg in t.split(':') {
        if n >= 3 { return 0; }
        let Ok(v) = seg.trim().parse::<u64>() else { return 0 };
        parts[n] = v;
        n += 1;
    }
    match n {
        1 => parts[0],
        2 => parts[0].saturating_mul(60).saturating_add(parts[1]),
        3 => parts[0].saturating_mul(3600).saturating_add(parts[1].saturating_mul(60)).saturating_add(parts[2]),
        _ => 0,
    }
}

pub fn extract_bvid(input: &str) -> Option<String> {
    let b = input.as_bytes();
    if b.len() < 12 { return None; }
    for i in 0..=b.len() - 12 {
        if &b[i..i + 2] == b"BV" && b[i + 2..i + 12].iter().all(u8::is_ascii_alphanumeric) {
            return Some(input[i..i + 12].to_string());
        }
    }
    None
}

fn quality_rank(id: u32, bw: u64) -> u64 {
    let tier = match id { 30251 => 4, 30280 => 3, 30232 => 2, 30216 => 1, _ => 0 };
    (tier << 40) | (bw & ((1u64 << 40) - 1))
}

fn extract_key_from_url(raw: &str) -> String { raw.rsplit('/').next().unwrap_or("").split('.').next().unwrap_or("").to_string() }
fn now_unix_secs_str() -> String { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs().to_string() }

fn push_wbi_encoded(out: &mut Vec<u8>, s: &str, filter_forbidden: bool) {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    for &b in s.as_bytes() {
        if filter_forbidden && matches!(b, b'!' | b'\'' | b'(' | b')' | b'*') { continue; }
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') { out.push(b); }
        else { out.extend_from_slice(&[b'%', HEX[(b >> 4) as usize], HEX[(b & 0x0F) as usize]]); }
    }
}

fn sign_wbi_sorted(sorted: &[(&str, &str)], mixin: &str, wts: &str) -> String {
    let mut out = Vec::<u8>::with_capacity(sorted.len() * 24 + 64);
    let mut wrote_wts = false;
    let write_kv = |buf: &mut Vec<u8>, k: &str, v: &str| {
        if !buf.is_empty() { buf.push(b'&'); }
        push_wbi_encoded(buf, k, false);
        buf.push(b'=');
        push_wbi_encoded(buf, v, true);
    };
    for &(k, v) in sorted {
        if !wrote_wts && k >= "wts" {
            write_kv(&mut out, "wts", wts);
            wrote_wts = true;
            if k == "wts" { continue; }
        }
        write_kv(&mut out, k, v);
    }
    if !wrote_wts { write_kv(&mut out, "wts", wts); }
    let mut hasher = Md5::new();
    hasher.update(&out);
    hasher.update(mixin.as_bytes());
    const HEX_LO: &[u8; 16] = b"0123456789abcdef";
    out.extend_from_slice(b"&w_rid=");
    for b in hasher.finalize() { out.push(HEX_LO[(b >> 4) as usize]); out.push(HEX_LO[(b & 0x0F) as usize]); }
    // Safety: all bytes pushed are strictly ASCII (unreserved, '%', hex, '=', '&')
    unsafe { String::from_utf8_unchecked(out) }
}

pub fn sign_wbi_params(params: BTreeMap<String, String>, keys: &WbiKeys) -> String { sign_wbi_params_with_ts(params, keys, &now_unix_secs_str()) }
pub fn sign_wbi_params_with_ts(params: BTreeMap<String, String>, keys: &WbiKeys, wts: &str) -> String {
    let pairs: Vec<(&str, &str)> = params.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    sign_wbi_sorted(&pairs, &keys.mixin_key(), wts)
}

fn subtitle_priority_rank(lan: &str, lan_doc: &str, ai_type: i32) -> (u8, u8) {
    let l = lan.to_lowercase();
    let is_ai = l.starts_with("ai-") || ai_type != 0;
    let is_zh = l.starts_with("zh") || l.contains("-zh") || lan_doc.contains("中文");
    match (is_ai, is_zh) {
        (false, true) => (0, if l == "zh-cn" || l == "zh-hans" { 0 } else { 1 }),
        (false, false) => (1, 0),
        (true, true) => (2, 0),
        (true, false) => (3, 0),
    }
}

pub fn strip_page_suffix_and_index(raw: &str) -> String {
    let mut s = raw.trim();
    loop {
        let mut changed = false;
        for (o, c) in [("(", ")"), ("（", "）")] {
            if let Some(bc) = s.strip_suffix(c) {
                if let Some(pos) = bc.rfind(o) {
                    let inner = bc[pos + o.len()..].trim();
                    if inner.strip_prefix(['p', 'P']).is_some_and(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit())) {
                        s = bc[..pos].trim();
                        changed = true;
                    }
                }
            }
        }
        if !changed { break; }
    }
    for pfx in ["ep", "p"] {
        let n = pfx.len();
        if s.len() >= n && s.is_char_boundary(n) && s[..n].eq_ignore_ascii_case(pfx) {
            let a = &s[n..];
            let d = a.bytes().take_while(u8::is_ascii_digit).count();
            if (1..=3).contains(&d) {
                let r = a[d..].trim_start_matches(|c: char| matches!(c, ':' | '：' | '.' | '、' | '-' | '–' | '—' | '_' | ' ')).trim();
                if !r.is_empty() { return r.to_string(); }
            }
        }
    }
    let d = s.bytes().take_while(u8::is_ascii_digit).count();
    if (1..=3).contains(&d) {
        let (rest, tr) = (&s[d..], s[d..].trim_start());
        if let Some(a) = ['.', '、', '_'].into_iter().find_map(|c| rest.strip_prefix(c)).or_else(|| ['-', '–', '—'].into_iter().find_map(|c| tr.strip_prefix(c))) {
            if !a.trim().is_empty() { return a.trim().to_string(); }
        }
    }
    s.to_string()
}

fn extract_song_and_artist_hint(video_title: &str, title_hint: &str, part_hint: &str, artist_hint: &str) -> (String, String) {
    let (hc, pc) = (strip_page_suffix_and_index(title_hint), strip_page_suffix_and_index(part_hint));
    let vcore = extract_core_song_title(&strip_page_suffix_and_index(video_title));
    let chosen = if !hc.is_empty() && hc != video_title.trim() { hc } else if !pc.is_empty() && pc != video_title.trim() { pc } else { video_title.trim().to_string() };
    let mut song = extract_core_song_title(&chosen);
    let at = artist_hint.trim();
    let mut artist = if at.len() >= 6 && at.bytes().all(|b| b.is_ascii_digit()) { String::new() } else { at.to_string() };
    if let Some((l, r)) = song.split_once(" - ") {
        let (l, r) = (l.trim(), r.trim());
        if !l.is_empty() && !r.is_empty() {
            let ka = normalize_match_key(&artist);
            if artist.is_empty() || ka == normalize_match_key(l) { artist = l.into(); song = r.into(); }
            else if ka == normalize_match_key(r) { song = l.into(); }
        }
    }
    (if song.is_empty() { vcore } else { song }, artist)
}

fn is_strict_instrumental(song: &str, part_hint: &str, video_title: &str) -> bool {
    let s = format!("{song} {part_hint}").to_lowercase();
    const SK: &[&str] = &["纯音乐", "伴奏", "instrumental", "off vocal", "无人声", "钢琴曲", "吉他曲", "大笛", "纯享伴奏", "karaoke"];
    SK.iter().any(|k| s.contains(k)) || {
        let v = video_title.to_lowercase();
        ["纯音乐合集", "纯享伴奏", "off vocal", "bgm合集"].iter().any(|k| v.contains(k))
    }
}

fn normalize_match_key(raw: &str) -> String {
    strip_paren_suffix(&strip_page_suffix_and_index(raw)).chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '-' | '–' | '—' | '_' | '·' | '\'' | '"' | '《' | '》' | '「' | '」' | ',' | '.' | '!' | '?' | '，' | '。' | '！' | '？' | ':' | '：' | '/' | '｜' | '|'))
        .flat_map(char::to_lowercase).collect()
}

fn char_dice_similarity(a: &str, b: &str) -> f64 {
    let (ca, cb): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    if ca.is_empty() || cb.is_empty() { return 0.0; }
    if ca.len() == 1 || cb.len() == 1 { return if ca == cb { 1.0 } else { 0.0 }; }
    let mut ba: Vec<_> = ca.windows(2).map(|w| (w[0], w[1])).collect();
    let mut bb: Vec<_> = cb.windows(2).map(|w| (w[0], w[1])).collect();
    ba.sort_unstable(); bb.sort_unstable();
    let (mut i, mut j, mut ov) = (0, 0, 0usize);
    while i < ba.len() && j < bb.len() {
        match ba[i].cmp(&bb[j]) {
            std::cmp::Ordering::Equal => { ov += 1; i += 1; j += 1; }
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
        }
    }
    (2.0 * ov as f64) / ((ba.len() + bb.len()) as f64)
}

fn score_keys_and_duration(kt: &str, kc: &str, target_dur: u64, cand_dur: f64) -> Option<i32> {
    if kt.is_empty() || kc.is_empty() { return None; }
    let title_score = if kt == kc { 100 }
    else if kc.contains(kt) || kt.contains(kc) {
        let (lt, lc) = (kt.chars().count(), kc.chars().count());
        let (mn, mx) = (lt.min(lc), lt.max(lc).max(1));
        let ratio = mn as f64 / mx as f64;
        if ratio >= 0.55 || (mn >= 3 && ratio >= 0.45) { 72 } else { return None }
    } else {
        let dice = char_dice_similarity(kt, kc);
        if dice >= 0.62 { (dice * 80.0).round() as i32 } else { return None }
    };
    let mut dur_bonus = 0;
    if target_dur > 0 && cand_dur.is_finite() && cand_dur > 5.0 {
        let diff = (cand_dur - target_dur as f64).abs();
        if (45..=600).contains(&target_dur) && diff > 75.0 { return None; }
        dur_bonus = if diff <= 4.0 { 30 } else if diff <= 12.0 { 20 } else if diff <= 25.0 { 8 } else if diff > 55.0 { -20 } else { 0 };
    }
    Some(title_score + dur_bonus)
}

fn finish_lyric_score(base: i32, ka_t: &str, cand_artist: &str, parsed: &[LyricLineItem]) -> Option<i32> {
    let meaningful = parsed.iter().filter(|l| {
        let t = l.text.trim();
        !t.is_empty() && !t.contains("纯音乐，请欣赏") && !t.contains("没有填词")
            && !t.starts_with("作词") && !t.starts_with("作曲") && !t.starts_with("编曲")
    }).count();
    if meaningful < 3 || parsed.len() < 3 { return None; }
    let mut score = base;
    if !ka_t.is_empty() {
        let ka_c = normalize_match_key(cand_artist);
        if !ka_c.is_empty() && (ka_t == ka_c || ka_t.contains(&ka_c) || ka_c.contains(ka_t)) { score += 25; }
    }
    (score >= 55).then_some(score)
}

pub fn extract_core_song_title(raw: &str) -> String {
    let s = raw.trim();
    for (o, c) in [('「', '」'), ('《', '》')] {
        if let Some(l) = s.find(o) {
            let st = l + o.len_utf8();
            if let Some(r) = s[st..].find(c).filter(|&r| r > 0) { return strip_paren_suffix(&s[st..st + r]); }
        }
    }
    strip_paren_suffix(s.split('|').next().unwrap_or(s).trim())
}

fn strip_paren_suffix(s: &str) -> String {
    let mut out = s.to_string();
    for (o, c) in [('（', '）'), ('(', ')'), ('【', '】'), ('[', ']')] {
        while let Some(l) = out.find(o) {
            let st = l + o.len_utf8();
            let Some(r) = out[st..].find(c) else { break };
            out.replace_range(l..st + r + c.len_utf8(), "");
        }
    }
    out.trim().to_string()
}

fn parse_lrc_timestamp(tag: &str) -> Option<f64> {
    let mut parts = tag.split(':');
    let (a, b, c) = (parts.next()?.trim(), parts.next()?.trim(), parts.next().map(str::trim));
    if parts.next().is_some() { return None; }
    let (p0, p1) = (a.parse::<f64>().ok()?, b.parse::<f64>().ok()?);
    if !p0.is_finite() || !p1.is_finite() || p0 < 0.0 || p1 < 0.0 { return None; }
    let secs = match c {
        None => p0 * 60.0 + p1,
        Some(cs) if !cs.contains('.') && cs.len() <= 2 && b.len() <= 2 && !b.contains('.') => {
            let ss = format!("{b}.{cs}").parse::<f64>().ok()?;
            if !ss.is_finite() || ss < 0.0 { return None; }
            p0 * 60.0 + ss
        }
        Some(cs) => {
            let p2 = cs.parse::<f64>().ok()?;
            if !p2.is_finite() || p2 < 0.0 { return None; }
            p0 * 3600.0 + p1 * 60.0 + p2
        }
    };
    secs.is_finite().then_some(secs)
}

pub fn parse_lrc_lines(lrc: &str, total_dur: f64) -> Vec<LyricLineItem> {
    let safe_dur = if total_dur.is_finite() && total_dur >= 0.0 { total_dur } else { 0.0 };
    let (mut offset_sec, mut raw_items, mut ts) = (0.0f64, Vec::<(f64, String)>::new(), Vec::with_capacity(4));
    for line in lrc.lines() {
        let mut rest = line.trim();
        if rest.is_empty() { continue; }
        if rest.len() > 9 && rest.as_bytes()[..8].eq_ignore_ascii_case(b"[offset:") && rest.ends_with(']') {
            if let Ok(ms) = rest[8..rest.len() - 1].trim().parse::<f64>() { if ms.is_finite() { offset_sec = ms / 1000.0; } }
            continue;
        }
        ts.clear();
        while rest.starts_with('[') {
            let Some(ci) = rest.find(']') else { break };
            if let Some(t) = parse_lrc_timestamp(&rest[1..ci]) {
                let adj = t + offset_sec;
                if adj.is_finite() { ts.push(adj.max(0.0)); }
                rest = rest[ci + 1..].trim_start();
                continue;
            }
            break;
        }
        let text = rest.trim();
        if text.is_empty() || ts.is_empty() { continue; }
        for &t in &ts { raw_items.push((t, text.to_string())); }
    }
    raw_items.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out = Vec::with_capacity(raw_items.len());
    let mut iter = raw_items.into_iter().peekable();
    while let Some((t, text)) = iter.next() {
        let end_sec = match iter.peek() { Some((nt, _)) => nt.max(t + 0.5).min(t + 15.0), None => safe_dur.max(t + 5.0) };
        out.push(LyricLineItem { time_sec: t, end_sec, text, sub_text: None, kind: "lrc".into() });
    }
    out
}

fn try_decomp<R: Read>(mut r: R) -> Option<String> { let mut s = String::new(); (r.read_to_string(&mut s).is_ok() && !s.is_empty()).then_some(s) }

fn decode_danmaku_bytes(bytes: &[u8]) -> String {
    if bytes.starts_with(b"<?xml") || bytes.starts_with(b"<i>") { return String::from_utf8_lossy(bytes).into_owned(); }
    if bytes.starts_with(&[0x1F, 0x8B]) { if let Some(s) = try_decomp(flate2::read::GzDecoder::new(bytes)) { return s; } }
    if bytes.first() == Some(&0x78) { if let Some(s) = try_decomp(flate2::read::ZlibDecoder::new(bytes)) { return s; } }
    try_decomp(flate2::read::DeflateDecoder::new(bytes))
        .or_else(|| try_decomp(flate2::read::ZlibDecoder::new(bytes)))
        .or_else(|| try_decomp(flate2::read::GzDecoder::new(bytes)))
        .unwrap_or_else(|| String::from_utf8_lossy(bytes).into_owned())
}

fn read_proto_varint(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let (mut val, mut shift) = (0u64, 0u32);
    while *pos < buf.len() && shift < 64 {
        let b = buf[*pos];
        *pos += 1;
        if shift == 63 && b > 1 { return None; }
        val |= ((b & 0x7F) as u64) << shift;
        if (b & 0x80) == 0 { return Some(val); }
        shift += 7;
    }
    None
}

fn skip_proto_field(wt: u64, buf: &[u8], pos: &mut usize) -> bool {
    match wt {
        0 => read_proto_varint(buf, pos).is_some(),
        1 => (*pos + 8 <= buf.len()).then(|| *pos += 8).is_some(),
        2 => read_proto_varint(buf, pos).and_then(|n| usize::try_from(n).ok())
            .and_then(|len| pos.checked_add(len)).filter(|&e| e <= buf.len()).map(|e| *pos = e).is_some(),
        5 => (*pos + 4 <= buf.len()).then(|| *pos += 4).is_some(),
        _ => false,
    }
}

fn make_danmaku_item(time_sec: f64, mode: u64, raw_text: &str) -> Option<LyricLineItem> {
    if mode >= 7 || !time_sec.is_finite() || time_sec < 0.0 { return None; }
    let clean = clean_entities_and_highlight(raw_text, true);
    if clean.chars().count() < 2 || clean.len() > 140 { return None; }
    Some(LyricLineItem { time_sec, end_sec: time_sec + 4.0, text: clean.into_owned(), sub_text: Some("B站弹幕".into()), kind: "danmaku".into() })
}

fn parse_danmaku_elem(elem: &[u8]) -> Option<LyricLineItem> {
    let (mut pos, mut progress_ms, mut mode, mut content) = (0usize, 0u64, 1u64, None::<&[u8]>);
    while pos < elem.len() {
        let key = read_proto_varint(elem, &mut pos)?;
        match (key >> 3, key & 0x07) {
            (2, 0) => progress_ms = read_proto_varint(elem, &mut pos)?,
            (3, 0) => mode = read_proto_varint(elem, &mut pos)?,
            (7, 2) => {
                let len = usize::try_from(read_proto_varint(elem, &mut pos)?).ok()?;
                let end = pos.checked_add(len).filter(|&e| e <= elem.len())?;
                content = Some(&elem[pos..end]);
                pos = end;
            }
            (_, wt) => if !skip_proto_field(wt, elem, &mut pos) { return None; },
        }
    }
    if mode >= 7 || (progress_ms as i64) < 0 || progress_ms > (i32::MAX as u64) { return None; }
    let raw = content?;
    let s = std::str::from_utf8(raw).map(Cow::Borrowed).unwrap_or_else(|_| String::from_utf8_lossy(raw));
    make_danmaku_item(progress_ms as f64 / 1000.0, mode, &s)
}

fn parse_danmaku_seg_proto_raw(bytes: &[u8], out: &mut Vec<LyricLineItem>) {
    let mut pos = 0usize;
    while pos < bytes.len() {
        let Some(key) = read_proto_varint(bytes, &mut pos) else { break };
        if (key >> 3) == 1 && (key & 0x07) == 2 {
            let Some(end) = read_proto_varint(bytes, &mut pos).and_then(|n| usize::try_from(n).ok()).and_then(|l| pos.checked_add(l)).filter(|&e| e <= bytes.len()) else { break };
            if let Some(item) = parse_danmaku_elem(&bytes[pos..end]) { out.push(item); }
            pos = end;
        } else if !skip_proto_field(key & 0x07, bytes, &mut pos) { break; }
    }
}

pub fn parse_danmaku_seg_proto(bytes: &[u8]) -> Vec<LyricLineItem> {
    let mut out = Vec::new();
    parse_danmaku_seg_proto_raw(bytes, &mut out);
    dedup_and_cap_danmaku(out)
}

fn dedup_and_cap_danmaku(mut out: Vec<LyricLineItem>) -> Vec<LyricLineItem> {
    out.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));
    let mut deduped = Vec::with_capacity(out.len().min(220));
    for item in out {
        if deduped.iter().rev().take(8).any(|p: &LyricLineItem| p.text == item.text && (item.time_sec - p.time_sec).abs() < 4.0) { continue; }
        deduped.push(item);
        if deduped.len() >= 220 { break; }
    }
    deduped
}

#[inline]
fn fast_parse_nonneg_f64(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    if b.is_empty() { return None; }
    let (mut int_part, mut i) = (0u64, 0usize);
    let mut has_digit = false;
    while i < b.len() && b[i].is_ascii_digit() {
        has_digit = true;
        int_part = int_part.checked_mul(10)?.checked_add((b[i] - b'0') as u64)?;
        i += 1;
    }
    if i == b.len() { return has_digit.then_some(int_part as f64); }
    if b[i] != b'.' { return s.parse::<f64>().ok().filter(|v| v.is_finite() && *v >= 0.0); }
    i += 1;
    let (mut frac, mut scale) = (0u64, 1.0f64);
    while i < b.len() && b[i].is_ascii_digit() {
        has_digit = true;
        if scale < 1e15 {
            frac = frac * 10 + (b[i] - b'0') as u64;
            scale *= 10.0;
        }
        i += 1;
    }
    if i != b.len() || !has_digit { return s.parse::<f64>().ok().filter(|v| v.is_finite() && *v >= 0.0); }
    Some(int_part as f64 + frac as f64 / scale)
}

pub fn parse_danmaku_xml(xml: &str) -> Vec<LyricLineItem> {
    let mut raw: Vec<(f64, &str)> = Vec::new();
    let bytes = xml.as_bytes();
    let mut pos = 0usize;
    let mut already_sorted = true;
    let mut prev_t = -1.0f64;

    while let Some(rel) = xml[pos..].find("<d p=\"") {
        let p_start = pos + rel + 6;
        let Some(p_rel) = bytes[p_start..].iter().position(|&b| b == b'"') else { break };
        let p_attr = &xml[p_start..p_start + p_rel];
        let q_after = p_start + p_rel + 1;
        let Some(gt_rel) = bytes[q_after..].iter().position(|&b| b == b'>') else { break };
        let c_start = q_after + gt_rel + 1;
        let Some(close_rel) = xml[c_start..].find("</d>") else { break };
        let raw_text = &xml[c_start..c_start + close_rel];
        pos = c_start + close_rel + 4;

        let mut p_it = p_attr.split(',');
        let Some(t) = p_it.next().and_then(fast_parse_nonneg_f64) else { continue };
        let mode = p_it.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(1);
        if mode >= 7 || raw_text.trim().is_empty() { continue; }
        if t < prev_t { already_sorted = false; }
        prev_t = t;
        raw.push((t, raw_text));
    }
    if !already_sorted { raw.sort_by(|a, b| a.0.total_cmp(&b.0)); }
    let mut deduped = Vec::with_capacity(raw.len().min(220));
    for (t, raw_text) in raw {
        let Some(item) = make_danmaku_item(t, 1, raw_text) else { continue };
        if deduped.iter().rev().take(8).any(|p: &LyricLineItem| p.text == item.text && (item.time_sec - p.time_sec).abs() < 4.0) { continue; }
        deduped.push(item);
        if deduped.len() >= 220 { break; }
    }
    deduped
}

#[cfg(test)]
mod tests {
    use super::*;

    fn score_lyric_candidate(tt: &str, ta: &str, td: u64, ct: &str, ca: &str, cd: f64, parsed: &[LyricLineItem]) -> Option<i32> {
        let base = score_keys_and_duration(&normalize_match_key(tt), &normalize_match_key(ct), td, cd)?;
        finish_lyric_score(base, &normalize_match_key(ta), ca, parsed)
    }

    #[test]
    fn test_wbi_signing_deterministic() {
        let keys = WbiKeys { img_key: "7cd084941338484aae1ad9425b84077c".into(), sub_key: "4932caff0ff746eab6f01bf08b70ac45".into() };
        assert_eq!(keys.mixin_key(), "ea1db124af3c7062474693fa704f4ff8");
        let params = BTreeMap::from([("foo".into(), "114".into()), ("bar".into(), "514".into()), ("zab".into(), "1919810".into())]);
        assert_eq!(sign_wbi_params_with_ts(params, &keys, "1702204169"), "bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4");
    }

    #[test]
    fn test_helpers_bvid_duration_url() {
        assert_eq!(extract_bvid("https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333"), Some("BV1GJ411x7h7".into()));
        assert_eq!(extract_bvid("BV1GJ411x7h7"), Some("BV1GJ411x7h7".into()));
        assert_eq!(extract_bvid("not a bv"), None);
        assert_eq!(parse_duration_str("04:28"), 268);
        assert_eq!(parse_duration_str("1:02:03"), 3723);
        assert_eq!(normalize_bili_image_url("//i0.hdslb.com/bfs/archive/abc.jpg"), "https://i0.hdslb.com/bfs/archive/abc.jpg");
        assert_eq!(normalize_bili_image_url("http://i1.hdslb.com/bfs/face/xyz.jpg"), "https://i1.hdslb.com/bfs/face/xyz.jpg");
        assert_eq!(strip_search_highlight("<em class=\"keyword\">晴天</em> - 周杰伦"), "晴天 - 周杰伦");
    }

    #[test]
    fn test_proto_danmaku_and_lrc_alignment() {
        let msg = "前方高能".as_bytes();
        let mut elem = vec![0x10, 0xe9, 0x13, 0x18, 0x01, 0x3a, msg.len() as u8];
        elem.extend_from_slice(msg);
        let mut packet = vec![0x0a, elem.len() as u8];
        packet.extend_from_slice(&elem);
        let items = parse_danmaku_seg_proto(&packet);
        assert_eq!(items.len(), 1);
        assert!((items[0].time_sec - 2.537).abs() < 0.001 && items[0].text == "前方高能" && items[0].kind == "danmaku");

        let lines = parse_lrc_lines("[offset:-500]\n[00:10.00][01:00.00]副歌一句\n[00:14.50]下一句\n[01:04.00]结尾", 90.0);
        assert_eq!(lines.len(), 4);
        assert!((lines[0].time_sec - 9.5).abs() < 0.01 && (lines[0].end_sec - 14.0).abs() < 0.01 && lines[0].text == "副歌一句");
        assert!((lines[2].time_sec - 59.5).abs() < 0.01 && (lines[2].end_sec - 63.5).abs() < 0.01);

        let sample = vec![
            LyricLineItem { time_sec: 1.0, end_sec: 5.0, text: "line 1".into(), sub_text: None, kind: "lrc".into() },
            LyricLineItem { time_sec: 5.0, end_sec: 9.0, text: "line 2".into(), sub_text: None, kind: "lrc".into() },
            LyricLineItem { time_sec: 9.0, end_sec: 13.0, text: "line 3".into(), sub_text: None, kind: "lrc".into() },
        ];
        assert!(score_lyric_candidate("晴天", "周杰伦", 269, "晴天", "周杰伦", 270.0, &sample).is_some());
        assert!(score_lyric_candidate("Trigger", "", 210, "Chrono Trigger", "", 119.0, &sample).is_none());
        assert_eq!(extract_song_and_artist_hint("【周杰伦】晴天 (Live)", "02 - 晴天 (P2)", "02 - 晴天", "周杰伦"), ("晴天".into(), "周杰伦".into()));
    }

    #[tokio::test]
    async fn test_live_guest_search_and_related() {
        let client = BiliClient::new().expect("client");
        let items = client.search_videos("周杰伦 晴天", 1).await.expect("live search");
        assert!(!items.is_empty() && (items[0].pic.starts_with("https://") || items[0].pic.is_empty()));
        assert!(!client.get_related_videos("BV1GJ411x7h7").await.expect("live related").is_empty());
    }
}
