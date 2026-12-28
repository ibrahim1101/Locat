#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[path="../game_window.rs"]
mod game_window;
#[path="../desktop_control.rs"] mod desktop_control;
#[path="../virtual_gamepad.rs"] mod virtual_gamepad;
use tauri::{tray::TrayIconBuilder,menu::{Menu,MenuItem},Manager};
fn main(){
    game_window::watchdog();desktop_control::watchdog();virtual_gamepad::watchdog();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![game_window::game_request,game_window::game_frame,game_window::game_stop,desktop_control::desktop_request,desktop_control::desktop_frame,desktop_control::desktop_stop,virtual_gamepad::pad_request,virtual_gamepad::pad_frame,virtual_gamepad::pad_stop])
        .on_window_event(|w,event|if matches!(event,tauri::WindowEvent::Destroyed|tauri::WindowEvent::CloseRequested{..}){if w.label()=="main"{game_window::cancel();}desktop_control::cancel();virtual_gamepad::cancel()})
        .on_page_load(|w,_|if w.label()=="main"{game_window::cancel();desktop_control::cancel();virtual_gamepad::cancel()})
        .setup(|app|{
            let show=MenuItem::with_id(app,"show-client","Open Locat Client",true,None::<&str>)?;
            let exit=MenuItem::with_id(app,"exit-client","Quit and stop sharing",true,None::<&str>)?;
            let menu=Menu::with_items(app,&[&show,&exit])?;
            let mut tray=TrayIconBuilder::new().menu(&menu).tooltip("Locat Client · Background sharing");
            if let Some(icon)=app.default_window_icon(){tray=tray.icon(icon.clone());}
            tray.on_menu_event(|app,event|match event.id.as_ref(){
                "show-client"=>if let Some(w)=app.get_webview_window("main"){let _=w.show();let _=w.set_focus();},
                "exit-client"=>{game_window::cancel();desktop_control::cancel();virtual_gamepad::cancel();app.exit(0)},
                _=>{}
            }).build(app)?;
            Ok(())
        })
        .menu(move |app|{
            let home=MenuItem::with_id(app,"home","Choose server",true,None::<&str>)?;
            let background=MenuItem::with_id(app,"background","Keep sharing in tray",true,None::<&str>)?;
            Menu::with_items(app,&[&home,&background])
        })
        .on_menu_event(move |app,event|match event.id.as_ref(){
            "background"=>if let Some(w)=app.get_webview_window("main"){let _=w.hide();},
            "home"=>if let Some(w)=app.get_webview_window("main"){
                if let Ok(url)="http://tauri.localhost/".parse(){let _=w.navigate(url);}
            },
            _=>{}
        })
        .run(tauri::generate_context!("config/client/tauri.conf.json"))
        .expect("Could not start Locat Client");
}
