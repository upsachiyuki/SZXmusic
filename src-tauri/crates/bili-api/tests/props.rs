use proptest::prelude::*;
use bili_api::{
    extract_bvid, extract_core_song_title, normalize_bili_image_url, parse_danmaku_seg_proto,
    parse_danmaku_xml, parse_duration_str, parse_lrc_lines, sign_wbi_params_with_ts,
    strip_page_suffix_and_index, strip_search_highlight, BiliClient, BiliCredentials, WbiKeys,
};

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    /// Bug BA-1: extract_bvid is UTF-8 safe (e.g. "BV12345678中") and returns canonical 12-char ASCII BV IDs.
    #[test]
    fn prop_ba1_extract_bvid_utf8_safe(s in ".*") {
        if let Some(bv) = extract_bvid(&s) {
            prop_assert_eq!(bv.len(), 12);
            prop_assert!(bv.starts_with("BV"));
            prop_assert!(bv.bytes().all(|b| b.is_ascii_alphanumeric()));
            prop_assert!(s.contains(&bv));
        }
    }

    #[test]
    fn prop_ba1_extract_bvid_embedded_roundtrip(
        head in "[^A-Za-z0-9]{0,16}",
        body in "[0-9A-Za-z]{10}",
        tail in "[^A-Za-z0-9]{0,16}",
    ) {
        let bv = format!("BV{body}");
        prop_assert_eq!(extract_bvid(&format!("{head}{bv}{tail}")), Some(bv));
    }

    /// Bug BA-2: single-pass entity decode prevents "&amp;lt;" -> "<" double-decoding and handles arbitrary UTF-8.
    #[test]
    fn prop_ba2_strip_highlight_single_pass(s in ".*") {
        let _ = strip_search_highlight(&s);
        let safe = format!("<em>&amp;lt;{s}&amp;amp;</em>");
        let out = strip_search_highlight(&safe);
        prop_assert!(out.starts_with("&lt;"), "double-decoded &amp;lt;: {out:?}");
        prop_assert!(out.ends_with("&amp;"), "double-decoded &amp;amp;: {out:?}");
    }

    /// Bug BA-3: WBI signing sorts keys, preserves '~', strips forbidden chars !'()*, appends 32-hex w_rid, deterministic.
    #[test]
    fn prop_ba3_wbi_sign_canonical(
        entries in prop::collection::btree_map("[a-z_]{1,8}", "[a-zA-Z0-9~!'()* _\\-./中]{0,20}", 0..8),
        img in "[a-zA-Z0-9]{32,48}",
        sub in "[a-zA-Z0-9]{32,48}",
        wts in "[0-9]{10}",
    ) {
        let keys = WbiKeys { img_key: img, sub_key: sub };
        prop_assert!(keys.mixin_key().len() <= 32);
        let q1 = sign_wbi_params_with_ts(entries.clone(), &keys, &wts);
        let q2 = sign_wbi_params_with_ts(entries, &keys, &wts);
        prop_assert_eq!(&q1, &q2);
        let (body, rid) = q1.rsplit_once("&w_rid=").expect("missing w_rid");
        prop_assert_eq!(rid.len(), 32);
        prop_assert!(rid.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')));
        let mut prev_k = "";
        for pair in body.split('&') {
            let (k, v) = pair.split_once('=').expect("missing '='");
            prop_assert!(k >= prev_k, "unsorted keys: {prev_k} > {k}");
            prev_k = k;
            prop_assert!(!v.contains("%7E") && !v.contains("%7e"), "'~' was over-encoded in {v}");
            for bad in ["!", "%21", "'", "%27", "(", "%28", ")", "%29", "*", "%2A"] {
                prop_assert!(!v.contains(bad), "forbidden char {bad} leaked in {v}");
            }
        }
    }

    /// Bug BA-4: LRC parser produces finite non-negative sorted timestamps and valid end_sec on arbitrary text & durations.
    #[test]
    fn prop_ba4_lrc_parse_invariants(
        lrc in "(\\[[0-9a-zA-Z:.,\\-+ ]{0,18}\\][^\n]{0,30}\n){0,20}",
        dur in prop_oneof![Just(f64::NAN), Just(f64::INFINITY), Just(f64::NEG_INFINITY), -100.0f64..10000.0],
    ) {
        let lines = parse_lrc_lines(&lrc, dur);
        for (i, l) in lines.iter().enumerate() {
            prop_assert!(l.time_sec.is_finite() && l.time_sec >= 0.0);
            prop_assert!(l.end_sec.is_finite() && l.end_sec >= l.time_sec);
            if i + 1 < lines.len() {
                prop_assert!(lines[i].time_sec <= lines[i + 1].time_sec);
                prop_assert!(l.end_sec >= l.time_sec + 0.5 - 1e-9);
            } else {
                prop_assert!(l.end_sec >= l.time_sec + 5.0 - 1e-9);
            }
        }
    }

    /// Bugs BA-5 & BA-6: protobuf and XML danmaku parsers never panic, terminate, enforce cap<=220, sorted finite >=0, valid text length.
    #[test]
    fn prop_ba5_danmaku_proto_total(bytes in prop::collection::vec(any::<u8>(), 0..512)) {
        let out = parse_danmaku_seg_proto(&bytes);
        prop_assert!(out.len() <= 220);
        for (i, d) in out.iter().enumerate() {
            prop_assert!(d.time_sec.is_finite() && d.time_sec >= 0.0);
            prop_assert!(d.text.chars().count() >= 2 && d.text.len() <= 140);
            if i > 0 { prop_assert!(out[i - 1].time_sec <= d.time_sec); }
        }
    }

    #[test]
    fn prop_ba6_danmaku_xml_filters_special_modes(
        t in -50.0f64..500.0,
        mode in 0u64..12,
        text in "[a-zA-Z0-9晴天好听]{2,20}",
    ) {
        let xml = format!(r#"<i><d p="{t},{mode},25,16777215,0,0,0,0">{text}</d></i>"#);
        let out = parse_danmaku_xml(&xml);
        if mode >= 7 || !t.is_finite() || t < 0.0 {
            prop_assert!(out.is_empty(), "special mode {mode} or negative time {t} leaked");
        } else {
            prop_assert_eq!(out.len(), 1);
            prop_assert!((out[0].time_sec - t).abs() < 1e-4);
        }
    }

    /// Bugs BA-7, BA-8, BA-9 & URL normalization idempotence.
    #[test]
    fn prop_ba7_ba8_ba9_helpers_total_and_idempotent(s in ".*") {
        let u1 = normalize_bili_image_url(&s);
        let u2 = normalize_bili_image_url(&u1);
        prop_assert_eq!(&u1, &u2, "normalize_bili_image_url not idempotent");
        prop_assert!(!u1.starts_with("http://") && !u1.starts_with("//"));
        let _ = parse_duration_str(&s);
        let _ = strip_page_suffix_and_index(&s);
        let _ = extract_core_song_title(&s);
    }
}

#[test]
fn prop_edge_cases_and_credentials_invariant() {
    // BA-7: "(P)" with no digits must NOT be stripped; stacked suffixes strip cleanly
    assert_eq!(strip_page_suffix_and_index("Song (P)"), "Song (P)");
    assert_eq!(strip_page_suffix_and_index("Song (P1)(P2)"), "Song");
    // BA-8: reversed brackets never panic and extract cleanly
    assert_eq!(extract_core_song_title("」x「晴天」"), "晴天");
    let _ = extract_core_song_title("foo) (Live)");
    // BA-9: malformed segment rejected; huge numbers never panic/overflow
    assert_eq!(parse_duration_str("04:xx:28"), 0);
    assert_eq!(parse_duration_str("9999999999999999999999:59"), 0);
    assert_eq!(parse_duration_str("18446744073709551615:59"), u64::MAX);
    // BA-4: case-insensitive [OFFSET:] (negative clamped to 0) and [hh:mm:ss]
    let lrc = parse_lrc_lines("[OFFSET:-1000]\n[01:00:05.50]Hello\n[00:00.20]Clamped", 4000.0);
    assert_eq!(lrc.len(), 2);
    assert_eq!(lrc[0].time_sec, 0.0);
    assert!((lrc[1].time_sec - 3604.5).abs() < 1e-6);
    // Historical: clear_credentials preserves buvid3/buvid4
    let client = BiliClient::new().unwrap();
    client.set_credentials(BiliCredentials {
        sessdata: "sec".into(), bili_jct: "csrf".into(), dede_user_id: "42".into(),
        buvid3: Some("b3".into()), buvid4: Some("b4".into()), ..Default::default()
    });
    client.clear_credentials();
    let c = client.credentials();
    assert!(!c.is_logged_in() && c.buvid3.as_deref() == Some("b3") && c.buvid4.as_deref() == Some("b4"));
}
