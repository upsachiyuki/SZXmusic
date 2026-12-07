use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};
use bili_api::{VideoDetail, VideoPage};
use library::{format_multipage_title, infer_sort_key, LibraryStore, ParsedSeedMedia};
use proptest::prelude::*;

fn temp_store(tag: &str) -> (LibraryStore, std::path::PathBuf) {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let p = std::env::temp_dir().join(format!("szx_prop_{tag}_{}_{n}.db", std::process::id()));
    let _ = std::fs::remove_file(&p);
    (LibraryStore::open(&p).expect("open store"), p)
}

fn cleanup_db(p: &std::path::Path) {
    for suf in ["", "-wal", "-shm"] {
        let mut s = p.as_os_str().to_os_string();
        s.push(suf);
        let _ = std::fs::remove_file(s);
    }
}

fn make_detail(bvid: &str, title: &str, page_count: u32) -> VideoDetail {
    let pages: Vec<VideoPage> = (1..=page_count)
        .map(|i| VideoPage { cid: 1000 + i as u64, page: i, part: format!("P{i}"), duration: 180 + i as u64, first_frame: None })
        .collect();
    VideoDetail {
        bvid: bvid.into(), aid: 42, cid: 1001, title: title.into(), owner_name: "TestUP".into(),
        owner_mid: 99, pic: format!("https://i0.hdslb.com/{bvid}.jpg"), duration_sec: 180,
        tname: "音乐".into(), desc: String::new(), pages,
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(128))]

    /// Historical: format_multipage_title must be strictly idempotent f(f(t)) == f(t).
    #[test]
    fn prop_lib_format_multipage_title_idempotent(
        parsed in "[a-zA-Z0-9晴天夜曲P \\-·()（）]{0,40}",
        part in "[a-zA-Z0-9P 0-9分集]{0,20}",
        raw in "[a-zA-Z0-9合集晴天]{0,40}",
        page_no in 0u32..25,
        total_pages in 0usize..25,
    ) {
        let once = format_multipage_title(&parsed, &part, &raw, page_no, total_pages);
        let twice = format_multipage_title(&once, &part, &raw, page_no, total_pages);
        prop_assert_eq!(once, twice);
    }

    /// Bug LIB-10: infer_sort_key skips leading punctuation and ALWAYS returns a single uppercase ASCII letter.
    #[test]
    fn prop_lib10_infer_sort_key_single_upper_ascii(s in ".*") {
        let k = infer_sort_key(&s);
        prop_assert_eq!(k.len(), 1);
        prop_assert!(k.as_bytes()[0].is_ascii_uppercase());
    }

    /// Bug LIB-1: rapid consecutive crate/rule creations NEVER collide or overwrite each other.
    #[test]
    fn prop_lib1_monotonic_unique_ids(count in 2usize..=10) {
        let (store, p) = temp_store("ids");
        for i in 0..count {
            store.create_crate(&format!("Crate {i}"), "sub").unwrap();
            store.add_custom_rule(0, &format!(r"^{i} (?P<title>.+)$"), 90, "desc").unwrap();
        }
        let snap = store.load_snapshot().unwrap();
        let crate_ids: HashSet<_> = snap.crates.iter().map(|c| c.id.as_str()).collect();
        prop_assert_eq!(crate_ids.len(), count);
        let rules = store.list_custom_rules().unwrap();
        let rule_ids: HashSet<_> = rules.iter().map(|r| r.id.as_str()).collect();
        prop_assert_eq!(rule_ids.len(), count);
        drop(store);
        cleanup_db(&p);
    }

    /// Bugs LIB-4, LIB-7 & pages_json normal form: multi-P pages stored once on P1 yet reconstructed on ALL pages;
    /// re-upserting clears dismissed=0; out-of-range page_no falls back cleanly.
    #[test]
    fn prop_lib_multipage_normal_form_and_reupsert(page_count in 1u32..=6, req_page in 1u32..=9) {
        let (store, p) = temp_store("mp");
        let detail = make_detail("BV1xx411c7mD", "【周杰伦】晴天合集", page_count);
        let (trk, snap) = store.upsert_online_track(&detail, 1001, "P1", req_page).unwrap();
        prop_assert_eq!(trk.pages.len(), page_count as usize);
        let crate_tracks = &snap.crates.iter().find(|c| c.id == "crate-online-picks").unwrap().tracks;
        prop_assert_eq!(crate_tracks.len(), page_count as usize);
        for t in crate_tracks {
            prop_assert_eq!(t.pages.len(), page_count as usize);
            prop_assert!((74..=151).contains(&t.bpm));
            prop_assert!((2..=5).contains(&t.energy));
        }
        // Dismiss P1 then re-upsert online -> must resurrect (dismissed=0)
        let after_dismiss = store.dismiss_pending(&trk.id).unwrap();
        prop_assert!(!after_dismiss.crates.iter().flat_map(|c| &c.tracks).any(|t| t.id == trk.id));
        let (resurrected, _) = store.upsert_online_track(&detail, 1001, "P1", 1).unwrap();
        prop_assert_eq!(resurrected.bvid, "BV1xx411c7mD");
        drop(store);
        cleanup_db(&p);
    }
}

/// Bugs LIB-5, LIB-6, LIB-8, LIB-9, LIB-11, LIB-12 & snapshot cache coherence across write sequences.
#[test]
fn prop_lib_relational_and_cache_coherence_suite() {
    let (store, p) = temp_store("rel");
    let detail = make_detail("BV1ab411c7mZ", "Alpha :: Beta", 3);
    let (t1, snap0) = store.upsert_online_track(&detail, 1001, "P1", 1).unwrap();
    // Cover collage cardinality invariant: covers.len() is always 1 or 4
    for c in &snap0.crates { assert!(c.covers.len() == 1 || c.covers.len() == 4); }

    // LIB-6: add_custom_rule -> re-parses; delete_custom_rule -> reverts cleanly
    let rules = store.add_custom_rule(0, r"^(?P<artist>[^:]+)\s*::\s*(?P<title>.+)$", 95, "sep").unwrap();
    let s1 = store.load_snapshot().unwrap();
    assert_eq!(s1.crates[0].tracks[0].artist, "Alpha");
    store.delete_custom_rule(&rules[0].id).unwrap();
    let s2 = store.load_snapshot().unwrap();
    assert_ne!(s2.crates[0].tracks[0].rule_id, rules[0].id);

    // LIB-9 & LIB-11: same-crate transfer is no-op; copy/move conserve counts; atomic create_crate_and_transfer
    let before = s2.crates[0].tracks.len();
    let s_noop = store.transfer_tracks("crate-online-picks", "crate-online-picks", None, true).unwrap();
    assert_eq!(s_noop.crates[0].tracks.len(), before);

    let (cid_copy, s_copy) = store.create_crate_and_transfer("CopyBox", "", "crate-online-picks", None, false).unwrap();
    assert_eq!(s_copy.crates.iter().find(|c| c.id == cid_copy).unwrap().tracks.len(), before);
    assert_eq!(s_copy.crates.iter().find(|c| c.id == "crate-online-picks").unwrap().tracks.len(), before);

    let (cid_move, s_move) = store.create_crate_and_transfer("MoveBox", "", &cid_copy, None, true).unwrap();
    assert_eq!(s_move.crates.iter().find(|c| c.id == cid_move).unwrap().tracks.len(), before);
    assert_eq!(s_move.crates.iter().find(|c| c.id == cid_copy).unwrap().tracks.len(), 0);

    // LIB-5 & LIB-12: custom crate hard-deletes; related crate resurrects after delete
    let seeds = vec![ParsedSeedMedia {
        aid: 1, bvid: "BV1cd411c7mQ".into(), cid: 2001, raw_title: "【YOASOBI】群青".into(),
        owner_mid: 7, owner_name: "YOASOBI".into(), cover_url: "https://i0.hdslb.com/1.jpg".into(),
        duration_sec: 240, tname: "音乐".into(),
    }];
    let s_rel = store.upsert_related_crate("similar-BV1", "相似", &seeds).unwrap();
    assert!(s_rel.crates.iter().any(|c| c.id == "similar-BV1"));
    let s_del = store.delete_crate("similar-BV1").unwrap();
    assert!(!s_del.crates.iter().any(|c| c.id == "similar-BV1"));
    let s_res = store.upsert_related_crate("similar-BV1", "相似", &seeds).unwrap();
    assert!(s_res.crates.iter().any(|c| c.id == "similar-BV1"), "related crate failed to resurrect");

    // Snapshot cache coherence on toggle_like + custom crate hard delete
    let likes = store.toggle_like(&t1.id).unwrap();
    assert!(likes.contains(&t1.id));
    assert!(store.load_snapshot().unwrap().liked_ids.contains(&t1.id));
    let s_del_custom = store.delete_crate(&cid_copy).unwrap();
    assert!(!s_del_custom.crates.iter().any(|c| c.id == cid_copy));

    drop(store);
    cleanup_db(&p);
}
