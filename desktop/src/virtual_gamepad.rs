use std::{
    fs::{File, OpenOptions},
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::WebviewWindow;

const REPORT: u32 = (0x22 << 16) | (2 << 14) | (0x800 << 2);
const DEVICE: &str = r"\\.\LocatGamepad";
const NEUTRAL: [u8; 14] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8];

#[link(name = "kernel32")]
extern "system" {
    fn DeviceIoControl(
        handle: isize,
        code: u32,
        input: *const u8,
        input_size: u32,
        output: *mut u8,
        output_size: u32,
        bytes: *mut u32,
        overlapped: *mut std::ffi::c_void,
    ) -> i32;
}
#[link(name = "user32")]
extern "system" {
    fn GetAsyncKeyState(key: i32) -> i16;
    fn MessageBoxW(owner: isize, text: *const u16, title: *const u16, flags: u32) -> i32;
}

struct Grant {
    id: String,
    device: File,
    start: Instant,
    last: Instant,
}
#[derive(Default)]
struct State {
    request: Option<String>,
    grant: Option<Grant>,
}
static STATE: Mutex<State> = Mutex::new(State {
    request: None,
    grant: None,
});

fn write_report(device: &File, report: &[u8; 14]) -> bool {
    let mut bytes = 0;
    unsafe {
        DeviceIoControl(
            device.as_raw_handle() as isize,
            REPORT,
            report.as_ptr(),
            14,
            std::ptr::null_mut(),
            0,
            &mut bytes,
            std::ptr::null_mut(),
        ) != 0
    }
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
fn expired(grant: &Grant) -> bool {
    grant.start.elapsed() > Duration::from_secs(600)
        || grant.last.elapsed() > Duration::from_millis(700)
        || unsafe { GetAsyncKeyState(123) < 0 }
}
fn release(state: &mut State) {
    state.request = None;
    if let Some(grant) = state.grant.take() {
        write_report(&grant.device, &NEUTRAL);
    }
}
pub fn cancel() {
    release(&mut STATE.lock().unwrap());
}
pub fn watchdog() {
    thread::spawn(|| loop {
        thread::sleep(Duration::from_millis(40));
        let mut state = STATE.lock().unwrap();
        if state.grant.as_ref().is_some_and(expired) {
            release(&mut state);
        }
    });
}

#[tauri::command]
pub async fn pad_request(window: WebviewWindow, id: String) -> Result<(), String> {
    if !crate::game_window::origin(&window) || id.is_empty() || id.len() > 80 {
        return Err("Invalid gamepad session".into());
    }
    {
        let mut state = STATE.lock().unwrap();
        if state.request.is_some() || state.grant.is_some() {
            return Err("Gamepad access is already in use".into());
        }
        state.request = Some(id.clone());
    }
    let request_id = id.clone();
    let approved=tauri::async_runtime::spawn_blocking(move|| -> Result<File,String>{
        let device=OpenOptions::new().write(true).share_mode(0).open(DEVICE)
            .map_err(|_|"Locat Virtual HID Gamepad is unavailable on this host.".to_owned())?;
        if STATE.lock().unwrap().request.as_ref()!=Some(&request_id){return Err("Request cancelled".into());}
        let result=unsafe{MessageBoxW(0,wide("Let this viewer control a virtual gamepad in Windows for up to ten minutes? Stay at this PC. Press F12 in Windows or revoke input in Locat to stop.").as_ptr(),wide("Locat · Allow virtual gamepad?").as_ptr(),0x40134)};
        if result!=6{return Err("Gamepad access declined.".into());}
        if !write_report(&device,&NEUTRAL){return Err("The virtual gamepad did not accept reports.".into());}
        Ok(device)
    }).await;
    let mut state = STATE.lock().unwrap();
    if state.request.as_ref() != Some(&id) {
        return Err("Request cancelled.".into());
    }
    state.request = None;
    let device = approved.map_err(|_| "Could not open the virtual gamepad.".to_owned())??;
    if !crate::game_window::origin(&window) {
        return Err("Remote page changed.".into());
    }
    state.grant = Some(Grant {
        id,
        device,
        start: Instant::now(),
        last: Instant::now(),
    });
    Ok(())
}

#[tauri::command]
pub fn pad_frame(window: WebviewWindow, id: String, frame: [u8; 14]) -> bool {
    if !crate::game_window::origin(&window) || frame[0] != 1 || frame[13] > 8 {
        return false;
    }
    let mut state = STATE.lock().unwrap();
    let Some(grant) = state.grant.as_mut() else {
        return false;
    };
    if grant.id != id {
        return false;
    }
    if expired(grant) || !write_report(&grant.device, &frame) {
        release(&mut state);
        return false;
    }
    grant.last = Instant::now();
    true
}
#[tauri::command]
pub fn pad_stop() {
    cancel();
}
