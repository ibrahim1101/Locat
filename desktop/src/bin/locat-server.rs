#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[path="../runtime.rs"]
mod runtime;
fn main(){runtime::run(true,tauri::generate_context!("config/server/tauri.conf.json"));}
