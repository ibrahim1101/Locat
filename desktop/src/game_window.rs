//! Attended input for one foreground Win32 application. Never accept a window
//! handle, a native message identifier, text or a virtual key from the network.
use std::{
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::WebviewWindow;

#[repr(C)]
#[derive(Default)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}
#[link(name = "user32")]
extern "system" {
    fn GetForegroundWindow() -> isize;
    fn GetWindowThreadProcessId(hwnd: isize, pid: *mut u32) -> u32;
    fn GetWindowTextW(hwnd: isize, name: *mut u16, max: i32) -> i32;
    fn GetClientRect(hwnd: isize, r: *mut Rect) -> i32;
    fn GetAsyncKeyState(vkey: i32) -> i16;
    fn MapVirtualKeyW(code: u32, kind: u32) -> u32;
    fn MessageBoxW(hwnd: isize, text: *const u16, title: *const u16, flags: u32) -> i32;
    fn PostMessageW(hwnd: isize, msg: u32, w: usize, l: isize) -> i32;
}
static ACCESS: Mutex<Option<Grant>> = Mutex::new(None);
static REQUEST: Mutex<Option<String>> = Mutex::new(None);
// Index is the wire format. No system shortcuts, modifier keys or text commands.
const KEYS: &[u8] = b"WASDQERFZXCV1234 \x25\x26\x27\x28\x1b\x0d\x09";
struct Grant {
    id: String,
    hwnd: isize,
    pid: u32,
    thread: u32,
    start: Instant,
    last: Instant,
    keys: u32,
    buttons: u8,
    pos: isize,
}
pub fn origin(window: &WebviewWindow) -> bool {
    window.label() == "main"
        && window.url().is_ok_and(|u| {
            matches!(
                u.origin().ascii_serialization().as_str(),
                "http://127.0.0.1:8787" | "http://localhost:18787"
            ) && u.path().trim_end_matches('/') == "/remote"
        })
}
impl Grant {
    fn same(&self) -> bool {
        let mut pid = 0;
        let tid = unsafe { GetWindowThreadProcessId(self.hwnd, &mut pid) };
        tid != 0 && tid == self.thread && pid == self.pid
    }
    fn active(&self) -> bool {
        self.start.elapsed() < Duration::from_secs(600)
            && self.last.elapsed() < Duration::from_secs(2)
            && self.same()
            && unsafe { GetForegroundWindow() == self.hwnd && GetAsyncKeyState(0x7B) >= 0 }
    }
    fn apply(&mut self, keys: u32, buttons: u8, pos: isize) {
        if !self.same() {
            return;
        }
        for (i, &vk) in KEYS.iter().enumerate() {
            let bit = 1u32 << i;
            if (self.keys ^ keys) & bit == 0 {
                continue;
            }
            let up = keys & bit == 0;
            let scan = unsafe { MapVirtualKeyW(vk as u32, 0) };
            let detail = 1
                | ((scan & 255) << 16)
                | if (37..=40).contains(&vk) { 1 << 24 } else { 0 }
                | if up { 0xc0000000u32 } else { 0 };
            unsafe {
                PostMessageW(
                    self.hwnd,
                    if up { 0x101 } else { 0x100 },
                    vk as usize,
                    detail as isize,
                );
            }
        }
        if pos != self.pos {
            unsafe {
                PostMessageW(self.hwnd, 0x200, self.buttons as usize, pos);
            }
        }
        for (mask, down, up) in [(1, 0x201, 0x202), (2, 0x204, 0x205)] {
            if (self.buttons ^ buttons) & mask != 0 {
                unsafe {
                    PostMessageW(
                        self.hwnd,
                        if buttons & mask == 0 { up } else { down },
                        buttons as usize,
                        pos,
                    );
                }
            }
        }
        self.pos = pos;
        self.buttons = buttons;
        self.keys = keys;
    }
}
impl Drop for Grant {
    fn drop(&mut self) {
        self.apply(0, 0, self.pos);
    }
}
pub fn cancel() {
    *REQUEST.lock().unwrap() = None;
    *ACCESS.lock().unwrap() = None;
}
pub fn watchdog() {
    thread::spawn(|| loop {
        thread::sleep(Duration::from_millis(60));
        let mut access = ACCESS.lock().unwrap();
        if access.as_ref().is_some_and(|g| !g.active()) {
            *access = None;
        }
    });
}
fn prompt(text: &str) -> bool {
    let body: Vec<u16> = text.encode_utf16().chain([0]).collect();
    let title: Vec<u16> = "Locat · Game control permission"
        .encode_utf16()
        .chain([0])
        .collect();
    unsafe {
        MessageBoxW(
            0,
            body.as_ptr(),
            title.as_ptr(),
            0x40000 | 0x10000 | 0x100 | 0x34,
        ) == 6
    }
}
#[tauri::command]
pub async fn game_request(window: WebviewWindow, id: String) -> Result<(), String> {
    if !origin(&window) || id.len() != 36 || !id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
    {
        return Err("Use the Windows client on your paired server.".into());
    }
    {
        let mut request = REQUEST.lock().unwrap();
        if request.is_some() || ACCESS.lock().unwrap().is_some() {
            return Err("Another permission request is active.".into());
        }
        *request = Some(id.clone());
    }
    tauri::async_runtime::spawn_blocking(move||{
    let grant=(||{
        if !prompt("Allow this paired viewer to play? After Yes, focus the game within five seconds. You will confirm the selected window separately."){return None}
        thread::sleep(Duration::from_secs(5));
        if REQUEST.lock().unwrap().as_ref()!=Some(&id){return None}
        let hwnd=unsafe{GetForegroundWindow()};
        let mut pid=0;
        let tid=unsafe{GetWindowThreadProcessId(hwnd,&mut pid)};
        if hwnd==0||tid==0||pid==0||pid==std::process::id(){return None}
        let mut name=[0u16;256];
        let count=unsafe{GetWindowTextW(hwnd,name.as_mut_ptr(),256)};
        if count<=0{return None}
        let title=String::from_utf16_lossy(&name[..count as usize]);
        if !prompt(&format!("Allow game keys and mouse buttons in this window for up to 10 minutes?\n\n{}\n\nOnly allow the game you are sharing. Press F12 or switch windows to revoke. Do not approve sensitive apps.",title)){return None}
        for _ in 0..40{
           if unsafe{GetForegroundWindow()}==hwnd{break}
           thread::sleep(Duration::from_millis(100));
        }
        let candidate=Grant{id:id.clone(),hwnd,pid,thread:tid,start:Instant::now(),last:Instant::now(),keys:0,buttons:0,pos:0};
        candidate.active().then_some(candidate)
    })();
    let mut request=REQUEST.lock().unwrap();
    if request.as_ref()!=Some(&id){return Err("Request cancelled".to_owned());}
    *request=None;
    if let Some(grant)=grant {
        *ACCESS.lock().unwrap()=Some(grant); Ok(())
    } else {Err("No control granted. Keep the selected game focused.".to_owned())}
 }).await.map_err(|_|"Permission window unavailable".to_owned())?
}
#[tauri::command]
pub fn game_stop(id: String) {
    let mut pending = REQUEST.lock().unwrap();
    if pending.as_ref() == Some(&id) {
        *pending = None;
    }
    let mut access = ACCESS.lock().unwrap();
    if access.as_ref().is_some_and(|g| g.id == id) {
        *access = None;
    }
}
#[tauri::command]
pub fn game_frame(id: String, keys: u32, buttons: u8, x: u16, y: u16) -> bool {
    let mut access = ACCESS.lock().unwrap();
    let Some(g) = access.as_mut() else {
        return false;
    };
    if g.id != id {
        return false;
    }
    let mut r = Rect::default();
    if !g.active()
        || buttons > 3
        || keys >> KEYS.len() != 0
        || unsafe { GetClientRect(g.hwnd, &mut r) } == 0
        || r.right <= 0
        || r.bottom <= 0
    {
        *access = None;
        return false;
    }
    let px = (x as i64 * (r.right - 1) as i64 / 65535).min(32767);
    let py = (y as i64 * (r.bottom - 1) as i64 / 65535).min(32767);
    g.apply(keys, buttons, (px | (py << 16)) as isize);
    g.last = Instant::now();
    true
}
