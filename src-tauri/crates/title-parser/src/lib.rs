use std::collections::HashSet;
use std::sync::{Arc, OnceLock};

use regex::Regex;
use serde::{Deserialize, Serialize};

const DEFAULT_RULES_TOML: &str = include_str!("../../../../rules/default.toml");

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default)]
pub struct RulesFile {
    pub noise: Vec<SimplePatternRule>,
    pub version_rule: Vec<VersionPatternRule>,
    pub rule: Vec<MainRule>,
    pub uploader_rule: Vec<UploaderRule>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SimplePatternRule { pub id: String, pub pattern: String }

#[derive(Debug, Clone, Deserialize)]
pub struct VersionPatternRule { pub id: String, pub version: String, pub pattern: String }

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct MainRule {
    pub id: String,
    #[serde(default = "default_priority")]
    pub priority: i32,
    pub pattern: String,
    #[serde(default)]
    pub artist_from: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct UploaderRule {
    pub id: String,
    pub mid: u64,
    pub pattern: String,
    #[serde(default)]
    pub description: Option<String>,
}

fn default_priority() -> i32 { 50 }

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ParseContext {
    pub owner_name: String,
    pub owner_mid: u64,
    pub tname: String,
    pub part_name: String,
    pub desc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedTrack {
    pub title: String,
    pub artists: Vec<String>,
    pub artist_display: String,
    pub version: String,
    pub tags: Vec<String>,
    pub confidence: f32,
    pub rule_id: String,
    pub reason: String,
    pub normalized_input: String,
    pub stripped_input: String,
}

fn compile_regex(pattern: &str) -> Result<Regex, String> {
    Regex::new(pattern).map_err(|e| format!("无效正则 '{pattern}': {e}"))
}

fn strip_all_single_pass(re: &Regex, text: &str, matched_out: &mut Vec<String>) -> Option<String> {
    let mut it = re.find_iter(text);
    let first = it.next()?;
    let mut out = String::with_capacity(text.len());
    let mut push_match = |m: regex::Match<'_>, last: &mut usize| {
        let clean = clean_bracket_edges(m.as_str());
        if !clean.is_empty() { matched_out.push(clean.to_string()); }
        out.push_str(&text[*last..m.start()]);
        out.push(' ');
        *last = m.end();
    };
    let mut last = 0usize;
    push_match(first, &mut last);
    for m in it { push_match(m, &mut last); }
    out.push_str(&text[last..]);
    Some(out)
}

fn extract_version(re: &Regex, text: &str) -> Option<(String, Option<String>)> {
    let caps = re.captures(text)?;
    let m = caps.get(0)?;
    let orig = caps.name("orig").map(|g| g.as_str().trim()).filter(|s| !s.is_empty()).map(str::to_string);
    let mut s = String::with_capacity(text.len() - m.len() + 1);
    s.push_str(&text[..m.start()]);
    s.push(' ');
    s.push_str(&text[m.end()..]);
    Some((s, orig))
}

fn capture_title_artist<'t>(re: &Regex, text: &'t str) -> Option<(&'t str, Option<&'t str>)> {
    let caps = re.captures(text)?;
    let title = caps.name("title")?.as_str().trim();
    let artist = caps.name("artist").map(|m| m.as_str().trim()).filter(|s| !s.is_empty());
    Some((title, artist))
}

struct CompiledRule<R> {
    meta: R,
    re: Arc<Regex>,
    trigger: RuleTrigger,
}

#[derive(Clone, Copy)]
enum RuleTrigger {
    Any,
    StartsWith(&'static str),
    ContainsAny(&'static [&'static str]),
    ContainsAnyCi(&'static [&'static str]),
    EndsWith(&'static str),
}

#[inline]
fn contains_ascii_ci(hay: &str, needle_lc: &str) -> bool {
    if !needle_lc.is_ascii() { return hay.contains(needle_lc); }
    let (hb, nb) = (hay.as_bytes(), needle_lc.as_bytes());
    if nb.len() > hb.len() { return false; }
    let n0 = nb[0];
    let n0_up = n0.to_ascii_uppercase();
    for i in 0..=hb.len() - nb.len() {
        let b = hb[i];
        if (b == n0 || b == n0_up) && hb[i..i + nb.len()].eq_ignore_ascii_case(nb) { return true; }
    }
    false
}

impl RuleTrigger {
    #[inline]
    fn may_match(self, s: &str) -> bool {
        match self {
            Self::Any => true,
            Self::StartsWith(p) => s.starts_with(p),
            Self::EndsWith(p) => s.ends_with(p),
            Self::ContainsAny(needles) => needles.iter().any(|n| s.contains(n)),
            Self::ContainsAnyCi(needles) => needles.iter().any(|n| contains_ascii_ci(s, n)),
        }
    }
}

fn infer_main_trigger(id: &str) -> RuleTrigger {
    match id {
        "bracket-artist" => RuleTrigger::StartsWith("【"),
        "angle-title-artist" => RuleTrigger::ContainsAny(&["<"]),
        "dash-separated" => RuleTrigger::ContainsAny(&["-", "–", "—"]),
        "series-pipe-title" | "pipe-trailing-artist" => RuleTrigger::ContainsAny(&["|", "｜", "丨"]),
        "vocaloid-slash" => RuleTrigger::ContainsAny(&["/"]),
        "book-title" => RuleTrigger::ContainsAny(&["《"]),
        "trailing-bracket-title" => RuleTrigger::EndsWith("】"),
        "corner-quote-title" => RuleTrigger::ContainsAny(&["「"]),
        _ => RuleTrigger::Any,
    }
}

fn infer_noise_trigger(id: &str) -> RuleTrigger {
    match id {
        "quality-tags" => RuleTrigger::ContainsAny(&["【", "[", "("]),
        "stage-warning-banner" => RuleTrigger::ContainsAny(&["⚠", "⚡"]),
        _ => RuleTrigger::Any,
    }
}

fn infer_version_trigger(id: &str) -> RuleTrigger {
    match id {
        "live" => RuleTrigger::ContainsAnyCi(&["live", "现场", "演唱", "音乐节", "fancam", "直拍"]),
        "cover" => RuleTrigger::ContainsAnyCi(&["cover", "翻唱", "翻自", "弹唱", "翻跳"]),
        "remix" => RuleTrigger::ContainsAnyCi(&["mix", "bootleg", "mashup", "dj版"]),
        "instrumental" => RuleTrigger::ContainsAnyCi(&["伴奏", "inst", "vocal", "纯音乐", "卡拉"]),
        _ => RuleTrigger::Any,
    }
}

fn compiled_defaults() -> &'static Arc<TitleParser> {
    static DEFAULTS: OnceLock<Arc<TitleParser>> = OnceLock::new();
    DEFAULTS.get_or_init(|| Arc::new(TitleParser::from_config(toml::from_str(DEFAULT_RULES_TOML).unwrap_or_default())))
}

#[derive(Clone)]
pub struct TitleParser {
    noise_rules: Arc<[(String, Regex, RuleTrigger)]>,
    version_rules: Arc<[(String, String, Regex, RuleTrigger)]>,
    main_rules: Vec<CompiledRule<MainRule>>,
    uploader_rules: Vec<(UploaderRule, Arc<Regex>)>,
}

impl TitleParser {
    pub fn default_shared() -> Arc<Self> { Arc::clone(compiled_defaults()) }

    pub fn from_default_with_extras(extra_main: Vec<MainRule>, extra_uploader: Vec<UploaderRule>) -> Self {
        let base = compiled_defaults();
        if extra_main.is_empty() && extra_uploader.is_empty() {
            return (**base).clone();
        }
        let mut main_rules = base.main_rules.clone();
        main_rules.extend(extra_main.into_iter().filter_map(|r| {
            let trigger = infer_main_trigger(&r.id);
            compile_regex(&r.pattern).ok().map(|re| CompiledRule { meta: r, re: Arc::new(re), trigger })
        }));
        main_rules.sort_by(|a, b| b.meta.priority.cmp(&a.meta.priority));
        let mut uploader_rules = base.uploader_rules.clone();
        uploader_rules.extend(extra_uploader.into_iter().filter_map(|r| compile_regex(&r.pattern).ok().map(|re| (r, Arc::new(re)))));
        Self {
            noise_rules: Arc::clone(&base.noise_rules),
            version_rules: Arc::clone(&base.version_rules),
            main_rules,
            uploader_rules,
        }
    }

    pub fn from_config(mut cfg: RulesFile) -> Self {
        let noise: Vec<_> = cfg.noise.into_iter().filter_map(|r| {
            let trig = infer_noise_trigger(&r.id);
            compile_regex(&r.pattern).ok().map(|re| (r.id, re, trig))
        }).collect();
        let vers: Vec<_> = cfg.version_rule.into_iter().filter_map(|r| {
            let trig = infer_version_trigger(&r.id);
            compile_regex(&r.pattern).ok().map(|re| (r.id, r.version, re, trig))
        }).collect();
        cfg.rule.sort_by(|a, b| b.priority.cmp(&a.priority));
        let main_rules = cfg.rule.into_iter().filter_map(|r| {
            let trigger = infer_main_trigger(&r.id);
            compile_regex(&r.pattern).ok().map(|re| CompiledRule { meta: r, re: Arc::new(re), trigger })
        }).collect();
        let uploader_rules = cfg.uploader_rule.into_iter().filter_map(|r| compile_regex(&r.pattern).ok().map(|re| (r, Arc::new(re)))).collect();
        Self { noise_rules: Arc::from(noise), version_rules: Arc::from(vers), main_rules, uploader_rules }
    }

    pub fn validate_pattern(pattern: &str) -> Result<(), String> {
        let trimmed = pattern.trim();
        if trimmed.is_empty() { return Err("正则模式不能为空".into()); }
        if !trimmed.contains("(?P<title>") && !trimmed.contains("(?<title>") {
            return Err("正则需包含命名捕获组 (?P<title>...) 以提取歌名".into());
        }
        compile_regex(trimmed).map(|_| ())
    }

    pub fn parse(&self, raw_title: &str, ctx: &ParseContext) -> ParsedTrack {
        let part_clean = ctx.part_name.trim();
        let is_from_part = !part_clean.is_empty() && part_clean != raw_title.trim() && !is_generic_part_name(part_clean);
        let normalized = normalize_title(if is_from_part { part_clean } else { raw_title });
        let mut working = normalized.clone();
        let mut tags = Vec::new();

        if is_from_part { working = strip_leading_track_index(&working).to_string(); }
        for (_, re, trig) in self.noise_rules.iter() {
            if trig.may_match(&working) {
                if let Some(next) = strip_all_single_pass(re, &working, &mut tags) { working = next; }
            }
        }
        if is_from_part { working = strip_leading_track_index(&working).to_string(); }
        let collapsed = collapse_spaces(&working);
        let trimmed_w = trim_punct_edges(&collapsed);
        if trimmed_w != working { working = trimmed_w.to_string(); }

        let mut version = "Original".to_string();
        if may_have_version(&working) {
            for (_, ver_name, re, trig) in self.version_rules.iter() {
                if !trig.may_match(&working) { continue; }
                for _ in 0..4 {
                    let Some((next_work, orig_hint)) = extract_version(re, &working) else { break };
                    if version == "Original" { version = ver_name.clone(); }
                    if let Some(orig) = orig_hint { tags.push(format!("原唱:{orig}")); }
                    let c = collapse_spaces(&next_work);
                    let cleaned = trim_punct_edges(&c);
                    if cleaned == working { break; }
                    working = cleaned.to_string();
                }
            }
        }
        if version == "Original" && is_from_part {
            let norm_parent = normalize_title(raw_title);
            if may_have_version(&norm_parent) {
                for (_, ver_name, re, trig) in self.version_rules.iter() {
                    if trig.may_match(&norm_parent) && re.is_match(&norm_parent) { version = ver_name.clone(); break; }
                }
            }
        }
        let stripped_input = working.clone();

        let (mut matched_title, mut matched_artist) = (None::<String>, None::<String>);
        let (mut hit_rule_id, mut base_conf, mut reason) = ("fallback-uploader".to_string(), 0.48f32, "未能命中规则，暂时以 UP 主作歌手兜底".to_string());

        for (ur, re) in &self.uploader_rules {
            if ur.mid != 0 && ur.mid != ctx.owner_mid { continue; }
            if let Some((t, a)) = capture_title_artist(re, &working) {
                matched_title = Some(t.to_string());
                matched_artist = a.map(str::to_string);
                hit_rule_id = ur.id.clone();
                base_conf = 0.94;
                reason = format!("命中专属 UP 规则 ({hit_rule_id})");
                break;
            }
        }

        if matched_title.is_none() {
            let owner_opt = (!ctx.owner_name.is_empty()).then(|| ctx.owner_name.clone());
            for cr in &self.main_rules {
                if !cr.trigger.may_match(&working) { continue; }
                let (mr, re) = (&cr.meta, &cr.re);
                let Some((t, cap_artist)) = capture_title_artist(re, &working) else { continue };
                let cleaned_t = trim_punct_edges(t);
                if cleaned_t.is_empty() { continue; }
                if mr.id == "bracket-artist" {
                    if let Some(raw_br) = cap_artist {
                        if let Some((song_part, tag_part)) = raw_br.split_once(['|', '｜', '丨']) {
                            if is_noise_or_topic_label(tag_part) && !song_part.trim().is_empty() {
                                matched_title = Some(song_part.trim().to_string());
                                matched_artist = owner_opt.clone();
                                hit_rule_id = "bracket-song-pipe-tag".into();
                                base_conf = 0.88;
                                reason = "命中规则 bracket-song-pipe-tag".into();
                                break;
                            }
                        }
                        if is_noise_or_topic_label(raw_br) {
                            matched_title = Some(cleaned_t.to_string());
                            matched_artist = owner_opt.clone();
                            hit_rule_id = "bracket-tag-stripped".into();
                            base_conf = 0.80;
                            reason = "剥离前缀标签括号".into();
                            break;
                        }
                    }
                }
                if cap_artist.is_some_and(|a| a.chars().all(|c| c.is_ascii_digit() || c.is_whitespace())) { continue; }
                matched_title = Some(cleaned_t.to_string());
                matched_artist = cap_artist.map(str::to_string).or_else(|| (mr.artist_from.as_deref() == Some("uploader")).then(|| owner_opt.clone()).flatten());
                hit_rule_id = mr.id.clone();
                base_conf = match mr.id.as_str() {
                    "angle-title-artist" => 0.90,
                    "bracket-artist" => 0.87,
                    "dash-separated" => 0.85,
                    "trailing-bracket-title" | "series-pipe-title" => 0.84,
                    "vocaloid-slash" | "pipe-trailing-artist" | "corner-quote-title" => 0.82,
                    "book-title" => 0.78,
                    _ if mr.priority >= 85 => 0.86,
                    _ if mr.priority >= 70 => 0.78,
                    _ => 0.74,
                };
                reason = format!("命中规则 {hit_rule_id}");
                break;
            }
        }

        if matched_title.is_none() && is_from_part && !working.is_empty() {
            matched_title = Some(working.clone());
            if matched_artist.is_none() {
                let o = ctx.owner_name.trim();
                matched_artist = extract_leading_bracket_album(raw_title).or_else(|| (!o.is_empty()).then(|| o.to_string()));
            }
            hit_rule_id = "multipage-part".into();
            base_conf = 0.86;
            reason = "分P独立曲目识别".into();
        }

        let cand = matched_title.filter(|s| !s.is_empty()).unwrap_or_else(|| if working.is_empty() { normalized.clone() } else { working.clone() });
        let unq = cand.trim_start_matches('《').trim_end_matches('》').trim();
        let final_title = if !unq.is_empty() { unq.to_string() } else if !cand.trim().is_empty() { cand.trim().to_string() } else { normalized.clone() };

        let owner_trim = ctx.owner_name.trim();
        let fallback_artist = if owner_trim.is_empty() { "未知艺人".to_string() } else { owner_trim.to_string() };
        let artists = split_artists(&matched_artist.unwrap_or_else(|| fallback_artist.clone()));
        let artist_display = if artists.is_empty() { fallback_artist } else if artists.len() == 1 { artists[0].clone() } else { artists.join(" / ") };

        let mut conf = base_conf;
        if !owner_trim.is_empty() || !ctx.desc.is_empty() {
            let (owner_lc, desc_lc) = (owner_trim.to_lowercase(), ctx.desc.to_lowercase());
            if artists.iter().any(|a| {
                let al = a.to_lowercase();
                !al.is_empty()
                    && ((!owner_lc.is_empty() && (owner_lc.contains(&al) || al.contains(&owner_lc)))
                        || (!desc_lc.is_empty() && desc_lc.contains(&al)))
            }) {
                conf += 0.08;
                reason.push_str(" · UP/简介佐证");
            }
        }
        if final_title.chars().count() > 42 || has_unbalanced_brackets(&final_title) {
            conf -= 0.16;
            reason.push_str(" · 标题较长/含未闭合括号");
        }
        if ctx.tname.contains("翻唱") && version == "Cover" { conf += 0.05; }
        conf = conf.clamp(0.05, 0.99);

        if tags.len() > 1 {
            let mut seen = HashSet::with_capacity(tags.len());
            tags.retain(|t| seen.insert(t.clone()));
        }

        ParsedTrack {
            title: final_title, artists, artist_display, version, tags,
            confidence: (conf * 100.0).round() / 100.0,
            rule_id: hit_rule_id, reason, normalized_input: normalized, stripped_input,
        }
    }
}

#[inline]
fn may_have_version(s: &str) -> bool {
    // Version rules in default.toml require a bracket or space before the version keyword
    s.as_bytes().iter().any(|&b| matches!(b, b'(' | b'[' | b' ')) || s.contains('【')
}

impl<R: Clone> Clone for CompiledRule<R> {
    fn clone(&self) -> Self { Self { meta: self.meta.clone(), re: Arc::clone(&self.re), trigger: self.trigger } }
}

pub fn is_generic_part_name(part: &str) -> bool {
    let lower = part.trim().to_lowercase();
    if matches!(lower.as_str(), "" | "full" | "正片" | "完整版" | "视频" | "音频" | "mv" | "pv" | "audio" | "video") {
        return true;
    }
    let after = ["part", "disc", "分p", "cd", "ep", "p"].iter().find_map(|p| lower.strip_prefix(p)).unwrap_or(&lower);
    let digits = after.trim_start_matches(|c: char| matches!(c, ' ' | '-' | '_' | '.' | '#' | ':' | '：'));
    !digits.is_empty() && digits.len() <= 3 && digits.bytes().all(|b| b.is_ascii_digit())
}

fn normalize_title(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_sp = true;
    for ch in input.chars() {
        let m = match ch { '（' => '(', '）' => ')', '［' => '[', '］' => ']', '　' => ' ', '：' => ':', '－' => '-', _ => ch };
        if m.is_whitespace() { if !in_sp { out.push(' '); in_sp = true; } }
        else { out.push(m); in_sp = false; }
    }
    if out.ends_with(' ') { out.pop(); }
    out
}

fn collapse_spaces(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_sp = true;
    for ch in s.chars() {
        if ch.is_whitespace() { if !in_sp { out.push(' '); in_sp = true; } }
        else { out.push(ch); in_sp = false; }
    }
    if out.ends_with(' ') { out.pop(); }
    out
}

fn clean_bracket_edges(s: &str) -> &str {
    s.trim().trim_matches(|c| matches!(c, '【' | '】' | '[' | ']' | '(' | ')' | '（' | '）')).trim()
}

fn trim_punct_edges(s: &str) -> &str {
    s.trim().trim_matches(|c: char| matches!(c, '-' | '–' | '—' | '/' | '|' | ':' | '：' | ' ')).trim()
}

fn strip_ascii_prefix_ci<'a>(s: &'a str, pfx: &str) -> Option<&'a str> {
    (s.len() >= pfx.len() && s.is_char_boundary(pfx.len()) && s[..pfx.len()].eq_ignore_ascii_case(pfx)).then(|| &s[pfx.len()..])
}

fn strip_leading_track_index(s: &str) -> &str {
    let mut t = s.trim_start();
    for (o, c) in [('【', '】'), ('[', ']'), ('(', ')')] {
        if let Some((inside, rest)) = t.strip_prefix(o).and_then(|r| r.split_once(c)) {
            if is_generic_part_name(inside) && !rest.trim().is_empty() { t = rest.trim_start(); break; }
        }
    }
    for pfx in ["ep", "p"] {
        if let Some(after) = strip_ascii_prefix_ci(t, pfx) {
            let d = after.bytes().take_while(u8::is_ascii_digit).count();
            if (1..=3).contains(&d) {
                let c = after[d..].trim_start_matches(|c: char| matches!(c, ':' | '：' | '.' | '、' | '-' | '–' | '—' | '_' | ')' | ' ')).trim();
                if !c.is_empty() { return c; }
            }
        }
    }
    let d = t.bytes().take_while(u8::is_ascii_digit).count();
    if (1..=3).contains(&d) {
        let (rest, tr) = (&t[d..], t[d..].trim_start());
        if let Some(a) = ['.', '、', ')', '_', ':', '：'].into_iter().find_map(|c| rest.strip_prefix(c))
            .or_else(|| ['-', '–', '—'].into_iter().find_map(|c| tr.strip_prefix(c)))
        {
            if !a.trim().is_empty() { return a.trim(); }
        }
        if rest.starts_with(' ') && !tr.is_empty() { return tr; }
    }
    t
}

fn is_noise_or_topic_label(s: &str) -> bool {
    let lc = s.trim().to_lowercase();
    const KW: &[&str] = &["4k", "8k", "1080p", "720p", "60fps", "hi-res", "hires", "hdr", "纯享", "无损", "中字", "双语", "字幕", "熟肉", "生肉", "自压", "合集", "ost", "官方", "mv", "pv", "杜比", "dolby", "黑屏", "弹幕版", "完整版", "收藏级", "游番剧"];
    KW.iter().any(|k| lc.contains(k))
}

fn extract_leading_bracket_album(raw: &str) -> Option<String> {
    let inside = raw.trim().strip_prefix('【')?.split_once('】')?.0.trim();
    (!inside.is_empty() && !is_noise_or_topic_label(inside)).then(|| inside.to_string())
}

fn split_artists(raw: &str) -> Vec<String> {
    if !raw.contains(['/', '&', '、', ',', '×']) && !raw.contains("feat.") && !raw.contains("Feat.") && !raw.contains("ft.") {
        let t = raw.trim();
        return if t.is_empty() { Vec::new() } else { vec![t.to_string()] };
    }
    let norm = if raw.contains("feat.") || raw.contains("Feat.") || raw.contains("ft.") || raw.contains(" × ") {
        std::borrow::Cow::Owned(raw.replace(" feat. ", " & ").replace(" Feat. ", " & ").replace(" ft. ", " & ").replace(" × ", " & "))
    } else {
        std::borrow::Cow::Borrowed(raw)
    };
    norm.split(['/', '&', '、', ',']).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string).collect()
}

pub fn has_unbalanced_brackets(s: &str) -> bool {
    let (mut b1, mut b2, mut b3) = (0i32, 0i32, 0i32);
    for ch in s.chars() {
        match ch {
            '【' => b1 += 1, '】' => { b1 -= 1; if b1 < 0 { return true; } }
            '(' => b2 += 1, ')' => { b2 -= 1; if b2 < 0 { return true; } }
            '[' => b3 += 1, ']' => { b3 -= 1; if b3 < 0 { return true; } }
            _ => {}
        }
    }
    b1 != 0 || b2 != 0 || b3 != 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_classic_bili_music_titles() {
        let p = TitleParser::from_default_with_extras(vec![], vec![]);
        let r = p.parse("【4K修复】周杰伦 - 晴天 【官方完整MV】【无损音质】", &ParseContext { owner_name: "周杰伦".into(), ..Default::default() });
        assert_eq!((r.artist_display.as_str(), r.title.as_str(), r.rule_id.as_str()), ("周杰伦", "晴天", "dash-separated"));
        assert!(r.confidence >= 0.85 && r.tags.contains(&"4K修复".to_string()));

        let r = p.parse("【YOASOBI】群青 (Live)", &ParseContext::default());
        assert_eq!((r.artist_display.as_str(), r.title.as_str(), r.version.as_str(), r.rule_id.as_str()), ("YOASOBI", "群青", "Live", "bracket-artist"));

        let r = p.parse("千本桜 / 初音ミク", &ParseContext::default());
        assert_eq!((r.title.as_str(), r.artist_display.as_str(), r.rule_id.as_str()), ("千本桜", "初音ミク", "vocaloid-slash"));

        let r = p.parse("【翻唱】《兰亭序》（Cover：周杰伦）", &ParseContext { owner_name: "星尘翻唱".into(), tname: "翻唱".into(), ..Default::default() });
        assert_eq!((r.title.as_str(), r.version.as_str(), r.rule_id.as_str()), ("兰亭序", "Cover", "book-title"));
        assert!(r.tags.iter().any(|t| t.contains("周杰伦")));

        let r = p.parse("随手记录一段夜晚很安静的旋律也许能做成伴奏", &ParseContext { owner_name: "某UP主".into(), ..Default::default() });
        assert_eq!(r.rule_id, "fallback-uploader");
        assert!(r.confidence < 0.72);
    }

    #[test]
    fn prefers_informative_part_name_for_multipage() {
        let p = TitleParser::from_default_with_extras(vec![], vec![]);
        let r = p.parse("【无损合集】华语经典精选50首", &ParseContext { owner_name: "合集搬运".into(), part_name: "02. 陈奕迅 - 富士山下 (Live)".into(), ..Default::default() });
        assert_eq!((r.title.as_str(), r.version.as_str()), ("富士山下", "Live"));
        assert!(r.artist_display.contains("陈奕迅"));

        let r = p.parse("【影之刃零】特典音乐集·Hi-Res无损OST", &ParseContext { owner_name: "影之刃零".into(), part_name: "02 - 今昼如昨 2026 大笛吉他曲".into(), ..Default::default() });
        assert_eq!((r.title.as_str(), r.rule_id.as_str()), ("今昼如昨 2026 大笛吉他曲", "multipage-part"));

        let r = p.parse("【周杰伦】晴天", &ParseContext { owner_name: "某UP主".into(), part_name: "P2".into(), ..Default::default() });
        assert_eq!((r.title.as_str(), r.artist_display.as_str()), ("晴天", "周杰伦"));
    }
}
