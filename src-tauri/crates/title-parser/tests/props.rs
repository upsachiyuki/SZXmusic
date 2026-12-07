use std::collections::HashSet;
use std::time::Instant;
use proptest::prelude::*;
use title_parser::{has_unbalanced_brackets, is_generic_part_name, ParseContext, TitleParser};

fn arb_unicode_str() -> impl Strategy<Value = String> {
    prop::collection::vec(
        prop_oneof![
            any::<char>(),
            prop::sample::select(vec![
                '【', '】', '(', ')', '[', ']', '《', '》', '「', '」', '<', '>', '-', '–', '—',
                '/', '|', '｜', '：', ':', ' ', '\t', 'İ', 'K', '晴', '天', '🎵', '⚠', '⚡',
            ]),
        ],
        0..80,
    )
    .prop_map(|v| v.into_iter().collect())
}

fn arb_balanced_brackets() -> impl Strategy<Value = String> {
    let leaf = "[a-zA-Z0-9晴天夜曲 ]{0,6}";
    leaf.prop_recursive(4, 32, 4, |inner| {
        prop_oneof![
            inner.clone().prop_map(|s| format!("【{s}】")),
            inner.clone().prop_map(|s| format!("({s})")),
            inner.clone().prop_map(|s| format!("[{s}]")),
            (inner.clone(), inner).prop_map(|(a, b)| format!("{a}{b}")),
        ]
    })
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    /// Bug TP-1: empty owner_name and desc must NEVER trigger the "UP/简介佐证" confidence boost.
    #[test]
    fn prop_tp1_empty_owner_never_boosts(raw in arb_unicode_str(), part in arb_unicode_str()) {
        let p = TitleParser::default_shared();
        let r = p.parse(&raw, &ParseContext { owner_name: String::new(), desc: String::new(), part_name: part, ..Default::default() });
        prop_assert!(!r.reason.contains("UP/简介佐证"), "spurious boost on empty owner: {:?}", r);
    }

    /// Bug TP-2: Dyck-balanced strings return false; any prefix-negative bracket string returns true.
    #[test]
    fn prop_tp2_balanced_brackets_dyck_invariant(s in arb_balanced_brackets()) {
        prop_assert!(!has_unbalanced_brackets(&s), "balanced string flagged unbalanced: {s:?}");
    }

    #[test]
    fn prop_tp2_prefix_negative_brackets_rejected(
        prefix in "[a-z晴天]{0,8}",
        mid in "[a-z晴天]{0,8}",
        pair in prop::sample::select(vec![(')', '('), ('】', '【'), (']', '[')]),
    ) {
        let s = format!("{prefix}{}{mid}{}", pair.0, pair.1);
        prop_assert!(has_unbalanced_brackets(&s), "prefix-negative string accepted as balanced: {s:?}");
    }

    /// Bugs TP-3 & TP-4: total UTF-8 safety (incl. 'İ'/'K' case expansion & "《》"), bounded confidence, deduplicated tags, non-empty outputs.
    #[test]
    fn prop_tp3_tp4_parse_total_utf8_and_postconditions(
        raw in arb_unicode_str(),
        part in arb_unicode_str(),
        owner in arb_unicode_str(),
        tname in arb_unicode_str(),
        desc in arb_unicode_str(),
    ) {
        let p = TitleParser::default_shared();
        let r = p.parse(&raw, &ParseContext { owner_name: owner, owner_mid: 0, tname, part_name: part, desc });
        prop_assert!(r.confidence.is_finite() && (0.05..=0.99).contains(&r.confidence));
        prop_assert!(!r.artist_display.is_empty());
        let unique: HashSet<&String> = r.tags.iter().collect();
        prop_assert_eq!(unique.len(), r.tags.len(), "duplicate tags: {:?}", r.tags);
        if !r.normalized_input.is_empty() {
            prop_assert!(!r.title.is_empty(), "empty final_title for non-empty normalized_input: {:?}", r.normalized_input);
        }
    }

    /// Bug TP-5: is_generic_part_name accepts single valid prefix + 1..=3 digits, rejects repeated prefixes & 4+ digits.
    #[test]
    fn prop_tp5_generic_part_name_grammar(
        pfx in prop::sample::select(vec!["P", "p", "Part", "PART", "EP", "ep", "CD", "Disc", "分P", ""]),
        sep in prop::sample::select(vec!["", " ", "-", "_", ".", ":", "#"]),
        num in 1u32..=999,
    ) {
        let ok_case = format!("{pfx}{sep}{num}");
        prop_assert!(is_generic_part_name(&ok_case));
        if !pfx.is_empty() {
            let dup_case = format!("{pfx}{pfx}{num}");
            prop_assert!(!is_generic_part_name(&dup_case), "repeated prefix accepted: {}", dup_case);
        }
        let four_digit = format!("{pfx}{}", num + 1000);
        prop_assert!(!is_generic_part_name(&four_digit), "4-digit number accepted: {}", four_digit);
    }
}

/// Bug TP-6: linear-time ReDoS safety after removing fancy-regex backtracking.
#[test]
fn prop_tp6_redos_linear_time_bound() {
    let p = TitleParser::default_shared();
    let ctx = ParseContext::default();
    let adversarial = [
        format!("{} - {}", "【4K】".repeat(400), "a".repeat(2000)),
        format!("{}({}Live", "(".repeat(1500), " ".repeat(1500)),
        format!("{}|{}|{}", "x".repeat(1200), "y".repeat(1200), "z".repeat(1200)),
        "《《》》".repeat(800),
    ];
    let t0 = Instant::now();
    for s in &adversarial {
        let r = p.parse(s, &ctx);
        assert!(!r.title.is_empty());
    }
    assert!(t0.elapsed().as_millis() < 250, "ReDoS latency regression: {:?}", t0.elapsed());
}
