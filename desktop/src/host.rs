use std::{
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

pub struct PiBridge(pub Mutex<Option<Child>>);
impl Drop for PiBridge {
    fn drop(&mut self) {
        if let Ok(Some(child)) = self.0.get_mut().map(Option::as_mut) {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn hidden(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
}

fn host_path(mut cmd: Command) -> Option<String> {
    hidden(&mut cmd);
    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let path = String::from_utf8(output.stdout).ok()?;
    if path == "/server"
        || path
            .strip_prefix("/server#host=")
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Some(path);
    }
    None
}

fn pc(app: &AppHandle) -> Option<String> {
    let state = app.state::<super::ServerChild>();
    let mut guard = state.0.lock().ok()?;
    if guard.as_mut()?.try_wait().ok()?.is_some() {
        return None;
    }
    let (root, bundled) = super::find_app_root()?;
    let mut cmd = Command::new(
        super::find_bundled_tool(&root, "node.exe").unwrap_or_else(|| PathBuf::from("node")),
    );
    cmd.current_dir(root).arg("server/host-link.mjs");
    if bundled && std::env::var_os("LOCAT_DATABASE_FILE").is_none() {
        cmd.env(
            "LOCAT_DATABASE_FILE",
            PathBuf::from(std::env::var_os("LOCALAPPDATA")?)
                .join("Locat")
                .join("locat.sqlite"),
        );
    }
    Some(format!("{}{}", super::SERVER_URL, host_path(cmd)?))
}

fn pi(app: &AppHandle) -> Option<String> {
    let profile = PathBuf::from(std::env::var_os("USERPROFILE")?);
    let config = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Locat/pi-server");
    let target = std::fs::read_to_string(config).ok()?;
    let (user, ip) = target.trim().split_once('@')?;
    if user.is_empty()
        || user.starts_with('-')
        || !user
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
    {
        return None;
    }
    let ip = ip.parse::<std::net::Ipv4Addr>().ok()?;
    if !ip.is_private() {
        return None;
    }
    let ssh = || {
        let mut cmd = Command::new(
            PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_default())
                .join("System32/OpenSSH/ssh.exe"),
        );
        hidden(&mut cmd);
        cmd.arg("-i").arg(profile.join(".ssh/raspberry_pi")).args([
            "-o",
            "IdentitiesOnly=yes",
            "-o",
            "BatchMode=yes",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "ConnectTimeout=5",
            "-o",
            "ExitOnForwardFailure=yes",
            "-o",
            "ServerAliveInterval=15",
            "-o",
            "ServerAliveCountMax=2",
        ]);
        cmd
    };
    let server = format!("{user}@{ip}");
    let state = app.state::<PiBridge>();
    let mut bridge = state.0.lock().ok()?;
    if !matches!(
        bridge.as_mut().map(|child| child.try_wait()),
        Some(Ok(None))
    ) {
        let mut cmd = ssh();
        cmd.args(["-N", "-L", "127.0.0.1:18787:127.0.0.1:18787", &server]);
        *bridge = Some(
            cmd.stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .ok()?,
        );
    }
    let mut cmd = ssh();
    cmd.args([&server,"cd ~/locat-server && LOCAT_DATABASE_FILE=$HOME/.local/share/locat-server/locat.sqlite /usr/bin/node server/host-link.mjs"]);
    let path = host_path(cmd)?;
    for _ in 0..50 {
        if bridge.as_mut()?.try_wait().ok()?.is_some() {
            return None;
        }
        if std::net::TcpStream::connect("127.0.0.1:18787").is_ok() {
            std::thread::sleep(Duration::from_millis(120));
            if bridge.as_mut()?.try_wait().ok()?.is_none() {
                return Some(format!("http://localhost:18787{path}"));
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    None
}

pub fn open(app: &AppHandle, remote: bool) {
    let app = app.clone();
    std::thread::spawn(move || {
        let label = if remote { "pi-server" } else { "pc-server" };
        let title = if remote {
            "Locat Server · Raspberry Pi"
        } else {
            "Locat Server · This PC"
        };
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.show();
            let _ = w.set_focus();
            return;
        }
        let address = if remote { pi(&app) } else { pc(&app) };
        let Some(address) = address else {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.set_focus();
                let _ = w.navigate(
                    Url::parse(&format!("{}/server-unavailable", super::SERVER_URL)).unwrap(),
                );
            }
            return;
        };
        let Ok(url) = Url::parse(&address) else {
            return;
        };
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.navigate(url);
            let _ = w.show();
            let _ = w.set_focus();
        } else {
            let _ = WebviewWindowBuilder::new(&app, label, WebviewUrl::External(url))
                .title(title)
                .inner_size(1150., 800.)
                .build();
        }
    });
}
