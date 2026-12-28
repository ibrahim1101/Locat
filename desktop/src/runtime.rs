

#[path="host.rs"]
mod host;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, RunEvent, Url, WindowEvent,
};

const SERVER_ADDR: &str = "127.0.0.1:8787";
const SERVER_URL: &str = "http://127.0.0.1:8787";
const RUN_REG_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_REG_NAME: &str = "Locat";
const CTX_REG_KEY: &str = r"HKCU\Software\Classes\*\shell\ShareWithLocat";
const CTX_CMD_KEY: &str = r"HKCU\Software\Classes\*\shell\ShareWithLocat\command";

struct ServerChild(Mutex<Option<Child>>);

fn server_listening() -> bool {
    let addr: SocketAddr = match SERVER_ADDR.parse() {
        Ok(a) => a,
        Err(_) => return false,
    };
    TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok()
}

fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe().ok()?.parent().map(|p| p.to_path_buf())
}

/// Resolves `(app_root, is_bundled_install)`.
fn find_app_root() -> Option<(PathBuf, bool)> {
    if let Ok(explicit) = std::env::var("LOCAT_APP_DIR") {
        let p = PathBuf::from(explicit);
        if p.join("server").join("index.mjs").is_file() {
            return Some((p, false));
        }
    }
    if let Some(dir) = exe_dir() {
        let bundled = dir.join("resources");
        if bundled.join("server").join("index.mjs").is_file() {
            return Some((bundled, true));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        if cwd.join("server").join("index.mjs").is_file() {
            return Some((cwd, false));
        }
    }
    if let Some(start) = exe_dir() {
        let mut dir = Some(start);
        for _ in 0..6 {
            let Some(current) = dir else { break };
            if current.join("server").join("index.mjs").is_file() {
                return Some((current, false));
            }
            dir = current.parent().map(|p| p.to_path_buf());
        }
    }
    None
}

fn find_bundled_tool(root: &PathBuf, name: &str) -> Option<PathBuf> {
    let candidates = [
        root.join("bin").join(name),
        exe_dir().map(|d| d.join("resources").join("bin").join(name)).unwrap_or_default(),
        exe_dir().map(|d| d.join(name)).unwrap_or_default(),
    ];
    candidates.into_iter().find(|p| !p.as_os_str().is_empty() && p.is_file())
}

fn default_media_roots() -> Option<String> {
    let home = std::env::var("USERPROFILE").ok()?;
    let mut dirs = Vec::new();
    for folder in ["Videos", "Music", "Pictures"] {
        let p = PathBuf::from(&home).join(folder);
        if p.is_dir() {
            dirs.push(p.to_string_lossy().to_string());
        }
    }
    if dirs.is_empty() { None } else { Some(dirs.join(";")) }
}

fn is_autostart_enabled() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        return Command::new("reg")
            .args(["query", RUN_REG_KEY, "/v", RUN_REG_NAME])
            .creation_flags(0x08000000)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

fn set_autostart(enabled: bool) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if enabled {
            if let Ok(exe) = std::env::current_exe() {
                let value = format!("\"{}\"", exe.to_string_lossy());
                let _ = Command::new("reg")
                    .args(["add", RUN_REG_KEY, "/v", RUN_REG_NAME, "/t", "REG_SZ", "/d", &value, "/f"])
                    .creation_flags(0x08000000)
                    .output();
            }
        } else {
            let _ = Command::new("reg")
                .args(["delete", RUN_REG_KEY, "/v", RUN_REG_NAME, "/f"])
                .creation_flags(0x08000000)
                .output();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
    }
}

fn lan_mode_flag_path() -> Option<PathBuf> {
    let local_app_data = std::env::var("LOCALAPPDATA").ok()?;
    let dir = PathBuf::from(local_app_data).join("Locat");
    let _ = std::fs::create_dir_all(&dir);
    Some(dir.join("lan-mode"))
}

fn is_lan_mode_enabled() -> bool {
    lan_mode_flag_path().map(|p| p.is_file()).unwrap_or(false)
}

fn set_lan_mode_enabled(enabled: bool) {
    if let Some(p) = lan_mode_flag_path() {
        if enabled {
            let _ = std::fs::write(p, "1");
        } else {
            let _ = std::fs::remove_file(p);
        }
    }
}

fn spawn_local_server() -> Option<Child> {
    if server_listening() {
        return None;
    }
    let (root, is_bundled) = find_app_root()?;
    let node_bin = find_bundled_tool(&root, "node.exe").unwrap_or_else(|| PathBuf::from("node"));
    let mut cmd = Command::new(node_bin);
    cmd.current_dir(&root);
    cmd.arg("server/index.mjs").env("LOCAT_REQUIRE_SETUP", "1");

    // Plex-style Home Wi-Fi mode: when enabled in the tray, bind 0.0.0.0 with strict private-LAN Host checks + UDP auto-discovery.
    if is_lan_mode_enabled() && std::env::var_os("LOCAT_HOST").is_none() {
        cmd.env("LOCAT_HOST", "0.0.0.0");
        cmd.env("LOCAT_LAN_MODE", "1");
        cmd.env("LOCAT_LAN_DISCOVERY", "1");
    }

    // Wire bundled FFmpeg / FFprobe when packaged as a standalone installer.
    if std::env::var_os("LOCAT_FFMPEG_PATH").is_none() {
        if let Some(ffmpeg) = find_bundled_tool(&root, "ffmpeg.exe") {
            cmd.env("LOCAT_FFMPEG_PATH", ffmpeg);
        }
    }
    if std::env::var_os("LOCAT_FFPROBE_PATH").is_none() {
        if let Some(ffprobe) = find_bundled_tool(&root, "ffprobe.exe") {
            cmd.env("LOCAT_FFPROBE_PATH", ffprobe);
        }
    }
    // Keep user data writable in %LOCALAPPDATA%\Locat when installed under Program Files.
    if is_bundled && std::env::var_os("LOCAT_DATABASE_FILE").is_none() {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            let data_dir = PathBuf::from(local_app_data).join("Locat");
            let _ = std::fs::create_dir_all(&data_dir);
            cmd.env("LOCAT_DATABASE_FILE", data_dir.join("locat.sqlite"));
        }
    }
    // Auto-detect personal Windows Videos/Music/Pictures folders when no custom roots are configured.
    if std::env::var_os("LOCAT_MEDIA_AUTHORIZED_ROOTS").is_none() {
        if let Some(roots) = default_media_roots() {
            cmd.env("LOCAT_MEDIA_AUTHORIZED_ROOTS", roots);
            cmd.env("LOCAT_MEDIA_ACCESS_MODE", "host");
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }

    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let log_dir = PathBuf::from(local_app_data).join("Locat");
        let _ = std::fs::create_dir_all(&log_dir);
        if let Ok(log_file) = std::fs::File::create(log_dir.join("server.log")) {
            if let Ok(err_file) = log_file.try_clone() {
                cmd.stdout(log_file).stderr(err_file);
            }
        }
    }
    let child = cmd.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(8);
    while Instant::now() < deadline {
        if server_listening() {
            break;
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    Some(child)
}

fn stop_server(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<ServerChild>() {
        if let Ok(mut guard) = state.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn shared_files_dir() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("LOCAT_FILES_DIR") {
        return Some(PathBuf::from(explicit));
    }
    if let Some((root, is_bundled)) = find_app_root() {
        if is_bundled {
            if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
                return Some(PathBuf::from(local_app_data).join("Locat").join("SharedFiles"));
            }
        }
        return Some(root.join("server").join("data").join("SharedFiles"));
    }
    None
}

/// Stages a right-clicked file into SharedFiles/Drops using a hardlink first
/// (instant even for 50 GB files on the same drive), falling back to copy across drives.
fn stage_dropped_file(src: &str) -> Option<String> {
    let src_path = PathBuf::from(src);
    if !src_path.is_file() {
        return None;
    }
    let name = src_path.file_name()?.to_string_lossy().to_string();
    let drops = shared_files_dir()?.join("Drops");
    let _ = std::fs::create_dir_all(&drops);
    let dest = drops.join(&name);
    let _ = std::fs::remove_file(&dest);
    if std::fs::hard_link(&src_path, &dest).is_err() {
        std::fs::copy(&src_path, &dest).ok()?;
    }
    Some(name)
}

fn is_context_menu_enabled() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        return Command::new("reg")
            .args(["query", CTX_REG_KEY])
            .creation_flags(0x08000000)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

fn set_context_menu(enabled: bool) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if enabled {
            if let Ok(exe) = std::env::current_exe() {
                let exe_str = exe.to_string_lossy().to_string();
                let icon_val = format!("\"{}\",0", exe_str);
                let cmd_val = format!("\"{}\" \"%1\"", exe_str);
                let _ = Command::new("reg")
                    .args(["add", CTX_REG_KEY, "/ve", "/t", "REG_SZ", "/d", "Share with Locat", "/f"])
                    .creation_flags(0x08000000)
                    .output();
                let _ = Command::new("reg")
                    .args(["add", CTX_REG_KEY, "/v", "Icon", "/t", "REG_SZ", "/d", &icon_val, "/f"])
                    .creation_flags(0x08000000)
                    .output();
                let _ = Command::new("reg")
                    .args(["add", CTX_CMD_KEY, "/ve", "/t", "REG_SZ", "/d", &cmd_val, "/f"])
                    .creation_flags(0x08000000)
                    .output();
            }
        } else {
            let _ = Command::new("reg")
                .args(["delete", CTX_REG_KEY, "/f"])
                .creation_flags(0x08000000)
                .output();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
    }
}



pub fn run(server_only:bool, context: tauri::Context<tauri::Wry>) {
    // Server launcher arguments are not files to import.
    let initial_drop = std::env::args().nth(1).filter(|arg|!server_only && arg!="--server" && arg!="--pi-server").and_then(|arg| stage_dropped_file(&arg));
    let server = spawn_local_server();
    let app = tauri::Builder::default()
        .manage(host::PiBridge(Mutex::new(None)))
        .manage(ServerChild(Mutex::new(server)))
        .plugin(tauri_plugin_single_instance::init(move |app, argv, _cwd| {
            if matches!(argv.get(1).map(String::as_str),Some("--server" | "--pi-server")) {
                host::open(app,argv[1]=="--pi-server"); return;
            }
            if server_only {host::open(app,false);return;}
            if let Some(window) = app.get_webview_window("main") {
                if let Some(arg) = argv.get(1) {
                    if let Some(name) = stage_dropped_file(arg) {
                        let target = format!("{}/files?path=Drops&dropped={}", SERVER_URL, name.replace(' ', "%20"));
                        if let Ok(url) = Url::parse(&target) {
                            let _ = window.navigate(url);
                        }
                    }
                }
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .setup(move |app| {
            if server_only {
                if let Some(w)=app.get_webview_window("main"){let _=w.hide();}
                host::open(app.handle(),std::env::args().nth(1).as_deref()==Some("--pi-server"));
            } else if server_listening() {
                if let Some(w) = app.get_webview_window("main") {
                    let target = match &initial_drop {
                        Some(name) => format!("{}/files?path=Drops&dropped={}", SERVER_URL, name.replace(' ', "%20")),
                        None => SERVER_URL.to_string(),
                    };
                    if let Ok(url) = Url::parse(&target) {
                        let _ = w.navigate(url);
                    }
                }
            }

            if let Some(arg)=std::env::args().nth(1).filter(|_|!server_only) {
                if arg=="--server" || arg=="--pi-server" {host::open(app.handle(),arg=="--pi-server");}
            }
            let show = MenuItem::with_id(app, "show", "Open Locat", true, None::<&str>)?;
            let connect = MenuItem::with_id(app, "connect", "Connect phone / QR code...", true, None::<&str>)?;
            let lan_mode = CheckMenuItem::with_id(app, "lanmode", "Allow home Wi-Fi devices (LAN)", true, is_lan_mode_enabled(), None::<&str>)?;
            let autostart = CheckMenuItem::with_id(app, "autostart", "Start with Windows", true, is_autostart_enabled(), None::<&str>)?;
            let ctx_menu = CheckMenuItem::with_id(app, "ctxmenu", "Right-click 'Share with Locat'", true, is_context_menu_enabled(), None::<&str>)?;
            let setup = MenuItem::with_id(app, "setup", "Locat Server · This PC", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Locat", true, None::<&str>)?;
            let paired = std::env::var_os("LOCALAPPDATA").is_some_and(|dir|PathBuf::from(dir).join("Locat/pi-server").is_file());
            let pi = MenuItem::with_id(app,"pi","Locat Server · Raspberry Pi",paired,None::<&str>)?;
            let menu = if server_only { Menu::with_items(app,&[&setup,&pi,&lan_mode,&autostart,&quit])? } else { Menu::with_items(app, &[&show, &setup, &pi, &connect, &lan_mode, &autostart, &ctx_menu, &quit])? };
            let lan_item = lan_mode.clone();
            let autostart_item = autostart.clone();
            let ctx_item = ctx_menu.clone();

            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Locat — Private Ecosystem");
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(move |app, event| match event.id.as_ref() {
                "setup" => host::open(app,false),
                "pi" => host::open(app,true),
                "show" => {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
                "connect" => {
                    if let Some(w) = app.get_webview_window("main") {
                        if let Ok(url) = Url::parse(&format!("{}/hub#connect", SERVER_URL)) {
                            let _ = w.navigate(url);
                        }
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
                "lanmode" => {
                    let next = !is_lan_mode_enabled();
                    set_lan_mode_enabled(next);
                    let _ = lan_item.set_checked(next);
                    stop_server(app);
                    std::thread::sleep(Duration::from_millis(300));
                    let child = spawn_local_server();
                    if let Some(state) = app.try_state::<ServerChild>() {
                        if let Ok(mut guard) = state.0.lock() {
                            *guard = child;
                        }
                    }
                    if let Some(w) = app.get_webview_window("main") {
                        if let Ok(url) = Url::parse(&format!("{}/hub#connect", SERVER_URL)) {
                            let _ = w.navigate(url);
                        }
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
                "autostart" => {
                    let next = !is_autostart_enabled();
                    set_autostart(next);
                    let _ = autostart_item.set_checked(next);
                }
                "ctxmenu" => {
                    let next = !is_context_menu_enabled();
                    set_context_menu(next);
                    let _ = ctx_item.set_checked(next);
                }
                "quit" => {
                    stop_server(app);
                    app.exit(0);
                    std::process::exit(0);
                }
                _ => {}
            })
            .on_tray_icon_event(move |tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    if server_only {host::open(tray.app_handle(),false);return;}
                    if let Some(w) = tray.app_handle().get_webview_window("main") {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
            })
            .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Keep Locat running in the background tray when the user closes the window.
            if window.label() != "main" {return;}
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .build(context)
        .expect("error while building Locat desktop");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            stop_server(handle);
        }
    });
}

