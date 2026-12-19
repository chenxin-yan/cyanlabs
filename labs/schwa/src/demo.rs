//! A scripted hold, release and draft. No device, network or editor access.

use rune::tok::type_;
use rune::{App, AppSpec, Cx, El, OverlayHandle, Tx, WakeKey, col, el, oklch, row, text};
use schwa_engine::{Phase, Session, SessionId};

pub const SIZE: (f32, f32) = (324.0, 66.0);
const STEP: WakeKey = WakeKey::new(1);

#[derive(Default)]
pub struct Demo {
    pub overlay: Option<OverlayHandle<Self>>,
    session: Session,
    next: Option<(SessionId, f64)>,
}

impl Demo {
    fn play(&mut self, tx: &mut Tx) {
        if let Some(id) = self.session.begin() {
            self.schedule(id, tx.clock() + 0.8, tx);
        }
    }

    fn schedule(&mut self, id: SessionId, due: f64, tx: &mut Tx) {
        self.next = Some((id, due));
        tx.wake_at_key(STEP, due);
    }

    pub fn cancel(&mut self, tx: &mut Tx) {
        tx.cancel_wake(STEP);
        if let Some((id, _)) = self.next.take() {
            self.session.cancel(id);
        }
    }

    fn close(&mut self, tx: &mut Tx) {
        self.cancel(tx);
        if let Some(overlay) = &self.overlay {
            overlay.hide();
        } else {
            tx.close_window();
        }
    }
}

pub fn poll(demo: &mut Demo, now: f64, tx: &mut Tx) -> bool {
    let Some((id, due)) = demo.next else {
        return false;
    };
    if now < due {
        tx.wake_at_key(STEP, due);
        return false;
    }
    let session = &mut demo.session;
    let delay = match session.phase() {
        Phase::Preparing => {
            session.ready(id);
            2.0
        }
        Phase::Recording => {
            if !session.release(id) {
                demo.close(tx);
                return true;
            }
            1.0
        }
        Phase::Processing => {
            session.recognized(id, "Let's meet at three.".into());
            5.0
        }
        Phase::Preview(_) => {
            demo.close(tx);
            return true;
        }
        Phase::Idle => {
            demo.cancel(tx);
            return false;
        }
    };
    demo.schedule(id, now + delay, tx);
    true
}

fn button(key: &'static str, label: &'static str, action: fn(&mut Demo, &mut Tx)) -> El {
    row()
        .key(key)
        .role("button")
        .label(label)
        .hit()
        .h(32.0)
        .px(12.0)
        .center()
        .radius(16.0)
        .fill(oklch(0.34, 0.018, 252.0))
        .hover(oklch(0.43, 0.022, 252.0))
        .on_press(action)
        .child(text(label).font(type_::LABEL).color(oklch(0.98, 0.0, 0.0)))
}

pub fn view(demo: &Demo, _: &mut Cx<Demo>) -> El {
    let phase = demo.session.phase();
    let (status, close) = match phase {
        Phase::Idle => ("No capture", "Close"),
        Phase::Preparing => ("Preparing…", "Cancel"),
        Phase::Recording => ("Ready · Simulating hold", "Cancel"),
        Phase::Processing => ("Processing…", "Cancel"),
        Phase::Preview(draft) => (draft.as_str(), "Done"),
    };
    let accent = oklch(0.85, 0.12, 176.0);
    let mut pill = row()
        .key("demo")
        .w_full()
        .h_full()
        .px(16.0)
        .gap(8.0)
        .center_y()
        .radius(22.0)
        .fill(oklch(0.21, 0.015, 252.0))
        .border(1.0, oklch(0.39, 0.02, 252.0))
        .child(el().size(8.0, 8.0).radius(4.0).fill(accent))
        .child(
            col()
                .grow(1.0)
                .gap(2.0)
                .child(text("Schwa demo").font(type_::LABEL).color(accent))
                .child(
                    text(status.to_owned())
                        .key("message")
                        .font(type_::BODY)
                        .color(oklch(0.98, 0.0, 0.0)),
                ),
        );
    if *phase == Phase::Idle {
        pill = pill.child(button("Play", "Play", Demo::play));
    }
    // Keep the hit area under a held pointer when Cancel becomes Done.
    pill.child(button("dismiss", close, Demo::close).min_w(72.0))
}

pub fn app() -> App<Demo> {
    App::new(AppSpec {
        poll: Some(poll),
        ..AppSpec::new("Schwa", SIZE, Demo::default, view)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    fn render() -> Runtime<Demo> {
        let mut rt = app().headless_runtime(
            SIZE,
            Env {
                system_dark: true,
                scale: 2.0,
            },
        );
        rt.frame(0.0);
        rt
    }

    fn center(rt: &Runtime<Demo>, label: &str) -> (f32, f32) {
        let [left, top, width, height] = rt.find_by_role("button", label).unwrap().rect;
        (left + width / 2.0, top + height / 2.0)
    }

    fn click(rt: &mut Runtime<Demo>, label: &str) {
        let (x, y) = center(rt, label);
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.0);
    }

    #[test]
    fn plays_once_then_discards_the_preview() {
        for dismiss in [true, false] {
            let mut rt = render();
            click(&mut rt, "Play");
            assert_eq!(rt.state.session.phase(), &Phase::Preparing);
            rt.frame(0.9);
            assert_eq!(rt.state.session.phase(), &Phase::Recording);
            rt.frame(2.1);
            assert_eq!(rt.state.session.phase(), &Phase::Processing);
            rt.frame(1.1);
            rt.find_by_role("label", "Let's meet at three.").unwrap();
            assert!(rt.take_shell_request().is_none());
            if dismiss {
                click(&mut rt, "Done");
            } else {
                rt.frame(5.1);
            }
            assert_eq!(rt.take_shell_request(), Some(rune::Shell::Close));
            assert_eq!(rt.state.session.phase(), &Phase::Idle);
        }
    }

    #[test]
    fn cancelling_then_replaying_ignores_the_old_deadline() {
        let mut rt = render();
        click(&mut rt, "Close");
        assert_eq!(rt.take_shell_request(), Some(rune::Shell::Close));
        click(&mut rt, "Play");
        rt.frame(0.6);
        click(&mut rt, "Cancel");
        assert_eq!(rt.take_shell_request(), Some(rune::Shell::Close));
        click(&mut rt, "Play");
        rt.frame(0.3);
        assert_eq!(rt.state.session.phase(), &Phase::Preparing);
        rt.frame(0.6);
        assert_eq!(rt.state.session.phase(), &Phase::Recording);
    }

    #[test]
    fn cancel_press_survives_the_change_to_done() {
        let mut rt = render();
        click(&mut rt, "Play");
        rt.frame(0.9);
        rt.frame(2.1);
        rt.frame(0.74);
        assert_eq!(rt.state.session.phase(), &Phase::Processing);
        // Start near the left edge and move one point inward as the label changes.
        let [left, top, _, height] = rt.find_by_role("button", "Cancel").unwrap().rect;
        let (x, y) = (left + 5.0, top + height / 2.0);
        rt.pointer_down(x, y);
        rt.frame(0.0);
        rt.frame(0.17);
        rt.find_by_role("button", "Done").unwrap();
        rt.pointer_move(x + 1.0, y);
        rt.pointer_up(x + 1.0, y);
        rt.frame(0.0);
        assert_eq!(rt.state.session.phase(), &Phase::Idle);
        assert_eq!(rt.take_shell_request(), Some(rune::Shell::Close));
    }

    #[test]
    fn cancel_removes_the_pending_result() {
        let mut rt = render();
        click(&mut rt, "Play");
        rt.frame(0.9);
        rt.frame(2.1);
        assert_eq!(rt.state.session.phase(), &Phase::Processing);
        click(&mut rt, "Cancel");
        assert_eq!(rt.take_shell_request(), Some(rune::Shell::Close));
        rt.frame(1.1);
        assert_eq!(rt.state.session.phase(), &Phase::Idle);
        assert!(rt.find_all_by_role("button", "Done").is_empty());
    }
}
