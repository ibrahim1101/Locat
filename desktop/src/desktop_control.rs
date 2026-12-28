use std::{
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
#[repr(C)]
#[derive(Clone, Copy)]
struct Mouse {
    x: i32,
    y: i32,
    data: u32,
    flags: u32,
    time: u32,
    extra: usize,
}
#[repr(C)]
#[derive(Clone, Copy)]
struct Key {
    vk: u16,
    scan: u16,
    flags: u32,
    time: u32,
    extra: usize,
}
#[repr(C)]
union Payload {
    mouse: Mouse,
    key: Key,
}
#[repr(C)]
struct Input {
    kind: u32,
    payload: Payload,
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Point {
    x: i32,
    y: i32,
}
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Bounds {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}
#[repr(C)]
struct MonitorInfo {
    size: u32,
    monitor: Bounds,
    work: Bounds,
    flags: u32,
}
#[derive(Clone, Copy, PartialEq, Eq)]
struct Display {
    handle: isize,
    bounds: Bounds,
    desktop: Bounds,
    count: i32,
}
fn display(handle: isize) -> Option<Display> {
    if handle == 0 {
        return None;
    }
    let mut info = MonitorInfo {
        size: std::mem::size_of::<MonitorInfo>() as u32,
        monitor: Bounds::default(),
        work: Bounds::default(),
        flags: 0,
    };
    unsafe {
        if GetMonitorInfoW(handle, &mut info) == 0 {
            return None;
        }
        let (left, top) = (GetSystemMetrics(76), GetSystemMetrics(77));
        Some(Display {
            handle,
            bounds: info.monitor,
            desktop: Bounds {
                left,
                top,
                right: left + GetSystemMetrics(78),
                bottom: top + GetSystemMetrics(79),
            },
            count: GetSystemMetrics(80),
        })
    }
}
fn select_display(cancelled: impl Fn() -> bool) -> Option<Display> {
    let multi = unsafe { GetSystemMetrics(80) > 1 };
    let prompt = if multi {
        "Allow the current viewer to control Windows? After confirming, move your local mouse onto the same monitor you shared and press F11 within 20 seconds. Press F12 to stop."
    } else {
        "Allow the current viewer to control Windows for up to ten minutes? They can act as you and access your files. Stay present. Press F12 to stop."
    };
    let approved = unsafe {
        MessageBoxW(
            0,
            wide(prompt).as_ptr(),
            wide("Locat · Allow desktop control?").as_ptr(),
            0x40134,
        ) == 6
    };
    if !approved || cancelled() {
        return None;
    }
    if multi {
        let until = Instant::now() + Duration::from_secs(20);
        let mut released = false;
        loop {
            if cancelled() || Instant::now() >= until || unsafe { GetAsyncKeyState(123) < 0 } {
                return None;
            }
            let down = unsafe { GetAsyncKeyState(122) < 0 };
            if down && released {
                break;
            }
            released |= !down;
            thread::sleep(Duration::from_millis(25));
        }
    }
    let mut cursor = Point::default();
    unsafe {
        if GetCursorPos(&mut cursor) == 0 {
            return None;
        }
        display(MonitorFromPoint(cursor, 0))
    }
}
fn map_axis(value: i32, start: i32, end: i32, desktop_start: i32, desktop_end: i32) -> i32 {
    let pixel = start as i64 + i64::from(value) * i64::from((end - start - 1).max(0)) / 65535;
    let span = i64::from((desktop_end - desktop_start).max(1));
    (((pixel - i64::from(desktop_start)) * 65536 + span - 1) / span).clamp(0, 65535) as i32
}
#[link(name = "user32")]
extern "system" {
    fn SendInput(count: u32, input: *const Input, size: i32) -> u32;
    fn GetAsyncKeyState(key: i32) -> i16;
    fn GetSystemMetrics(key: i32) -> i32;
    fn GetCursorPos(point: *mut Point) -> i32;
    fn MonitorFromPoint(point: Point, flags: u32) -> isize;
    fn GetMonitorInfoW(monitor: isize, info: *mut MonitorInfo) -> i32;
    fn MessageBoxW(owner: isize, text: *const u16, title: *const u16, style: u32) -> i32;
}
fn send(kind: u32, payload: Payload) -> bool {
    unsafe {
        SendInput(
            1,
            &Input { kind, payload },
            std::mem::size_of::<Input>() as i32,
        ) == 1
    }
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
// Wire order follows DesktopPad. F12 is always local.
const VK: &[u8] = &[
    160, 161, 162, 163, 164, 165, 91, 92, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78,
    79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 32, 13,
    9, 8, 27, 46, 45, 36, 35, 33, 34, 37, 38, 39, 40, 192, 189, 187, 219, 221, 220, 186, 222, 188,
    190, 191, 20, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 96, 97, 98, 99, 100, 101,
    102, 103, 104, 105, 106, 107, 109, 110, 111, 144, 13,
];
struct Grant {
    id: String,
    start: Instant,
    last: Instant,
    keys: u128,
    buttons: u8,
    stop: WebviewWindow,
    display: Display,
    pointer: Option<(i32, i32)>,
}
static ACTIVE: Mutex<Option<Grant>> = Mutex::new(None);
static REQUEST: Mutex<Option<String>> = Mutex::new(None);
impl Grant {
    fn expired(&self) -> bool {
        self.last.elapsed() > Duration::from_secs(2)
            || self.start.elapsed() > Duration::from_secs(600)
            || unsafe { GetAsyncKeyState(123) < 0 }
            || display(self.display.handle) != Some(self.display)
    }
    fn update(&mut self, keys: u128, b: u8, x: i32, y: i32, w: i32) -> bool {
        let mut ok = true;
        for down in [false, true] {
            for (i, &vk) in VK.iter().enumerate() {
                let mask = 1u128 << i;
                if (keys ^ self.keys) & mask != 0 && (keys & mask != 0) == down {
                    let extended =
                        matches!(vk, 163 | 165 | 91 | 92 | 33..=40 | 45 | 46 | 111 | 144)
                            || i == VK.len() - 1;
                    let sent = send(
                        1,
                        Payload {
                            key: Key {
                                vk: vk as u16,
                                scan: 0,
                                flags: extended as u32 | if down { 0 } else { 2 },
                                time: 0,
                                extra: 0,
                            },
                        },
                    );
                    if sent {
                        self.keys ^= mask;
                    } else {
                        ok = false;
                    }
                }
            }
        }
        if b & 8 != 0 {
            self.pointer = Some((x, y));
        }
        let mut flags = 0;
        let mut target = (0, 0);
        for (mask, press, release) in [(1, 2, 4), (2, 8, 16), (4, 32, 64)] {
            if (b ^ self.buttons) & mask != 0 {
                flags |= if b & mask != 0 { press } else { release };
            }
        }
        if w != 0 {
            flags |= 2048;
        }
        if (flags != 0 || b & 8 != 0) && self.pointer.is_some() {
            let (x, y) = self.pointer.unwrap();
            let (screen, desktop) = (self.display.bounds, self.display.desktop);
            target = (
                map_axis(x, screen.left, screen.right, desktop.left, desktop.right),
                map_axis(y, screen.top, screen.bottom, desktop.top, desktop.bottom),
            );
            flags |= 0xc001;
        } else if self.pointer.is_none() && (b & 7 != 0 || w != 0) {
            return ok;
        }
        if flags != 0 {
            if send(
                0,
                Payload {
                    mouse: Mouse {
                        x: target.0,
                        y: target.1,
                        data: (w * 120) as u32,
                        flags,
                        time: 0,
                        extra: 0,
                    },
                },
            ) {
                self.buttons = b & 7;
            } else {
                ok = false;
            }
        }
        ok
    }
}
pub fn cancel() {
    *REQUEST.lock().unwrap() = None;
    let old = ACTIVE.lock().unwrap().take();
    if let Some(mut g) = old {
        g.pointer = None;
        g.update(0, 0, 0, 0, 0);
        thread::spawn(move || {
            let _ = g.stop.destroy();
        });
    }
}
pub fn watchdog() {
    thread::spawn(|| loop {
        thread::sleep(Duration::from_millis(40));
        let expired = ACTIVE.lock().unwrap().as_ref().is_some_and(Grant::expired);
        if expired {
            cancel();
        }
    });
}
#[tauri::command]
pub async fn desktop_request(
    window: WebviewWindow,
    id: String,
    width: u32,
    height: u32,
) -> Result<(), String> {
    if !crate::game_window::origin(&window)
        || id.is_empty()
        || id.len() > 80
        || width == 0
        || height == 0
    {
        return Err("Choose an entire monitor first.".into());
    }
    {
        let mut req = REQUEST.lock().unwrap();
        if req.is_some() || ACTIVE.lock().unwrap().is_some() {
            return Err("Control already requested".into());
        }
        *req = Some(id.clone());
    }
    let request_id = id.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        select_display(|| REQUEST.lock().unwrap().as_ref() != Some(&request_id))
    })
    .await
    .ok()
    .flatten();
    let Some(selected) = selected else {
        cancel();
        return Err("Display selection cancelled.".into());
    };
    let screen = selected.bounds;
    let aspect = (screen.right - screen.left) as f64 / (screen.bottom - screen.top) as f64;
    let capture = width as f64 / height as f64;
    if !crate::game_window::origin(&window)
        || display(selected.handle) != Some(selected)
        || (aspect / capture - 1.0).abs() > 0.05
    {
        cancel();
        return Err("Select the same monitor as the shared display.".into());
    }
    let panel = WebviewWindowBuilder::new(
        window.app_handle(),
        "control-stop",
        WebviewUrl::App("stop.html".into()),
    )
    .title("Locat · Close to stop")
    .inner_size(355., 76.)
    .resizable(false)
    .minimizable(false)
    .focused(false)
    .always_on_top(true)
    .build();
    let Ok(stop) = panel else {
        cancel();
        return Err("Stop panel unavailable.".into());
    };
    let _ = stop.set_position(tauri::PhysicalPosition::new(
        screen.left + 24,
        screen.top + 24,
    ));
    let mut req = REQUEST.lock().unwrap();
    if req.as_ref() != Some(&id) {
        drop(req);
        let _ = stop.destroy();
        return Err("Request expired.".into());
    }
    *req = None;
    *ACTIVE.lock().unwrap() = Some(Grant {
        id,
        start: Instant::now(),
        last: Instant::now(),
        keys: 0,
        buttons: 0,
        stop,
        display: selected,
        pointer: None,
    });
    Ok(())
}
#[tauri::command]
pub fn desktop_frame(window: WebviewWindow, id: String, frame: [u8; 22]) -> bool {
    if !crate::game_window::origin(&window) {
        cancel();
        return false;
    }
    let mut guard = ACTIVE.lock().unwrap();
    let Some(g) = guard.as_mut() else {
        return false;
    };
    if g.id != id || g.expired() {
        return false;
    }
    let keys = u128::from_le_bytes(frame[..16].try_into().unwrap());
    if keys >> VK.len() != 0 || frame[20] > 15 {
        return false;
    }
    g.last = Instant::now();
    g.update(
        keys,
        frame[20],
        u16::from_be_bytes([frame[16], frame[17]]) as i32,
        u16::from_be_bytes([frame[18], frame[19]]) as i32,
        (frame[21] as i8).clamp(-3, 3) as i32,
    )
}
#[tauri::command]
pub fn desktop_stop() {
    cancel();
}
