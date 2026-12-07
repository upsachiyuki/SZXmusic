use std::ffi::{OsStr, OsString};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::Path;

use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::{Deserialize, Serialize};
use window_vibrancy::apply_acrylic;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{LocalFree, ERROR_FILE_NOT_FOUND, HLOCAL, HWND, RECT};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
    RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, KEY_WRITE,
    REG_EXPAND_SZ, REG_OPTION_NON_VOLATILE, REG_SAM_FLAGS, REG_SZ, REG_VALUE_TYPE,
};
use windows::Win32::System::Threading::{GetCurrentProcess, SetProcessWorkingSetSize};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_MENU};
use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, SetWindowLongPtrW, SetWindowPos,
    GWL_EXSTYLE, HWND_BOTTOM, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};

const HKCU_RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const HKCU_APP_PATHS_PREFIX: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths";
const HKCU_REGISTERED_APPS: &str = "Software\\RegisteredApplications";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinRegistryStatus {
    pub autostart: bool,
    pub app_registered: bool,
    pub protocol_registered: bool,
    pub app_paths_registered: bool,
    pub exe_path: String,
}

fn to_wide(s: &str) -> Vec<u16> { OsStr::new(s).encode_wide().chain(Some(0)).collect() }

fn exe_file_name(exe_path: &str) -> &str {
    Path::new(exe_path).file_name().and_then(|n| n.to_str()).filter(|n| !n.is_empty()).unwrap_or("SZXmusic.exe")
}

pub fn is_safe_registry_segment(seg: &str) -> bool {
    let s = seg.trim();
    !s.is_empty() && !s.contains(['\\', '/', '\0']) && s != "." && s != ".."
        && !s.eq_ignore_ascii_case("Classes") && !s.eq_ignore_ascii_case("Microsoft")
}

pub fn is_safe_delete_subkey(subkey: &str) -> bool {
    let Some(rel) = subkey.strip_prefix("Software\\") else { return false };
    if rel.is_empty() || rel.ends_with('\\') || rel.contains(['\0', '/'])
        || rel.split('\\').any(|p| p.is_empty() || p == "." || p == "..")
    {
        return false;
    }
    !matches!(
        rel.to_ascii_lowercase().as_str(),
        "classes" | "microsoft" | "policies" | "registeredapplications"
            | "microsoft\\windows" | "microsoft\\windows\\currentversion"
            | "microsoft\\windows\\currentversion\\app paths"
            | "microsoft\\windows\\currentversion\\run"
            | "microsoft\\windows\\currentversion\\uninstall"
    )
}

struct RegKey(HKEY);
impl Drop for RegKey { fn drop(&mut self) { unsafe { let _ = RegCloseKey(self.0); } } }

impl RegKey {
    fn create(subkey: &str, sam: REG_SAM_FLAGS) -> Result<Self, String> {
        let wide = to_wide(subkey);
        let mut h = HKEY::default();
        let r = unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, PCWSTR(wide.as_ptr()), 0, PCWSTR::null(), REG_OPTION_NON_VOLATILE, sam, None, &mut h, None) };
        if r.is_err() { Err(format!("无法创建或打开注册表项 {subkey}: {r:?}")) } else { Ok(Self(h)) }
    }

    fn open(subkey: &str, sam: REG_SAM_FLAGS) -> Result<Option<Self>, String> {
        let wide = to_wide(subkey);
        let mut h = HKEY::default();
        let r = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(wide.as_ptr()), 0, sam, &mut h) };
        if r == ERROR_FILE_NOT_FOUND { Ok(None) }
        else if r.is_err() { Err(format!("打开注册表项失败 ({subkey}): {r:?}")) }
        else { Ok(Some(Self(h))) }
    }

    fn set_sz(&self, name: Option<&str>, value: &str) -> Result<(), String> {
        let wv = to_wide(value);
        let bytes = unsafe { std::slice::from_raw_parts(wv.as_ptr() as *const u8, wv.len() * 2) };
        let wn = name.map(to_wide);
        let ptr = wn.as_ref().map_or(PCWSTR::null(), |w| PCWSTR(w.as_ptr()));
        let r = unsafe { RegSetValueExW(self.0, ptr, 0, REG_SZ, Some(bytes)) };
        if r.is_err() { Err(format!("写入注册表值失败: {r:?}")) } else { Ok(()) }
    }

    fn read_sz(&self, name: Option<&str>) -> Option<String> {
        let wn = name.map(to_wide);
        let ptr = wn.as_ref().map_or(PCWSTR::null(), |w| PCWSTR(w.as_ptr()));
        let (mut ty, mut len) = (REG_VALUE_TYPE::default(), 0u32);
        if unsafe { RegQueryValueExW(self.0, ptr, None, Some(&mut ty), None, Some(&mut len)) }.is_err()
            || len == 0 || (ty != REG_SZ && ty != REG_EXPAND_SZ)
        { return None; }
        let mut words = vec![0u16; (len as usize).div_ceil(2)];
        if unsafe { RegQueryValueExW(self.0, ptr, None, Some(&mut ty), Some(words.as_mut_ptr() as *mut u8), Some(&mut len)) }.is_err() {
            return None;
        }
        let used = (len as usize / 2).min(words.len());
        Some(OsString::from_wide(&words[..used]).to_string_lossy().trim_end_matches('\0').to_string())
    }
}

fn read_hkcu_sz(subkey: &str, name: Option<&str>) -> Option<String> {
    RegKey::open(subkey, KEY_QUERY_VALUE).ok()??.read_sz(name)
}

fn delete_hkcu_value(subkey: &str, name: &str) -> Result<(), String> {
    let Some(key) = RegKey::open(subkey, KEY_SET_VALUE)? else { return Ok(()) };
    let wide = to_wide(name);
    let r = unsafe { RegDeleteValueW(key.0, PCWSTR(wide.as_ptr())) };
    if r.is_err() && r != ERROR_FILE_NOT_FOUND { Err(format!("移除注册表值失败 ({name}): {r:?}")) } else { Ok(()) }
}

fn delete_hkcu_tree(subkey: &str) -> Result<(), String> {
    if !is_safe_delete_subkey(subkey) { return Err(format!("拒绝删除不安全的注册表路径: {subkey}")); }
    let key = RegKey::create("Software", KEY_WRITE)?;
    let wide = to_wide(subkey.strip_prefix("Software\\").unwrap());
    let r = unsafe { RegDeleteTreeW(key.0, PCWSTR(wide.as_ptr())) };
    if r.is_err() && r != ERROR_FILE_NOT_FOUND { Err(format!("删除注册表分支失败 ({subkey}): {r:?}")) } else { Ok(()) }
}

pub fn hwnd_from_window(win: &impl HasWindowHandle) -> Option<isize> {
    match win.window_handle().ok()?.as_raw() { RawWindowHandle::Win32(h) => Some(h.hwnd.get()), _ => None }
}

pub fn set_window_corner_rounded(win: &impl HasWindowHandle, rounded: bool) {
    if let Some(h) = hwnd_from_window(win) {
        let pref = if rounded { DWMWCP_ROUND } else { DWMWCP_DONOTROUND };
        unsafe { let _ = DwmSetWindowAttribute(HWND(h), DWMWA_WINDOW_CORNER_PREFERENCE, (&pref as *const _) as *const _, std::mem::size_of_val(&pref) as u32); }
    }
}

pub fn apply_window_glass(win: &impl HasWindowHandle, dark: bool) {
    let _ = apply_acrylic(win, Some(if dark { (31, 30, 29, 130) } else { (250, 249, 245, 145) }));
    set_window_corner_rounded(win, true);
}

pub fn set_widget_wallpaper_layer(win: &impl HasWindowHandle, wallpaper_layer: bool) {
    let Some(h) = hwnd_from_window(win) else { return };
    let hwnd = HWND(h);
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let desired = (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) as isize;
        if (ex & desired) != desired { let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | desired); }
        let _ = SetWindowPos(hwnd, if wallpaper_layer { HWND_BOTTOM } else { HWND_TOPMOST }, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

pub fn is_other_app_fullscreen(own_hwnds: &[isize]) -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0 == 0 || own_hwnds.contains(&fg.0) { return false; }
        if matches!(SHQueryUserNotificationState(), Ok(QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_PRESENTATION_MODE | QUNS_BUSY)) {
            return true;
        }
        let mut r = RECT::default();
        if GetWindowRect(fg, &mut r).is_err() { return false; }
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoW(MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST), &mut mi).as_bool() { return false; }
        let m = mi.rcMonitor;
        r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
    }
}

pub fn is_alt_pressed() -> bool { unsafe { (GetAsyncKeyState(VK_MENU.0 as i32) as u16 & 0x8000) != 0 } }

pub fn is_windows_autostart_enabled(app_name: &str) -> bool {
    read_hkcu_sz(HKCU_RUN_KEY, Some(app_name)).is_some_and(|v| !v.trim().is_empty())
}

pub fn set_windows_autostart(enabled: bool, app_name: &str, exe_path: &str) -> Result<(), String> {
    if !is_safe_registry_segment(app_name) { return Err(format!("无效应用名称: {app_name}")); }
    if enabled { RegKey::create(HKCU_RUN_KEY, KEY_SET_VALUE)?.set_sz(Some(app_name), &format!("\"{exe_path}\" --widget-only")) }
    else { delete_hkcu_value(HKCU_RUN_KEY, app_name) }
}

pub fn get_windows_registry_status(app_name: &str, protocol: &str, exe_path: &str) -> WinRegistryStatus {
    let exe = exe_file_name(exe_path);
    WinRegistryStatus {
        autostart: is_windows_autostart_enabled(app_name),
        app_registered: read_hkcu_sz(&format!("Software\\{app_name}"), Some("ExePath")).is_some_and(|v| !v.trim().is_empty()),
        protocol_registered: read_hkcu_sz(&format!("Software\\Classes\\{protocol}\\shell\\open\\command"), None).is_some_and(|v| !v.trim().is_empty()),
        app_paths_registered: read_hkcu_sz(&format!("{HKCU_APP_PATHS_PREFIX}\\{exe}"), None).is_some_and(|v| !v.trim().is_empty()),
        exe_path: exe_path.to_string(),
    }
}

pub fn register_windows_app(app_name: &str, protocol: &str, app_id: &str, version: &str, exe_path: &str) -> Result<WinRegistryStatus, String> {
    if !is_safe_registry_segment(app_name) || !is_safe_registry_segment(protocol) { return Err("无效的注册表应用名或协议名".into()); }
    let exe_dir = Path::new(exe_path).parent().and_then(|p| p.to_str()).unwrap_or("");
    let exe_name = exe_file_name(exe_path);
    let (app_key, cap_key) = (format!("Software\\{app_name}"), format!("Software\\{app_name}\\Capabilities"));

    let k = RegKey::create(&app_key, KEY_SET_VALUE)?;
    for (n, v) in [(None, app_name), (Some("InstallPath"), exe_dir), (Some("ExePath"), exe_path), (Some("Version"), version), (Some("AppUserModelId"), app_id)] {
        k.set_sz(n, v)?;
    }
    let kc = RegKey::create(&cap_key, KEY_SET_VALUE)?;
    kc.set_sz(Some("ApplicationName"), app_name)?;
    kc.set_sz(Some("ApplicationDescription"), "SZXmusic · B站黑胶唱片箱桌面音乐播放器")?;
    RegKey::create(&format!("{cap_key}\\URLAssociations"), KEY_SET_VALUE)?.set_sz(Some(protocol), &format!("{app_name}.{protocol}"))?;
    RegKey::create(HKCU_REGISTERED_APPS, KEY_SET_VALUE)?.set_sz(Some(app_name), &cap_key)?;

    let kp = RegKey::create(&format!("{HKCU_APP_PATHS_PREFIX}\\{exe_name}"), KEY_SET_VALUE)?;
    kp.set_sz(None, exe_path)?;
    if !exe_dir.is_empty() { kp.set_sz(Some("Path"), exe_dir)?; }

    let proto = format!("Software\\Classes\\{protocol}");
    let kr = RegKey::create(&proto, KEY_SET_VALUE)?;
    kr.set_sz(None, &format!("URL:{app_name} Protocol"))?;
    kr.set_sz(Some("URL Protocol"), "")?;
    RegKey::create(&format!("{proto}\\DefaultIcon"), KEY_SET_VALUE)?.set_sz(None, &format!("\"{exe_path}\",0"))?;
    RegKey::create(&format!("{proto}\\shell\\open\\command"), KEY_SET_VALUE)?.set_sz(None, &format!("\"{exe_path}\" \"%1\""))?;

    if is_windows_autostart_enabled(app_name) { let _ = set_windows_autostart(true, app_name, exe_path); }
    Ok(get_windows_registry_status(app_name, protocol, exe_path))
}

pub fn unregister_windows_app(app_name: &str, protocol: &str, exe_path: &str) -> Result<WinRegistryStatus, String> {
    if !is_safe_registry_segment(app_name) || !is_safe_registry_segment(protocol) { return Err("拒绝卸载无效的应用名或协议名".into()); }
    let exe_name = exe_file_name(exe_path);
    let _ = delete_hkcu_value(HKCU_RUN_KEY, app_name);
    let _ = delete_hkcu_value(HKCU_REGISTERED_APPS, app_name);
    let _ = delete_hkcu_tree(&format!("Software\\{app_name}"));
    let _ = delete_hkcu_tree(&format!("Software\\Classes\\{protocol}"));
    if is_safe_registry_segment(exe_name) { let _ = delete_hkcu_tree(&format!("{HKCU_APP_PATHS_PREFIX}\\{exe_name}")); }
    Ok(get_windows_registry_status(app_name, protocol, exe_path))
}

fn dpapi_crypt(input: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    if input.is_empty() { return Ok(Vec::new()); }
    let cb = u32::try_from(input.len()).map_err(|_| "DPAPI 输入超过 4GB".to_string())?;
    let mut in_buf = input.to_vec();
    let in_blob = CRYPT_INTEGER_BLOB { cbData: cb, pbData: in_buf.as_mut_ptr() };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    let ok = unsafe {
        if protect { CryptProtectData(&in_blob, PCWSTR::null(), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out_blob) }
        else { CryptUnprotectData(&in_blob, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out_blob) }
    };
    in_buf.fill(0);
    if ok.is_err() || out_blob.pbData.is_null() {
        if !out_blob.pbData.is_null() { unsafe { let _ = LocalFree(HLOCAL(out_blob.pbData.cast())); } }
        return Err(format!("DPAPI {}失败: {ok:?}", if protect { "加密" } else { "解密" }));
    }
    let out = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec() };
    unsafe { let _ = LocalFree(HLOCAL(out_blob.pbData.cast())); }
    Ok(out)
}

pub fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> { dpapi_crypt(plain, true) }
pub fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> { dpapi_crypt(cipher, false) }
pub fn trim_process_working_set() { unsafe { let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX); } }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_lifecycle_and_autostart_roundtrip() {
        let (app, proto, exe) = ("SZXmusic_UnitTest_Reg", "szxmusictest", "C:\\Program Files\\SZXmusic\\SZXmusic.exe");
        let _ = unregister_windows_app(app, proto, exe);
        let st = register_windows_app(app, proto, "com.szxmusic.test", "0.1.0", exe).expect("register app");
        assert!(st.app_registered && st.protocol_registered && st.app_paths_registered && !st.autostart);
        set_windows_autostart(true, app, exe).expect("enable autostart");
        assert!(is_windows_autostart_enabled(app));
        let st2 = get_windows_registry_status(app, proto, exe);
        assert!(st2.autostart && st2.app_registered && st2.protocol_registered && st2.app_paths_registered);
        let st3 = unregister_windows_app(app, proto, exe).expect("unregister app");
        assert!(!st3.autostart && !st3.app_registered && !st3.protocol_registered && !st3.app_paths_registered);
    }
}
