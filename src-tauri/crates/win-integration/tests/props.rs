use proptest::prelude::*;
use win_integration::{
    dpapi_protect, dpapi_unprotect, is_safe_delete_subkey, is_safe_registry_segment,
    unregister_windows_app,
};

proptest! {
    #![proptest_config(ProptestConfig::with_cases(128))]

    /// Bug WIN-1: empty, slash, traversal, or control characters can NEVER pass segment validation.
    #[test]
    fn prop_win1_registry_segment_blocks_traversal_and_separators(
        a in "[a-zA-Z0-9._-]{0,12}",
        bad in prop::sample::select(vec!["\\", "/", "\0", ".."]),
        b in "[a-zA-Z0-9._-]{0,12}",
    ) {
        let seg = format!("{a}{bad}{b}");
        if bad == "\\" || bad == "/" || bad == "\0" || seg == ".." || seg == "." {
            prop_assert!(!is_safe_registry_segment(&seg), "unsafe segment allowed: {seg:?}");
        }
    }

    /// Bug WIN-1: delete subkey validator strictly enforces prefix + non-empty leaf segment under Software\.
    #[test]
    fn prop_win1_delete_subkey_never_allows_hive_roots(sub in ".*") {
        if is_safe_delete_subkey(&sub) {
            prop_assert!(sub.starts_with("Software\\") && !sub.ends_with('\\'));
            let parts: Vec<&str> = sub.split('\\').collect();
            prop_assert!(parts.len() >= 2);
            prop_assert!(parts.iter().all(|p| !p.is_empty() && *p != "." && *p != ".." && !p.contains('/')));
            let rel_lc = sub["Software\\".len()..].to_ascii_lowercase();
            prop_assert!(!matches!(rel_lc.as_str(), "classes" | "microsoft" | "policies" | "registeredapplications"));
        }
    }

    /// Bug WIN-3: DPAPI protect/unprotect is an exact bijection on arbitrary byte slices (including empty).
    #[test]
    fn prop_win3_dpapi_bijection(data in prop::collection::vec(any::<u8>(), 0..1024)) {
        let enc = dpapi_protect(&data).expect("dpapi_protect failed");
        let dec = dpapi_unprotect(&enc).expect("dpapi_unprotect failed");
        prop_assert_eq!(dec, data);
    }
}

#[test]
fn prop_win1_concrete_dangerous_registry_paths_rejected() {
    for bad in [
        "",
        "Software",
        "Software\\",
        "Software\\Classes",
        "Software\\Classes\\",
        "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths",
        "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\",
        "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        "Software\\Classes\\..",
        "HKCU\\Software\\Classes\\foo",
    ] {
        assert!(!is_safe_delete_subkey(bad), "dangerous path allowed: {bad:?}");
    }
    assert!(unregister_windows_app("", "szxmusic", "C:\\SZXmusic.exe").is_err());
    assert!(unregister_windows_app("SZXmusic", "", "C:\\SZXmusic.exe").is_err());
    assert!(unregister_windows_app("..", "szxmusic", "C:\\SZXmusic.exe").is_err());
}
