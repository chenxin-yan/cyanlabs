#![forbid(unsafe_code)]

mod demo;

use rune::{
    App, Availability, DisplayTarget, KeyPolicy, OverlayHandle, OverlayInput, OverlayOptions,
    OverlaySpec, Tray, TrayEvent, TrayIcon, TrayItem, TraySpec,
};

const APP_ID: &str = "com.chenxinyan.schwa";

fn host() -> (App<demo::Demo>, OverlayHandle<demo::Demo>) {
    let mut app = demo::app().windowless().accessory();
    let overlay = app.overlay(
        OverlaySpec::new("schwa-demo", demo::SIZE, demo::view)
            .margin(40.0)
            .options(OverlayOptions {
                input: OverlayInput::Regions,
                keys: KeyPolicy::None,
                ..Default::default()
            })
            .poll(demo::poll)
            .on_availability(|demo, status, tx| {
                if status == Availability::Unavailable {
                    demo.cancel(tx);
                    eprintln!("Schwa could not display the demo overlay");
                }
            }),
        demo::Demo::default(),
    );

    let panel = overlay.clone();
    overlay.update(move |demo, _| demo.overlay = Some(panel));
    (app, overlay)
}

fn show_demo(overlay: &OverlayHandle<demo::Demo>) {
    // show() alone keeps an already visible panel on its previous display.
    overlay.set_display(DisplayTarget::UnderPointer);
    overlay.show();
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let (app, overlay) = host();
    if rune::is_headless() {
        show_demo(&overlay);
        app.run();
        return Ok(());
    }

    let icon = TrayIcon::from_png(include_bytes!("tray.png"))?.template(true);
    let menu = TraySpec::new(APP_ID, "Schwa", icon)
        .tooltip("Schwa")
        .menu_on_primary_click(true)
        .menu(vec![
            TrayItem::action("demo", "Show Demo"),
            TrayItem::Separator,
            TrayItem::action("quit", "Quit Schwa"),
        ]);
    let handle = app.handle();
    let _tray = Tray::new(menu, move |event| {
        if let TrayEvent::Menu(id) = event {
            match id.as_str() {
                "demo" => show_demo(&overlay),
                "quit" => handle.quit(),
                _ => {}
            }
        }
    })?;
    app.run();
    Ok(())
}

#[test]
fn cancel_hides_the_registered_overlay() {
    let (app, overlay) = host();
    let (hidden, observed) = std::sync::mpsc::channel();
    show_demo(&overlay);
    overlay.after_hidden(move |_, _| hidden.send(()).unwrap());
    app.cpu_first(rune::CpuFirst::Only)
        .args(
            [
                "--window",
                "schwa-demo",
                "--script",
                "tests/cancel.json",
                "--realtime",
                "--at",
                "4.5",
            ]
            .map(String::from),
        )
        .try_run()
        .unwrap();
    observed.try_recv().expect("Cancel must hide the overlay");
}
